import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import type { UserProfile } from '../src/types/legal';
import {
  BackupSecurityError,
  RESTORABLE_BACKUP_COLLECTIONS,
  assertOwnerBackupAuthority,
  sanitizeBackupErrorMessage,
  type CreateBackupSourceData,
} from '../src/lib/backupEngine';
import {
  DEFAULT_DAILY_RETENTION,
  runAutomatedBackupJob,
  type AutomatedBackupResult,
  type BackupStatusFile,
} from '../src/lib/backupRotation';

dotenv.config();

export const DEFAULT_MAX_PAGES = 500;

interface FirebaseAppletConfig {
  projectId: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

interface FirestoreRestValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  bytesValue?: string;
  referenceValue?: string;
  geoPointValue?: { latitude: number; longitude: number };
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestDocument {
  name: string;
  fields?: Record<string, FirestoreRestValue>;
  createTime?: string;
  updateTime?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    throw new BackupSecurityError(
      'MISSING_FIREBASE_CONFIG',
      'ملف firebase-applet-config.json غير موجود في جذر المشروع.'
    );
  }
  const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
  if (!parsed.projectId) {
    throw new BackupSecurityError('INVALID_FIREBASE_CONFIG', 'معرّف مشروع Firebase مفقود في الإعدادات.');
  }
  return parsed;
}

function getFirestoreBaseUrl(params: {
  projectId: string;
  databaseId: string;
  emulatorHost?: string;
}): string {
  const host = params.emulatorHost?.trim();
  const origin = host
    ? host.startsWith('http://') || host.startsWith('https://')
      ? host.replace(/\/+$/, '')
      : `http://${host.replace(/\/+$/, '')}`
    : 'https://firestore.googleapis.com';
  return `${origin}/v1/projects/${encodeURIComponent(params.projectId)}/databases/${encodeURIComponent(params.databaseId)}/documents`;
}

export function decodeFirestoreRestValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('referenceValue' in val) return String(val.referenceValue);
  if ('timestampValue' in val && typeof val.timestampValue === 'string') {
    const ms = Date.parse(val.timestampValue);
    if (!Number.isNaN(ms)) {
      const seconds = Math.floor(ms / 1000);
      const fracMatch = /\.(\d+)Z$/.exec(val.timestampValue);
      const nanos = fracMatch
        ? Number(fracMatch[1].slice(0, 9).padEnd(9, '0'))
        : (ms % 1000) * 1_000_000;
      return {
        __backupType: 'timestamp',
        seconds,
        nanoseconds: nanos,
      };
    }
    return val.timestampValue;
  }
  if ('arrayValue' in val) {
    const items = val.arrayValue?.values ?? [];
    return items.map((item) => decodeFirestoreRestValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields ?? {})) {
      out[k] = decodeFirestoreRestValue(v);
    }
    return out;
  }
  if ('geoPointValue' in val) return val.geoPointValue;
  return undefined;
}

export function decodeFirestoreRestDocument(doc: FirestoreRestDocument): Record<string, unknown> {
  const segments = doc.name.split('/');
  const id = segments[segments.length - 1];
  const out: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    const decoded = decodeFirestoreRestValue(v);
    if (decoded !== undefined) {
      out[k] = decoded;
    }
  }
  return out;
}

function encodeFirestoreRestValue(value: unknown): FirestoreRestValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((v) => encodeFirestoreRestValue(v)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeFirestoreRestValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

/**
 * Safely decodes the JWT payload without ever echoing the token string into errors.
 */
export function decodeJwtPayload(token: string): Record<string, unknown> {
  if (typeof token !== 'string' || !token.trim()) {
    throw new BackupSecurityError('INVALID_ID_TOKEN', 'رمز المصادقة (ID Token) غير صالح.');
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1] || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
    throw new BackupSecurityError('INVALID_ID_TOKEN', 'رمز المصادقة (ID Token) غير صالح أو تالف.');
  }
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const decodedStr = Buffer.from(padded, 'base64').toString('utf-8');
    const parsed: unknown = JSON.parse(decodedStr);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BackupSecurityError('INVALID_ID_TOKEN', 'محتوى رمز المصادقة (ID Token) غير صالح.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof BackupSecurityError) throw err;
    throw new BackupSecurityError('INVALID_ID_TOKEN', 'تعذّر قراءة بيانات رمز المصادقة (ID Token).');
  }
}

async function exchangeRefreshTokenForIdToken(
  refreshToken: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const resp = await fetchImpl(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }).toString(),
    }
  );
  if (!resp.ok) {
    throw new BackupSecurityError(
      'TOKEN_EXCHANGE_FAILED',
      `تعذّر تجديد رمز مصادقة المالك من Firebase Auth (HTTP ${resp.status}).`
    );
  }
  const json = (await resp.json()) as { id_token?: string };
  if (!json.id_token) {
    throw new BackupSecurityError('TOKEN_EXCHANGE_EMPTY', 'لم تُرجع خدمة المصادقة رمز ID Token صالحاً.');
  }
  return json.id_token;
}

async function fetchDocumentViaRest(params: {
  baseUrl: string;
  docPath: string;
  idToken: string;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown> | null> {
  const fetchFn = params.fetchImpl ?? fetch;
  const url = `${params.baseUrl}/${params.docPath}`;
  const resp = await fetchFn(url, {
    headers: { Authorization: `Bearer ${params.idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new BackupSecurityError(
      'FIRESTORE_READ_DENIED',
      `رفض Firestore قراءة المستند (${params.docPath}) — HTTP ${resp.status}. تأكد من صلاحيات المالك في firestore.rules.`
    );
  }
  const doc = (await resp.json()) as FirestoreRestDocument;
  return decodeFirestoreRestDocument(doc);
}

/**
 * Paginates a Firestore collection via REST `:runQuery` with strict guards against
 * duplicate cursors (`lastDocName` / `nextPageToken`) and unbounded page loops (`maxPages`).
 */
export async function paginateCollectionViaRest(params: {
  baseUrl: string;
  collectionId: string;
  idToken: string;
  pageSize?: number;
  maxPages?: number;
  fetchImpl?: typeof fetch;
}): Promise<Array<Record<string, unknown>>> {
  const fetchFn = params.fetchImpl ?? fetch;
  const pageSize = params.pageSize ?? 500;
  const maxPages =
    typeof params.maxPages === 'number' && Number.isInteger(params.maxPages) && params.maxPages >= 1
      ? params.maxPages
      : DEFAULT_MAX_PAGES;

  const results: Array<Record<string, unknown>> = [];
  const seenCursors = new Set<string>();
  let lastDocName: string | null = null;
  let pagesFetched = 0;

  while (true) {
    if (pagesFetched >= maxPages) {
      throw new BackupSecurityError(
        'PAGINATION_MAX_PAGES_EXCEEDED',
        `تجاوز ترقيم الصفحات للمجموعة (${params.collectionId}) الحد الأقصى المسموح (${maxPages} صفحة) — تم إيقاف العملية لمنع حلقة غير منتهية.`
      );
    }
    pagesFetched += 1;

    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId: params.collectionId }],
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: pageSize,
    };
    if (lastDocName) {
      structuredQuery.startAt = {
        values: [{ referenceValue: lastDocName }],
        before: false,
      };
    }

    const resp = await fetchFn(`${params.baseUrl}:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ structuredQuery }),
    });

    if (!resp.ok) {
      throw new BackupSecurityError(
        'FIRESTORE_QUERY_FAILED',
        `فشل قراءة المجموعة (${params.collectionId}) عبر Firestore REST (HTTP ${resp.status}).`
      );
    }

    const rawBody = (await resp.json()) as
      | Array<{ document?: FirestoreRestDocument; nextPageToken?: string }>
      | { documents?: FirestoreRestDocument[]; nextPageToken?: string };

    let docs: FirestoreRestDocument[] = [];
    let explicitPageToken: string | undefined;

    if (Array.isArray(rawBody)) {
      docs = rawBody.map((r) => r.document).filter((d): d is FirestoreRestDocument => Boolean(d));
      explicitPageToken = rawBody.find((r) => typeof r.nextPageToken === 'string')?.nextPageToken;
    } else if (rawBody && typeof rawBody === 'object') {
      docs = Array.isArray(rawBody.documents) ? rawBody.documents : [];
      explicitPageToken = typeof rawBody.nextPageToken === 'string' ? rawBody.nextPageToken : undefined;
    }

    for (const doc of docs) {
      results.push(decodeFirestoreRestDocument(doc));
    }

    if (explicitPageToken) {
      const tokenKey = `token:${explicitPageToken}`;
      if (seenCursors.has(tokenKey)) {
        throw new BackupSecurityError(
          'PAGINATION_DUPLICATE_CURSOR',
          `تم اكتشاف مؤشّر صفحة مكرر (nextPageToken) أثناء قراءة المجموعة (${params.collectionId}) — تم إيقاف الترقيم لمنع التكرار اللانهائي.`
        );
      }
      seenCursors.add(tokenKey);
      lastDocName = docs.length > 0 ? docs[docs.length - 1].name : explicitPageToken;
      continue;
    }

    if (docs.length < pageSize) {
      break;
    }

    const nextDocName = docs[docs.length - 1]?.name;
    if (!nextDocName) {
      throw new BackupSecurityError(
        'PAGINATION_DUPLICATE_CURSOR',
        `تعذّر تحديد مؤشّر المستند التالي أثناء قراءة المجموعة (${params.collectionId}).`
      );
    }
    const cursorKey = `doc:${nextDocName}`;
    if (seenCursors.has(cursorKey)) {
      throw new BackupSecurityError(
        'PAGINATION_DUPLICATE_CURSOR',
        `تم اكتشاف مؤشّر ترقيم مكرر أثناء قراءة المجموعة (${params.collectionId}) — تم إيقاف العملية لمنع الحلقة اللانهائية.`
      );
    }
    seenCursors.add(cursorKey);
    lastDocName = nextDocName;
  }

  return results;
}

/**
 * Verifies the active Owner profile by reading ONLY `users/{uid}` under live Firestore rules.
 * Called BEFORE acquiring the local disk lock so zero collection reads happen if the lock is busy.
 */
export async function verifyOwnerProfileViaRest(params: {
  projectId: string;
  databaseId: string;
  idToken: string;
  emulatorHost?: string;
  fetchImpl?: typeof fetch;
}): Promise<UserProfile> {
  const baseUrl = getFirestoreBaseUrl(params);
  const claims = decodeJwtPayload(params.idToken);
  const uid = String(claims.user_id || claims.sub || '').trim();
  const email = String(claims.email || '').trim();

  if (!uid) {
    throw new BackupSecurityError('INVALID_TOKEN_UID', 'تعذّر تحديد معرّف المستخدم من رمز المصادقة.');
  }

  const userDoc = await fetchDocumentViaRest({
    baseUrl,
    docPath: `users/${encodeURIComponent(uid)}`,
    idToken: params.idToken,
    fetchImpl: params.fetchImpl,
  });

  if (!userDoc) {
    throw new BackupSecurityError(
      'OWNER_PROFILE_NOT_FOUND',
      'لم يتم العثور على ملف المستخدم في Firestore أو تم رفض الوصول.'
    );
  }

  const actor: UserProfile = {
    uid,
    email: String(userDoc.email || email),
    fullName: String(userDoc.fullName || 'المالك'),
    role: userDoc.role as UserProfile['role'],
    scope: (userDoc.scope as UserProfile['scope']) || 'all_office',
    isActive: Boolean(userDoc.isActive),
  };

  assertOwnerBackupAuthority(actor, 'backup');
  return actor;
}

/**
 * Exports all authorized Firestore collections through live `firestore.rules`.
 * Should be invoked ONLY inside the locked automated backup job.
 */
export async function exportAuthorizedCollectionsViaRest(params: {
  projectId: string;
  databaseId: string;
  idToken: string;
  emulatorHost?: string;
  fetchImpl?: typeof fetch;
  maxPages?: number;
}): Promise<CreateBackupSourceData> {
  const baseUrl = getFirestoreBaseUrl(params);

  const [settingsDoc, users, invites, ...collectionLists] = await Promise.all([
    fetchDocumentViaRest({
      baseUrl,
      docPath: 'office_settings/primary',
      idToken: params.idToken,
      fetchImpl: params.fetchImpl,
    }),
    paginateCollectionViaRest({
      baseUrl,
      collectionId: 'users',
      idToken: params.idToken,
      fetchImpl: params.fetchImpl,
      maxPages: params.maxPages,
    }),
    paginateCollectionViaRest({
      baseUrl,
      collectionId: 'user_invites',
      idToken: params.idToken,
      fetchImpl: params.fetchImpl,
      maxPages: params.maxPages,
    }),
    ...RESTORABLE_BACKUP_COLLECTIONS.map((colId) =>
      paginateCollectionViaRest({
        baseUrl,
        collectionId: colId,
        idToken: params.idToken,
        fetchImpl: params.fetchImpl,
        maxPages: params.maxPages,
      })
    ),
  ]);

  const byCol = new Map<string, Array<Record<string, unknown>>>();
  RESTORABLE_BACKUP_COLLECTIONS.forEach((colId, idx) => {
    byCol.set(colId, collectionLists[idx]);
  });

  return {
    settings: settingsDoc,
    users,
    invites,
    clients: byCol.get('clients') ?? [],
    opponents: byCol.get('opponents') ?? [],
    cases: byCol.get('cases') ?? [],
    hearings: byCol.get('hearings') ?? [],
    procedures: byCol.get('procedures') ?? [],
    documents: byCol.get('documents') ?? [],
    judgments: byCol.get('judgments') ?? [],
    caseNotes: byCol.get('case_notes') ?? [],
    timeline: byCol.get('case_timeline') ?? [],
    poas: byCol.get('power_of_attorneys') ?? [],
    tasks: byCol.get('tasks') ?? [],
    financialEntries: byCol.get('financial_entries') ?? [],
  };
}

/**
 * Convenience wrapper that verifies the live Owner profile and then exports all authorized
 * Firestore collections through live `firestore.rules` (NEVER bypasses security rules).
 */
export async function exportFirestoreViaRest(params: {
  projectId: string;
  databaseId: string;
  idToken: string;
  emulatorHost?: string;
  fetchImpl?: typeof fetch;
  maxPages?: number;
}): Promise<{ actor: UserProfile; data: CreateBackupSourceData }> {
  const actor = await verifyOwnerProfileViaRest(params);
  const data = await exportAuthorizedCollectionsViaRest(params);
  return { actor, data };
}

/**
 * Syncs backup operational status EXCLUSIVELY into Owner-only `office_backup_status/primary`
 * (never leaking error details, filenames, or storage hints into staff-readable `office_settings/primary`).
 * On success, updates ONLY the non-sensitive `lastBackupAt` timestamp on `office_settings/primary`.
 */
export async function syncDailyStatusToOwnerBackupStatus(params: {
  projectId: string;
  databaseId: string;
  idToken: string;
  actorUid: string;
  status: BackupStatusFile;
  emulatorHost?: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchFn = params.fetchImpl ?? fetch;
  const baseUrl = getFirestoreBaseUrl(params);

  const isEphemeral = params.status.storageTargetKind === 'ephemeral_runner';
  const sanitizedError =
    params.status.lastStatus === 'failed'
      ? sanitizeBackupErrorMessage(params.status.lastError || 'فشل النسخ الاحتياطي اليومي', 'فشل النسخ الاحتياطي اليومي').slice(0, 300)
      : '';
  const sanitizedSecondaryError = params.status.secondaryMirrorError
    ? sanitizeBackupErrorMessage(params.status.secondaryMirrorError, 'فشل النسخ إلى الوجهة الثانية.').slice(0, 300)
    : '';

  const statusFields: Record<string, unknown> = {
    lastBackupStatus: params.status.lastStatus,
    lastBackupMode: 'daily_scheduled',
    // Never misreport ephemeral CI runner files as durable retained copies
    dailyBackupRetainedCount: isEphemeral ? 0 : Math.min(365, Math.max(0, params.status.retainedCount)),
    storageTargetKind: params.status.storageTargetKind,
    storageLocationHint: (params.status.storageLocationHint || '').slice(0, 180),
    secondaryMirrorStatus: params.status.secondaryMirrorStatus,
    secondaryMirrorError: sanitizedSecondaryError,
    lastBackupError: sanitizedError,
    updatedBy: params.actorUid,
  };

  if (params.status.lastSuccessAt) {
    statusFields.lastBackupAt = params.status.lastSuccessAt.slice(0, 64);
    statusFields.lastDailyBackupAt = params.status.lastSuccessAt.slice(0, 64);
  }
  if (params.status.lastFileName) {
    statusFields.lastBackupFileName = params.status.lastFileName.slice(0, 180);
  }
  if (params.status.lastChecksumSha256) {
    statusFields.lastBackupChecksum = params.status.lastChecksumSha256.slice(0, 64);
  }
  if (typeof params.status.lastTotalRecords === 'number') {
    statusFields.lastBackupRecordCount = Math.min(1_000_000, Math.max(0, params.status.lastTotalRecords));
  }
  if (params.status.secondaryMirrorLastSuccessAt) {
    statusFields.secondaryMirrorLastSuccessAt = params.status.secondaryMirrorLastSuccessAt.slice(0, 64);
  }

  const statusMaskParams = Object.keys(statusFields)
    .map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
    .join('&');

  const encodedStatusFields: Record<string, FirestoreRestValue> = {};
  for (const [k, v] of Object.entries(statusFields)) {
    encodedStatusFields[k] = encodeFirestoreRestValue(v);
  }

  const statusResp = await fetchFn(`${baseUrl}/office_backup_status/primary?${statusMaskParams}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${params.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodedStatusFields }),
  });

  if (!statusResp.ok) {
    throw new BackupSecurityError(
      'BACKUP_STATUS_SYNC_FAILED',
      `تعذّر تحديث سجل حالة النسخ الاحتياطي المحمي بالمالك (HTTP ${statusResp.status}).`
    );
  }

  // Update ONLY non-sensitive `lastBackupAt` on `office_settings/primary` upon success or partial_success
  // (NEVER write lastBackupError, filenames, or storage details to `office_settings/primary`).
  if (
    (params.status.lastStatus === 'success' || params.status.lastStatus === 'partial_success') &&
    params.status.lastSuccessAt
  ) {
    const existingSettings = await fetchDocumentViaRest({
      baseUrl,
      docPath: 'office_settings/primary',
      idToken: params.idToken,
      fetchImpl: fetchFn,
    });
    if (existingSettings) {
      const safeSettingsPatch: Record<string, unknown> = {
        lastBackupAt: params.status.lastSuccessAt.slice(0, 64),
        updatedBy: params.actorUid,
      };
      const settingsMask = Object.keys(safeSettingsPatch)
        .map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
        .join('&');
      const encodedSettings: Record<string, FirestoreRestValue> = {};
      for (const [k, v] of Object.entries(safeSettingsPatch)) {
        encodedSettings[k] = encodeFirestoreRestValue(v);
      }
      await fetchFn(`${baseUrl}/office_settings/primary?${settingsMask}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${params.idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields: encodedSettings }),
      });
    }
  }
}

/** Backward-compatible alias for callers expecting the previous function name. */
export const syncDailyStatusToOfficeSettings = syncDailyStatusToOwnerBackupStatus;

export async function runDailyBackupCli(
  env: NodeJS.ProcessEnv = process.env,
  options?: {
    fetchImpl?: typeof fetch;
    onBeforeCollectionsExport?: () => void;
    maxPages?: number;
  }
): Promise<AutomatedBackupResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const cfg = loadFirebaseConfig();
  const projectId = env.HAMZEHLAW_FIREBASE_PROJECT_ID || cfg.projectId;
  const databaseId = env.HAMZEHLAW_FIRESTORE_DATABASE_ID || cfg.firestoreDatabaseId || '(default)';
  const emulatorHost = env.FIRESTORE_EMULATOR_HOST;
  const backupDir = env.HAMZEHLAW_BACKUP_DIR?.trim() || path.resolve(process.cwd(), 'backups', 'daily');
  const secondaryBackupDir = env.HAMZEHLAW_SECONDARY_BACKUP_DIR?.trim() || undefined;
  const passphrase = env.HAMZEHLAW_BACKUP_PASSPHRASE?.trim() || '';
  const retentionRaw = Number(env.HAMZEHLAW_BACKUP_RETENTION || DEFAULT_DAILY_RETENTION);
  const retentionCount =
    Number.isInteger(retentionRaw) && retentionRaw >= 1 ? retentionRaw : DEFAULT_DAILY_RETENTION;
  const isEphemeralRunner =
    env.GITHUB_ACTIONS === 'true' || env.CI === 'true' || env.HAMZEHLAW_EPHEMERAL_RUNNER === 'true';

  let idToken = env.HAMZEHLAW_BACKUP_ID_TOKEN?.trim() || '';
  if (!idToken && env.HAMZEHLAW_BACKUP_REFRESH_TOKEN?.trim()) {
    if (!cfg.apiKey) {
      throw new BackupSecurityError('MISSING_API_KEY', 'مفتاح Firebase Web API مفقود لتجديد الرمز.');
    }
    idToken = await exchangeRefreshTokenForIdToken(
      env.HAMZEHLAW_BACKUP_REFRESH_TOKEN.trim(),
      cfg.apiKey,
      fetchImpl
    );
  }

  if (!idToken) {
    throw new BackupSecurityError(
      'MISSING_AUTH_TOKEN',
      'يجب ضبط المتغير البيئي HAMZEHLAW_BACKUP_REFRESH_TOKEN أو HAMZEHLAW_BACKUP_ID_TOKEN لحساب المالك قبل تشغيل النسخ اليومي.'
    );
  }

  // Step 1: Lightweight owner verification (1 doc read: `users/{uid}`) BEFORE acquiring disk lock.
  // ZERO collection exports are executed before `.backup.lock` is acquired.
  const resolvedActor = await verifyOwnerProfileViaRest({
    projectId,
    databaseId,
    idToken,
    emulatorHost,
    fetchImpl,
  });

  // Step 2: Acquire atomic lock FIRST, then run full paginated collection export ONLY inside the lock.
  const result = await runAutomatedBackupJob({
    backupDir,
    secondaryBackupDir,
    isEphemeralRunner,
    actor: resolvedActor,
    passphrase,
    mode: 'daily_scheduled',
    retentionCount,
    exportData: async () => {
      options?.onBeforeCollectionsExport?.();
      return exportAuthorizedCollectionsViaRest({
        projectId,
        databaseId,
        idToken,
        emulatorHost,
        fetchImpl,
        maxPages: options?.maxPages,
      });
    },
    onStatusUpdated: async (status) => {
      await syncDailyStatusToOwnerBackupStatus({
        projectId,
        databaseId,
        idToken,
        actorUid: resolvedActor.uid,
        status,
        emulatorHost,
        fetchImpl,
      });
    },
  });

  return result;
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runDailyBackupCli()
    .then((res) => {
      if (res.outcome === 'SUCCESS' || res.outcome === 'PARTIAL_SUCCESS') {
        const out = {
          status: res.outcome,
          exitCode: res.exitCode,
          message:
            res.outcome === 'PARTIAL_SUCCESS'
              ? 'تم حفظ النسخة الاحتياطية المحلية المشفّرة والتحقق منها، ولكن فشل النسخ إلى الوجهة الثانوية.'
              : 'تم إنشاء النسخة الاحتياطية اليومية المشفّرة والتحقق من سلامتها بنجاح.',
          fileName: res.fileName,
          totalRecords: res.totalRecords,
          payloadSha256: res.payloadSha256,
          storageTargetKind: res.statusFile.storageTargetKind,
          storageLocationHint: res.statusFile.storageLocationHint,
          retainedCount: res.statusFile.retainedCount,
          prunedFiles: res.prunedFiles,
          secondaryMirrorStatus: res.statusFile.secondaryMirrorStatus,
          ...(res.statusFile.secondaryMirrorError
            ? {
                secondaryMirrorError: sanitizeBackupErrorMessage(
                  res.statusFile.secondaryMirrorError,
                  'فشل النسخ إلى الوجهة الثانوية.'
                ),
              }
            : {}),
          ...(res.statusSyncError
            ? {
                statusSyncError: sanitizeBackupErrorMessage(
                  res.statusSyncError,
                  'تعذّر تحديث حالة النسخ في Firestore.'
                ),
              }
            : {}),
          ...(res.statusFile.platformSecurityNote
            ? { platformSecurityNote: res.statusFile.platformSecurityNote }
            : {}),
        };
        if (res.outcome === 'PARTIAL_SUCCESS') {
          console.error(JSON.stringify(out, null, 2));
        } else {
          console.log(JSON.stringify(out, null, 2));
        }
        process.exit(res.exitCode);
      } else {
        console.error(
          JSON.stringify(
            {
              status: 'FAILED',
              exitCode: res.exitCode,
              errorCode: res.errorCode,
              message: sanitizeBackupErrorMessage(res.errorMessage, 'فشل النسخ الاحتياطي اليومي.'),
              retainedCount: res.statusFile.retainedCount,
              ...(res.statusSyncError
                ? {
                    statusSyncError: sanitizeBackupErrorMessage(
                      res.statusSyncError,
                      'تعذّر إرسال تنبيه الفشل إلى Firestore.'
                    ),
                  }
                : {}),
            },
            null,
            2
          )
        );
        process.exit(res.exitCode);
      }
    })
    .catch((err) => {
      console.error(
        JSON.stringify(
          {
            status: 'FAILED',
            exitCode: 1,
            errorCode: err instanceof BackupSecurityError ? err.code : 'FATAL_ERROR',
            message: sanitizeBackupErrorMessage(err, 'تعذّر إتمام النسخ الاحتياطي اليومي.'),
          },
          null,
          2
        )
      );
      process.exit(1);
    });
}
