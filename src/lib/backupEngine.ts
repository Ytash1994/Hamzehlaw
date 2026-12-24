import type {
  CaseNote,
  CaseTimelineEvent,
  Client,
  FinancialEntry,
  Hearing,
  Judgment,
  LegalCase,
  LegalDocument,
  LegalProcedure,
  OfficeSettings,
  OfficeTask,
  Opponent,
  PowerOfAttorney,
  UserInvite,
  UserProfile,
} from '../types/legal';

export const BACKUP_FORMAT_V3 = 'HAMZEHLAW_COMPLETE_BACKUP_V3' as const;
export const BACKUP_FORMAT_V2 = 'HAMZEHLAW_ENCRYPTED_BACKUP_V2' as const;
export const BACKUP_FORMAT_LEGACY_V1_ENC = 'MAKTABI_ENCRYPTED_BACKUP_V1' as const;
export const BACKUP_FORMAT_LEGACY_V1_PLAIN = 'MAKTABI_BACKUP_V1' as const;
export const BACKUP_SCHEMA_VERSION_CURRENT = '2.0' as const;
export const BACKUP_SCHEMA_VERSION_V3 = '3.0' as const;
export const HAMZEHLAW_APP_VERSION = '1.0.0' as const;
export const SUPPORTED_BACKUP_SCHEMA_VERSIONS = new Set(['1.0', '1.1', '2.0', '3.0']);

export const FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR =
  'تشمل هذه النسخة ملفات المستخدمين الوظيفية والصلاحيات والأدوار وقائمة الدعوات في Firestore (users وuser_invites)، ولكنها لا تشمل حسابات وكلمات مرور Firebase Authentication أو رموز الجلسات (Refresh/ID Tokens) لأن Firebase لا يسمح بتصديرها. عند الاستعادة على مشروع Firebase جديد، يجب إنشاء أو تفعيل حسابات تسجيل الدخول في Firebase Authentication بنفس عناوين البريد الإلكتروني الموثّقة.';

export const MIN_BACKUP_PASSPHRASE_LENGTH = 12;
export const DEFAULT_PBKDF2_ITERATIONS = 310_000;
export const LEGACY_PBKDF2_ITERATIONS = 120_000;
export const MIN_ALLOWED_PBKDF2_ITERATIONS = 100_000;

export type BackupMode = 'manual' | 'daily_scheduled' | 'daily_auto_activity';

export const RESTORABLE_BACKUP_COLLECTIONS = [
  'clients',
  'opponents',
  'cases',
  'hearings',
  'procedures',
  'documents',
  'judgments',
  'case_notes',
  'case_timeline',
  'power_of_attorneys',
  'tasks',
  'financial_entries',
] as const;

export type RestorableBackupCollection = (typeof RESTORABLE_BACKUP_COLLECTIONS)[number];

export interface CompleteBackupAttachmentManifestItem {
  attachmentId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  savedAt: string;
  sha256: string;
}

export interface CompleteBackupAttachmentBinaryEntry {
  attachmentId: string;
  dataBase64: string;
}

export interface CompleteBackupAttachmentsSection {
  schemaVersion: '1.0';
  totalFiles: number;
  totalBytes: number;
  manifest: CompleteBackupAttachmentManifestItem[];
  files: CompleteBackupAttachmentBinaryEntry[];
}

export interface RawBinaryAttachmentInput {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  savedAt: string;
  bytes: Uint8Array;
}

export interface BackupCollectionsData {
  clients: Array<Record<string, unknown>>;
  opponents: Array<Record<string, unknown>>;
  cases: Array<Record<string, unknown>>;
  hearings: Array<Record<string, unknown>>;
  procedures: Array<Record<string, unknown>>;
  documents: Array<Record<string, unknown>>;
  judgments: Array<Record<string, unknown>>;
  case_notes: Array<Record<string, unknown>>;
  case_timeline?: Array<Record<string, unknown>>;
  power_of_attorneys: Array<Record<string, unknown>>;
  tasks: Array<Record<string, unknown>>;
  financial_entries: Array<Record<string, unknown>>;
}

export interface BackupExtraCollectionsData {
  ai_interactions?: Array<Record<string, unknown>>;
  audit_logs?: Array<Record<string, unknown>>;
  party_assignment_ledgers?: Array<Record<string, unknown>>;
}

export interface BackupManifest {
  totalRecords: number;
  collectionCounts: Record<string, number>;
  includesOfficeSettings: boolean;
  includesTeamMetadata: boolean;
  includesFirestoreData?: boolean;
  includesBinaryAttachments?: boolean;
  completenessVerified?: boolean;
  localAttachmentRefsCount?: number;
  appVersion?: string;
  schemaVersion?: string;
  usersCount?: number;
  invitesCount?: number;
  aiInteractionsCount?: number;
  auditLogsCount?: number;
  partyAssignmentLedgersCount?: number;
  attachmentsCount?: number;
  attachmentsTotalBytes?: number;
  attachmentsManifest?: CompleteBackupAttachmentManifestItem[];
}

export interface BackupPayload {
  schemaVersion: '1.0' | '1.1' | '2.0' | '3.0';
  appVersion?: string;
  backupId?: string;
  backupDateAmman?: string;
  startedAt?: string;
  completedAt?: string;
  officeName: string;
  exportedAt: string;
  exportedBy: string;
  exportedByUid?: string;
  backupMode?: BackupMode;
  authScopeNoticeAr?: string;
  officeSettings?: Record<string, unknown> | OfficeSettings | null;
  /**
   * Team directory & permissions snapshot (roles, ranks, scopes, invites)
   * scrubbed of all authentication secrets/tokens.
   */
  teamMetadataSnapshot?: {
    users: Array<Record<string, unknown>>;
    invites: Array<Record<string, unknown>>;
  };
  /** Complete V3 extra Firestore collections (ai_interactions, audit_logs, party_assignment_ledgers) */
  extraCollections?: BackupExtraCollectionsData;
  /** Complete V3 embedded binary attachments from browser IndexedDB */
  binaryAttachments?: CompleteBackupAttachmentsSection;
  /** Legacy 1.1 field preserved for backward-compatible parsing */
  caseTimelineSnapshot?: Array<Record<string, unknown>> | CaseTimelineEvent[];
  manifest?: BackupManifest;
  collections: {
    clients: Client[] | Array<Record<string, unknown>>;
    opponents: Opponent[] | Array<Record<string, unknown>>;
    cases: LegalCase[] | Array<Record<string, unknown>>;
    hearings: Hearing[] | Array<Record<string, unknown>>;
    procedures: LegalProcedure[] | Array<Record<string, unknown>>;
    documents: LegalDocument[] | Array<Record<string, unknown>>;
    judgments: Judgment[] | Array<Record<string, unknown>>;
    case_notes: CaseNote[] | Array<Record<string, unknown>>;
    case_timeline?: CaseTimelineEvent[] | Array<Record<string, unknown>>;
    power_of_attorneys: PowerOfAttorney[] | Array<Record<string, unknown>>;
    tasks: OfficeTask[] | Array<Record<string, unknown>>;
    financial_entries: FinancialEntry[] | Array<Record<string, unknown>>;
  };
}

export interface EncryptedBackupEnvelopeV2 {
  format: typeof BACKUP_FORMAT_V2;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION_CURRENT;
  encrypted: true;
  backupMode: BackupMode;
  exportedAt: string;
  kdf: {
    name: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    name: 'AES-256-GCM';
    iv: string;
  };
  payloadSha256: string;
  envelopeSha256: string;
  ciphertext: string;
}

export interface EncryptedCompleteBackupEnvelopeV3 {
  format: typeof BACKUP_FORMAT_V3;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION_V3;
  appVersion: string;
  backupId: string;
  backupDateAmman: string;
  encrypted: true;
  includesFirestoreData: true;
  includesBinaryAttachments: true;
  backupMode: BackupMode;
  exportedAt: string;
  kdf: {
    name: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    name: 'AES-256-GCM';
    iv: string;
  };
  payloadSha256: string;
  envelopeSha256: string;
  ciphertext: string;
}

export interface VerifiedBackupResult {
  format: string;
  schemaVersion: '1.0' | '1.1' | '2.0' | '3.0';
  appVersion?: string;
  backupId?: string;
  backupDateAmman?: string;
  encrypted: boolean;
  backupMode: BackupMode;
  payload: BackupPayload;
  checksumValid: boolean;
  payloadSha256: string;
  envelopeSha256?: string;
  collectionCounts: Record<string, number>;
  totalRecords: number;
  includesBinaryAttachments: boolean;
  attachmentsCount: number;
  attachmentsTotalBytes: number;
  decodedAttachments?: Map<string, { meta: CompleteBackupAttachmentManifestItem; bytes: Uint8Array }>;
  extraCollectionCounts?: {
    users: number;
    invites: number;
    ai_interactions: number;
    audit_logs: number;
    party_assignment_ledgers: number;
  };
}

export interface CreateBackupSourceData {
  settings: OfficeSettings | Record<string, unknown> | null;
  users?: Array<UserProfile | Record<string, unknown>>;
  invites?: Array<UserInvite | Record<string, unknown>>;
  clients: Array<Client | Record<string, unknown>>;
  opponents: Array<Opponent | Record<string, unknown>>;
  cases: Array<LegalCase | Record<string, unknown>>;
  hearings: Array<Hearing | Record<string, unknown>>;
  procedures: Array<LegalProcedure | Record<string, unknown>>;
  documents: Array<LegalDocument | Record<string, unknown>>;
  judgments: Array<Judgment | Record<string, unknown>>;
  caseNotes: Array<CaseNote | Record<string, unknown>>;
  timeline: Array<CaseTimelineEvent | Record<string, unknown>>;
  poas: Array<PowerOfAttorney | Record<string, unknown>>;
  tasks: Array<OfficeTask | Record<string, unknown>>;
  financialEntries: Array<FinancialEntry | Record<string, unknown>>;
  aiInteractions?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
  partyAssignmentLedgers?: Array<Record<string, unknown>>;
}

export interface CreatedBackupArtifact {
  fileName: string;
  content: string;
  exportedAt: string;
  payloadSha256: string;
  envelopeSha256: string;
  totalRecords: number;
  collectionCounts: Record<string, number>;
  verified: true;
}

export interface CreatedCompleteBackupArtifact extends CreatedBackupArtifact {
  format: typeof BACKUP_FORMAT_V3;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION_V3;
  appVersion: string;
  backupId: string;
  backupDateAmman: string;
  includesFirestoreData: true;
  includesBinaryAttachments: true;
  attachmentsCount: number;
  attachmentsTotalBytes: number;
  attachmentsManifest: CompleteBackupAttachmentManifestItem[];
  extraCollectionCounts: {
    users: number;
    invites: number;
    ai_interactions: number;
    audit_logs: number;
    party_assignment_ledgers: number;
  };
  totalAllFirestoreDocs: number;
}

export class BackupSecurityError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupSecurityError';
    this.code = code;
  }
}

/**
 * Keys that must NEVER be exported into any backup file (passwords, tokens,
 * Firebase private keys, API keys, cookies, session data, or encryption keys).
 */
const FORBIDDEN_SECRET_KEY_PATTERNS: RegExp[] = [
  /password/i,
  /passwd/i,
  /passphrase/i,
  /secret/i,
  /private[_-]?key/i,
  /api[_-]?key/i,
  /id[_-]?token/i,
  /access[_-]?token/i,
  /refresh[_-]?token/i,
  /auth[_-]?token/i,
  /session[_-]?(id|token|key|secret)/i,
  /^cookie(s)?$/i,
  /credential/i,
  /service[_-]?account/i,
  /encryption[_-]?key/i,
  /firebase[_-]?config/i,
  /^authorization$/i,
];

/**
 * High-confidence secret value signatures that must never appear in backup payloads
 * (Firebase web API keys, PEM private keys, JWT bearer strings, GitHub PATs).
 */
const FORBIDDEN_SECRET_VALUE_PATTERNS: RegExp[] = [
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bAIza[0-9A-Za-z_-]{30,50}\b/,
  /\bghp_[A-Za-z0-9]{30,60}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
];

export function isForbiddenSecretKey(key: string): boolean {
  return FORBIDDEN_SECRET_KEY_PATTERNS.some((re) => re.test(key));
}

export function isForbiddenSecretValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return FORBIDDEN_SECRET_VALUE_PATTERNS.some((re) => re.test(value));
}

/**
 * Strips any secret values, URLs, query tokens, JWTs, API keys, PEM blocks,
 * or sensitive key=value assignments from error messages before persisting
 * them into status documents, logs, or UI error banners.
 */
export function sanitizeBackupErrorMessage(
  err: unknown,
  fallbackAr = 'حدث خطأ أثناء تنفيذ عملية النسخ الاحتياطي.'
): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : '';
  if (!raw || !raw.trim()) return fallbackAr;

  // Strip multi-line PEM blocks BEFORE truncating to the first line
  const withoutPem = raw
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_KEY]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_KEY]');

  // Keep only first line to drop Node stack frames
  let text = withoutPem.split(/\r?\n/)[0].trim();

  text = text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,60}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,80}\b/g, '[REDACTED_TOKEN]')
    .replace(/https?:\/\/[^\s"'<>)]+/gi, '[REDACTED_URL]')
    .replace(
      /([?&](?:key|api[_-]?key|token|refresh[_-]?token|id[_-]?token|access[_-]?token|secret|passphrase|password)=)[^&\s"']+/gi,
      '$1[REDACTED]'
    )
    .replace(
      /\b(passphrase|password|passwd|refresh[_-]?token|id[_-]?token|access[_-]?token|auth[_-]?token|api[_-]?key|client[_-]?secret|secret)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1=[REDACTED]'
    )
    // Redact quoted Windows absolute paths, UNC paths, and POSIX absolute paths (may contain spaces)
    .replace(
      /(['"])(?:[A-Za-z]:[\\/][^'"]+|\\\\[A-Za-z0-9._$-]+\\[^'"]+|\/(?:Users|home|tmp|var|etc|mnt|opt|root|app|private|Volumes|srv|run|backups|media|proc|sys|dev)(?:\/[^'"]*)?)\1/gi,
      "'[REDACTED_PATH]'"
    )
    // Redact unquoted Windows UNC paths (\\server\share\...)
    .replace(/\\\\[A-Za-z0-9._$-]+\\[^\s'",;)}\]]+/g, '[REDACTED_PATH]')
    // Redact unquoted Windows drive paths (C:\Users\... or D:/Backups/...)
    .replace(/\b[A-Za-z]:[\\/][^\s'",;)}\]]+/g, '[REDACTED_PATH]')
    // Redact unquoted POSIX absolute paths (/home/user/..., /tmp/..., /Users/...)
    .replace(
      /(^|[\s(,=:'"])\/(?:Users|home|tmp|var|etc|mnt|opt|root|app|private|Volumes|srv|run|backups|media|proc|sys|dev)(?:\/[^\s'",;)}\]]*)*/gi,
      '$1[REDACTED_PATH]'
    )
    // Redact standalone DPAPI secret filenames, temp backup files, and lock filenames
    .replace(/[^\s'",;)}\]/\\]+\.dpapi\.xml\b/gi, '[REDACTED_PATH]')
    .replace(/[^\s'",;)}\]/\\]+\.tmp\.\d+\.\d+\.[a-f0-9]+\b/gi, '[REDACTED_PATH]')
    .replace(/(?:^|[\s'",(/\\])\.backup(?:\.reclaim)?\.lock\b/gi, (m) =>
      m.startsWith('.') ? '[REDACTED_PATH]' : `${m[0]}[REDACTED_PATH]`
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return fallbackAr;
  return text.slice(0, 280);
}

export type BackupActor = Pick<UserProfile, 'uid' | 'role' | 'isActive' | 'email'> &
  Partial<Pick<UserProfile, 'scope' | 'canManageBackups'>>;

/**
 * Strict RBAC predicate for backup & restore operations:
 * - Active 'owner' (Admin / Maintenance Director)
 * - Active 'senior_lawyer' with scope === 'all_office' and canManageBackups === true
 */
export function hasBackupAuthority(
  actor: BackupActor | null | undefined
): boolean {
  if (!actor || actor.isActive !== true) return false;
  if (actor.role === 'owner') return true;
  return (
    actor.role === 'senior_lawyer' &&
    actor.scope === 'all_office' &&
    actor.canManageBackups === true
  );
}

/**
 * Strict Owner / delegated senior_lawyer backup authority RBAC guard.
 */
export function assertOwnerBackupAuthority(
  actor: BackupActor | null | undefined,
  action: 'backup' | 'restore'
): void {
  if (!hasBackupAuthority(actor)) {
    const label = action === 'backup' ? 'إنشاء النسخ الاحتياطية' : 'استعادة النسخ الاحتياطية';
    throw new BackupSecurityError(
      'UNAUTHORIZED_BACKUP_ACTOR',
      `غير مصرح: عملية ${label} محصورة بحساب مدير النظام (Admin) أو المحامي الأول المخوّل بالنسخ الاحتياطي.`
    );
  }
}

export function validateBackupPassphrase(passphrase: string | undefined | null): string {
  const trimmed = typeof passphrase === 'string' ? passphrase.trim() : '';
  if (trimmed.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    throw new BackupSecurityError(
      'WEAK_PASSPHRASE',
      `يجب إدخال كلمة مرور تشفير قوية لا تقل عن ${MIN_BACKUP_PASSPHRASE_LENGTH} حرفاً (التشفير إلزامي لحماية بيانات المكتب).`
    );
  }
  return trimmed;
}

function getSubtleCrypto(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new BackupSecurityError(
      'CRYPTO_UNAVAILABLE',
      'واجهة التشفير القياسية WebCrypto غير متوفرة في بيئة التشغيل الحالية.'
    );
  }
  return c.subtle;
}

export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const hashBuf = await getSubtleCrypto().digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(text: string): Promise<string> {
  return sha256BytesHex(new TextEncoder().encode(text));
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/=]*$/.test(b64)) {
    throw new BackupSecurityError('INVALID_BASE64', 'ترميز البيانات المشفّرة تالف أو غير صالح.');
  }
  if (b64.length === 0) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  return bytesToBase64(bytes);
}

function fromBase64(b64: string): Uint8Array {
  if (typeof b64 !== 'string' || b64.length === 0) {
    throw new BackupSecurityError('INVALID_BASE64', 'ترميز البيانات المشفّرة تالف أو غير صالح.');
  }
  return base64ToBytes(b64);
}

export async function encryptUtf8WithPassphrase(params: {
  plaintext: string;
  passphrase: string;
  aadText: string;
  iterations?: number;
}): Promise<{
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  payloadSha256: string;
}> {
  const cleanPassphrase = validateBackupPassphrase(params.passphrase);
  const iterations = params.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < MIN_ALLOWED_PBKDF2_ITERATIONS) {
    throw new BackupSecurityError(
      'WEAK_KDF_ITERATIONS',
      `عدد دورات اشتقاق المفتاح غير آمن (الحد الأدنى ${MIN_ALLOWED_PBKDF2_ITERATIONS}).`
    );
  }
  const payloadSha256 = await sha256Hex(params.plaintext);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const saltB64 = bytesToBase64(salt);
  const ivB64 = bytesToBase64(iv);
  const aadBytes = new TextEncoder().encode(`${params.aadText}|${iterations}|${saltB64}`);
  const aesKey = await deriveAesGcmKey(cleanPassphrase, salt, iterations);
  const cipherBuf = await getSubtleCrypto().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aadBytes as BufferSource },
    aesKey,
    new TextEncoder().encode(params.plaintext)
  );
  return {
    iterations,
    saltB64,
    ivB64,
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
    payloadSha256,
  };
}

export async function decryptUtf8WithPassphrase(params: {
  ciphertextB64: string;
  saltB64: string;
  ivB64: string;
  iterations: number;
  aadText: string;
  passphrase: string;
  expectedPayloadSha256: string;
}): Promise<string> {
  const cleanPassphrase = typeof params.passphrase === 'string' ? params.passphrase.trim() : '';
  if (!cleanPassphrase) {
    throw new BackupSecurityError(
      'PASSPHRASE_REQUIRED',
      'هذه الحزمة مشفّرة (AES-256-GCM) — يُرجى إدخال كلمة مرور فك التشفير.'
    );
  }
  if (!Number.isInteger(params.iterations) || params.iterations < MIN_ALLOWED_PBKDF2_ITERATIONS) {
    throw new BackupSecurityError('CORRUPTED_ENVELOPE', 'إعدادات اشتقاق المفتاح غير صالحة أو غير آمنة.');
  }
  const saltBytes = fromBase64(params.saltB64);
  const ivBytes = fromBase64(params.ivB64);
  const cipherBytes = fromBase64(params.ciphertextB64);
  const aadBytes = new TextEncoder().encode(`${params.aadText}|${params.iterations}|${params.saltB64}`);

  let plaintext: string;
  try {
    const key = await deriveAesGcmKey(cleanPassphrase, saltBytes, params.iterations);
    const plainBuf = await getSubtleCrypto().decrypt(
      { name: 'AES-GCM', iv: ivBytes as BufferSource, additionalData: aadBytes as BufferSource },
      key,
      cipherBytes as BufferSource
    );
    plaintext = new TextDecoder().decode(plainBuf);
  } catch {
    throw new BackupSecurityError(
      'DECRYPTION_FAILED',
      'فشل فك التشفير: كلمة المرور غير صحيحة أو تم العبث بمحتوى الملف المشفّر.'
    );
  }

  const computedSha = await sha256Hex(plaintext);
  if (computedSha !== params.expectedPayloadSha256) {
    throw new BackupSecurityError(
      'PAYLOAD_CHECKSUM_MISMATCH',
      'بصمة SHA-256 للمحتوى غير مطابقة — تم رفض الملف.'
    );
  }
  return plaintext;
}

async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const baseKey = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function buildEnvelopeAad(params: {
  format: string;
  schemaVersion: string;
  backupMode: BackupMode;
  exportedAt: string;
  iterations: number;
  salt: string;
}): Uint8Array {
  const raw = `${params.format}|${params.schemaVersion}|${params.backupMode}|${params.exportedAt}|${params.iterations}|${params.salt}`;
  return new TextEncoder().encode(raw);
}

async function computeEnvelopeIntegrityHash(params: {
  format: string;
  schemaVersion: string;
  backupMode: BackupMode;
  exportedAt: string;
  iterations: number;
  salt: string;
  iv: string;
  payloadSha256: string;
  ciphertext: string;
}): Promise<string> {
  const canonical = [
    params.format,
    params.schemaVersion,
    params.backupMode,
    params.exportedAt,
    String(params.iterations),
    params.salt,
    params.iv,
    params.payloadSha256,
    params.ciphertext,
  ].join('|');
  return sha256Hex(canonical);
}

/**
 * Recursively serializes Firestore values (Timestamps, Dates, arrays, nested maps)
 * while preserving exact data types AND stripping any forbidden secret keys/values.
 */
export function sanitizeAndSerializeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') {
    return Number.isNaN(value) ? null : value;
  }
  if (typeof value === 'string') {
    if (isForbiddenSecretValue(value)) {
      return undefined;
    }
    return value;
  }
  if (value instanceof Date) {
    return { __backupType: 'date', iso: value.toISOString() };
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      const sanitized = sanitizeAndSerializeValue(item);
      if (sanitized !== undefined) out.push(sanitized);
    }
    return out;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // Preserve Firestore Timestamp objects (both SDK Timestamp instances and plain {seconds, nanoseconds})
    if (typeof obj.toDate === 'function' && typeof obj.seconds === 'number') {
      return {
        __backupType: 'timestamp',
        seconds: obj.seconds,
        nanoseconds: typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0,
      };
    }
    if (
      Object.keys(obj).every((k) => k === 'seconds' || k === 'nanoseconds' || k === '_seconds' || k === '_nanoseconds') &&
      (typeof obj.seconds === 'number' || typeof obj._seconds === 'number')
    ) {
      return {
        __backupType: 'timestamp',
        seconds: (typeof obj.seconds === 'number' ? obj.seconds : obj._seconds) as number,
        nanoseconds: (typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
            ? obj._nanoseconds
            : 0) as number,
      };
    }
    const cleanObj: Record<string, unknown> = {};
    const sortedKeys = Object.keys(obj).sort();
    for (const key of sortedKeys) {
      if (isForbiddenSecretKey(key)) continue;
      const sanitized = sanitizeAndSerializeValue(obj[key]);
      if (sanitized !== undefined) {
        cleanObj[key] = sanitized;
      }
    }
    return cleanObj;
  }
  return undefined;
}

export function sanitizeBackupRecord(record: Record<string, unknown>): Record<string, unknown> {
  const result = sanitizeAndSerializeValue(record);
  return result && typeof result === 'object' && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : {};
}

/**
 * Audits a payload tree and returns paths of any forbidden secret keys or secret values.
 */
export function findForbiddenSecretsInPayload(value: unknown, pathPrefix = '$'): string[] {
  const findings: string[] = [];
  if (value === null || value === undefined) return findings;
  if (typeof value === 'string') {
    if (isForbiddenSecretValue(value)) {
      findings.push(`${pathPrefix}:[SECRET_VALUE]`);
    }
    return findings;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      findings.push(...findForbiddenSecretsInPayload(item, `${pathPrefix}[${idx}]`));
    });
    return findings;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isForbiddenSecretKey(k)) {
        findings.push(`${pathPrefix}.${k}`);
      } else {
        findings.push(...findForbiddenSecretsInPayload(v, `${pathPrefix}.${k}`));
      }
    }
  }
  return findings;
}

function randomHexSuffix(byteCount = 4): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Produces a collision-resistant filename with millisecond timestamp AND a unique
 * hex suffix so two backups created within the exact same second or millisecond
 * can NEVER collide or overwrite each other.
 */
/**
 * Formats an authoritative server timestamp/Date into Jordan local calendar date
 * (`YYYY-MM-DD`) in `Asia/Amman` timezone (independent of client browser timezone).
 */
export function formatAmmanDateKey(dateInput: Date | number | string): string {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    throw new BackupSecurityError('INVALID_SERVER_TIME', 'تعذّر تحديد تاريخ السيرفر بتوقيت الأردن (Asia/Amman).');
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Amman',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new BackupSecurityError('INVALID_SERVER_TIME', 'تعذّر تحويل توقيت السيرفر إلى تاريخ بتوقيت الأردن.');
  }
  return `${year}-${month}-${day}`;
}

export function generateBackupId(ammanDate: string): string {
  const safeDate = ammanDate.replace(/[^0-9-]/g, '').slice(0, 10) || '0000-00-00';
  return `bkp_${safeDate.replace(/-/g, '')}_${randomHexSuffix(6)}`;
}

export function formatBackupFileName(
  exportedAtIso: string,
  mode: BackupMode,
  uniqueSuffix?: string,
  isCompleteV3 = false
): string {
  const d = new Date(exportedAtIso);
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  const stamp =
    [safe.getUTCFullYear(), pad2(safe.getUTCMonth() + 1), pad2(safe.getUTCDate())].join('-') +
    '_' +
    [pad2(safe.getUTCHours()), pad2(safe.getUTCMinutes()), pad2(safe.getUTCSeconds())].join('-') +
    '-' +
    pad3(safe.getUTCMilliseconds()) +
    'Z';
  const rawSuffix = (uniqueSuffix ?? randomHexSuffix(4)).toLowerCase().replace(/[^a-f0-9]/g, '').slice(0, 12);
  const finalSuffix = rawSuffix.length >= 6 ? rawSuffix : randomHexSuffix(4);
  const tag =
    mode === 'daily_auto_activity'
      ? 'auto-daily'
      : mode === 'daily_scheduled'
        ? 'daily'
        : 'manual';
  const prefix = isCompleteV3 ? 'hamzehlaw-complete-backup' : 'hamzehlaw-backup';
  return `${prefix}-${tag}-${stamp}-${finalSuffix}.enc.json`;
}

export interface LocalAttachmentRefSummary {
  attachmentId: string;
  documentId: string;
  documentTitle: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Scans Firestore `documents` records for `local_device` binary attachment pointers
 * stored in browser IndexedDB (which are NOT included in Firestore JSON backups).
 */
export function inspectBackupLocalAttachmentRefs(
  documents: Array<Record<string, unknown>> | undefined
): LocalAttachmentRefSummary[] {
  if (!Array.isArray(documents)) return [];
  const seen = new Set<string>();
  const refs: LocalAttachmentRefSummary[] = [];
  for (const docRow of documents) {
    if (!docRow || typeof docRow !== 'object') continue;
    if (docRow.isDeleted === true) continue;
    const rawJson = typeof docRow.attachmentsJson === 'string' ? docRow.attachmentsJson : '';
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (
          item &&
          typeof item === 'object' &&
          item.storageKind === 'local_device' &&
          typeof item.id === 'string' &&
          item.id.trim().length > 0 &&
          !seen.has(item.id)
        ) {
          seen.add(item.id);
          refs.push({
            attachmentId: item.id,
            documentId: typeof docRow.id === 'string' ? docRow.id : '',
            documentTitle: typeof docRow.title === 'string' ? docRow.title : '',
            name: typeof item.name === 'string' ? item.name : item.id,
            mimeType: typeof item.mimeType === 'string' ? item.mimeType : 'application/octet-stream',
            sizeBytes: typeof item.sizeBytes === 'number' ? item.sizeBytes : 0,
          });
        }
      }
    } catch {
      // Malformed JSON is ignored here
    }
  }
  return refs;
}

export function computeCollectionCounts(collections: BackupPayload['collections']): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const colName of RESTORABLE_BACKUP_COLLECTIONS) {
    const arr = collections[colName];
    counts[colName] = Array.isArray(arr) ? arr.length : 0;
  }
  return counts;
}

export function isValidFirestoreDocId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);
}

/**
 * Builds an AES-256-GCM encrypted backup envelope (V2) AND performs a full
 * round-trip decryption + SHA-256 + schema + secret-absence verification BEFORE
 * returning success.
 */
export async function createVerifiedEncryptedBackup(params: {
  actor: BackupActor;
  data: CreateBackupSourceData;
  passphrase: string;
  mode?: BackupMode;
  exportedAt?: string;
  kdfIterations?: number;
}): Promise<CreatedBackupArtifact> {
  assertOwnerBackupAuthority(params.actor, 'backup');
  const cleanPassphrase = validateBackupPassphrase(params.passphrase);
  const mode: BackupMode = params.mode ?? 'manual';
  const exportedAt = params.exportedAt ?? new Date().toISOString();
  const iterations = params.kdfIterations ?? DEFAULT_PBKDF2_ITERATIONS;

  if (!Number.isInteger(iterations) || iterations < MIN_ALLOWED_PBKDF2_ITERATIONS) {
    throw new BackupSecurityError(
      'WEAK_KDF_ITERATIONS',
      `عدد دورات اشتقاق المفتاح غير آمن (الحد الأدنى ${MIN_ALLOWED_PBKDF2_ITERATIONS}).`
    );
  }

  const sanitizeList = (list: Array<Record<string, unknown>> | undefined): Array<Record<string, unknown>> =>
    (Array.isArray(list) ? list : []).map((row) => sanitizeBackupRecord(row as Record<string, unknown>));

  const sanitizedCollections: BackupCollectionsData = {
    clients: sanitizeList(params.data.clients as Array<Record<string, unknown>>),
    opponents: sanitizeList(params.data.opponents as Array<Record<string, unknown>>),
    cases: sanitizeList(params.data.cases as Array<Record<string, unknown>>),
    hearings: sanitizeList(params.data.hearings as Array<Record<string, unknown>>),
    procedures: sanitizeList(params.data.procedures as Array<Record<string, unknown>>),
    documents: sanitizeList(params.data.documents as Array<Record<string, unknown>>),
    judgments: sanitizeList(params.data.judgments as Array<Record<string, unknown>>),
    case_notes: sanitizeList(params.data.caseNotes as Array<Record<string, unknown>>),
    case_timeline: sanitizeList(params.data.timeline as Array<Record<string, unknown>>),
    power_of_attorneys: sanitizeList(params.data.poas as Array<Record<string, unknown>>),
    tasks: sanitizeList(params.data.tasks as Array<Record<string, unknown>>),
    financial_entries: sanitizeList(params.data.financialEntries as Array<Record<string, unknown>>),
  };

  const sanitizedSettings = params.data.settings
    ? sanitizeBackupRecord(params.data.settings as Record<string, unknown>)
    : null;

  const teamUsers = sanitizeList(params.data.users as Array<Record<string, unknown>> | undefined);
  const teamInvites = sanitizeList(params.data.invites as Array<Record<string, unknown>> | undefined);
  const hasTeamMeta = teamUsers.length > 0 || teamInvites.length > 0;

  const collectionCounts = computeCollectionCounts(sanitizedCollections);
  const totalRecords = Object.values(collectionCounts).reduce((sum, n) => sum + n, 0);

  const officeNameRaw =
    sanitizedSettings && typeof sanitizedSettings.officeName === 'string' && sanitizedSettings.officeName.trim()
      ? sanitizedSettings.officeName.trim()
      : 'مكتب المحامي حمزه الشرعة';

  const localAttachmentRefs = inspectBackupLocalAttachmentRefs(sanitizedCollections.documents);

  const payload: BackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION_CURRENT,
    officeName: officeNameRaw,
    exportedAt,
    exportedBy: params.actor.email,
    exportedByUid: params.actor.uid,
    backupMode: mode,
    officeSettings: sanitizedSettings,
    ...(hasTeamMeta
      ? {
          teamMetadataSnapshot: {
            users: teamUsers,
            invites: teamInvites,
          },
        }
      : {}),
    manifest: {
      totalRecords,
      collectionCounts,
      includesOfficeSettings: Boolean(sanitizedSettings),
      includesTeamMetadata: hasTeamMeta,
      includesBinaryAttachments: false,
      localAttachmentRefsCount: localAttachmentRefs.length,
    },
    collections: sanitizedCollections,
  };

  // Pre-encryption security audit: guarantee zero secrets leaked into the payload
  // Skip base64 binary attachment payloads (V3) to avoid false-positive JWT/key matches and UI freezes
  const payloadRecord = payload as unknown as Record<string, unknown>;
  const payloadForSecretScan =
    payloadRecord.binaryAttachments && typeof payloadRecord.binaryAttachments === 'object'
      ? {
          ...payloadRecord,
          binaryAttachments: {
            ...(payloadRecord.binaryAttachments as Record<string, unknown>),
            files: [],
          },
        }
      : payload;
  const secretFindings = findForbiddenSecretsInPayload(payloadForSecretScan);
  if (secretFindings.length > 0) {
    throw new BackupSecurityError(
      'SECRET_LEAK_BLOCKED',
      `تم إيقاف النسخ الاحتياطي لاكتشاف حقول أو قيم حساسة غير مسموح بتصديرها (${secretFindings.length}).`
    );
  }

  const canonicalPlaintext = JSON.stringify(payload);
  const payloadSha256 = await sha256Hex(canonicalPlaintext);

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const saltB64 = toBase64(salt);
  const ivB64 = toBase64(iv);

  const aad = buildEnvelopeAad({
    format: BACKUP_FORMAT_V2,
    schemaVersion: BACKUP_SCHEMA_VERSION_CURRENT,
    backupMode: mode,
    exportedAt,
    iterations,
    salt: saltB64,
  });

  const aesKey = await deriveAesGcmKey(cleanPassphrase, salt, iterations);
  const cipherBuf = await getSubtleCrypto().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad as BufferSource },
    aesKey,
    new TextEncoder().encode(canonicalPlaintext)
  );
  const ciphertextB64 = toBase64(new Uint8Array(cipherBuf));

  const envelopeSha256 = await computeEnvelopeIntegrityHash({
    format: BACKUP_FORMAT_V2,
    schemaVersion: BACKUP_SCHEMA_VERSION_CURRENT,
    backupMode: mode,
    exportedAt,
    iterations,
    salt: saltB64,
    iv: ivB64,
    payloadSha256,
    ciphertext: ciphertextB64,
  });

  const envelope: EncryptedBackupEnvelopeV2 = {
    format: BACKUP_FORMAT_V2,
    schemaVersion: BACKUP_SCHEMA_VERSION_CURRENT,
    encrypted: true,
    backupMode: mode,
    exportedAt,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: saltB64,
    },
    cipher: {
      name: 'AES-256-GCM',
      iv: ivB64,
    },
    payloadSha256,
    envelopeSha256,
    ciphertext: ciphertextB64,
  };

  const serializedEnvelope = JSON.stringify(envelope, null, 2);

  // MANDATORY ROUND-TRIP VERIFICATION before considering backup successful!
  const verified = await verifyAndDecryptBackup(serializedEnvelope, cleanPassphrase);
  if (
    !verified.checksumValid ||
    verified.payloadSha256 !== payloadSha256 ||
    verified.envelopeSha256 !== envelopeSha256 ||
    verified.totalRecords !== totalRecords
  ) {
    throw new BackupSecurityError(
      'ROUNDTRIP_VERIFICATION_FAILED',
      'فشل التحقق الذاتي من سلامة النسخة الاحتياطية بعد التشفير — تم إلغاء العملية.'
    );
  }

  return {
    fileName: formatBackupFileName(exportedAt, mode, envelopeSha256.slice(0, 8)),
    content: serializedEnvelope,
    exportedAt,
    payloadSha256,
    envelopeSha256,
    totalRecords,
    collectionCounts,
    verified: true,
  };
}

function buildCompleteV3Aad(params: {
  backupId: string;
  backupDateAmman: string;
  appVersion: string;
  backupMode: BackupMode;
  exportedAt: string;
  iterations: number;
  salt: string;
}): Uint8Array {
  return new TextEncoder().encode(
    [
      BACKUP_FORMAT_V3,
      BACKUP_SCHEMA_VERSION_V3,
      params.appVersion,
      params.backupId,
      params.backupDateAmman,
      params.backupMode,
      params.exportedAt,
      String(params.iterations),
      params.salt,
    ].join('|')
  );
}

async function computeCompleteV3EnvelopeHash(params: {
  appVersion: string;
  backupId: string;
  backupDateAmman: string;
  backupMode: BackupMode;
  exportedAt: string;
  iterations: number;
  salt: string;
  iv: string;
  payloadSha256: string;
  ciphertext: string;
}): Promise<string> {
  return sha256Hex(
    [
      BACKUP_FORMAT_V3,
      BACKUP_SCHEMA_VERSION_V3,
      params.appVersion,
      params.backupId,
      params.backupDateAmman,
      params.backupMode,
      params.exportedAt,
      String(params.iterations),
      params.salt,
      params.iv,
      params.payloadSha256,
      params.ciphertext,
    ].join('|')
  );
}

/**
 * Builds ONE single unified AES-256-GCM encrypted COMPLETE backup (V3, schema 3.0)
 * containing ALL Firestore collections (including users, invites, ai_interactions,
 * audit_logs, and party_assignment_ledgers) PLUS ALL IndexedDB binary attachments.
 *
 * Fail-closed completeness guarantees:
 * - Refuses to mark complete if ANY `local_device` attachment referenced in Firestore
 *   `documents` is missing from the supplied binary attachments.
 * - Computes & verifies per-file SHA-256 and round-trip Base64 encoding for every binary attachment.
 * - Runs a mandatory full round-trip decryption + outer/inner SHA-256 + every collection +
 *   every binary attachment SHA-256 verification BEFORE returning `verified: true`.
 */
export async function createVerifiedCompleteBackup(params: {
  actor: BackupActor;
  data: CreateBackupSourceData;
  binaryAttachments: RawBinaryAttachmentInput[];
  passphrase: string;
  mode?: BackupMode;
  backupId?: string;
  backupDateAmman?: string;
  startedAt?: string;
  exportedAt?: string;
  appVersion?: string;
  kdfIterations?: number;
}): Promise<CreatedCompleteBackupArtifact> {
  assertOwnerBackupAuthority(params.actor, 'backup');
  const cleanPassphrase = validateBackupPassphrase(params.passphrase);
  const mode: BackupMode = params.mode ?? 'manual';
  const exportedAt = params.exportedAt ?? new Date().toISOString();
  const startedAt = params.startedAt ?? exportedAt;
  const backupDateAmman = params.backupDateAmman ?? formatAmmanDateKey(exportedAt);
  const backupId = params.backupId ?? generateBackupId(backupDateAmman);
  const appVersion = params.appVersion ?? HAMZEHLAW_APP_VERSION;
  const iterations = params.kdfIterations ?? DEFAULT_PBKDF2_ITERATIONS;

  if (!Number.isInteger(iterations) || iterations < MIN_ALLOWED_PBKDF2_ITERATIONS) {
    throw new BackupSecurityError(
      'WEAK_KDF_ITERATIONS',
      `عدد دورات اشتقاق المفتاح غير آمن (الحد الأدنى ${MIN_ALLOWED_PBKDF2_ITERATIONS}).`
    );
  }
  if (!Array.isArray(params.binaryAttachments)) {
    throw new BackupSecurityError(
      'INCOMPLETE_BACKUP_NO_ATTACHMENTS_STORE',
      'لا يمكن اعتماد النسخة الكاملة دون فحص وتضمين مخزن المرفقات الثنائية (IndexedDB).'
    );
  }

  const sanitizeList = (list: Array<Record<string, unknown>> | undefined): Array<Record<string, unknown>> =>
    (Array.isArray(list) ? list : []).map((row) => sanitizeBackupRecord(row as Record<string, unknown>));

  const sanitizedCollections: BackupCollectionsData = {
    clients: sanitizeList(params.data.clients as Array<Record<string, unknown>>),
    opponents: sanitizeList(params.data.opponents as Array<Record<string, unknown>>),
    cases: sanitizeList(params.data.cases as Array<Record<string, unknown>>),
    hearings: sanitizeList(params.data.hearings as Array<Record<string, unknown>>),
    procedures: sanitizeList(params.data.procedures as Array<Record<string, unknown>>),
    documents: sanitizeList(params.data.documents as Array<Record<string, unknown>>),
    judgments: sanitizeList(params.data.judgments as Array<Record<string, unknown>>),
    case_notes: sanitizeList(params.data.caseNotes as Array<Record<string, unknown>>),
    case_timeline: sanitizeList(params.data.timeline as Array<Record<string, unknown>>),
    power_of_attorneys: sanitizeList(params.data.poas as Array<Record<string, unknown>>),
    tasks: sanitizeList(params.data.tasks as Array<Record<string, unknown>>),
    financial_entries: sanitizeList(params.data.financialEntries as Array<Record<string, unknown>>),
  };

  const sanitizedSettings = params.data.settings
    ? sanitizeBackupRecord(params.data.settings as Record<string, unknown>)
    : null;

  const teamUsers = sanitizeList(params.data.users as Array<Record<string, unknown>> | undefined);
  const teamInvites = sanitizeList(params.data.invites as Array<Record<string, unknown>> | undefined);
  const aiInteractions = sanitizeList(params.data.aiInteractions as Array<Record<string, unknown>> | undefined);
  const auditLogs = sanitizeList(params.data.auditLogs as Array<Record<string, unknown>> | undefined);
  const partyAssignmentLedgers = sanitizeList(
    params.data.partyAssignmentLedgers as Array<Record<string, unknown>> | undefined
  );

  // Verify binary attachments & enforce 100% completeness against Firestore local_device references
  const attachmentsManifest: CompleteBackupAttachmentManifestItem[] = [];
  const attachmentFiles: CompleteBackupAttachmentBinaryEntry[] = [];
  const seenAttachmentIds = new Set<string>();
  let attachmentsTotalBytes = 0;

  for (const item of params.binaryAttachments) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || !(item.bytes instanceof Uint8Array)) {
      throw new BackupSecurityError(
        'CORRUPTED_LOCAL_ATTACHMENT',
        'تم اكتشاف مرفق ثنائي تالف أثناء إعداد النسخة الكاملة — تم إيقاف العملية.'
      );
    }
    if (seenAttachmentIds.has(item.id)) {
      throw new BackupSecurityError('DUPLICATE_ATTACHMENT_ID', `معرّف مرفق مكرر (${item.id}).`);
    }
    seenAttachmentIds.add(item.id);

    const actualSize = item.bytes.byteLength;
    if (typeof item.sizeBytes === 'number' && item.sizeBytes >= 0 && item.sizeBytes !== actualSize) {
      throw new BackupSecurityError(
        'ATTACHMENT_SIZE_MISMATCH',
        `حجم المرفق (${item.name}) الفعلي (${actualSize} بايت) لا يطابق الحجم المسجّل (${item.sizeBytes} بايت).`
      );
    }

    const fileSha256 = await sha256BytesHex(item.bytes);
    const b64 = bytesToBase64(item.bytes);
    const roundtripBytes = base64ToBytes(b64);
    const roundtripSha = await sha256BytesHex(roundtripBytes);
    if (roundtripBytes.byteLength !== actualSize || roundtripSha !== fileSha256) {
      throw new BackupSecurityError(
        'ATTACHMENT_VERIFY_FAILED',
        `فشل التحقق من بصمة المرفق (${item.name}) قبل تضمينه في النسخة الكاملة.`
      );
    }

    attachmentsTotalBytes += actualSize;
    attachmentsManifest.push({
      attachmentId: item.id,
      name: item.name || item.id,
      mimeType: item.mimeType || 'application/octet-stream',
      sizeBytes: actualSize,
      savedAt: item.savedAt || exportedAt,
      sha256: fileSha256,
    });
    attachmentFiles.push({
      attachmentId: item.id,
      dataBase64: b64,
    });
  }

  // Strict completeness gate: EVERY local_device attachment referenced in Firestore MUST exist in binaryAttachments!
  const localAttachmentRefs = inspectBackupLocalAttachmentRefs(sanitizedCollections.documents);
  const missingReferenced = localAttachmentRefs.filter((ref) => !seenAttachmentIds.has(ref.attachmentId));
  if (missingReferenced.length > 0) {
    const sampleNames = missingReferenced
      .slice(0, 3)
      .map((r) => r.name || r.attachmentId)
      .join('، ');
    throw new BackupSecurityError(
      'INCOMPLETE_BACKUP_MISSING_BINARY_ATTACHMENTS',
      `لا يمكن اعتماد النسخة الكاملة لأن ${missingReferenced.length} مرفق ثنائي مرتبط بالمستندات غير موجود محلياً على هذا المتصفح (${sampleNames}). يُرجى إنشاء النسخة من الجهاز الذي يحتوي على المرفقات أو استيراد خزنة المرفقات أولاً.`
    );
  }

  const collectionCounts = computeCollectionCounts(sanitizedCollections);
  const totalRecords = Object.values(collectionCounts).reduce((sum, n) => sum + n, 0);
  const totalAllFirestoreDocs =
    totalRecords +
    (sanitizedSettings ? 1 : 0) +
    teamUsers.length +
    teamInvites.length +
    aiInteractions.length +
    auditLogs.length +
    partyAssignmentLedgers.length;

  const officeNameRaw =
    sanitizedSettings && typeof sanitizedSettings.officeName === 'string' && sanitizedSettings.officeName.trim()
      ? sanitizedSettings.officeName.trim()
      : 'مكتب المحامي حمزه الشرعة';

  const payload: BackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION_V3,
    appVersion,
    backupId,
    backupDateAmman,
    startedAt,
    completedAt: exportedAt,
    officeName: officeNameRaw,
    exportedAt,
    exportedBy: params.actor.email,
    exportedByUid: params.actor.uid,
    backupMode: mode,
    authScopeNoticeAr: FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR,
    officeSettings: sanitizedSettings,
    teamMetadataSnapshot: {
      users: teamUsers,
      invites: teamInvites,
    },
    extraCollections: {
      ai_interactions: aiInteractions,
      audit_logs: auditLogs,
      party_assignment_ledgers: partyAssignmentLedgers,
    },
    binaryAttachments: {
      schemaVersion: '1.0',
      totalFiles: attachmentsManifest.length,
      totalBytes: attachmentsTotalBytes,
      manifest: attachmentsManifest,
      files: attachmentFiles,
    },
    manifest: {
      totalRecords,
      collectionCounts,
      includesOfficeSettings: Boolean(sanitizedSettings),
      includesTeamMetadata: true,
      includesFirestoreData: true,
      includesBinaryAttachments: true,
      completenessVerified: true,
      localAttachmentRefsCount: localAttachmentRefs.length,
      appVersion,
      schemaVersion: BACKUP_SCHEMA_VERSION_V3,
      usersCount: teamUsers.length,
      invitesCount: teamInvites.length,
      aiInteractionsCount: aiInteractions.length,
      auditLogsCount: auditLogs.length,
      partyAssignmentLedgersCount: partyAssignmentLedgers.length,
      attachmentsCount: attachmentsManifest.length,
      attachmentsTotalBytes,
      attachmentsManifest,
    },
    collections: sanitizedCollections,
  };

  // Pre-encryption security audit on Firestore metadata (skip base64 binary file payloads to avoid false JWT matches)
  const payloadWithoutRawBinaries = {
    ...payload,
    binaryAttachments: {
      ...payload.binaryAttachments,
      files: [],
    },
  };
  const secretFindings = findForbiddenSecretsInPayload(payloadWithoutRawBinaries);
  if (secretFindings.length > 0) {
    throw new BackupSecurityError(
      'SECRET_LEAK_BLOCKED',
      `تم إيقاف النسخ الاحتياطي الكامل لاكتشاف حقول أو قيم حساسة غير مسموح بتصديرها (${secretFindings.length}).`
    );
  }

  const canonicalPlaintext = JSON.stringify(payload);
  const payloadSha256 = await sha256Hex(canonicalPlaintext);

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const saltB64 = toBase64(salt);
  const ivB64 = toBase64(iv);

  const aad = buildCompleteV3Aad({
    backupId,
    backupDateAmman,
    appVersion,
    backupMode: mode,
    exportedAt,
    iterations,
    salt: saltB64,
  });

  const aesKey = await deriveAesGcmKey(cleanPassphrase, salt, iterations);
  const cipherBuf = await getSubtleCrypto().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad as BufferSource },
    aesKey,
    new TextEncoder().encode(canonicalPlaintext)
  );
  const ciphertextB64 = toBase64(new Uint8Array(cipherBuf));

  const envelopeSha256 = await computeCompleteV3EnvelopeHash({
    appVersion,
    backupId,
    backupDateAmman,
    backupMode: mode,
    exportedAt,
    iterations,
    salt: saltB64,
    iv: ivB64,
    payloadSha256,
    ciphertext: ciphertextB64,
  });

  const envelope: EncryptedCompleteBackupEnvelopeV3 = {
    format: BACKUP_FORMAT_V3,
    schemaVersion: BACKUP_SCHEMA_VERSION_V3,
    appVersion,
    backupId,
    backupDateAmman,
    encrypted: true,
    includesFirestoreData: true,
    includesBinaryAttachments: true,
    backupMode: mode,
    exportedAt,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: saltB64,
    },
    cipher: {
      name: 'AES-256-GCM',
      iv: ivB64,
    },
    payloadSha256,
    envelopeSha256,
    ciphertext: ciphertextB64,
  };

  const serializedEnvelope = JSON.stringify(envelope, null, 2);

  // MANDATORY FULL ROUND-TRIP VERIFICATION (outer SHA-256 + AES-GCM + inner SHA-256 + Firestore + every binary attachment SHA-256!)
  const verified = await verifyAndDecryptBackup(serializedEnvelope, cleanPassphrase);
  if (
    !verified.checksumValid ||
    verified.format !== BACKUP_FORMAT_V3 ||
    verified.payloadSha256 !== payloadSha256 ||
    verified.envelopeSha256 !== envelopeSha256 ||
    verified.totalRecords !== totalRecords ||
    !verified.includesBinaryAttachments ||
    verified.attachmentsCount !== attachmentsManifest.length ||
    verified.attachmentsTotalBytes !== attachmentsTotalBytes
  ) {
    throw new BackupSecurityError(
      'ROUNDTRIP_VERIFICATION_FAILED',
      'فشل التحقق الذاتي الكامل من النسخة الاحتياطية بعد التشفير — تم إلغاء العملية.'
    );
  }

  return {
    format: BACKUP_FORMAT_V3,
    schemaVersion: BACKUP_SCHEMA_VERSION_V3,
    appVersion,
    backupId,
    backupDateAmman,
    includesFirestoreData: true,
    includesBinaryAttachments: true,
    fileName: formatBackupFileName(exportedAt, mode, envelopeSha256.slice(0, 8), true),
    content: serializedEnvelope,
    exportedAt,
    payloadSha256,
    envelopeSha256,
    totalRecords,
    totalAllFirestoreDocs,
    collectionCounts,
    attachmentsCount: attachmentsManifest.length,
    attachmentsTotalBytes,
    attachmentsManifest,
    extraCollectionCounts: {
      users: teamUsers.length,
      invites: teamInvites.length,
      ai_interactions: aiInteractions.length,
      audit_logs: auditLogs.length,
      party_assignment_ledgers: partyAssignmentLedgers.length,
    },
    verified: true,
  };
}

/**
 * Strictly parses, verifies SHA-256 integrity, decrypts AES-256-GCM, and validates
 * schema & manifest counts. Fails closed on ANY missing checksum, corruption,
 * tampered byte, wrong passphrase, or incompatible schema version.
 */
export async function verifyAndDecryptBackup(
  rawText: string,
  passphrase?: string
): Promise<VerifiedBackupResult> {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    throw new BackupSecurityError('EMPTY_BACKUP_FILE', 'ملف النسخة الاحتياطية فارغ أو غير قابل للقراءة.');
  }

  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(rawText);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('Root JSON must be an object');
    }
    parsed = obj as Record<string, unknown>;
  } catch {
    throw new BackupSecurityError('INVALID_JSON', 'ملف النسخة الاحتياطية تالف ولا يحتوي على بنية JSON صالحة.');
  }

  const format = typeof parsed.format === 'string' ? parsed.format : '';

  // --- FORMAT V3 (Complete Unified Backup: All Firestore + All IndexedDB Binary Attachments) ---
  if (format === BACKUP_FORMAT_V3) {
    const schemaVersion = typeof parsed.schemaVersion === 'string' ? parsed.schemaVersion : '';
    const appVersion = typeof parsed.appVersion === 'string' ? parsed.appVersion : '';
    const backupId = typeof parsed.backupId === 'string' ? parsed.backupId : '';
    const backupDateAmman = typeof parsed.backupDateAmman === 'string' ? parsed.backupDateAmman : '';
    const backupMode: BackupMode =
      parsed.backupMode === 'daily_auto_activity'
        ? 'daily_auto_activity'
        : parsed.backupMode === 'daily_scheduled'
          ? 'daily_scheduled'
          : 'manual';
    const exportedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '';
    const kdf = parsed.kdf as Record<string, unknown> | undefined;
    const cipher = parsed.cipher as Record<string, unknown> | undefined;
    const payloadSha256 = typeof parsed.payloadSha256 === 'string' ? parsed.payloadSha256 : '';
    const envelopeSha256 = typeof parsed.envelopeSha256 === 'string' ? parsed.envelopeSha256 : '';
    const ciphertext = typeof parsed.ciphertext === 'string' ? parsed.ciphertext : '';

    if (
      parsed.encrypted !== true ||
      parsed.includesFirestoreData !== true ||
      parsed.includesBinaryAttachments !== true ||
      schemaVersion !== BACKUP_SCHEMA_VERSION_V3 ||
      !appVersion ||
      !backupId ||
      !/^\d{4}-\d{2}-\d{2}$/.test(backupDateAmman) ||
      !exportedAt ||
      !kdf ||
      kdf.name !== 'PBKDF2' ||
      kdf.hash !== 'SHA-256' ||
      typeof kdf.iterations !== 'number' ||
      kdf.iterations < MIN_ALLOWED_PBKDF2_ITERATIONS ||
      typeof kdf.salt !== 'string' ||
      !cipher ||
      cipher.name !== 'AES-256-GCM' ||
      typeof cipher.iv !== 'string' ||
      !/^[a-f0-9]{64}$/.test(payloadSha256) ||
      !/^[a-f0-9]{64}$/.test(envelopeSha256) ||
      !ciphertext
    ) {
      throw new BackupSecurityError(
        'CORRUPTED_ENVELOPE',
        'غلاف النسخة الاحتياطية الكاملة (V3) ناقص أو تالف أو غير مكتمل.'
      );
    }

    const expectedEnvelopeHash = await computeCompleteV3EnvelopeHash({
      appVersion,
      backupId,
      backupDateAmman,
      backupMode,
      exportedAt,
      iterations: kdf.iterations,
      salt: kdf.salt,
      iv: cipher.iv,
      payloadSha256,
      ciphertext,
    });
    if (expectedEnvelopeHash !== envelopeSha256) {
      throw new BackupSecurityError(
        'ENVELOPE_TAMPERED',
        'فشل التحقق من بصمة سلامة الملف (SHA-256): يبدو أن النسخة تالفة أو تم تعديلها.'
      );
    }

    const cleanPassphrase = typeof passphrase === 'string' ? passphrase.trim() : '';
    if (!cleanPassphrase) {
      throw new BackupSecurityError(
        'PASSPHRASE_REQUIRED',
        'هذه النسخة مشفّرة (AES-256-GCM) — يُرجى إدخال كلمة مرور فك التشفير.'
      );
    }

    const saltBytes = fromBase64(kdf.salt);
    const ivBytes = fromBase64(cipher.iv);
    const cipherBytes = fromBase64(ciphertext);
    const aad = buildCompleteV3Aad({
      backupId,
      backupDateAmman,
      appVersion,
      backupMode,
      exportedAt,
      iterations: kdf.iterations,
      salt: kdf.salt,
    });

    let plaintext: string;
    try {
      const key = await deriveAesGcmKey(cleanPassphrase, saltBytes, kdf.iterations);
      const plainBuf = await getSubtleCrypto().decrypt(
        { name: 'AES-GCM', iv: ivBytes as BufferSource, additionalData: aad as BufferSource },
        key,
        cipherBytes as BufferSource
      );
      plaintext = new TextDecoder().decode(plainBuf);
    } catch {
      throw new BackupSecurityError(
        'DECRYPTION_FAILED',
        'فشل فك التشفير: كلمة المرور غير صحيحة أو تم العبث بمحتوى النسخة الاحتياطية.'
      );
    }

    const computedPayloadSha = await sha256Hex(plaintext);
    if (computedPayloadSha !== payloadSha256) {
      throw new BackupSecurityError(
        'PAYLOAD_CHECKSUM_MISMATCH',
        'بصمة SHA-256 للمحتوى غير مطابقة — تم رفض النسخة الاحتياطية.'
      );
    }

    let payload: BackupPayload;
    try {
      payload = JSON.parse(plaintext) as BackupPayload;
    } catch {
      throw new BackupSecurityError('CORRUPTED_PAYLOAD', 'المحتوى المفكوك ليس بصيغة JSON صالحة.');
    }

    return await validateDecryptedPayloadAsync(payload, {
      format: BACKUP_FORMAT_V3,
      appVersion,
      backupId,
      backupDateAmman,
      encrypted: true,
      backupMode,
      payloadSha256,
      envelopeSha256,
      requireBinaryAttachments: true,
    });
  }

  // --- FORMAT V2 (Mandatory AES-256-GCM + AAD + Double SHA-256) ---
  if (format === BACKUP_FORMAT_V2) {
    const schemaVersion = typeof parsed.schemaVersion === 'string' ? parsed.schemaVersion : '';
    const backupMode: BackupMode =
      parsed.backupMode === 'daily_auto_activity'
        ? 'daily_auto_activity'
        : parsed.backupMode === 'daily_scheduled'
          ? 'daily_scheduled'
          : 'manual';
    const exportedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '';
    const kdf = parsed.kdf as Record<string, unknown> | undefined;
    const cipher = parsed.cipher as Record<string, unknown> | undefined;
    const payloadSha256 = typeof parsed.payloadSha256 === 'string' ? parsed.payloadSha256 : '';
    const envelopeSha256 = typeof parsed.envelopeSha256 === 'string' ? parsed.envelopeSha256 : '';
    const ciphertext = typeof parsed.ciphertext === 'string' ? parsed.ciphertext : '';

    if (
      parsed.encrypted !== true ||
      !SUPPORTED_BACKUP_SCHEMA_VERSIONS.has(schemaVersion) ||
      !exportedAt ||
      !kdf ||
      kdf.name !== 'PBKDF2' ||
      kdf.hash !== 'SHA-256' ||
      typeof kdf.iterations !== 'number' ||
      kdf.iterations < MIN_ALLOWED_PBKDF2_ITERATIONS ||
      typeof kdf.salt !== 'string' ||
      !cipher ||
      cipher.name !== 'AES-256-GCM' ||
      typeof cipher.iv !== 'string' ||
      !/^[a-f0-9]{64}$/.test(payloadSha256) ||
      !/^[a-f0-9]{64}$/.test(envelopeSha256) ||
      !ciphertext
    ) {
      throw new BackupSecurityError(
        'CORRUPTED_ENVELOPE',
        'غلاف النسخة الاحتياطية المشفّرة ناقص أو تالف أو يستخدم إعدادات غير مدعومة.'
      );
    }

    // 1. Verify outer envelope SHA-256 BEFORE decryption
    const expectedEnvelopeHash = await computeEnvelopeIntegrityHash({
      format: BACKUP_FORMAT_V2,
      schemaVersion,
      backupMode,
      exportedAt,
      iterations: kdf.iterations,
      salt: kdf.salt,
      iv: cipher.iv,
      payloadSha256,
      ciphertext,
    });
    if (expectedEnvelopeHash !== envelopeSha256) {
      throw new BackupSecurityError(
        'ENVELOPE_TAMPERED',
        'فشل التحقق من بصمة سلامة الملف (SHA-256): يبدو أن النسخة تالفة أو تم تعديلها.'
      );
    }

    const cleanPassphrase = typeof passphrase === 'string' ? passphrase.trim() : '';
    if (!cleanPassphrase) {
      throw new BackupSecurityError(
        'PASSPHRASE_REQUIRED',
        'هذه النسخة مشفّرة (AES-256-GCM) — يُرجى إدخال كلمة مرور فك التشفير.'
      );
    }

    const saltBytes = fromBase64(kdf.salt);
    const ivBytes = fromBase64(cipher.iv);
    const cipherBytes = fromBase64(ciphertext);
    const aad = buildEnvelopeAad({
      format: BACKUP_FORMAT_V2,
      schemaVersion,
      backupMode,
      exportedAt,
      iterations: kdf.iterations,
      salt: kdf.salt,
    });

    let plaintext: string;
    try {
      const key = await deriveAesGcmKey(cleanPassphrase, saltBytes, kdf.iterations);
      const plainBuf = await getSubtleCrypto().decrypt(
        { name: 'AES-GCM', iv: ivBytes as BufferSource, additionalData: aad as BufferSource },
        key,
        cipherBytes as BufferSource
      );
      plaintext = new TextDecoder().decode(plainBuf);
    } catch {
      throw new BackupSecurityError(
        'DECRYPTION_FAILED',
        'فشل فك التشفير: كلمة المرور غير صحيحة أو تم العبث بمحتوى النسخة الاحتياطية.'
      );
    }

    // 2. Verify inner plaintext SHA-256
    const computedPayloadSha = await sha256Hex(plaintext);
    if (computedPayloadSha !== payloadSha256) {
      throw new BackupSecurityError(
        'PAYLOAD_CHECKSUM_MISMATCH',
        'بصمة SHA-256 للمحتوى غير مطابقة — تم رفض النسخة الاحتياطية.'
      );
    }

    let payload: BackupPayload;
    try {
      payload = JSON.parse(plaintext) as BackupPayload;
    } catch {
      throw new BackupSecurityError('CORRUPTED_PAYLOAD', 'المحتوى المفكوك ليس بصيغة JSON صالحة.');
    }

    return await validateDecryptedPayloadAsync(payload, {
      format: BACKUP_FORMAT_V2,
      encrypted: true,
      backupMode,
      payloadSha256,
      envelopeSha256,
    });
  }

  // --- LEGACY V1 SUPPORT (Strictly fail-closed: checksumSha256 is mandatory!) ---
  if (format === BACKUP_FORMAT_LEGACY_V1_ENC || parsed.encrypted === true) {
    const checksumSha256 = typeof parsed.checksumSha256 === 'string' ? parsed.checksumSha256 : '';
    const salt = typeof parsed.salt === 'string' ? parsed.salt : '';
    const iv = typeof parsed.iv === 'string' ? parsed.iv : '';
    const ciphertext = typeof parsed.ciphertext === 'string' ? parsed.ciphertext : '';

    if (!/^[a-f0-9]{64}$/.test(checksumSha256) || !salt || !iv || !ciphertext) {
      throw new BackupSecurityError(
        'CORRUPTED_LEGACY_BACKUP',
        'ملف النسخة الاحتياطية (إصدار 1) يفتقر إلى بصمة التحقق أو حقول التشفير المطلوبة.'
      );
    }
    const cleanPassphrase = typeof passphrase === 'string' ? passphrase.trim() : '';
    if (!cleanPassphrase) {
      throw new BackupSecurityError(
        'PASSPHRASE_REQUIRED',
        'هذه النسخة مشفّرة — يُرجى إدخال كلمة مرور فك التشفير.'
      );
    }
    let plaintext: string;
    try {
      const key = await deriveAesGcmKey(cleanPassphrase, fromBase64(salt), LEGACY_PBKDF2_ITERATIONS);
      const plainBuf = await getSubtleCrypto().decrypt(
        { name: 'AES-GCM', iv: fromBase64(iv) as BufferSource },
        key,
        fromBase64(ciphertext) as BufferSource
      );
      plaintext = new TextDecoder().decode(plainBuf);
    } catch {
      throw new BackupSecurityError(
        'DECRYPTION_FAILED',
        'فشل فك تشفير النسخة الاحتياطية: كلمة المرور غير صحيحة أو الملف تالف.'
      );
    }
    const computed = await sha256Hex(plaintext);
    if (computed !== checksumSha256) {
      throw new BackupSecurityError(
        'PAYLOAD_CHECKSUM_MISMATCH',
        'بصمة SHA-256 غير مطابقة — تم اكتشاف تلف أو تعديل في النسخة.'
      );
    }
    const payload = JSON.parse(plaintext) as BackupPayload;
    return await validateDecryptedPayloadAsync(payload, {
      format: BACKUP_FORMAT_LEGACY_V1_ENC,
      encrypted: true,
      backupMode: 'manual',
      payloadSha256: computed,
    });
  }

  if (format === BACKUP_FORMAT_LEGACY_V1_PLAIN && parsed.payload && typeof parsed.payload === 'object') {
    const checksumSha256 = typeof parsed.checksumSha256 === 'string' ? parsed.checksumSha256 : '';
    if (!/^[a-f0-9]{64}$/.test(checksumSha256)) {
      throw new BackupSecurityError(
        'MISSING_CHECKSUM',
        'ملف النسخة الاحتياطية لا يحتوي على بصمة SHA-256 صالحة — لا يمكن الوثوق بسلامته.'
      );
    }
    const serialized = JSON.stringify(parsed.payload, null, 2);
    const computed = await sha256Hex(serialized);
    if (computed !== checksumSha256) {
      throw new BackupSecurityError(
        'PAYLOAD_CHECKSUM_MISMATCH',
        'بصمة SHA-256 غير مطابقة — تم اكتشاف تلف أو تعديل في النسخة.'
      );
    }
    return await validateDecryptedPayloadAsync(parsed.payload as BackupPayload, {
      format: BACKUP_FORMAT_LEGACY_V1_PLAIN,
      encrypted: false,
      backupMode: 'manual',
      payloadSha256: computed,
    });
  }

  throw new BackupSecurityError('UNSUPPORTED_FORMAT', 'صيغة ملف النسخة الاحتياطية غير مدعومة أو غير صالحة.');
}

async function validateDecryptedPayloadAsync(
  payload: BackupPayload,
  meta: {
    format: string;
    appVersion?: string;
    backupId?: string;
    backupDateAmman?: string;
    encrypted: boolean;
    backupMode: BackupMode;
    payloadSha256: string;
    envelopeSha256?: string;
    requireBinaryAttachments?: boolean;
  }
): Promise<VerifiedBackupResult> {
  if (!payload || typeof payload !== 'object' || !payload.collections || typeof payload.collections !== 'object') {
    throw new BackupSecurityError('INVALID_PAYLOAD_STRUCTURE', 'بنية بيانات النسخة الاحتياطية غير صالحة.');
  }
  if (!SUPPORTED_BACKUP_SCHEMA_VERSIONS.has(String(payload.schemaVersion))) {
    throw new BackupSecurityError(
      'INCOMPATIBLE_SCHEMA_VERSION',
      `إصدار النسخة الاحتياطية (${String(payload.schemaVersion)}) غير متوافق مع هذا الإصدار من النظام.`
    );
  }
  if (typeof payload.exportedAt !== 'string' || Number.isNaN(Date.parse(payload.exportedAt))) {
    throw new BackupSecurityError('INVALID_EXPORT_TIMESTAMP', 'تاريخ إنشاء النسخة الاحتياطية غير صالح.');
  }

  // Normalize legacy v1.1 caseTimelineSnapshot into collections.case_timeline
  if (!Array.isArray(payload.collections.case_timeline) && Array.isArray(payload.caseTimelineSnapshot)) {
    payload.collections.case_timeline = payload.caseTimelineSnapshot;
  }

  for (const colName of RESTORABLE_BACKUP_COLLECTIONS) {
    const val = payload.collections[colName];
    if (val !== undefined && !Array.isArray(val)) {
      throw new BackupSecurityError(
        'INVALID_COLLECTION_ARRAY',
        `بيانات المجموعة (${colName}) في النسخة الاحتياطية تالفة.`
      );
    }
  }

  const collectionCounts = computeCollectionCounts(payload.collections);
  const totalRecords = Object.values(collectionCounts).reduce((sum, n) => sum + n, 0);

  // If v2/v3 manifest is present, verify exact per-collection counts match!
  if (payload.manifest) {
    if (payload.manifest.totalRecords !== totalRecords) {
      throw new BackupSecurityError(
        'MANIFEST_COUNT_MISMATCH',
        'عدد السجلات الفعلي لا يطابق فهرس النسخة الاحتياطية — الملف غير مكتمل أو تالف.'
      );
    }
    for (const colName of RESTORABLE_BACKUP_COLLECTIONS) {
      const expectedCount = payload.manifest.collectionCounts?.[colName] ?? 0;
      if (expectedCount !== collectionCounts[colName]) {
        throw new BackupSecurityError(
          'MANIFEST_COLLECTION_MISMATCH',
          `عدم تطابق عدد السجلات في المجموعة (${colName}) مع فهرس النسخة.`
        );
      }
    }
  }

  // Verify embedded binary attachments section when present or required (V3 complete backup)
  let includesBinaryAttachments = false;
  let attachmentsCount = 0;
  let attachmentsTotalBytes = 0;
  let decodedAttachments:
    | Map<string, { meta: CompleteBackupAttachmentManifestItem; bytes: Uint8Array }>
    | undefined;

  if (meta.requireBinaryAttachments || payload.binaryAttachments) {
    const bin = payload.binaryAttachments;
    if (
      !bin ||
      typeof bin !== 'object' ||
      !Array.isArray(bin.manifest) ||
      !Array.isArray(bin.files) ||
      bin.manifest.length !== bin.totalFiles ||
      bin.files.length !== bin.manifest.length
    ) {
      throw new BackupSecurityError(
        'INCOMPLETE_BINARY_ATTACHMENTS_SECTION',
        'قسم المرفقات الثنائية داخل النسخة الكاملة ناقص أو تالف — تم رفض النسخة.'
      );
    }

    const filesById = new Map<string, string>();
    for (const entry of bin.files) {
      if (!entry || typeof entry.attachmentId !== 'string' || typeof entry.dataBase64 !== 'string') {
        throw new BackupSecurityError(
          'CORRUPTED_BACKUP_ATTACHMENT_ENTRY',
          'أحد المرفقات الثنائية داخل النسخة الكاملة تالف.'
        );
      }
      filesById.set(entry.attachmentId, entry.dataBase64);
    }

    decodedAttachments = new Map();
    let verifiedBytes = 0;
    for (const itemMeta of bin.manifest) {
      if (
        !itemMeta ||
        typeof itemMeta.attachmentId !== 'string' ||
        !itemMeta.attachmentId.trim() ||
        typeof itemMeta.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(itemMeta.sha256) ||
        typeof itemMeta.sizeBytes !== 'number' ||
        itemMeta.sizeBytes < 0
      ) {
        throw new BackupSecurityError(
          'INVALID_BACKUP_ATTACHMENT_MANIFEST',
          'بيانات فهرس أحد المرفقات الثنائية داخل النسخة غير صالحة.'
        );
      }
      const b64 = filesById.get(itemMeta.attachmentId);
      if (b64 === undefined) {
        throw new BackupSecurityError(
          'MISSING_BACKUP_ATTACHMENT_DATA',
          `بيانات المرفق الثنائي (${itemMeta.name}) مفقودة من النسخة الكاملة.`
        );
      }
      const bytes = base64ToBytes(b64);
      if (bytes.byteLength !== itemMeta.sizeBytes) {
        throw new BackupSecurityError(
          'BACKUP_ATTACHMENT_SIZE_MISMATCH',
          `حجم المرفق (${itemMeta.name}) لا يطابق الفهرس.`
        );
      }
      const actualSha = await sha256BytesHex(bytes);
      if (actualSha !== itemMeta.sha256) {
        throw new BackupSecurityError(
          'BACKUP_ATTACHMENT_CHECKSUM_MISMATCH',
          `بصمة SHA-256 للمرفق (${itemMeta.name}) غير مطابقة — تم رفض النسخة.`
        );
      }
      verifiedBytes += bytes.byteLength;
      decodedAttachments.set(itemMeta.attachmentId, { meta: itemMeta, bytes });
    }

    if (verifiedBytes !== bin.totalBytes) {
      throw new BackupSecurityError(
        'BACKUP_ATTACHMENT_TOTAL_BYTES_MISMATCH',
        'إجمالي حجم المرفقات الثنائية لا يطابق فهرس النسخة الكاملة.'
      );
    }

    // Also verify completeness against Firestore local_device references inside V3 backup
    if (meta.requireBinaryAttachments) {
      const refs = inspectBackupLocalAttachmentRefs(
        payload.collections.documents as Array<Record<string, unknown>>
      );
      const missingRef = refs.find((r) => !decodedAttachments!.has(r.attachmentId));
      if (missingRef) {
        throw new BackupSecurityError(
          'INCOMPLETE_V3_MISSING_REFERENCED_ATTACHMENT',
          `النسخة غير مكتملة: المرفق المرتبط (${missingRef.name}) مفقود من قسم المرفقات الثنائية.`
        );
      }
    }

    includesBinaryAttachments = true;
    attachmentsCount = bin.totalFiles;
    attachmentsTotalBytes = verifiedBytes;
  }

  const extraCollectionCounts = {
    users: Array.isArray(payload.teamMetadataSnapshot?.users) ? payload.teamMetadataSnapshot.users.length : 0,
    invites: Array.isArray(payload.teamMetadataSnapshot?.invites)
      ? payload.teamMetadataSnapshot.invites.length
      : 0,
    ai_interactions: Array.isArray(payload.extraCollections?.ai_interactions)
      ? payload.extraCollections.ai_interactions.length
      : 0,
    audit_logs: Array.isArray(payload.extraCollections?.audit_logs)
      ? payload.extraCollections.audit_logs.length
      : 0,
    party_assignment_ledgers: Array.isArray(payload.extraCollections?.party_assignment_ledgers)
      ? payload.extraCollections.party_assignment_ledgers.length
      : 0,
  };

  return {
    format: meta.format,
    schemaVersion: payload.schemaVersion,
    appVersion: payload.appVersion ?? meta.appVersion,
    backupId: payload.backupId ?? meta.backupId,
    backupDateAmman: payload.backupDateAmman ?? meta.backupDateAmman,
    encrypted: meta.encrypted,
    backupMode: payload.backupMode ?? meta.backupMode,
    payload,
    checksumValid: true,
    payloadSha256: meta.payloadSha256,
    envelopeSha256: meta.envelopeSha256,
    collectionCounts,
    totalRecords,
    includesBinaryAttachments,
    attachmentsCount,
    attachmentsTotalBytes,
    ...(decodedAttachments ? { decodedAttachments } : {}),
    extraCollectionCounts,
  };
}

const ALLOWED_CLIENT_TYPES = new Set(['individual', 'company', 'government']);
const ALLOWED_CLIENT_STATUSES = new Set(['active', 'inactive', 'archived']);
const ALLOWED_CASE_TYPES = new Set([
  'civil', 'commercial', 'criminal', 'labor', 'execution', 'administrative',
  'sharia', 'rent', 'tax_customs', 'arbitration', 'consultation',
]);
const ALLOWED_COURT_LEVELS = new Set([
  'magistrate', 'first_instance', 'appeal', 'cassation', 'administrative',
  'high_admin', 'execution', 'major_felonies', 'sharia', 'arbitration',
]);
const ALLOWED_CLIENT_ROLES = new Set([
  'plaintiff', 'defendant', 'appellant', 'appellee', 'creditor', 'debtor', 'complainant', 'accused',
]);
const ALLOWED_CASE_STATUSES = new Set([
  'preparing', 'active', 'postponed', 'reserved_for_judgment', 'judgment_issued',
  'under_appeal', 'in_execution', 'closed', 'archived',
]);
const ALLOWED_CONFIDENTIALITY = new Set(['normal', 'restricted', 'owner_only']);
const ALLOWED_HEARING_STATUSES = new Set(['scheduled', 'attended', 'postponed', 'cancelled']);
const ALLOWED_PROCEDURE_TYPES = new Set([
  'filing', 'notification', 'memorandum', 'evidence', 'appeal_deadline',
  'execution_action', 'police_prosecution', 'other',
]);
const ALLOWED_PROCEDURE_STATUSES = new Set(['pending', 'in_progress', 'completed', 'overdue', 'cancelled']);
const ALLOWED_DOC_CATEGORIES = new Set([
  'pleading', 'evidence', 'contract', 'poa', 'judgment', 'notification',
  'correspondence', 'id_document', 'receipt', 'ai_draft', 'other',
]);
const ALLOWED_STORAGE_MODES = new Set(['external_link', 'physical_archive_ref', 'firebase_storage']);
const ALLOWED_AI_STATUSES = new Set(['never_sent', 'analyzed_redacted', 'analyzed_with_consent']);
const ALLOWED_RULING_TYPES = new Set(['final', 'preliminary', 'in_absentia', 'contested', 'settlement']);
const ALLOWED_RULING_OUTCOMES = new Set(['favorable', 'partially_favorable', 'unfavorable', 'dismissed', 'settled']);
const ALLOWED_NOTE_VISIBILITY = new Set(['case_team', 'lawyers_only', 'owner_only']);
const ALLOWED_TIMELINE_TYPES = new Set([
  'case_created', 'status_changed', 'hearing_added', 'hearing_completed',
  'procedure_added', 'procedure_completed', 'document_added', 'judgment_issued',
  'financial_entry', 'poa_linked', 'note_added',
]);
const ALLOWED_POA_TYPES = new Set(['general', 'special_case', 'private_transaction']);
const ALLOWED_POA_STATUSES = new Set(['active', 'expired', 'revoked']);
const ALLOWED_TASK_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);
const ALLOWED_TASK_STATUSES = new Set(['todo', 'in_progress', 'in_review', 'done', 'cancelled']);
const ALLOWED_FIN_TYPES = new Set(['fee_agreement', 'fee_payment', 'court_expense', 'office_expense', 'refund']);
const ALLOWED_PAY_METHODS = new Set(['cash', 'bank_transfer', 'cheque', 'cliq', 'other']);

function isNonEmptyString(v: unknown, maxLen: number): boolean {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= maxLen;
}

function isOptionalBoundedString(v: unknown, maxLen: number): boolean {
  return v === undefined || (typeof v === 'string' && v.length <= maxLen);
}

export const LEGACY_OFFICE_SETTINGS_SENSITIVE_BACKUP_KEYS = [
  'lastBackupStatus',
  'lastBackupMode',
  'lastBackupFileName',
  'lastBackupChecksum',
  'lastBackupRecordCount',
  'lastBackupError',
  'lastDailyBackupAt',
  'dailyBackupRetainedCount',
] as const;

const ALLOWED_OFFICE_SETTINGS_KEYS = new Set<string>([
  'id',
  'officeName',
  'appDisplayName',
  'barAssociationNumber',
  'phone',
  'email',
  'address',
  'city',
  'taxNumber',
  'currency',
  'trashRetentionDays',
  'closedCaseArchiveYears',
  'auditLogRetentionYears',
  'aiEnabled',
  'aiRequirePiiRedaction',
  'aiAllowLegislationWebSearch',
  'aiCrossBorderNoticeAccepted',
  'storageMode',
  'lastBackupAt',
  'updatedAt',
  'updatedBy',
  // Legacy keys stripped automatically during Phase 4 restore so older backups remain readable
  ...LEGACY_OFFICE_SETTINGS_SENSITIVE_BACKUP_KEYS,
]);

const ALLOWED_KEYS_BY_COLLECTION: Record<RestorableBackupCollection, Set<string>> = {
  clients: new Set([
    'id',
    'clientCode', 'clientType', 'fullName', 'nationalOrCommercialId', 'phone',
    'secondaryPhone', 'email', 'address', 'city', 'representativeName',
    'notes', 'status', 'assignedLawyerIds', 'isDeleted', 'deletedAt', 'deletedBy',
    'createdAt', 'createdBy', 'updatedAt',
  ]),
  opponents: new Set([
    'id',
    'fullName', 'opponentType', 'nationalOrCommercialId', 'phone', 'address',
    'opposingLawyerName', 'opposingLawyerPhone', 'assignedLawyerIds', 'isDeleted',
    'createdAt', 'createdBy', 'updatedAt',
  ]),
  cases: new Set([
    'id',
    'caseNumber', 'internalFileNumber', 'title', 'caseType', 'courtLevel',
    'courtName', 'chamberName', 'clientId', 'clientNameSnapshot', 'clientRole',
    'additionalClientIds', 'additionalClientNamesSnapshot',
    'opponentIds', 'opponentNamesSnapshot', 'assignedLawyerId', 'assignedLawyerName',
    'collaboratorUserIds', 'poaId', 'registrationDate', 'status',
    'confidentialityLevel', 'claimAmountJod', 'agreedFeesJod', 'factsSummary',
    'nextHearingDate', 'isDeleted', 'deletedAt', 'deletedBy',
    'createdAt', 'createdBy', 'updatedAt',
  ]),
  hearings: new Set([
    'id',
    'caseId', 'caseNumberSnapshot', 'caseTitleSnapshot', 'clientNameSnapshot',
    'courtNameSnapshot', 'caseConfidentialityLevel', 'assignedLawyerId', 'hearingDate', 'hearingTime',
    'hallOrJudge', 'purpose', 'status', 'minutesSummary', 'nextHearingDate',
    'isDeleted', 'createdAt', 'createdBy', 'updatedAt',
  ]),
  procedures: new Set([
    'id',
    'caseId', 'caseNumberSnapshot', 'caseConfidentialityLevel', 'assignedLawyerId', 'procedureType',
    'title', 'description', 'dueDate', 'isStatutoryDeadline', 'status',
    'completedAt', 'isDeleted', 'createdAt', 'createdBy', 'updatedAt',
  ]),
  documents: new Set([
    'id',
    'caseId', 'caseNumberSnapshot', 'clientId', 'assignedLawyerId',
    'title', 'category', 'version', 'confidentialityLevel', 'storageMode',
    'storagePathOrUrl', 'fileName', 'mimeType', 'attachmentsJson', 'extractedTextSummary',
    'aiStatus', 'retentionUntil', 'isDeleted', 'deletedAt', 'deletedBy',
    'createdAt', 'createdBy', 'updatedAt',
  ]),
  judgments: new Set([
    'id',
    'caseId', 'caseConfidentialityLevel', 'assignedLawyerId', 'judgmentNumber', 'issueDate', 'courtName',
    'rulingType', 'outcome', 'rulingSummary', 'isAppealable', 'appealDeadline',
    'isDeleted', 'createdAt', 'createdBy', 'updatedAt',
  ]),
  case_notes: new Set([
    'id',
    'caseId', 'caseConfidentialityLevel', 'assignedLawyerId', 'content', 'visibility', 'isPinned',
    'isDeleted', 'createdAt', 'createdBy', 'createdByName', 'updatedAt',
  ]),
  case_timeline: new Set([
    'id',
    'caseId', 'caseConfidentialityLevel', 'assignedLawyerId', 'eventType', 'entityId', 'summaryAr',
    'actorId', 'actorName', 'originalActorId', 'restoredByActorId', 'occurredAt',
  ]),
  power_of_attorneys: new Set([
    'id',
    'poaNumber', 'poaType', 'clientId', 'clientNameSnapshot', 'notaryOffice',
    'issueDate', 'expiryDate', 'status', 'scopeSummary', 'linkedCaseIds',
    'assignedLawyerIds', 'isDeleted', 'createdAt', 'createdBy', 'updatedAt',
  ]),
  tasks: new Set([
    'id',
    'title', 'description', 'caseId', 'caseNumberSnapshot', 'caseConfidentialityLevel', 'clientId',
    'assignedToUserId', 'assignedToName', 'assignedByUserId', 'priority',
    'dueDate', 'status', 'isDeleted', 'createdAt', 'updatedAt',
    // Allowed in legacy backups because reviveBackupDocumentForCollection strips createdBy for tasks
    'createdBy',
  ]),
  financial_entries: new Set([
    'id',
    'entryType', 'caseId', 'caseNumberSnapshot', 'clientId', 'clientNameSnapshot',
    'amountJod', 'entryDate', 'paymentMethod', 'receiptNumber', 'description',
    'isReimbursableByClient', 'isDeleted', 'deletedAt', 'deletedBy',
    'createdAt', 'createdBy', 'updatedAt',
  ]),
};

function isBoundedStrList(v: unknown, maxItems: number): boolean {
  return (
    v === undefined ||
    (Array.isArray(v) && v.length <= maxItems && v.every((item) => typeof item === 'string'))
  );
}

function validateRecordAgainstRules(
  colName: RestorableBackupCollection,
  row: Record<string, unknown>
): string[] {
  const errs: string[] = [];
  const prefix = `${colName}/${String(row.id ?? '?')}`;
  const allowedKeys = ALLOWED_KEYS_BY_COLLECTION[colName];

  for (const key of Object.keys(row)) {
    if (!allowedKeys.has(key)) {
      errs.push(`حقل غير مسموح به (${key}) في ${prefix} — يخالف قواعد hasOnly في firestore.rules.`);
    }
  }

  const reqStr = (field: string, maxLen: number) => {
    if (!isNonEmptyString(row[field], maxLen)) {
      errs.push(`حقل نصي إلزامي مفقود أو يتجاوز الحد (${field} <= ${maxLen}) في ${prefix}.`);
    }
  };
  const optStr = (field: string, maxLen: number) => {
    if (!isOptionalBoundedString(row[field], maxLen)) {
      errs.push(`حقل نصي اختياري غير صالح أو يتجاوز الحد (${field} <= ${maxLen}) في ${prefix}.`);
    }
  };
  const reqBool = (field: string) => {
    if (typeof row[field] !== 'boolean') {
      errs.push(`حقل منطقي إلزامي غير صالح (${field}) في ${prefix}.`);
    }
  };
  const reqEnum = (field: string, allowed: Set<string>) => {
    if (typeof row[field] !== 'string' || !allowed.has(row[field] as string)) {
      errs.push(`قيمة غير مسموحة للحقل (${field}) في ${prefix}.`);
    }
  };
  const optDocIdRef = (field: string) => {
    if (row[field] !== undefined && row[field] !== '' && !isValidFirestoreDocId(row[field])) {
      errs.push(`مرجع معرّف غير صالح في الحقل (${field}) ضمن ${prefix}.`);
    }
  };
  const reqDocIdRef = (field: string) => {
    if (!isValidFirestoreDocId(row[field])) {
      errs.push(`مرجع معرّف إلزامي غير صالح في الحقل (${field}) ضمن ${prefix}.`);
    }
  };

  switch (colName) {
    case 'clients':
      reqStr('clientCode', 40);
      reqEnum('clientType', ALLOWED_CLIENT_TYPES);
      reqStr('fullName', 160);
      optStr('nationalOrCommercialId', 60);
      optStr('phone', 40);
      optStr('secondaryPhone', 40);
      optStr('email', 160);
      optStr('address', 300);
      optStr('city', 80);
      optStr('representativeName', 120);
      optStr('notes', 2000);
      reqEnum('status', ALLOWED_CLIENT_STATUSES);
      reqBool('isDeleted');
      optStr('deletedAt', 64);
      optStr('deletedBy', 128);
      optStr('createdBy', 128);
      if (!isBoundedStrList(row.assignedLawyerIds, 20)) errs.push(`مصفوفة assignedLawyerIds غير صالحة في ${prefix}.`);
      break;
    case 'opponents':
      reqStr('fullName', 160);
      reqEnum('opponentType', ALLOWED_CLIENT_TYPES);
      optStr('nationalOrCommercialId', 60);
      optStr('phone', 40);
      optStr('address', 300);
      optStr('opposingLawyerName', 160);
      optStr('opposingLawyerPhone', 40);
      reqBool('isDeleted');
      optStr('createdBy', 128);
      if (!isBoundedStrList(row.assignedLawyerIds, 20)) errs.push(`مصفوفة assignedLawyerIds غير صالحة في ${prefix}.`);
      break;
    case 'cases':
      reqStr('caseNumber', 60);
      reqStr('internalFileNumber', 60);
      reqStr('title', 200);
      reqEnum('caseType', ALLOWED_CASE_TYPES);
      reqEnum('courtLevel', ALLOWED_COURT_LEVELS);
      reqStr('courtName', 160);
      optStr('chamberName', 120);
      reqStr('clientId', 128);
      reqDocIdRef('clientId');
      reqStr('clientNameSnapshot', 160);
      reqEnum('clientRole', ALLOWED_CLIENT_ROLES);
      reqStr('assignedLawyerId', 128);
      reqStr('assignedLawyerName', 120);
      optStr('poaId', 128);
      optDocIdRef('poaId');
      reqStr('registrationDate', 32);
      reqEnum('status', ALLOWED_CASE_STATUSES);
      reqEnum('confidentialityLevel', ALLOWED_CONFIDENTIALITY);
      optStr('factsSummary', 4000);
      optStr('nextHearingDate', 64);
      reqBool('isDeleted');
      optStr('deletedAt', 64);
      optStr('deletedBy', 128);
      optStr('createdBy', 128);
      if (!isBoundedStrList(row.opponentIds, 6)) {
        errs.push(`مصفوفة opponentIds تتجاوز الحد في ${prefix}.`);
      } else if (Array.isArray(row.opponentIds)) {
        for (const oppId of row.opponentIds) {
          if (!isValidFirestoreDocId(oppId)) {
            errs.push(`معرّف خصم غير صالح داخل opponentIds في ${prefix}.`);
            break;
          }
        }
      }
      if (!isBoundedStrList(row.opponentNamesSnapshot, 6)) errs.push(`مصفوفة opponentNamesSnapshot تتجاوز الحد في ${prefix}.`);
      if (!isBoundedStrList(row.collaboratorUserIds, 5)) errs.push(`مصفوفة collaboratorUserIds تتجاوز الحد في ${prefix}.`);
      if (row.claimAmountJod !== undefined && (typeof row.claimAmountJod !== 'number' || Number.isNaN(row.claimAmountJod) || row.claimAmountJod < 0)) {
        errs.push(`قيمة claimAmountJod غير صالحة في ${prefix}.`);
      }
      if (row.agreedFeesJod !== undefined && (typeof row.agreedFeesJod !== 'number' || Number.isNaN(row.agreedFeesJod) || row.agreedFeesJod < 0)) {
        errs.push(`قيمة agreedFeesJod غير صالحة في ${prefix}.`);
      }
      break;
    case 'hearings':
      reqStr('caseId', 128);
      reqDocIdRef('caseId');
      optStr('caseNumberSnapshot', 60);
      optStr('caseTitleSnapshot', 200);
      optStr('clientNameSnapshot', 160);
      optStr('courtNameSnapshot', 160);
      reqStr('assignedLawyerId', 128);
      reqStr('hearingDate', 32);
      reqStr('hearingTime', 16);
      optStr('hallOrJudge', 120);
      reqStr('purpose', 300);
      reqEnum('status', ALLOWED_HEARING_STATUSES);
      optStr('minutesSummary', 4000);
      optStr('nextHearingDate', 32);
      reqBool('isDeleted');
      optStr('createdBy', 128);
      break;
    case 'procedures':
      reqStr('caseId', 128);
      reqDocIdRef('caseId');
      optStr('caseNumberSnapshot', 60);
      reqStr('assignedLawyerId', 128);
      reqEnum('procedureType', ALLOWED_PROCEDURE_TYPES);
      reqStr('title', 200);
      optStr('description', 2000);
      reqStr('dueDate', 32);
      reqBool('isStatutoryDeadline');
      reqEnum('status', ALLOWED_PROCEDURE_STATUSES);
      optStr('completedAt', 64);
      reqBool('isDeleted');
      optStr('createdBy', 128);
      break;
    case 'documents':
      optStr('caseId', 128);
      optDocIdRef('caseId');
      optStr('caseNumberSnapshot', 60);
      optStr('clientId', 128);
      optDocIdRef('clientId');
      optStr('assignedLawyerId', 128);
      reqStr('title', 200);
      reqEnum('category', ALLOWED_DOC_CATEGORIES);
      if (typeof row.version !== 'number' || Number.isNaN(row.version) || row.version < 1 || row.version > 999) {
        errs.push(`رقم الإصدار (version) غير صالح في ${prefix}.`);
      }
      reqEnum('confidentialityLevel', ALLOWED_CONFIDENTIALITY);
      reqEnum('storageMode', ALLOWED_STORAGE_MODES);
      optStr('storagePathOrUrl', 600);
      optStr('fileName', 240);
      optStr('mimeType', 120);
      optStr('attachmentsJson', 6000);
      optStr('extractedTextSummary', 12000);
      reqEnum('aiStatus', ALLOWED_AI_STATUSES);
      optStr('retentionUntil', 32);
      reqBool('isDeleted');
      optStr('deletedAt', 64);
      optStr('deletedBy', 128);
      optStr('createdBy', 128);
      break;
    case 'judgments':
      reqStr('caseId', 128);
      reqDocIdRef('caseId');
      reqStr('assignedLawyerId', 128);
      reqStr('judgmentNumber', 60);
      reqStr('issueDate', 32);
      reqStr('courtName', 160);
      reqEnum('rulingType', ALLOWED_RULING_TYPES);
      reqEnum('outcome', ALLOWED_RULING_OUTCOMES);
      reqStr('rulingSummary', 4000);
      reqBool('isAppealable');
      optStr('appealDeadline', 32);
      reqBool('isDeleted');
      optStr('createdBy', 128);
      break;
    case 'case_notes':
      reqStr('caseId', 128);
      reqDocIdRef('caseId');
      reqStr('assignedLawyerId', 128);
      reqStr('content', 4000);
      reqEnum('visibility', ALLOWED_NOTE_VISIBILITY);
      reqBool('isPinned');
      reqBool('isDeleted');
      optStr('createdBy', 128);
      optStr('createdByName', 120);
      break;
    case 'case_timeline':
      reqStr('caseId', 128);
      reqDocIdRef('caseId');
      reqStr('assignedLawyerId', 128);
      reqEnum('eventType', ALLOWED_TIMELINE_TYPES);
      optStr('entityId', 128);
      reqStr('summaryAr', 400);
      reqStr('actorId', 128);
      reqStr('actorName', 120);
      optStr('originalActorId', 128);
      optStr('restoredByActorId', 128);
      break;
    case 'power_of_attorneys':
      reqStr('poaNumber', 60);
      reqEnum('poaType', ALLOWED_POA_TYPES);
      reqStr('clientId', 128);
      reqDocIdRef('clientId');
      reqStr('clientNameSnapshot', 160);
      reqStr('notaryOffice', 160);
      reqStr('issueDate', 32);
      optStr('expiryDate', 32);
      reqEnum('status', ALLOWED_POA_STATUSES);
      optStr('scopeSummary', 1000);
      reqBool('isDeleted');
      optStr('createdBy', 128);
      if (!isBoundedStrList(row.linkedCaseIds, 25)) errs.push(`مصفوفة linkedCaseIds تتجاوز الحد في ${prefix}.`);
      if (!isBoundedStrList(row.assignedLawyerIds, 20)) errs.push(`مصفوفة assignedLawyerIds تتجاوز الحد في ${prefix}.`);
      break;
    case 'tasks':
      reqStr('title', 200);
      optStr('description', 2000);
      optStr('caseId', 128);
      optDocIdRef('caseId');
      optStr('caseNumberSnapshot', 60);
      optStr('clientId', 128);
      optDocIdRef('clientId');
      reqStr('assignedToUserId', 128);
      optStr('assignedToName', 120);
      reqStr('assignedByUserId', 128);
      reqEnum('priority', ALLOWED_TASK_PRIORITIES);
      reqStr('dueDate', 32);
      reqEnum('status', ALLOWED_TASK_STATUSES);
      reqBool('isDeleted');
      break;
    case 'financial_entries':
      reqEnum('entryType', ALLOWED_FIN_TYPES);
      optStr('caseId', 128);
      optDocIdRef('caseId');
      optStr('caseNumberSnapshot', 60);
      optStr('clientId', 128);
      optDocIdRef('clientId');
      optStr('clientNameSnapshot', 160);
      if (typeof row.amountJod !== 'number' || Number.isNaN(row.amountJod) || row.amountJod < 0 || row.amountJod > 100_000_000) {
        errs.push(`قيمة amountJod غير صالحة في ${prefix}.`);
      }
      reqStr('entryDate', 32);
      reqEnum('paymentMethod', ALLOWED_PAY_METHODS);
      optStr('receiptNumber', 60);
      reqStr('description', 500);
      reqBool('isReimbursableByClient');
      reqBool('isDeleted');
      optStr('deletedAt', 64);
      optStr('deletedBy', 128);
      optStr('createdBy', 128);
      break;
  }
  return errs;
}

function validateOfficeSettingsForRestore(s: Record<string, unknown>): string[] {
  const errs: string[] = [];
  for (const key of Object.keys(s)) {
    if (!ALLOWED_OFFICE_SETTINGS_KEYS.has(key)) {
      errs.push(`حقل غير مسموح به (officeSettings.${key}).`);
    }
  }
  if (!isNonEmptyString(s.officeName, 160)) errs.push('حقل officeSettings.officeName مفقود أو يتجاوز 160 حرفاً.');
  if (!isNonEmptyString(s.appDisplayName, 120)) errs.push('حقل officeSettings.appDisplayName مفقود أو يتجاوز 120 حرفاً.');
  if (!isOptionalBoundedString(s.barAssociationNumber, 60)) errs.push('حقل officeSettings.barAssociationNumber يتجاوز 60 حرفاً.');
  if (!isOptionalBoundedString(s.phone, 40)) errs.push('حقل officeSettings.phone يتجاوز 40 حرفاً.');
  if (!isOptionalBoundedString(s.email, 160)) errs.push('حقل officeSettings.email يتجاوز 160 حرفاً.');
  if (!isOptionalBoundedString(s.address, 300)) errs.push('حقل officeSettings.address يتجاوز 300 حرف.');
  if (!isOptionalBoundedString(s.city, 80)) errs.push('حقل officeSettings.city يتجاوز 80 حرفاً.');
  if (!isOptionalBoundedString(s.taxNumber, 60)) errs.push('حقل officeSettings.taxNumber يتجاوز 60 حرفاً.');
  if (s.currency !== 'JOD') errs.push('حقل officeSettings.currency يجب أن يكون JOD.');
  if (s.storageMode !== 'spark_metadata_only' && s.storageMode !== 'firebase_storage') {
    errs.push('حقل officeSettings.storageMode غير صالح.');
  }
  if (typeof s.aiEnabled !== 'boolean' || typeof s.aiRequirePiiRedaction !== 'boolean') {
    errs.push('حقول إعدادات الذكاء الاصطناعي في officeSettings غير صالحة.');
  }
  if (s.aiAllowLegislationWebSearch !== undefined && typeof s.aiAllowLegislationWebSearch !== 'boolean') {
    errs.push('حقل officeSettings.aiAllowLegislationWebSearch غير صالح.');
  }
  if (s.aiCrossBorderNoticeAccepted !== undefined && typeof s.aiCrossBorderNoticeAccepted !== 'boolean') {
    errs.push('حقل officeSettings.aiCrossBorderNoticeAccepted غير صالح.');
  }
  if (
    s.trashRetentionDays !== undefined &&
    (typeof s.trashRetentionDays !== 'number' || Number.isNaN(s.trashRetentionDays) || s.trashRetentionDays < 7 || s.trashRetentionDays > 365)
  ) {
    errs.push('حقل officeSettings.trashRetentionDays خارج النطاق (7..365).');
  }
  if (
    s.closedCaseArchiveYears !== undefined &&
    (typeof s.closedCaseArchiveYears !== 'number' || Number.isNaN(s.closedCaseArchiveYears) || s.closedCaseArchiveYears < 1 || s.closedCaseArchiveYears > 50)
  ) {
    errs.push('حقل officeSettings.closedCaseArchiveYears خارج النطاق (1..50).');
  }
  if (
    s.auditLogRetentionYears !== undefined &&
    (typeof s.auditLogRetentionYears !== 'number' || Number.isNaN(s.auditLogRetentionYears) || s.auditLogRetentionYears < 1 || s.auditLogRetentionYears > 50)
  ) {
    errs.push('حقل officeSettings.auditLogRetentionYears خارج النطاق (1..50).');
  }
  if (!isOptionalBoundedString(s.lastBackupAt, 64)) errs.push('حقل officeSettings.lastBackupAt يتجاوز 64 حرفاً.');
  if (!isOptionalBoundedString(s.updatedBy, 128)) errs.push('حقل officeSettings.updatedBy يتجاوز 128 حرفاً.');
  return errs;
}

/**
 * Pre-flight validation before writing ANY document during restore so silent
 * partial restores are prevented. Enforces required/optional fields, hasOnly keys,
 * max lengths, types, enums, and document reference IDs matching firestore.rules.
 */
export function validatePayloadForRestore(payload: BackupPayload): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!payload || !payload.collections) {
    return { valid: false, errors: ['بيانات النسخة الاحتياطية غير صالحة.'] };
  }
  if (!SUPPORTED_BACKUP_SCHEMA_VERSIONS.has(String(payload.schemaVersion))) {
    errors.push(`إصدار النسخة غير مدعوم: ${String(payload.schemaVersion)}`);
  }

  // Skip base64 binary attachment payloads (V3) to avoid false-positive JWT/key matches and UI freezes
  const payloadRecord = payload as unknown as Record<string, unknown>;
  const payloadForSecretScan =
    payloadRecord.binaryAttachments && typeof payloadRecord.binaryAttachments === 'object'
      ? {
          ...payloadRecord,
          binaryAttachments: {
            ...(payloadRecord.binaryAttachments as Record<string, unknown>),
            files: [],
          },
        }
      : payload;
  const secretFindings = findForbiddenSecretsInPayload(payloadForSecretScan);
  if (secretFindings.length > 0) {
    errors.push(`تحتوي النسخة على حقول سرية غير مصرح باستعادتها (${secretFindings.length}).`);
  }

  if (payload.officeSettings !== undefined && payload.officeSettings !== null) {
    const s = payload.officeSettings as Record<string, unknown>;
    if (typeof s !== 'object' || Array.isArray(s)) {
      errors.push('بيانات officeSettings غير صالحة.');
    } else {
      errors.push(...validateOfficeSettingsForRestore(s));
    }
  }

  for (const colName of RESTORABLE_BACKUP_COLLECTIONS) {
    const rawArr = payload.collections[colName];
    if (rawArr === undefined) continue;
    if (!Array.isArray(rawArr)) {
      errors.push(`المجموعة ${colName} ليست مصفوفة صالحة.`);
      continue;
    }
    const seenIds = new Set<string>();
    for (let i = 0; i < rawArr.length; i += 1) {
      const row = rawArr[i] as Record<string, unknown>;
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push(`سجل تالف في ${colName}[${i}].`);
        continue;
      }
      if (!isValidFirestoreDocId(row.id)) {
        errors.push(`معرّف مستند غير صالح في ${colName}[${i}].`);
        continue;
      }
      if (seenIds.has(row.id)) {
        errors.push(`معرّف مستند مكرر (${row.id}) في ${colName}.`);
      }
      seenIds.add(row.id);

      const fieldErrors = validateRecordAgainstRules(colName, row);
      if (fieldErrors.length > 0) {
        errors.push(...fieldErrors);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
