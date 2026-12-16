import type { LegalDocument, UserProfile } from '../types/legal';
import {
  assertOwnerBackupAuthority,
  BackupSecurityError,
  base64ToBytes,
  bytesToBase64,
  decryptUtf8WithPassphrase,
  DEFAULT_PBKDF2_ITERATIONS,
  encryptUtf8WithPassphrase,
  inspectBackupLocalAttachmentRefs,
  MIN_ALLOWED_PBKDF2_ITERATIONS,
  sanitizeBackupErrorMessage,
  sha256BytesHex,
  sha256Hex,
  validateBackupPassphrase,
  type LocalAttachmentRefSummary,
} from './backupEngine';
import {
  getLocalAttachment,
  listAllLocalAttachments,
  saveLocalAttachmentRecord,
  type StoredLocalFile,
} from './localAttachmentsDb';

export const ATTACHMENTS_VAULT_FORMAT_V1 = 'HAMZEHLAW_ATTACHMENTS_VAULT_V1' as const;
export const ATTACHMENTS_VAULT_SCHEMA_VERSION = '1.0' as const;

export interface AttachmentVaultManifestItem {
  attachmentId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  savedAt: string;
  sha256: string;
}

export interface AttachmentVaultBinaryEntry {
  attachmentId: string;
  dataBase64: string;
}

export interface AttachmentsVaultPayload {
  schemaVersion: typeof ATTACHMENTS_VAULT_SCHEMA_VERSION;
  exportedAt: string;
  exportedBy: string;
  exportedByUid: string;
  totalFiles: number;
  totalBytes: number;
  manifest: AttachmentVaultManifestItem[];
  files: AttachmentVaultBinaryEntry[];
}

export interface EncryptedAttachmentsVaultEnvelope {
  format: typeof ATTACHMENTS_VAULT_FORMAT_V1;
  schemaVersion: typeof ATTACHMENTS_VAULT_SCHEMA_VERSION;
  encrypted: true;
  exportedAt: string;
  totalFiles: number;
  totalBytes: number;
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

export interface LocalAttachmentVaultStore {
  listAll: () => Promise<StoredLocalFile[]>;
  getById: (id: string) => Promise<StoredLocalFile | null>;
  put: (record: StoredLocalFile) => Promise<void>;
}

export const defaultIndexedDbVaultStore: LocalAttachmentVaultStore = {
  listAll: listAllLocalAttachments,
  getById: getLocalAttachment,
  put: saveLocalAttachmentRecord,
};

export interface LocalAttachmentsCoverageReport {
  localStoredCount: number;
  localStoredTotalBytes: number;
  referencedInFirestoreCount: number;
  matchedLocallyCount: number;
  missingLocallyCount: number;
  missingLocally: LocalAttachmentRefSummary[];
  orphanLocalCount: number;
  firestoreBackupCompleteWithoutVault: boolean;
}

export interface CreatedAttachmentsVaultArtifact {
  fileName: string;
  content: string;
  exportedAt: string;
  totalFiles: number;
  totalBytes: number;
  payloadSha256: string;
  envelopeSha256: string;
  manifest: AttachmentVaultManifestItem[];
  verified: true;
}

export interface VerifiedAttachmentsVaultResult {
  format: typeof ATTACHMENTS_VAULT_FORMAT_V1;
  schemaVersion: typeof ATTACHMENTS_VAULT_SCHEMA_VERSION;
  exportedAt: string;
  exportedBy: string;
  totalFiles: number;
  totalBytes: number;
  payloadSha256: string;
  envelopeSha256: string;
  manifest: AttachmentVaultManifestItem[];
  decodedFiles: Map<string, { meta: AttachmentVaultManifestItem; bytes: Uint8Array }>;
  checksumValid: true;
}

export interface AttachmentsVaultImportReport {
  importedCount: number;
  skippedExistingCount: number;
  identicalSkippedCount: number;
  conflictingCount: number;
  verifiedBytesTotal: number;
  importedIds: string[];
  skippedIds: string[];
  identicalSkippedIds: string[];
  conflictingIds: string[];
}

export interface AttachmentsVaultPartialImportReport {
  failedAt: string;
  failedId: string;
  reasonAr: string;
  importedCount: number;
  skippedExistingCount: number;
  identicalSkippedCount: number;
  conflictingCount: number;
  verifiedBytesTotal: number;
  importedIds: string[];
  skippedIds: string[];
  identicalSkippedIds: string[];
  conflictingIds: string[];
  remainingIds: string[];
  resumable: true;
}

export class AttachmentsVaultPartialImportError extends Error {
  code = 'ATTACHMENTS_VAULT_PARTIAL_IMPORT' as const;
  partialReport: AttachmentsVaultPartialImportReport;

  constructor(message: string, partialReport: AttachmentsVaultPartialImportReport) {
    super(message);
    this.name = 'AttachmentsVaultPartialImportError';
    this.partialReport = partialReport;
  }
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error('تعذّرت قراءة بيانات المرفق الثنائية.'));
    reader.readAsArrayBuffer(blob);
  });
}

async function computeVaultEnvelopeHash(params: {
  exportedAt: string;
  totalFiles: number;
  totalBytes: number;
  iterations: number;
  salt: string;
  iv: string;
  payloadSha256: string;
  ciphertext: string;
}): Promise<string> {
  return sha256Hex(
    [
      ATTACHMENTS_VAULT_FORMAT_V1,
      ATTACHMENTS_VAULT_SCHEMA_VERSION,
      params.exportedAt,
      String(params.totalFiles),
      String(params.totalBytes),
      String(params.iterations),
      params.salt,
      params.iv,
      params.payloadSha256,
      params.ciphertext,
    ].join('|')
  );
}

function formatVaultFileName(exportedAtIso: string, shortHash: string): string {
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
  return `hamzehlaw-attachments-vault-${stamp}-${shortHash.slice(0, 8)}.enc.json`;
}

/**
 * Compares Firestore `documents.attachmentsJson` (`local_device` pointers) against
 * actual binary records present in this device's IndexedDB.
 */
export async function auditLocalAttachmentsCoverage(
  documents: Array<LegalDocument | Record<string, unknown>>,
  store: LocalAttachmentVaultStore = defaultIndexedDbVaultStore
): Promise<LocalAttachmentsCoverageReport> {
  const refs = inspectBackupLocalAttachmentRefs(documents as Array<Record<string, unknown>>);
  const localFiles = await store.listAll();
  const localIds = new Set(localFiles.map((f) => f.id));
  const refIds = new Set(refs.map((r) => r.attachmentId));

  const missingLocally = refs.filter((r) => !localIds.has(r.attachmentId));
  const matchedLocallyCount = refs.length - missingLocally.length;
  const orphanLocalCount = localFiles.filter((f) => !refIds.has(f.id)).length;
  const localStoredTotalBytes = localFiles.reduce((sum, f) => sum + (f.sizeBytes || f.blob?.size || 0), 0);

  return {
    localStoredCount: localFiles.length,
    localStoredTotalBytes,
    referencedInFirestoreCount: refs.length,
    matchedLocallyCount,
    missingLocallyCount: missingLocally.length,
    missingLocally,
    orphanLocalCount,
    firestoreBackupCompleteWithoutVault: refs.length === 0 && localFiles.length === 0,
  };
}

/**
 * Exports all local IndexedDB binary attachments into an AES-256-GCM encrypted vault
 * with per-file SHA-256 manifest, verifying EVERY file before packaging and running
 * a full round-trip decryption + per-file SHA-256 verification before returning.
 */
export async function exportEncryptedAttachmentsVault(params: {
  actor: Pick<UserProfile, 'uid' | 'email' | 'role' | 'isActive' | 'scope' | 'canManageBackups'>;
  passphrase: string;
  store?: LocalAttachmentVaultStore;
  exportedAt?: string;
  kdfIterations?: number;
}): Promise<CreatedAttachmentsVaultArtifact> {
  assertOwnerBackupAuthority(params.actor, 'backup');
  const cleanPassphrase = validateBackupPassphrase(params.passphrase);
  const store = params.store ?? defaultIndexedDbVaultStore;
  const exportedAt = params.exportedAt ?? new Date().toISOString();
  const iterations = params.kdfIterations ?? DEFAULT_PBKDF2_ITERATIONS;

  const localFiles = await store.listAll();
  const manifest: AttachmentVaultManifestItem[] = [];
  const files: AttachmentVaultBinaryEntry[] = [];
  const seenIds = new Set<string>();
  let totalBytes = 0;

  for (const item of localFiles) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || !item.blob) {
      throw new BackupSecurityError(
        'CORRUPTED_LOCAL_ATTACHMENT',
        'تم اكتشاف سجل مرفق محلي تالف في IndexedDB — تم إيقاف تصدير الخزنة.'
      );
    }
    if (seenIds.has(item.id)) {
      throw new BackupSecurityError('DUPLICATE_ATTACHMENT_ID', `معرّف مرفق مكرر (${item.id}).`);
    }
    seenIds.add(item.id);

    const bytes = await readBlobBytes(item.blob);
    const actualSize = bytes.byteLength;
    if (typeof item.sizeBytes === 'number' && item.sizeBytes >= 0 && item.sizeBytes !== actualSize) {
      throw new BackupSecurityError(
        'ATTACHMENT_SIZE_MISMATCH',
        `حجم المرفق (${item.name}) على الجهاز (${actualSize} بايت) لا يطابق الحجم المسجّل (${item.sizeBytes} بايت).`
      );
    }

    const fileSha256 = await sha256BytesHex(bytes);
    const b64 = bytesToBase64(bytes);

    // Pre-packaging round-trip byte check per file
    const decodedCheck = base64ToBytes(b64);
    const decodedSha = await sha256BytesHex(decodedCheck);
    if (decodedCheck.byteLength !== actualSize || decodedSha !== fileSha256) {
      throw new BackupSecurityError(
        'ATTACHMENT_VERIFY_FAILED',
        `فشل التحقق من بصمة المرفق (${item.name}) قبل اعتماد الأرشيف.`
      );
    }

    totalBytes += actualSize;
    manifest.push({
      attachmentId: item.id,
      name: item.name || item.id,
      mimeType: item.mimeType || 'application/octet-stream',
      sizeBytes: actualSize,
      savedAt: item.savedAt || exportedAt,
      sha256: fileSha256,
    });
    files.push({
      attachmentId: item.id,
      dataBase64: b64,
    });
  }

  const payload: AttachmentsVaultPayload = {
    schemaVersion: ATTACHMENTS_VAULT_SCHEMA_VERSION,
    exportedAt,
    exportedBy: params.actor.email,
    exportedByUid: params.actor.uid,
    totalFiles: manifest.length,
    totalBytes,
    manifest,
    files,
  };

  const plaintext = JSON.stringify(payload);
  const aadText = `${ATTACHMENTS_VAULT_FORMAT_V1}|${ATTACHMENTS_VAULT_SCHEMA_VERSION}|${exportedAt}|${manifest.length}|${totalBytes}`;
  const encrypted = await encryptUtf8WithPassphrase({
    plaintext,
    passphrase: cleanPassphrase,
    aadText,
    iterations,
  });

  const envelopeSha256 = await computeVaultEnvelopeHash({
    exportedAt,
    totalFiles: manifest.length,
    totalBytes,
    iterations: encrypted.iterations,
    salt: encrypted.saltB64,
    iv: encrypted.ivB64,
    payloadSha256: encrypted.payloadSha256,
    ciphertext: encrypted.ciphertextB64,
  });

  const envelope: EncryptedAttachmentsVaultEnvelope = {
    format: ATTACHMENTS_VAULT_FORMAT_V1,
    schemaVersion: ATTACHMENTS_VAULT_SCHEMA_VERSION,
    encrypted: true,
    exportedAt,
    totalFiles: manifest.length,
    totalBytes,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: encrypted.iterations,
      salt: encrypted.saltB64,
    },
    cipher: {
      name: 'AES-256-GCM',
      iv: encrypted.ivB64,
    },
    payloadSha256: encrypted.payloadSha256,
    envelopeSha256,
    ciphertext: encrypted.ciphertextB64,
  };

  const serialized = JSON.stringify(envelope, null, 2);

  // Mandatory full round-trip verification (envelope + decryption + every file SHA-256)
  const verified = await verifyAndDecryptAttachmentsVault(serialized, cleanPassphrase);
  if (
    verified.totalFiles !== manifest.length ||
    verified.totalBytes !== totalBytes ||
    verified.payloadSha256 !== encrypted.payloadSha256 ||
    verified.envelopeSha256 !== envelopeSha256
  ) {
    throw new BackupSecurityError(
      'VAULT_ROUNDTRIP_FAILED',
      'فشل التحقق الذاتي من خزنة المرفقات المشفّرة بعد الإنشاء.'
    );
  }

  return {
    fileName: formatVaultFileName(exportedAt, envelopeSha256),
    content: serialized,
    exportedAt,
    totalFiles: manifest.length,
    totalBytes,
    payloadSha256: encrypted.payloadSha256,
    envelopeSha256,
    manifest,
    verified: true,
  };
}

/**
 * Strictly verifies outer SHA-256, AES-256-GCM decryption, inner SHA-256, AND
 * every individual attachment's byte length and SHA-256 digest.
 */
export async function verifyAndDecryptAttachmentsVault(
  rawText: string,
  passphrase: string
): Promise<VerifiedAttachmentsVaultResult> {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new BackupSecurityError('EMPTY_VAULT_FILE', 'ملف خزنة المرفقات فارغ أو غير قابل للقراءة.');
  }

  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(rawText);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('Root JSON must be object');
    }
    parsed = obj as Record<string, unknown>;
  } catch {
    throw new BackupSecurityError('INVALID_VAULT_JSON', 'ملف خزنة المرفقات تالف ولا يحتوي على بنية JSON صالحة.');
  }

  const kdf = parsed.kdf as Record<string, unknown> | undefined;
  const cipher = parsed.cipher as Record<string, unknown> | undefined;
  if (
    parsed.format !== ATTACHMENTS_VAULT_FORMAT_V1 ||
    parsed.schemaVersion !== ATTACHMENTS_VAULT_SCHEMA_VERSION ||
    parsed.encrypted !== true ||
    typeof parsed.exportedAt !== 'string' ||
    typeof parsed.totalFiles !== 'number' ||
    typeof parsed.totalBytes !== 'number' ||
    !kdf ||
    kdf.name !== 'PBKDF2' ||
    kdf.hash !== 'SHA-256' ||
    typeof kdf.iterations !== 'number' ||
    kdf.iterations < MIN_ALLOWED_PBKDF2_ITERATIONS ||
    typeof kdf.salt !== 'string' ||
    !cipher ||
    cipher.name !== 'AES-256-GCM' ||
    typeof cipher.iv !== 'string' ||
    typeof parsed.payloadSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(parsed.payloadSha256) ||
    typeof parsed.envelopeSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(parsed.envelopeSha256) ||
    typeof parsed.ciphertext !== 'string' ||
    !parsed.ciphertext
  ) {
    throw new BackupSecurityError('CORRUPTED_VAULT_ENVELOPE', 'غلاف خزنة المرفقات المشفّرة ناقص أو تالف.');
  }

  const expectedEnvHash = await computeVaultEnvelopeHash({
    exportedAt: parsed.exportedAt,
    totalFiles: parsed.totalFiles,
    totalBytes: parsed.totalBytes,
    iterations: kdf.iterations,
    salt: kdf.salt,
    iv: cipher.iv,
    payloadSha256: parsed.payloadSha256,
    ciphertext: parsed.ciphertext,
  });

  if (expectedEnvHash !== parsed.envelopeSha256) {
    throw new BackupSecurityError(
      'VAULT_ENVELOPE_TAMPERED',
      'فشل التحقق من بصمة خزنة المرفقات (SHA-256) — الملف تالف أو تم العبث به.'
    );
  }

  const aadText = `${ATTACHMENTS_VAULT_FORMAT_V1}|${ATTACHMENTS_VAULT_SCHEMA_VERSION}|${parsed.exportedAt}|${parsed.totalFiles}|${parsed.totalBytes}`;
  const plaintext = await decryptUtf8WithPassphrase({
    ciphertextB64: parsed.ciphertext,
    saltB64: kdf.salt,
    ivB64: cipher.iv,
    iterations: kdf.iterations,
    aadText,
    passphrase,
    expectedPayloadSha256: parsed.payloadSha256,
  });

  let payload: AttachmentsVaultPayload;
  try {
    payload = JSON.parse(plaintext) as AttachmentsVaultPayload;
  } catch {
    throw new BackupSecurityError('CORRUPTED_VAULT_PAYLOAD', 'محتوى خزنة المرفقات المفكوك تالف.');
  }

  if (
    !payload ||
    !Array.isArray(payload.manifest) ||
    !Array.isArray(payload.files) ||
    payload.manifest.length !== payload.totalFiles ||
    payload.files.length !== payload.manifest.length ||
    payload.totalFiles !== parsed.totalFiles
  ) {
    throw new BackupSecurityError('VAULT_MANIFEST_MISMATCH', 'عدد المرفقات داخل الخزنة لا يطابق الفهرس.');
  }

  const filesById = new Map<string, string>();
  for (const entry of payload.files) {
    if (!entry || typeof entry.attachmentId !== 'string' || typeof entry.dataBase64 !== 'string') {
      throw new BackupSecurityError('CORRUPTED_VAULT_ENTRY', 'أحد ملفات المرفقات داخل الخزنة تالف.');
    }
    filesById.set(entry.attachmentId, entry.dataBase64);
  }

  const decodedFiles = new Map<string, { meta: AttachmentVaultManifestItem; bytes: Uint8Array }>();
  let verifiedBytes = 0;

  for (const meta of payload.manifest) {
    if (
      !meta ||
      typeof meta.attachmentId !== 'string' ||
      !meta.attachmentId.trim() ||
      typeof meta.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(meta.sha256) ||
      typeof meta.sizeBytes !== 'number' ||
      meta.sizeBytes < 0
    ) {
      throw new BackupSecurityError('INVALID_VAULT_MANIFEST_ITEM', 'بيانات فهرس أحد المرفقات غير صالحة.');
    }

    const b64 = filesById.get(meta.attachmentId);
    if (b64 === undefined) {
      throw new BackupSecurityError(
        'MISSING_VAULT_FILE_DATA',
        `بيانات الملف (${meta.name}) مفقودة من خزنة المرفقات.`
      );
    }

    const bytes = base64ToBytes(b64);
    if (bytes.byteLength !== meta.sizeBytes) {
      throw new BackupSecurityError(
        'VAULT_FILE_SIZE_MISMATCH',
        `حجم الملف (${meta.name}) لا يطابق الفهرس.`
      );
    }

    const actualSha = await sha256BytesHex(bytes);
    if (actualSha !== meta.sha256) {
      throw new BackupSecurityError(
        'VAULT_FILE_CHECKSUM_MISMATCH',
        `بصمة SHA-256 للملف (${meta.name}) غير مطابقة — تم رفض الخزنة.`
      );
    }

    verifiedBytes += bytes.byteLength;
    decodedFiles.set(meta.attachmentId, { meta, bytes });
  }

  if (verifiedBytes !== payload.totalBytes || verifiedBytes !== parsed.totalBytes) {
    throw new BackupSecurityError('VAULT_TOTAL_BYTES_MISMATCH', 'إجمالي حجم المرفقات لا يطابق الفهرس.');
  }

  return {
    format: ATTACHMENTS_VAULT_FORMAT_V1,
    schemaVersion: ATTACHMENTS_VAULT_SCHEMA_VERSION,
    exportedAt: payload.exportedAt,
    exportedBy: payload.exportedBy,
    totalFiles: payload.totalFiles,
    totalBytes: payload.totalBytes,
    payloadSha256: parsed.payloadSha256,
    envelopeSha256: parsed.envelopeSha256,
    manifest: payload.manifest,
    decodedFiles,
    checksumValid: true,
  };
}

/**
 * Safely imports verified binary attachments into IndexedDB WITHOUT deleting or
 * overwriting any existing local attachment:
 * - For pre-existing `attachmentId`: compares local SHA-256 & byte length against the vault,
 *   separating identical skips (`identicalSkippedIds`) from differing/corrupted local copies
 *   (`conflictingIds`) without overwriting.
 * - For every newly stored attachment: re-reads from the store to verify exact bytes & SHA-256.
 * - On mid-import interruption: throws `AttachmentsVaultPartialImportError` with exact
 *   `importedIds`, `skippedIds`, `conflictingIds`, `failedId`, and `remainingIds` so resuming
 *   is 100% safe with zero duplicates.
 */
export async function importEncryptedAttachmentsVault(params: {
  actor: Pick<UserProfile, 'uid' | 'email' | 'role' | 'isActive' | 'scope' | 'canManageBackups'>;
  rawVaultText: string;
  passphrase: string;
  store?: LocalAttachmentVaultStore;
}): Promise<AttachmentsVaultImportReport> {
  assertOwnerBackupAuthority(params.actor, 'restore');
  const store = params.store ?? defaultIndexedDbVaultStore;
  const verified = await verifyAndDecryptAttachmentsVault(params.rawVaultText, params.passphrase);

  const entries = Array.from(verified.decodedFiles.entries());
  const importedIds: string[] = [];
  const skippedIds: string[] = [];
  const identicalSkippedIds: string[] = [];
  const conflictingIds: string[] = [];
  const remainingSet = new Set<string>(entries.map(([id]) => id));
  let verifiedBytesTotal = 0;

  for (const [attachmentId, { meta, bytes }] of entries) {
    try {
      // NEVER delete or overwrite an existing attachment in IndexedDB
      const existing = await store.getById(attachmentId);
      if (existing) {
        let isIdentical = false;
        if (existing.blob) {
          try {
            const existingBytes = await readBlobBytes(existing.blob);
            if (existingBytes.byteLength === meta.sizeBytes) {
              const existingSha = await sha256BytesHex(existingBytes);
              isIdentical = existingSha === meta.sha256;
            }
          } catch {
            isIdentical = false;
          }
        }
        skippedIds.push(attachmentId);
        if (isIdentical) {
          identicalSkippedIds.push(attachmentId);
        } else {
          conflictingIds.push(attachmentId);
        }
        remainingSet.delete(attachmentId);
        continue;
      }

      const blob = new Blob([bytes as BlobPart], { type: meta.mimeType || 'application/octet-stream' });
      await store.put({
        id: attachmentId,
        name: meta.name,
        mimeType: meta.mimeType || 'application/octet-stream',
        sizeBytes: bytes.byteLength,
        blob,
        savedAt: meta.savedAt,
      });

      // Mandatory post-import read-back verification (bytes + SHA-256)
      const persisted = await store.getById(attachmentId);
      if (!persisted || !persisted.blob) {
        throw new BackupSecurityError(
          'ATTACHMENT_POST_IMPORT_MISSING',
          `فشل التحقق بعد استيراد المرفق (${meta.name}) إلى مخزن المتصفح.`
        );
      }
      const persistedBytes = await readBlobBytes(persisted.blob);
      const persistedSha = await sha256BytesHex(persistedBytes);
      if (persistedBytes.byteLength !== meta.sizeBytes || persistedSha !== meta.sha256) {
        throw new BackupSecurityError(
          'ATTACHMENT_POST_IMPORT_CORRUPTED',
          `فشل تطابق البايتات أو بصمة SHA-256 بعد استيراد المرفق (${meta.name}).`
        );
      }

      verifiedBytesTotal += persistedBytes.byteLength;
      importedIds.push(attachmentId);
      remainingSet.delete(attachmentId);
    } catch (err) {
      const safeReason = sanitizeBackupErrorMessage(
        err,
        `توقّف استيراد خزنة المرفقات أثناء معالجة المرفق (${attachmentId}).`
      );
      const partialReport: AttachmentsVaultPartialImportReport = {
        failedAt: new Date().toISOString(),
        failedId: attachmentId,
        reasonAr: safeReason,
        importedCount: importedIds.length,
        skippedExistingCount: skippedIds.length,
        identicalSkippedCount: identicalSkippedIds.length,
        conflictingCount: conflictingIds.length,
        verifiedBytesTotal,
        importedIds: [...importedIds],
        skippedIds: [...skippedIds],
        identicalSkippedIds: [...identicalSkippedIds],
        conflictingIds: [...conflictingIds],
        remainingIds: Array.from(remainingSet),
        resumable: true,
      };
      throw new AttachmentsVaultPartialImportError(
        `انقطع استيراد خزنة المرفقات عند (${attachmentId}): ${safeReason} — تم استيراد ${importedIds.length} ملف وتبقّى ${partialReport.remainingIds.length} ملف؛ يمكنك الاستئناف بأمان دون تكرار.`,
        partialReport
      );
    }
  }

  return {
    importedCount: importedIds.length,
    skippedExistingCount: skippedIds.length,
    identicalSkippedCount: identicalSkippedIds.length,
    conflictingCount: conflictingIds.length,
    verifiedBytesTotal,
    importedIds,
    skippedIds,
    identicalSkippedIds,
    conflictingIds,
  };
}
