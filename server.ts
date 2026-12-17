import 'dotenv/config';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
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

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
  } catch {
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
}

export interface AuthenticatedRequest extends Request {
  verifiedUser?: VerifiedUser;
}

const BOOTSTRAP_OWNER_EMAIL = 'xtashtoush@gmail.com';
const TRIAL_ADMIN_EMAIL = 'admin@hamza-law.jo';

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

async function fetchFirestoreDocWithToken(
  fbConfig: FirebaseAppletConfig,
  idToken: string,
  docPath: string
): Promise<FirestoreDocResponse | null> {
  const dbId = fbConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fbConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  return (await res.json()) as FirestoreDocResponse;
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
      res = await fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ structuredQuery: pagedQuery }),
        ...(options.fetchImpl ? {} : { signal: AbortSignal.timeout(15_000) }),
      });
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

  const makeAssignedFilterQuery = (collectionId: string): Record<string, unknown> => ({
    from: [{ collectionId }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'assignedLawyerIds' },
        op: 'ARRAY_CONTAINS',
        value: { stringValue: uid },
      },
    },
  });

  const makeCreatedByFilterQuery = (collectionId: string): Record<string, unknown> => ({
    from: [{ collectionId }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'createdBy' },
        op: 'EQUAL',
        value: { stringValue: uid },
      },
    },
  });

  const clientQueries: Array<Record<string, unknown>> = canReadAllClients
    ? [{ from: [{ collectionId: 'clients' }] }]
    : isScopedClientReader
      ? [makeAssignedFilterQuery('clients'), makeCreatedByFilterQuery('clients')]
      : [];

  const opponentQueries: Array<Record<string, unknown>> = canReadAllOpponentsOrPoas
    ? [{ from: [{ collectionId: 'opponents' }] }]
    : isScopedLegalReader
      ? [makeAssignedFilterQuery('opponents'), makeCreatedByFilterQuery('opponents')]
      : [];

  const poaQueries: Array<Record<string, unknown>> = canReadAllOpponentsOrPoas
    ? [{ from: [{ collectionId: 'power_of_attorneys' }] }]
    : isScopedLegalReader
      ? [
          makeAssignedFilterQuery('power_of_attorneys'),
          makeCreatedByFilterQuery('power_of_attorneys'),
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

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(15_000),
      }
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
    const isTrialPasswordAdmin =
      normalizedEmail === TRIAL_ADMIN_EMAIL &&
      Boolean(user?.providerUserInfo?.some((p) => p.providerId === 'password'));

    if (!user?.localId || !normalizedEmail || (!user.emailVerified && !isTrialPasswordAdmin)) {
      res.status(403).json({ error: 'الحساب غير موثّق البريد الإلكتروني.' });
      return;
    }

    // Fetch authoritative role, scope & office AI privacy settings directly from Firestore
    const [userDoc, settingsDoc] = await Promise.all([
      fetchFirestoreDocWithToken(fbConfig, idToken, `users/${encodeURIComponent(user.localId)}`),
      fetchFirestoreDocWithToken(fbConfig, idToken, 'office_settings/primary'),
    ]);

    const isBootstrapped = normalizedEmail === BOOTSTRAP_OWNER_EMAIL || isTrialPasswordAdmin;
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

    if (!isActive || role === 'none') {
      res.status(403).json({ error: 'حسابك غير فعّال أو غير مُدرج ضمن فريق المكتب المصرّح له.' });
      return;
    }

    req.verifiedUser = {
      uid: user.localId,
      email: normalizedEmail,
      emailVerified: Boolean(user.emailVerified || isTrialPasswordAdmin),
      idToken,
      role,
      scope,
      isActive,
      canUseAi,
      officeAiEnabled,
      officeRequirePiiRedaction,
    };
    next();
  } catch {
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
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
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

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'maktabi-alqanuni-api' });
  });

  const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[^\s]+$/i;
  const AI_RATE_WINDOW_MS = 10 * 60 * 1000;
  const AI_RATE_MAX_REQUESTS = 20;
  const userAiRequestTimestamps = new Map<string, number[]>();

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

  const authMiddleware = deps.authMiddleware ?? defaultVerifyFirebaseAuth;
  const safeLogger =
    deps.logger ??
    ((label: string, meta: Record<string, string | number>) => {
      console.error(label, JSON.stringify(meta));
    });

  const loadKnownParties =
    deps.loadKnownParties ??
    (async (verifiedUser: VerifiedUser): Promise<ServerKnownParties> => {
      const fbConfig = loadFirebaseConfig();
      if (!fbConfig) {
        throw new PartyLookupError(503);
      }
      return fetchAuthorizedPartiesFromFirestore(fbConfig, verifiedUser);
    });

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
      const resp = await ai.models.generateContent({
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
      });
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

      const useSearchGrounding = taskType === 'jordan_legislation' && Boolean(allowWebSearch);

      let response: GeminiGenerateResult;
      let usedModel = 'gemini-4-hydrogen';
      let fallbackNote = '';

      try {
        response = await runGeminiGeneration({
          model: 'gemini-4-hydrogen',
          parts,
          systemInstruction: LEGAL_SYSTEM_INSTRUCTION,
          useSearch: useSearchGrounding,
        });
      } catch (primaryErr) {
        if (!isQuotaOrRateLimitError(primaryErr)) {
          throw primaryErr;
        }
        await new Promise((r) => setTimeout(r, 1500));
        try {
          usedModel = 'gemini-3.5-flash-lite';
          response = await runGeminiGeneration({
            model: 'gemini-3.5-flash-lite',
            parts,
            systemInstruction: LEGAL_SYSTEM_INSTRUCTION,
            useSearch: false,
          });
          if (useSearchGrounding) {
            fallbackNote =
              '\n\n---\nتنبيه تقني: تم استنفاد حصة البحث الشبكي المباشر المجانية (Google Search Grounding) مؤقتاً، لذا تم توليد هذه المسودة عبر النموذج الخفيف دون بحث حيّ. يُرجى التحقق المباشر من أرقام المواد في ديوان التشريع والرأي (lob.gov.jo).';
          }
        } catch (fallbackErr) {
          if (isQuotaOrRateLimitError(fallbackErr)) {
            res.status(429).json({
              error:
                'تم الوصول مؤقتاً إلى حد الاستخدام المجاني (Rate Limit / Quota 429) لمفتاح Gemini API. انتظر دقيقة واحدة ثم أعد المحاولة، أو فعّل الفوترة على مفتاح API في لوحة Settings > Secrets لرفع حدود الطلبات اليومية.',
            });
            return;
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

      res.json({
        text: `${response.text ?? 'لم يتم توليد مخرجات نصية.'}${fallbackNote}`,
        sources: webSources,
        model: usedModel,
        isUnverifiedDraft: true,
        piiRedacted: serverVerifiedPiiRedacted,
        serverRedactionCount: totalServerRedactions,
      });
    } catch (error: unknown) {
      // SEC-03: Never log prompt content, document bytes, or PII from error messages
      safeLogger('AI Proxy Error', buildSafeErrorLogMeta(error));
      if (isQuotaOrRateLimitError(error)) {
        res.status(429).json({
          error:
            'تم الوصول مؤقتاً إلى حد الاستخدام (Rate Limit 429) في خدمة Gemini API. يُرجى الانتظار دقيقة ثم المحاولة مجدداً، أو مراجعة خطة مفتاح API في Settings > Secrets.',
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
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'نقطة النهاية المطلوبة غير موجودة.' });
        return;
      }
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Application bundle is not built yet.');
        return;
      }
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
