import 'dotenv/config';
import crypto from 'crypto';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as Sentry from '@sentry/node';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  assessAttachmentFilenameSafety,
  assessRedactionSafety,
  inspectAndSanitizeAttachments,
  redactPiiServerSide,
  type KnownClientParty,
  type KnownOpponentParty,
  type RawAttachmentInput,
  type ServerKnownParties,
} from './src/lib/serverPiiGuard';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const SERVER_START_MS = Date.now();
const SENTRY_ENABLED = Boolean(process.env.SENTRY_DSN?.trim());

if (SENTRY_ENABLED) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    beforeSend(event) {
      // Strictly strip request headers, cookies, bodies, and user PII before sending telemetry
      if (event.request) {
        delete event.request.headers;
        delete event.request.cookies;
        delete event.request.data;
        delete event.request.query_string;
      }
      if (event.user) {
        delete event.user.email;
        delete event.user.ip_address;
        delete event.user.username;
      }
      return event;
    },
  });
}

/**
 * Bounded LRU-like TTL cache for low-churn config, auth lookups, known parties, and AI responses.
 */
export class TtlCache<V> {
  private readonly store = new Map<string, { value: V; expiresAt: number }>();
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly defaultTtlMs: number
  ) {}

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: V, ttlMs = this.defaultTtlMs): void {
    const now = Date.now();
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      // Prune expired first, then evict oldest
      for (const [k, v] of this.store.entries()) {
        if (now > v.expiresAt) this.store.delete(k);
        if (this.store.size < this.maxEntries) break;
      }
      if (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + ttlMs });
  }

  pruneExpired(): number {
    const now = Date.now();
    let removed = 0;
    for (const [k, v] of this.store.entries()) {
      if (now > v.expiresAt) {
        this.store.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }

  stats() {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
    };
  }
}

/**
 * Circuit Breaker for external upstream services (e.g., Gemini API).
 * Prevents cascading latency/failures when an external dependency degrades.
 */
export class UpstreamCircuitBreaker {
  private consecutiveFailures = 0;
  private openUntilMs = 0;

  constructor(
    private readonly failureThreshold = 5,
    private readonly cooldownMs = 30_000
  ) {}

  get state(): 'closed' | 'open' | 'half_open' {
    if (this.openUntilMs === 0) return 'closed';
    if (Date.now() < this.openUntilMs) return 'open';
    return 'half_open';
  }

  canExecute(): boolean {
    return this.state !== 'open';
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntilMs = 0;
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.openUntilMs = Date.now() + this.cooldownMs;
    }
  }

  reset(): void {
    this.consecutiveFailures = 0;
    this.openUntilMs = 0;
  }
}

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseConfig: FirebaseAppletConfig | null | undefined = undefined;

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  if (cachedFirebaseConfig !== undefined) return cachedFirebaseConfig;
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    cachedFirebaseConfig = null;
    return null;
  }
  try {
    cachedFirebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    return cachedFirebaseConfig;
  } catch {
    cachedFirebaseConfig = null;
    return null;
  }
}

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
  role: string;
  scope: 'all_office' | 'assigned_only';
  isActive: boolean;
  canUseAi: boolean;
  officeAiEnabled: boolean;
  officeRequirePiiRedaction: boolean;
  officeAllowLegislationWebSearch?: boolean;
}

export interface AuthenticatedRequest extends Request {
  verifiedUser?: VerifiedUser;
}

const BOOTSTRAP_OWNER_EMAIL = 'xtashtoush@gmail.com';

interface FirestoreFieldVal {
  stringValue?: string;
  booleanValue?: boolean;
  arrayValue?: {
    values?: Array<{ stringValue?: string }>;
  };
}

export interface FirestoreDocResponse {
  name?: string;
  fields?: Record<string, FirestoreFieldVal>;
}

interface FirestoreRunQueryRow {
  document?: FirestoreDocResponse;
}

export const FIRESTORE_QUERY_PAGE_SIZE = 300;
export const FIRESTORE_MAX_PAGINATION_PAGES = 100;

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/**
 * Outbound HTTP wrapper enforcing per-request timeout and exponential backoff retries
 * for transient upstream failures (5xx/429/network).
 */
export async function fetchWithRetryAndTimeout(
  url: string,
  init: RequestInit,
  options: {
    timeoutMs?: number;
    maxRetries?: number;
    baseDelayMs?: number;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<globalThis.Response> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const maxRetries = options.maxRetries ?? (options.fetchImpl ? 0 : 2);
  const baseDelayMs = options.baseDelayMs ?? 300;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchFn(url, {
        ...init,
        ...(options.fetchImpl ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
      });
      if (!RETRYABLE_HTTP_STATUSES.has(res.status) || attempt === maxRetries) {
        return res;
      }
      // Drain body before retrying to release socket cleanly
      await res.text().catch(() => {});
    } catch (err) {
      lastErr = err;
      if (attempt === maxRetries) {
        throw err;
      }
    }
    const jitter = Math.floor(Math.random() * 100);
    await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** attempt + jitter));
  }
  throw lastErr ?? new Error('OUTBOUND_REQUEST_FAILED');
}

function withPromiseTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${label}_TIMEOUT`) as Error & { status?: number };
      err.status = 504;
      reject(err);
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

// Shared low-churn server caches (short TTLs minimize revocation & newly-added-client staleness)
const authSessionCache = new TtlCache<VerifiedUser>(500, 15_000);
const officeSettingsDocCache = new TtlCache<FirestoreDocResponse | null>(10, 30_000);
const knownPartiesCache = new TtlCache<ServerKnownParties>(200, 15_000);

// Periodic automatic pruning of expired cache entries (non-blocking unref timer)
const cachePruneTimer = setInterval(() => {
  authSessionCache.pruneExpired();
  officeSettingsDocCache.pruneExpired();
  knownPartiesCache.pruneExpired();
}, 5 * 60 * 1000);
cachePruneTimer.unref?.();

interface FirestoreDocFetchResult {
  ok: boolean;
  notFound: boolean;
  doc: FirestoreDocResponse | null;
}

async function fetchFirestoreDocWithToken(
  fbConfig: FirebaseAppletConfig,
  idToken: string,
  docPath: string
): Promise<FirestoreDocFetchResult> {
  const dbId = fbConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fbConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;
  const res = await fetchWithRetryAndTimeout(
    url,
    {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    },
    { timeoutMs: 12_000, maxRetries: 2 }
  );
  if (res.status === 404) {
    return { ok: true, notFound: true, doc: null };
  }
  if (!res.ok) {
    return { ok: false, notFound: false, doc: null };
  }
  return { ok: true, notFound: false, doc: (await res.json()) as FirestoreDocResponse };
}

export class PartyLookupError extends Error {
  status: number;
  reason: string;
  constructor(status = 503, reason = 'PARTY_LOOKUP_FAILED') {
    super(reason);
    this.name = 'PartyLookupError';
    this.status = status;
    this.reason = reason;
  }
}

/**
 * SEC-03-B: Executes a Firestore REST `runQuery` with complete `__name__` cursor
 * pagination so NO records are dropped due to fixed page limits.
 *
 * Fail-closed guarantees:
 * - Throws `PartyLookupError` if ANY page returns a non-2xx response or invalid payload.
 * - Throws `PartyLookupError` if a full page lacks a valid cursor (`document.name`) or stalls.
 * - Throws `PartyLookupError` if `maxPages` is exceeded without reaching the true end of data.
 */
export async function runPaginatedFirestoreQueryWithToken(
  fbConfig: FirebaseAppletConfig,
  idToken: string,
  baseStructuredQuery: Record<string, unknown>,
  options: {
    pageSize?: number;
    maxPages?: number;
    fetchImpl?: typeof fetch;
    firestoreApiBaseUrl?: string;
  } = {}
): Promise<FirestoreDocResponse[]> {
  const pageSize = options.pageSize ?? FIRESTORE_QUERY_PAGE_SIZE;
  const maxPages = options.maxPages ?? FIRESTORE_MAX_PAGINATION_PAGES;
  const fetchFn = options.fetchImpl ?? fetch;
  const apiBase = (options.firestoreApiBaseUrl ?? 'https://firestore.googleapis.com/v1').replace(/\/+$/, '');

  const dbId = fbConfig.firestoreDatabaseId || '(default)';
  const url = `${apiBase}/projects/${encodeURIComponent(fbConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents:runQuery`;

  const allDocs: FirestoreDocResponse[] = [];
  const seenNames = new Set<string>();
  let cursorDocName: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const pagedQuery: Record<string, unknown> = {
      ...baseStructuredQuery,
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: pageSize,
      ...(cursorDocName
        ? {
            startAt: {
              values: [{ referenceValue: cursorDocName }],
              before: false,
            },
          }
        : {}),
    };

    let res: globalThis.Response;
    try {
      res = await fetchWithRetryAndTimeout(
        url,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ structuredQuery: pagedQuery }),
        },
        {
          timeoutMs: 15_000,
          maxRetries: options.fetchImpl ? 0 : 2,
          fetchImpl: options.fetchImpl ? fetchFn : undefined,
        }
      );
    } catch {
      throw new PartyLookupError(503, 'PAGINATION_NETWORK_ERROR');
    }

    if (!res.ok) {
      throw new PartyLookupError(res.status, 'PAGINATION_HTTP_ERROR');
    }

    let rows: unknown;
    try {
      rows = await res.json();
    } catch {
      throw new PartyLookupError(502, 'PAGINATION_INVALID_JSON');
    }

    if (!Array.isArray(rows)) {
      throw new PartyLookupError(502, 'PAGINATION_INVALID_RESPONSE');
    }

    const pageDocs = (rows as FirestoreRunQueryRow[])
      .map((r) => r.document)
      .filter((d): d is FirestoreDocResponse => Boolean(d?.fields));

    for (const d of pageDocs) {
      if (d.name) {
        if (seenNames.has(d.name)) continue;
        seenNames.add(d.name);
      }
      allDocs.push(d);
    }

    // Reached the true end of the collection/query
    if (pageDocs.length < pageSize) {
      return allDocs;
    }

    const lastDoc = pageDocs[pageDocs.length - 1];
    if (!lastDoc?.name || typeof lastDoc.name !== 'string') {
      throw new PartyLookupError(502, 'PAGINATION_CURSOR_MISSING');
    }
    if (lastDoc.name === cursorDocName) {
      throw new PartyLookupError(502, 'PAGINATION_CURSOR_STALLED');
    }
    cursorDocName = lastDoc.name;
  }

  // Could not confirm all pages were exhausted within maxPages -> fail closed
  throw new PartyLookupError(503, 'PAGINATION_INCOMPLETE');
}

function mergeDeduplicatedFirestoreDocs(
  docLists: FirestoreDocResponse[][]
): FirestoreDocResponse[] {
  const merged: FirestoreDocResponse[] = [];
  const seenKeys = new Set<string>();

  for (const list of docLists) {
    for (const docItem of list) {
      const dedupeKey =
        docItem.name && docItem.name.trim().length > 0
          ? `name:${docItem.name.trim()}`
          : `fields:${JSON.stringify(docItem.fields ?? {})}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      merged.push(docItem);
    }
  }
  return merged;
}

function normalizeSnapshotKey(value: string | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

const VALID_OFFICE_ROLES = new Set([
  'owner',
  'senior_lawyer',
  'second_lawyer',
  'associate_lawyer',
  'secretary',
  'accountant',
]);

/**
 * SEC-02 & SEC-03: Fetches ALL authorized client, opponent, POA, and case entities
 * from Firestore across all pages using the caller's own ID token (so Firestore
 * Security Rules strictly enforce role & scope).
 *
 * Strictly aligned with `firestore.rules`:
 * - Office-wide authorized roles query their permitted collections directly.
 * - Scoped readers (`associate_lawyer`, or `senior_lawyer`/`second_lawyer`/`secretary`/`accountant`
 *   with `scope == 'assigned_only'`) execute BOTH `assignedLawyerIds ARRAY_CONTAINS uid`
 *   AND `createdBy EQUAL uid` queries for `clients`, `opponents` (non-accountant), and
 *   `power_of_attorneys` (non-accountant), merging and deduplicating all results.
 * - `cases` follows `allow list` strictly (`confidentialityLevel IN ['normal','restricted']`
 *   and `assignedLawyerId == uid` for scoped readers; unfiltered for `owner`).
 * - Fail-Closed: ANY failure on ANY query or page throws `PartyLookupError`.
 */
export async function fetchAuthorizedPartiesFromFirestore(
  fbConfig: FirebaseAppletConfig,
  verifiedUser: VerifiedUser,
  options: {
    pageSize?: number;
    maxPages?: number;
    fetchImpl?: typeof fetch;
    firestoreApiBaseUrl?: string;
  } = {}
): Promise<ServerKnownParties> {
  if (!verifiedUser.isActive || !VALID_OFFICE_ROLES.has(verifiedUser.role)) {
    throw new PartyLookupError(403, 'UNAUTHORIZED_ROLE');
  }

  const uid = verifiedUser.uid;
  const role = verifiedUser.role;
  const isOwner = role === 'owner';
  const hasOfficeWideScope = isOwner || verifiedUser.scope === 'all_office';

  // Exact parity with `firestore.rules` helpers:
  const canReadAllClients =
    isOwner ||
    (hasOfficeWideScope &&
      (role === 'senior_lawyer' || role === 'second_lawyer' || role === 'secretary' || role === 'accountant'));
  const isScopedClientReader =
    role === 'associate_lawyer' ||
    (!isOwner &&
      !hasOfficeWideScope &&
      (role === 'senior_lawyer' || role === 'second_lawyer' || role === 'secretary' || role === 'accountant'));

  const canReadAllOpponentsOrPoas =
    isOwner || (hasOfficeWideScope && (role === 'senior_lawyer' || role === 'second_lawyer' || role === 'secretary'));
  const isScopedLegalReader =
    role === 'associate_lawyer' ||
    (!isOwner && !hasOfficeWideScope && (role === 'senior_lawyer' || role === 'second_lawyer' || role === 'secretary'));

  // Field projections (select only identity columns needed for PII redaction — avoids transferring large notes/factsSummary)
  const CLIENT_SELECT = {
    fields: [
      { fieldPath: 'fullName' },
      { fieldPath: 'representativeName' },
      { fieldPath: 'nationalOrCommercialId' },
      { fieldPath: 'phone' },
      { fieldPath: 'secondaryPhone' },
      { fieldPath: 'email' },
      { fieldPath: 'address' },
    ],
  };
  const OPPONENT_SELECT = {
    fields: [
      { fieldPath: 'fullName' },
      { fieldPath: 'nationalOrCommercialId' },
      { fieldPath: 'phone' },
      { fieldPath: 'address' },
      { fieldPath: 'opposingLawyerName' },
      { fieldPath: 'opposingLawyerPhone' },
    ],
  };
  const POA_SELECT = {
    fields: [{ fieldPath: 'clientNameSnapshot' }],
  };
  const CASE_SELECT = {
    fields: [{ fieldPath: 'clientNameSnapshot' }, { fieldPath: 'opponentNamesSnapshot' }],
  };

  const makeAssignedFilterQuery = (
    collectionId: string,
    select: { fields: Array<{ fieldPath: string }> }
  ): Record<string, unknown> => ({
    from: [{ collectionId }],
    select,
    where: {
      fieldFilter: {
        field: { fieldPath: 'assignedLawyerIds' },
        op: 'ARRAY_CONTAINS',
        value: { stringValue: uid },
      },
    },
  });

  const makeCreatedByFilterQuery = (
    collectionId: string,
    select: { fields: Array<{ fieldPath: string }> }
  ): Record<string, unknown> => ({
    from: [{ collectionId }],
    select,
    where: {
      fieldFilter: {
        field: { fieldPath: 'createdBy' },
        op: 'EQUAL',
        value: { stringValue: uid },
      },
    },
  });

  const clientQueries: Array<Record<string, unknown>> = canReadAllClients
    ? [{ from: [{ collectionId: 'clients' }], select: CLIENT_SELECT }]
    : isScopedClientReader
      ? [
          makeAssignedFilterQuery('clients', CLIENT_SELECT),
          makeCreatedByFilterQuery('clients', CLIENT_SELECT),
        ]
      : [];

  const opponentQueries: Array<Record<string, unknown>> = canReadAllOpponentsOrPoas
    ? [{ from: [{ collectionId: 'opponents' }], select: OPPONENT_SELECT }]
    : isScopedLegalReader
      ? [
          makeAssignedFilterQuery('opponents', OPPONENT_SELECT),
          makeCreatedByFilterQuery('opponents', OPPONENT_SELECT),
        ]
      : [];

  const poaQueries: Array<Record<string, unknown>> = canReadAllOpponentsOrPoas
    ? [{ from: [{ collectionId: 'power_of_attorneys' }], select: POA_SELECT }]
    : isScopedLegalReader
      ? [
          makeAssignedFilterQuery('power_of_attorneys', POA_SELECT),
          makeCreatedByFilterQuery('power_of_attorneys', POA_SELECT),
        ]
      : [];

  const caseFilters: Array<Record<string, unknown>> = [];
  if (!isOwner) {
    caseFilters.push({
      fieldFilter: {
        field: { fieldPath: 'confidentialityLevel' },
        op: 'IN',
        value: {
          arrayValue: {
            values: [{ stringValue: 'normal' }, { stringValue: 'restricted' }],
          },
        },
      },
    });
  }
  if (isScopedClientReader) {
    caseFilters.push({
      fieldFilter: {
        field: { fieldPath: 'assignedLawyerId' },
        op: 'EQUAL',
        value: { stringValue: uid },
      },
    });
  }

  const caseQuery: Record<string, unknown> = {
    from: [{ collectionId: 'cases' }],
    select: CASE_SELECT,
    ...(caseFilters.length === 1
      ? { where: caseFilters[0] }
      : caseFilters.length > 1
        ? {
            where: {
              compositeFilter: {
                op: 'AND',
                filters: caseFilters,
              },
            },
          }
        : {}),
  };

  // SEC-03: Execute all authorized paginated queries fail-closed; ANY query or page error aborts.
  const [clientDocLists, opponentDocLists, poaDocLists, caseDocs] = await Promise.all([
    Promise.all(
      clientQueries.map((q) =>
        runPaginatedFirestoreQueryWithToken(fbConfig, verifiedUser.idToken, q, options)
      )
    ),
    Promise.all(
      opponentQueries.map((q) =>
        runPaginatedFirestoreQueryWithToken(fbConfig, verifiedUser.idToken, q, options)
      )
    ),
    Promise.all(
      poaQueries.map((q) =>
        runPaginatedFirestoreQueryWithToken(fbConfig, verifiedUser.idToken, q, options)
      )
    ),
    runPaginatedFirestoreQueryWithToken(fbConfig, verifiedUser.idToken, caseQuery, options),
  ]);

  const clientDocs = mergeDeduplicatedFirestoreDocs(clientDocLists);
  const opponentDocs = mergeDeduplicatedFirestoreDocs(opponentDocLists);
  const poaDocs = mergeDeduplicatedFirestoreDocs(poaDocLists);

  const clients: KnownClientParty[] = [];
  const seenClientNames = new Set<string>();
  for (const d of clientDocs) {
    const f = d.fields;
    if (!f) continue;
    const fullName = f.fullName?.stringValue;
    const norm = normalizeSnapshotKey(fullName);
    if (norm) seenClientNames.add(norm);
    clients.push({
      fullName,
      representativeName: f.representativeName?.stringValue,
      nationalOrCommercialId: f.nationalOrCommercialId?.stringValue,
      phone: f.phone?.stringValue,
      secondaryPhone: f.secondaryPhone?.stringValue,
      email: f.email?.stringValue,
      address: f.address?.stringValue,
    });
  }

  const opponents: KnownOpponentParty[] = [];
  const seenOpponentNames = new Set<string>();
  for (const d of opponentDocs) {
    const f = d.fields;
    if (!f) continue;
    const fullName = f.fullName?.stringValue;
    const norm = normalizeSnapshotKey(fullName);
    if (norm) seenOpponentNames.add(norm);
    opponents.push({
      fullName,
      nationalOrCommercialId: f.nationalOrCommercialId?.stringValue,
      phone: f.phone?.stringValue,
      address: f.address?.stringValue,
      opposingLawyerName: f.opposingLawyerName?.stringValue,
      opposingLawyerPhone: f.opposingLawyerPhone?.stringValue,
    });
  }

  // Include client name snapshots from authorized POAs (covers POAs created by user
  // or assigned to user whose client name might differ or not yet be in `clients`).
  for (const d of poaDocs) {
    const f = d.fields;
    if (!f) continue;
    const poaClientSnap = f.clientNameSnapshot?.stringValue;
    const norm = normalizeSnapshotKey(poaClientSnap);
    if (poaClientSnap && norm.length >= 3 && !seenClientNames.has(norm)) {
      seenClientNames.add(norm);
      clients.push({ fullName: poaClientSnap });
    }
  }

  // Include client/opponent snapshots from authorized cases (deduplicated against
  // already-loaded clients/opponents/POAs).
  for (const d of caseDocs) {
    const f = d.fields;
    if (!f) continue;
    const clientSnap = f.clientNameSnapshot?.stringValue;
    const clientNorm = normalizeSnapshotKey(clientSnap);
    if (clientSnap && clientNorm.length >= 3 && !seenClientNames.has(clientNorm)) {
      seenClientNames.add(clientNorm);
      clients.push({ fullName: clientSnap });
    }
    const oppSnaps = f.opponentNamesSnapshot?.arrayValue?.values ?? [];
    for (const v of oppSnaps) {
      const oppSnap = v.stringValue;
      const oppNorm = normalizeSnapshotKey(oppSnap);
      if (oppSnap && oppNorm.length >= 3 && !seenOpponentNames.has(oppNorm)) {
        seenOpponentNames.add(oppNorm);
        opponents.push({ fullName: oppSnap });
      }
    }
  }

  return { clients, opponents };
}

async function defaultVerifyFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'مطلوب مصادقة صالحة للوصول إلى المساعد القانوني الذكي.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  const fbConfig = loadFirebaseConfig();
  if (!fbConfig?.apiKey || !fbConfig?.projectId) {
    res.status(500).json({ error: 'إعدادات Firebase غير مكتملة على الخادم.' });
    return;
  }

  const tokenHash = crypto.createHash('sha256').update(idToken).digest('hex');
  const cachedVerified = authSessionCache.get(tokenHash);
  if (cachedVerified) {
    req.verifiedUser = cachedVerified;
    next();
    return;
  }

  try {
    const verifyRes = await fetchWithRetryAndTimeout(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
      { timeoutMs: 12_000, maxRetries: 2 }
    );
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'رمز الجلسة غير صالح أو منتهي الصلاحية.' });
      return;
    }
    const payload = (await verifyRes.json()) as {
      users?: Array<{
        localId: string;
        email?: string;
        emailVerified?: boolean;
        providerUserInfo?: Array<{ providerId?: string }>;
      }>;
    };
    const user = payload.users?.[0];
    const normalizedEmail = (user?.email ?? '').trim().toLowerCase();

    if (normalizedEmail === 'admin@hamza-law.jo') {
      res.status(403).json({ error: 'تم إلغاء حساب التجربة نهائياً.' });
      return;
    }

    if (!user?.localId || !normalizedEmail || !user.emailVerified) {
      res.status(403).json({ error: 'الحساب غير موثّق البريد الإلكتروني.' });
      return;
    }

    // Fetch authoritative role & office AI privacy settings (settings cached 30s; fail-closed on transient errors)
    const cachedSettings = officeSettingsDocCache.get('primary');
    const [userRes, settingsRes] = await Promise.all([
      fetchFirestoreDocWithToken(fbConfig, idToken, `users/${encodeURIComponent(user.localId)}`),
      cachedSettings !== undefined
        ? Promise.resolve<FirestoreDocFetchResult>({ ok: true, notFound: cachedSettings === null, doc: cachedSettings })
        : fetchFirestoreDocWithToken(fbConfig, idToken, 'office_settings/primary'),
    ]);
    if (!userRes.ok) {
      res.status(503).json({ error: 'تعذّر التحقق من ملف صلاحيات المستخدم حالياً. يُرجى المحاولة لاحقاً.' });
      return;
    }
    if (!settingsRes.ok) {
      res.status(503).json({ error: 'تعذّر التحقق من إعدادات خصوصية المكتب حالياً. تم إيقاف الطلب حفاظاً على الأمان.' });
      return;
    }
    if (cachedSettings === undefined) {
      officeSettingsDocCache.set('primary', settingsRes.doc);
    }
    const userDoc = userRes.doc;
    const settingsDoc = settingsRes.doc;

    const isBootstrapped = normalizedEmail === BOOTSTRAP_OWNER_EMAIL;
    const role = isBootstrapped
      ? 'owner'
      : (userDoc?.fields?.role?.stringValue ?? 'none');
    const rawScope = userDoc?.fields?.scope?.stringValue;
    const scope: 'all_office' | 'assigned_only' = isBootstrapped
      ? 'all_office'
      : role === 'associate_lawyer'
        ? 'assigned_only'
        : rawScope === 'all_office'
          ? 'all_office'
          : 'assigned_only';
    const isActive = isBootstrapped
      ? true
      : Boolean(userDoc?.fields?.isActive?.booleanValue);
    const canUseAi =
      userDoc?.fields?.canUseAi?.booleanValue === undefined
        ? role !== 'accountant'
        : Boolean(userDoc.fields.canUseAi.booleanValue);
    const officeAiEnabled =
      settingsDoc?.fields?.aiEnabled?.booleanValue === undefined
        ? true
        : Boolean(settingsDoc.fields.aiEnabled.booleanValue);
    // SEC-03: Server-enforced fail-closed default (true) for aiRequirePiiRedaction
    const officeRequirePiiRedaction =
      settingsDoc?.fields?.aiRequirePiiRedaction?.booleanValue === undefined
        ? true
        : Boolean(settingsDoc.fields.aiRequirePiiRedaction.booleanValue);
    const officeAllowLegislationWebSearch =
      settingsDoc?.fields?.aiAllowLegislationWebSearch?.booleanValue === undefined
        ? true
        : Boolean(settingsDoc.fields.aiAllowLegislationWebSearch.booleanValue);

    if (!isActive || role === 'none') {
      res.status(403).json({ error: 'حسابك غير فعّال أو غير مُدرج ضمن فريق المكتب المصرّح له.' });
      return;
    }

    const verifiedObj: VerifiedUser = {
      uid: user.localId,
      email: normalizedEmail,
      emailVerified: Boolean(user.emailVerified),
      idToken,
      role,
      scope,
      isActive,
      canUseAi,
      officeAiEnabled,
      officeRequirePiiRedaction,
      officeAllowLegislationWebSearch,
    };
    authSessionCache.set(tokenHash, verifiedObj);
    req.verifiedUser = verifiedObj;
    next();
  } catch (err) {
    if (SENTRY_ENABLED) {
      Sentry.captureException(err, { tags: { area: 'auth_middleware' } });
    }
    res.status(500).json({ error: 'تعذّر التحقق من هوية المستخدم عبر الخادم.' });
  }
}

const LEGAL_SYSTEM_INSTRUCTION = `أنت المساعد القانوني الذكي المخصص لـ "مكتب المحامي حمزه الشرعة" في المملكة الأردنية الهاشمية (نظام مكتبي القانوني).
تعمل حصراً باللغة العربية الفصحى القانونية الدقيقة وتلتزم التزاماً مطلقاً بالضوابط الإلزامية التالية دون أي استثناء:

1. حظر الاختلاق (Zero Hallucination):
   - يُمنع منعاً باتاً اختلاق أو تخمين أي نص قانوني، أو رقم مادة، أو رقم قانون، أو قرار محكمة تمييز أردنية أو سابقة قضائية.
   - إذا لم يتوفر لديك نص موثق أو مصدر قابل للتحقق، صرّح بوضوح: "تنبيه: لم يتوفر نص قانوني موثق للتحقق من رقم المادة — يُرجى الرجوع للنص الرسمي في ديوان التشريع والرأي".

2. التمييز الإلزامي بين النص/الوقائع والاستنتاج:
   قسّم إجابتك دائماً بعناوين واضحة:
   - ## أولاً: الوقائع والنصوص والمصادر القابلة للتحقق
   - ## ثانياً: التحليل والاستنتاجات المقترحة للمراجعة
   - ## ثالثاً: تنبيهات ونقاط تحتاج تحققاً بشرياً من المحامي

3. صفة المسودة:
   - كل مذكرة أو لائحة أو ملخص تنتجه هو **مسودة أولية غير معتمدة قانونياً** ولا يجوز تقديمه بصفته وثيقة قانونية نهائية معتمدة.
   - لا تدّعِ تنفيذ أي تعديل أو حفظ تلقائي في قاعدة بيانات المكتب.

4. التوافق مع السياق الأردني:
   - استخدم المصطلحات القضائية الأردنية الصحيحة (محكمة الصلح، البداية، الاستئناف، التمييز، المحكمة الإدارية، دائرة التنفيذ، كاتب العدل، الدينار الأردني JOD، لائحة الدعوى، اللائحة الجوابية، البينات، المرافعة النهائية).`;

type AiTaskType =
  | 'summarize_pdf'
  | 'extract_info'
  | 'analyze_facts'
  | 'draft_memo'
  | 'summarize_judgment'
  | 'office_search'
  | 'jordan_legislation'
  | 'admin_report';

const TASK_INSTRUCTIONS: Record<AiTaskType, string> = {
  summarize_pdf: 'قم بتلخيص مستند الـ PDF المرفق تلخيصاً قانونياً دقيقاً يشمل: طبيعة المستند، الأطراف (كما وردت أو بالرموز المستعارة)، التواريخ الجوهرية، النقاط القانونية الأساسية، والالتزامات أو الطلبات.',
  extract_info: 'استخرج المعلومات المهيكلة من المستند أو النص المرفق بصيغة نقاط واضحة: رقم القضية/الوثيقة، المحكمة، الأطراف، التواريخ والمواعيد الحتمية، المبالغ بالدينار الأردني، والطلبات أو الالتزامات الرئيسية.',
  analyze_facts: 'حلّل الوقائع والطلبات المقدمة وحدّد: التكييف القانوني المقترح، عناصر الإثبات والبينات المطلوبة، الدفوع المحتملة للخصم، الثغرات التي تستوجب الاستيضاح من الموكل، والمخاطر الإجرائية.',
  draft_memo: 'أعدّ مسودة أولية لمذكرة أو لائحة قانونية وفق الأصول المتبعة أمام المحاكم الأردنية (الترويسة القضائية، الوقائع، الأسباب والدفوع، والطلبات) مع ترك فراغات واضحة [تُستكمل من المحامي] لأي بيان غير متوفر وعدم اختلاق أرقام مواد.',
  summarize_judgment: 'لخّص الحكم القضائي المرفق: منطوق الحكم، الأسباب الجوهرية للتسبيب، مدى قابلية الطعن وفق ما ورد في النص، والملاحظات الإجرائية للمراجعة بشأن مدد الطعن في القانون الأردني.',
  office_search: 'ابحث وأجب حصراً بناءً على مقتطفات ملفات ومستندات المكتب المصرح بها المرفقة في هذا الطلب. اذكر دائماً اسم المستند ورقم القضية المصدر لكل معلومة، ولا تضف معلومات من خارج الملفات المرفقة.',
  jordan_legislation: 'ساعد في البحث في التشريعات الأردنية السارية مع ذكر المصادر الرسمية القابلة للتحقق (مثل ديوان التشريع والرأي lob.gov.jo أو الجريدة الرسمية) والتمييز الصريح بين النص التشريعي الموثق والاستنتاج القانوني.',
  admin_report: 'أعدّ تقريراً إدارياً تنفيذياً واضحاً لإدارة مكتب المحامي حمزه الشرعة اعتماداً على المؤشرات والإحصائيات المرفقة فقط، متضمناً قراءة الأداء، المخاطر التشغيلية (الجلسات والمواعيد الحرجة)، وتوصيات تنظيمية عملية.',
};

export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

export interface GeminiGenerateResult {
  text?: string;
  candidates?: Array<{
    groundingMetadata?: {
      groundingChunks?: Array<{
        web?: { uri?: string; title?: string };
      }>;
    };
  }>;
}

export interface ApiAppDependencies {
  authMiddleware?: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void | Promise<void>;
  loadKnownParties?: (user: VerifiedUser) => Promise<ServerKnownParties>;
  generateContent?: (params: {
    model: string;
    parts: GeminiPart[];
    systemInstruction: string;
    useSearch: boolean;
  }) => Promise<GeminiGenerateResult>;
  logger?: (label: string, safeMeta: Record<string, string | number>) => void;
}

/**
 * SEC-03: Produces a strictly sanitized error descriptor so document content or PII
 * echoed in upstream exception messages can NEVER appear in server logs.
 */
function buildSafeErrorLogMeta(err: unknown): Record<string, string | number> {
  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const rawStatus = typeof errObj.status === 'number' ? errObj.status : typeof errObj.code === 'number' ? errObj.code : 500;
  const errName = err instanceof Error ? err.name.slice(0, 60) : 'UnknownError';
  return {
    name: errName,
    status: rawStatus,
  };
}

export function createApiApp(deps: ApiAppDependencies = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
    );
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.secure || req.header('x-forwarded-proto') === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  const defaultJsonParser = express.json({ limit: '1mb' });
  const aiJsonParser = express.json({ limit: '24mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/ai/assist') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  type CachedAiPayload = {
    text: string;
    sources: Array<{ title: string; uri: string }>;
    model: string;
  };
  const geminiCircuitBreaker = new UpstreamCircuitBreaker(5, 30_000);
  const aiResponseCache = new TtlCache<CachedAiPayload>(250, 30 * 60 * 1000);
  const inFlightAiRequests = new Map<string, Promise<CachedAiPayload>>();

  const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[^\s]+$/i;
  const AI_RATE_WINDOW_MS = 10 * 60 * 1000;
  const AI_RATE_MAX_REQUESTS = 20;
  const userAiRequestTimestamps = new Map<string, number[]>();

  const authMiddleware = deps.authMiddleware ?? defaultVerifyFirebaseAuth;

  app.get('/api/health', async (req: AuthenticatedRequest, res: Response) => {
    const fbCfg = loadFirebaseConfig();
    const cbState = geminiCircuitBreaker.state;
    const isHealthy = Boolean(fbCfg?.projectId) && cbState !== 'open';
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    const basePayload = {
      ok: true,
      status: isHealthy ? 'healthy' : 'degraded',
      service: 'maktabi-alqanuni-api',
      timestamp: new Date().toISOString(),
    };

    // Only expose detailed internal operational metrics to authenticated owner / senior_lawyer callers
    if (!req.headers.authorization || !req.headers.authorization.startsWith('Bearer ')) {
      res.status(200).json(basePayload);
      return;
    }

    let authed = false;
    await new Promise<void>((resolve) => {
      const dummyRes = {
        status: () => ({ json: () => resolve() }),
        json: () => resolve(),
      } as unknown as Response;
      void Promise.resolve(
        authMiddleware(req, dummyRes, () => {
          authed = true;
          resolve();
        })
      ).catch(() => resolve());
    });

    const role = req.verifiedUser?.role;
    if (!authed || (role !== 'owner' && role !== 'senior_lawyer')) {
      res.status(200).json(basePayload);
      return;
    }

    const mem = process.memoryUsage();
    res.status(200).json({
      ...basePayload,
      uptimeSeconds: Math.floor((Date.now() - SERVER_START_MS) / 1000),
      memoryMb: {
        rss: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        heapUsed: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
        heapTotal: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
      },
      checks: {
        firebaseConfigLoaded: Boolean(fbCfg?.projectId),
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        sentryEnabled: SENTRY_ENABLED,
        geminiCircuitBreaker: cbState,
      },
      caches: {
        aiResponse: aiResponseCache.stats(),
        authSession: authSessionCache.stats(),
        knownParties: knownPartiesCache.stats(),
      },
      rateLimiterActiveUsers: userAiRequestTimestamps.size,
    });
  });

  function checkAiRateLimit(uid: string): boolean {
    const now = Date.now();
    if (userAiRequestTimestamps.size > 100) {
      for (const [key, timestamps] of userAiRequestTimestamps.entries()) {
        const active = timestamps.filter((ts) => now - ts < AI_RATE_WINDOW_MS);
        if (active.length === 0) {
          userAiRequestTimestamps.delete(key);
        } else {
          userAiRequestTimestamps.set(key, active);
        }
      }
    }
    const recent = (userAiRequestTimestamps.get(uid) ?? []).filter((ts) => now - ts < AI_RATE_WINDOW_MS);
    if (recent.length >= AI_RATE_MAX_REQUESTS) {
      userAiRequestTimestamps.set(uid, recent);
      return false;
    }
    recent.push(now);
    userAiRequestTimestamps.set(uid, recent);
    return true;
  }

  function isQuotaOrRateLimitError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return (
      msg.includes('429') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.toLowerCase().includes('quota') ||
      msg.toLowerCase().includes('rate limit')
    );
  }

  const safeLogger =
    deps.logger ??
    ((label: string, meta: Record<string, string | number>) => {
      console.error(label, JSON.stringify(meta));
    });

  const loadKnownParties =
    deps.loadKnownParties ??
    (async (verifiedUser: VerifiedUser): Promise<ServerKnownParties> => {
      const cacheKey = `${verifiedUser.uid}:${verifiedUser.role}:${verifiedUser.scope}`;
      const cached = knownPartiesCache.get(cacheKey);
      if (cached) return cached;
      const fbConfig = loadFirebaseConfig();
      if (!fbConfig) {
        throw new PartyLookupError(503);
      }
      const parties = await fetchAuthorizedPartiesFromFirestore(fbConfig, verifiedUser);
      knownPartiesCache.set(cacheKey, parties);
      return parties;
    });

  const GEMINI_TIMEOUT_MS = 45_000;

  const runGeminiGeneration =
    deps.generateContent ??
    (async ({
      model,
      parts,
      systemInstruction,
      useSearch,
    }: {
      model: string;
      parts: GeminiPart[];
      systemInstruction: string;
      useSearch: boolean;
    }): Promise<GeminiGenerateResult> => {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        const missingErr = new Error('MISSING_GEMINI_API_KEY') as Error & { status?: number };
        missingErr.status = 503;
        throw missingErr;
      }
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const isLite = model === 'gemini-3.5-flash-lite';
      const resp = await withPromiseTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction,
            ...(isLite
              ? {}
              : {
                  thinkingConfig: {
                    thinkingLevel: ThinkingLevel.LOW,
                  },
                }),
            ...(useSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
        }),
        GEMINI_TIMEOUT_MS,
        'GEMINI_API'
      );
      return resp as unknown as GeminiGenerateResult;
    });

  app.post('/api/ai/assist', aiJsonParser, authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const {
        taskType,
        prompt,
        contextText,
        pdfBase64,
        pdfMimeType,
        attachments,
        explicitConsentConfirmed,
        piiRedacted: clientClaimedPiiRedacted,
        allowWebSearch,
      } = req.body as {
        taskType?: AiTaskType;
        prompt?: string;
        contextText?: string;
        pdfBase64?: string;
        pdfMimeType?: string;
        attachments?: RawAttachmentInput[];
        explicitConsentConfirmed?: boolean;
        piiRedacted?: boolean;
        allowWebSearch?: boolean;
      };

      const verifiedUser = req.verifiedUser;
      if (!verifiedUser) {
        res.status(401).json({ error: 'مطلوب مصادقة صالحة.' });
        return;
      }

      if (!verifiedUser.officeAiEnabled) {
        res.status(403).json({ error: 'تم تعطيل المساعد القانوني الذكي من إعدادات المكتب.' });
        return;
      }

      if (!verifiedUser.canUseAi || verifiedUser.role === 'accountant') {
        res.status(403).json({ error: 'صلاحيتك الحالية لا تخوّلك لاستخدام المساعد القانوني الذكي.' });
        return;
      }

      if (!checkAiRateLimit(verifiedUser.uid)) {
        res.status(429).json({
          error: 'تم تجاوز الحد المؤقت لطلبات المساعد الذكي (20 طلباً كل 10 دقائق). يُرجى الانتظار قليلاً ثم المحاولة مجدداً.',
        });
        return;
      }

      if (explicitConsentConfirmed !== true) {
        res.status(400).json({
          error: 'يتطلب الأمر موافقة صريحة ومسبقة من المستخدم قبل إرسال أي بيانات إلى خدمة الذكاء الاصطناعي.',
        });
        return;
      }

      if (typeof taskType !== 'string' || !(taskType in TASK_INSTRUCTIONS)) {
        res.status(400).json({ error: 'نوع المهمة المطلوبة غير مدعوم.' });
        return;
      }

      if (verifiedUser.role === 'secretary' && taskType !== 'admin_report') {
        res.status(403).json({ error: 'صلاحية السكرتير في المساعد الذكي محصورة بالتقارير الإدارية فقط.' });
        return;
      }

      if (prompt !== undefined && typeof prompt !== 'string') {
        res.status(400).json({ error: 'تنسيق نص الطلب غير صالح.' });
        return;
      }
      if (contextText !== undefined && typeof contextText !== 'string') {
        res.status(400).json({ error: 'تنسيق السياق المرفق غير صالح.' });
        return;
      }

      const rawPrompt = (prompt ?? '').trim().slice(0, 15000);
      const rawContext = (contextText ?? '').trim().slice(0, 45000);

      // Collect raw attachments (multi-attachment array + legacy single pdfBase64)
      const rawAttachments: RawAttachmentInput[] = [];
      if (attachments !== undefined) {
        if (!Array.isArray(attachments)) {
          res.status(400).json({ error: 'تنسيق قائمة المرفقات غير صالح.' });
          return;
        }
        rawAttachments.push(...attachments);
      } else if (pdfBase64 !== undefined) {
        rawAttachments.push({
          name: 'document.pdf',
          mimeType: pdfMimeType ?? 'application/pdf',
          dataBase64: pdfBase64,
        });
      }

      if (!rawPrompt && !rawContext && rawAttachments.length === 0) {
        res.status(400).json({ error: 'يُرجى إدخال نص طلب أو إرفاق مستند للتحليل.' });
        return;
      }

      // SEC-03: Never trust client `piiRedacted`. Enforce office policy server-side.
      const enforceServerRedaction =
        verifiedUser.officeRequirePiiRedaction || clientClaimedPiiRedacted === true;

      // SEC-03: Fail-closed if fetching authorized client/opponent records fails.
      // NEVER continue with an empty fallback list and NEVER send anything to Gemini.
      let knownParties: ServerKnownParties = { clients: [], opponents: [] };
      if (enforceServerRedaction) {
        try {
          knownParties = await loadKnownParties(verifiedUser);
        } catch (lookupErr: unknown) {
          safeLogger('AI PII Party Lookup Failed', buildSafeErrorLogMeta(lookupErr));
          res.status(503).json({
            error:
              'تعذّر التحقق من بيانات الخصوصية المطلوبة لمعالجة الطلب حالياً. تم إيقاف الإرسال حفاظاً على سرية البيانات، يُرجى المحاولة مجدداً بعد قليل.',
            reasonCode: 'PII_LOOKUP_UNAVAILABLE',
          });
          return;
        }
      }

      // SEC-03: Inspect attachments (validates MIME + magic bytes, redacts text/plain,
      // blocks binary PDF/images whenever redaction is enforced/requested).
      const attachmentGuard = inspectAndSanitizeAttachments(rawAttachments, {
        enforceRedaction: enforceServerRedaction,
        knownParties,
      });

      if (!attachmentGuard.ok) {
        res.status(attachmentGuard.status).json({
          error: attachmentGuard.error,
          reasonCode: attachmentGuard.reasonCode,
        });
        return;
      }

      let finalPrompt = rawPrompt;
      let finalContext = rawContext;
      let totalServerRedactions = attachmentGuard.totalAttachmentRedactions;
      let serverVerifiedPiiRedacted = false;

      if (enforceServerRedaction) {
        const promptRedaction = redactPiiServerSide(rawPrompt, knownParties);
        const contextRedaction = redactPiiServerSide(rawContext, knownParties);
        finalPrompt = promptRedaction.redactedText;
        finalContext = contextRedaction.redactedText;
        totalServerRedactions += promptRedaction.redactionCount + contextRedaction.redactionCount;

        // Post-redaction safety gate: Regex alone cannot guarantee removing all arbitrary names.
        // If residual PII or uncertain personal-name indicators remain in prompt, context, OR any
        // attachment filename, reject before Gemini.
        const promptSafety = assessRedactionSafety(finalPrompt, knownParties);
        const contextSafety = assessRedactionSafety(finalContext, knownParties);
        const unsafeAttachmentName = attachmentGuard.attachments.some(
          (att) => !assessAttachmentFilenameSafety(att.safeName, knownParties).safe
        );
        if (!promptSafety.safe || !contextSafety.safe || unsafeAttachmentName) {
          res.status(422).json({
            error:
              'تعذّر التحقق بدرجة موثوقة من خلوّ النص أو أسماء المرفقات من جميع الأسماء أو البيانات الشخصية. يُرجى مراجعة النص وأسماء الملفات يدوياً واستبدال أي أسماء أو بيانات شخصية برموز مستعارة مثل [موكل-1] أو [خصم-1] ثم إعادة المحاولة.',
            reasonCode: 'PII_VERIFICATION_UNCERTAIN',
          });
          return;
        }

        // Only claim `piiRedacted: true` when EVERY part (text + attachments) passed safety verification
        serverVerifiedPiiRedacted = attachmentGuard.allAttachmentsRedactedAndVerified;
      } else {
        // Policy explicitly disabled by office owner AND client did not request redaction.
        // Never falsely claim data was redacted.
        serverVerifiedPiiRedacted = false;
      }

      if (!deps.generateContent && !process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'مفتاح خدمة Gemini غير مهيأ على الخادم. يُرجى التحقق من إعدادات البيئة.',
        });
        return;
      }

      const taskDirective = TASK_INSTRUCTIONS[taskType];
      const attachmentNamesLine =
        attachmentGuard.attachments.length > 0
          ? `المرفقات المرسلة مع هذا الطلب (${attachmentGuard.attachments.length}): ${attachmentGuard.attachments
              .map((a, idx) => `(${idx + 1}) ${a.safeName}`)
              .join(' ، ')}`
          : '';

      const combinedPrompt = [
        `المهمة المطلوبة: ${taskDirective}`,
        attachmentNamesLine,
        serverVerifiedPiiRedacted
          ? 'ملاحظة: تم التحقق وإخفاء الهويات والأرقام والبيانات الشخصية على الخادم قبل الإرسال التزاماً بالخصوصية؛ احتفظ بالرموز المستعارة كما هي.'
          : '',
        finalPrompt ? `طلب المحامي:\n${finalPrompt}` : '',
        finalContext ? `السياق والمقتطفات المصرح بها:\n${finalContext}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const parts: GeminiPart[] = [];
      for (const att of attachmentGuard.attachments) {
        if (att.kind === 'text') {
          parts.push({ text: `--- محتوى الملف المرفق (${att.safeName}) ---\n${att.text}` });
        } else {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          });
        }
      }
      parts.push({ text: combinedPrompt });

      const useSearchGrounding =
        taskType === 'jordan_legislation' &&
        Boolean(allowWebSearch) &&
        verifiedUser.officeAllowLegislationWebSearch !== false;

      // AI Response Cache (strictly AFTER Auth, RBAC, consent, rate limit, and server-side PII checks)
      // General redacted questions with no case context/attachments can safely share cache;
      // case-specific or attachment queries are strictly scoped to verifiedUser.uid.
      const isPureGeneralQuestion =
        serverVerifiedPiiRedacted && rawContext.length === 0 && attachmentGuard.attachments.length === 0;
      const cacheScope = isPureGeneralQuestion ? 'general_shared' : verifiedUser.uid;
      const attachmentHash =
        attachmentGuard.attachments.length > 0
          ? crypto
              .createHash('sha256')
              .update(
                attachmentGuard.attachments
                  .map((a) => `${a.safeName}:${a.kind === 'text' ? a.text : a.dataBase64}`)
                  .join('|')
              )
              .digest('hex')
          : 'none';
      const aiCacheKey = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            cacheScope,
            role: verifiedUser.role,
            taskType,
            useSearchGrounding,
            serverVerifiedPiiRedacted,
            combinedPrompt,
            attachmentHash,
          })
        )
        .digest('hex');

      const cachedAi = aiResponseCache.get(aiCacheKey);
      if (cachedAi) {
        res.json({
          text: cachedAi.text,
          sources: cachedAi.sources,
          model: cachedAi.model,
          cached: true,
          isUnverifiedDraft: true,
          piiRedacted: serverVerifiedPiiRedacted,
          serverRedactionCount: totalServerRedactions,
        });
        return;
      }

      // Deduplicate concurrent identical cold requests (prevents Cache Stampede / Thundering Herd)
      const existingInFlight = inFlightAiRequests.get(aiCacheKey);
      if (existingInFlight) {
        const sharedResult = await existingInFlight;
        res.json({
          text: sharedResult.text,
          sources: sharedResult.sources,
          model: sharedResult.model,
          cached: true,
          isUnverifiedDraft: true,
          piiRedacted: serverVerifiedPiiRedacted,
          serverRedactionCount: totalServerRedactions,
        });
        return;
      }

      if (!geminiCircuitBreaker.canExecute()) {
        res.status(503).json({
          error:
            'خدمة الذكاء الاصطناعي متوقفة مؤقتاً بسبب ضغط أو عطل خارجي؛ بقية أقسام مكتبك تعمل بشكل طبيعي تماماً. يُرجى إعادة المحاولة بعد 30 ثانية.',
          reasonCode: 'AI_CIRCUIT_OPEN',
        });
        return;
      }

      const executeAiRequest = async (): Promise<CachedAiPayload> => {
        // Default to the lightest, fastest model (gemini-3.5-flash-lite) to maximize free-tier quota
        // and speed; only use gemini-4-hydrogen first when live Google Search Grounding is requested.
        const primaryModel = useSearchGrounding ? 'gemini-4-hydrogen' : 'gemini-3.5-flash-lite';
        const fallbackModel = useSearchGrounding ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';

        let response: GeminiGenerateResult;
        let usedModel = primaryModel;
        let fallbackNote = '';

        try {
          response = await runGeminiGeneration({
            model: primaryModel,
            parts,
            systemInstruction: LEGAL_SYSTEM_INSTRUCTION,
            useSearch: useSearchGrounding,
          });
          geminiCircuitBreaker.recordSuccess();
        } catch (primaryErr) {
          if (!isQuotaOrRateLimitError(primaryErr)) {
            geminiCircuitBreaker.recordFailure();
            throw primaryErr;
          }
          await new Promise((r) => setTimeout(r, 1500));
          try {
            usedModel = fallbackModel;
            response = await runGeminiGeneration({
              model: fallbackModel,
              parts,
              systemInstruction: LEGAL_SYSTEM_INSTRUCTION,
              useSearch: false,
            });
            geminiCircuitBreaker.recordSuccess();
            if (useSearchGrounding) {
              fallbackNote =
                '\n\n---\nتنبيه تقني: تم استنفاد حصة البحث الشبكي المباشر المجانية (Google Search Grounding) مؤقتاً، لذا تم توليد هذه المسودة عبر النموذج الخفيف دون بحث حيّ. يُرجى التحقق المباشر من أرقام المواد في ديوان التشريع والرأي (lob.gov.jo).';
            }
          } catch (fallbackErr) {
            if (!isQuotaOrRateLimitError(fallbackErr)) {
              geminiCircuitBreaker.recordFailure();
            }
            throw fallbackErr;
          }
        }

        const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const webSources = groundingChunks
          .map((chunk) => chunk.web)
          .filter(
            (w): w is { uri: string; title?: string } =>
              Boolean(w?.uri && SAFE_HTTP_URL_PATTERN.test(w.uri.trim()))
          )
          .map((w) => ({
            title: (w.title || 'مصدر قانوني رسمي').slice(0, 200),
            uri: w.uri.trim(),
          }));

        const finalResponseText = `${response.text ?? 'لم يتم توليد مخرجات نصية.'}${fallbackNote}`;
        const resultPayload: CachedAiPayload = {
          text: finalResponseText,
          sources: webSources,
          model: usedModel,
        };
        aiResponseCache.set(aiCacheKey, resultPayload);
        return resultPayload;
      };

      const inFlightPromise = executeAiRequest();
      inFlightAiRequests.set(aiCacheKey, inFlightPromise);
      let finalPayload: CachedAiPayload;
      try {
        finalPayload = await inFlightPromise;
      } finally {
        if (inFlightAiRequests.get(aiCacheKey) === inFlightPromise) {
          inFlightAiRequests.delete(aiCacheKey);
        }
      }

      res.json({
        text: finalPayload.text,
        sources: finalPayload.sources,
        model: finalPayload.model,
        cached: false,
        isUnverifiedDraft: true,
        piiRedacted: serverVerifiedPiiRedacted,
        serverRedactionCount: totalServerRedactions,
      });
    } catch (error: unknown) {
      // SEC-03: Never log prompt content, document bytes, or PII from error messages
      const safeMeta = buildSafeErrorLogMeta(error);
      safeLogger('AI Proxy Error', safeMeta);
      if (SENTRY_ENABLED) {
        Sentry.captureMessage(`AI Proxy Error (${safeMeta.name}:${safeMeta.status})`, 'error');
      }
      if (isQuotaOrRateLimitError(error)) {
        res.status(429).json({
          error:
            'تم الوصول مؤقتاً إلى حد الاستخدام (Rate Limit 429) في خدمة Gemini API. يُرجى الانتظار دقيقة ثم المحاولة مجدداً، أو مراجعة خطة مفتاح API في Settings > Secrets.',
        });
        return;
      }
      const errStatus = (error as { status?: number })?.status;
      if (errStatus === 504) {
        res.status(504).json({
          error: 'انتهت مهلة انتظار استجابة خدمة الذكاء الاصطناعي. يُرجى المحاولة مجدداً بعد لحظات.',
        });
        return;
      }
      res.status(500).json({
        error: 'تعذّر إتمام الطلب عبر المساعد الذكي حالياً. يُرجى المحاولة مجدداً بعد قليل.',
      });
    }
  });

  // Authoritative server clock endpoint (Asia/Amman) — read-only, no secrets, Zero-Blaze
  app.get('/api/server-time', (_req: Request, res: Response) => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Amman',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      serverIso: now.toISOString(),
      serverEpochMs: now.getTime(),
      ammanDate: `${y}-${m}-${d}`,
      timezone: 'Asia/Amman',
    });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');
    // Long-term immutable caching for content-hashed static bundles (CDN / browser ready)
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: '1h',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'نقطة النهاية المطلوبة غير موجودة.' });
        return;
      }
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Application bundle is not built yet.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath, (err) => {
        if (err) next(err);
      });
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Maktabi Al-Qanuni server running on http://0.0.0.0:${PORT}`);
  });

  httpServer.on('error', (err) => {
    console.error('Server listen error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

function resolveRealPathSafe(targetPath: string): string {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  resolveRealPathSafe(process.argv[1]) === resolveRealPathSafe(__filename);

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
