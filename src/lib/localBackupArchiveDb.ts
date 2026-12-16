import type { BackupMode } from './backupEngine';
import { validateBackupPassphrase } from './backupEngine';

const ARCHIVE_DB_NAME = 'maktabi_encrypted_backups_v1';
const ARCHIVE_DB_VERSION = 1;
const ARCHIVE_STORE_NAME = 'encrypted_backups';

const KEYWRAP_DB_NAME = 'maktabi_backup_keywrap_v1';
const KEYWRAP_DB_VERSION = 1;
const KEYWRAP_STORE_NAME = 'wrapped_passphrase';
const KEYWRAP_RECORD_ID = 'owner_auto_daily_v1';

const DEVICE_ID_STORAGE_KEY = 'hamzehlaw_backup_device_id_v1';

export interface StoredEncryptedBackupRecord {
  backupId: string;
  ammanDate: string;
  fileName: string;
  mode: BackupMode;
  appVersion: string;
  schemaVersion: string;
  startedAtIso: string;
  completedAtIso: string;
  completedAtMs: number;
  payloadSha256: string;
  envelopeSha256: string;
  recordCount: number;
  attachmentCount: number;
  attachmentsTotalBytes: number;
  contentBytes: number;
  approved: boolean;
  /** Strictly AES-256-GCM encrypted V3 JSON envelope — NEVER plaintext or passphrase */
  content: string;
}

export interface StoredEncryptedBackupSummary
  extends Omit<StoredEncryptedBackupRecord, 'content'> {}

export interface LocalEncryptedBackupArchiveStore {
  savePending: (record: StoredEncryptedBackupRecord) => Promise<void>;
  promoteApproved: (backupId: string, retainApprovedCount?: number) => Promise<void>;
  deleteUnapproved: (backupId: string) => Promise<void>;
  getById: (backupId: string) => Promise<StoredEncryptedBackupRecord | null>;
  getLatestApproved: () => Promise<StoredEncryptedBackupRecord | null>;
  listAll: () => Promise<StoredEncryptedBackupRecord[]>;
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openArchiveDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('المتصفح لا يدعم تخزين IndexedDB للنسخ الاحتياطية المشفّرة.'));
      return;
    }
    const req = indexedDB.open(ARCHIVE_DB_NAME, ARCHIVE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ARCHIVE_STORE_NAME)) {
        db.createObjectStore(ARCHIVE_STORE_NAME, { keyPath: 'backupId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذّر فتح مخزن النسخ الاحتياطية المحلي.'));
  });
}

function openKeywrapDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('المتصفح لا يدعم IndexedDB لتخزين مفتاح الحماية غير القابل للاستخراج.'));
      return;
    }
    const req = indexedDB.open(KEYWRAP_DB_NAME, KEYWRAP_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEYWRAP_STORE_NAME)) {
        db.createObjectStore(KEYWRAP_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذّر فتح مخزن مفتاح الحماية المحلي.'));
  });
}

export async function savePendingEncryptedBackup(
  record: StoredEncryptedBackupRecord
): Promise<void> {
  const db = await openArchiveDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE_NAME, 'readwrite');
    tx.objectStore(ARCHIVE_STORE_NAME).put({ ...record, approved: false });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذّر حفظ النسخة الاحتياطية المشفّرة محلياً.'));
    };
  });
}

export async function getLocalEncryptedBackupById(
  backupId: string
): Promise<StoredEncryptedBackupRecord | null> {
  if (!isIndexedDbAvailable()) return null;
  const db = await openArchiveDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE_NAME, 'readonly');
    const req = tx.objectStore(ARCHIVE_STORE_NAME).get(backupId);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StoredEncryptedBackupRecord) || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('تعذّرت قراءة النسخة الاحتياطية المحلية.'));
    };
  });
}

export async function listAllLocalEncryptedBackups(): Promise<StoredEncryptedBackupRecord[]> {
  if (!isIndexedDbAvailable()) return [];
  const db = await openArchiveDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE_NAME, 'readonly');
    const req = tx.objectStore(ARCHIVE_STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = Array.isArray(req.result) ? (req.result as StoredEncryptedBackupRecord[]) : [];
      rows.sort((a, b) => (b.completedAtMs ?? 0) - (a.completedAtMs ?? 0));
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('تعذّر استعراض النسخ الاحتياطية المحلية.'));
    };
  });
}

export async function getLatestApprovedLocalBackup(): Promise<StoredEncryptedBackupRecord | null> {
  const all = await listAllLocalEncryptedBackups();
  return all.find((r) => r.approved === true) ?? null;
}

/**
 * Promotes an already-verified pending local encrypted backup to `approved: true`,
 * and ONLY AFTER promotion succeeds, prunes older approved backups beyond `retainApprovedCount`.
 * Never deletes a prior approved backup before the new one is verified & promoted!
 */
export async function promoteApprovedLocalBackup(
  backupId: string,
  retainApprovedCount = 7
): Promise<void> {
  const existing = await getLocalEncryptedBackupById(backupId);
  if (!existing) {
    throw new Error('تعذّر العثور على النسخة الاحتياطية المحقّقة لاعتمادها محلياً.');
  }

  const db = await openArchiveDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE_NAME, 'readwrite');
    tx.objectStore(ARCHIVE_STORE_NAME).put({ ...existing, approved: true });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذّر اعتماد النسخة الاحتياطية محلياً.'));
    };
  });

  // Safe pruning ONLY AFTER promotion succeeded
  const all = await listAllLocalEncryptedBackups();
  const approvedList = all.filter((r) => r.approved === true);
  const safeKeep = Math.max(1, retainApprovedCount);
  const toPrune = approvedList.slice(safeKeep);
  if (toPrune.length === 0) return;

  const pruneDb = await openArchiveDb();
  await new Promise<void>((resolve, reject) => {
    const tx = pruneDb.transaction(ARCHIVE_STORE_NAME, 'readwrite');
    const store = tx.objectStore(ARCHIVE_STORE_NAME);
    for (const item of toPrune) {
      if (item.backupId !== backupId) {
        store.delete(item.backupId);
      }
    }
    tx.oncomplete = () => {
      pruneDb.close();
      resolve();
    };
    tx.onerror = () => {
      pruneDb.close();
      reject(tx.error || new Error('تعذّر تنظيف النسخ الاحتياطية القديمة.'));
    };
  });
}

export async function deleteUnapprovedLocalBackup(backupId: string): Promise<void> {
  const existing = await getLocalEncryptedBackupById(backupId);
  if (!existing || existing.approved === true) {
    // Safety invariant: NEVER delete an approved backup via unapproved cleanup!
    return;
  }
  const db = await openArchiveDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE_NAME, 'readwrite');
    tx.objectStore(ARCHIVE_STORE_NAME).delete(backupId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذّر حذف النسخة غير المعتمدة.'));
    };
  });
}

export const defaultIndexedDbBackupArchiveStore: LocalEncryptedBackupArchiveStore = {
  savePending: savePendingEncryptedBackup,
  promoteApproved: promoteApprovedLocalBackup,
  deleteUnapproved: deleteUnapprovedLocalBackup,
  getById: getLocalEncryptedBackupById,
  getLatestApproved: getLatestApprovedLocalBackup,
  listAll: listAllLocalEncryptedBackups,
};

/**
 * Deterministic in-memory archive store factory for Node / Firebase Emulator testing.
 * Enforces the exact same safety invariants (never deletes approved backups before promotion).
 */
export function createInMemoryBackupArchiveStore(): LocalEncryptedBackupArchiveStore {
  const map = new Map<string, StoredEncryptedBackupRecord>();
  return {
    async savePending(record) {
      map.set(record.backupId, { ...record, approved: false });
    },
    async promoteApproved(backupId, retainApprovedCount = 7) {
      const target = map.get(backupId);
      if (!target) {
        throw new Error('تعذّر العثور على النسخة الاحتياطية المحقّقة لاعتمادها.');
      }
      map.set(backupId, { ...target, approved: true });
      const approvedList = Array.from(map.values())
        .filter((r) => r.approved === true)
        .sort((a, b) => (b.completedAtMs ?? 0) - (a.completedAtMs ?? 0));
      const safeKeep = Math.max(1, retainApprovedCount);
      for (const old of approvedList.slice(safeKeep)) {
        if (old.backupId !== backupId) {
          map.delete(old.backupId);
        }
      }
    },
    async deleteUnapproved(backupId) {
      const target = map.get(backupId);
      if (target && !target.approved) {
        map.delete(backupId);
      }
    },
    async getById(backupId) {
      const item = map.get(backupId);
      return item ? { ...item } : null;
    },
    async getLatestApproved() {
      const approved = Array.from(map.values())
        .filter((r) => r.approved === true)
        .sort((a, b) => (b.completedAtMs ?? 0) - (a.completedAtMs ?? 0));
      return approved[0] ? { ...approved[0] } : null;
    },
    async listAll() {
      return Array.from(map.values())
        .map((r) => ({ ...r }))
        .sort((a, b) => (b.completedAtMs ?? 0) - (a.completedAtMs ?? 0));
    },
  };
}

// ============================================================================
// NON-EXTRACTABLE WEBCYRTO DEVICE KEYWRAP FOR AUTOMATIC DAILY BACKUPS
// (NEVER stores plaintext passphrase in localStorage, sessionStorage, or Firestore)
// ============================================================================

interface WrappedPassphraseRecord {
  id: string;
  key: CryptoKey;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  configuredAt: string;
}

/**
 * Encrypts the admin's backup passphrase with a browser-bound NON-EXTRACTABLE
 * AES-256-GCM WebCrypto key stored strictly in IndexedDB so automatic daily
 * backups can run seamlessly on the admin's trusted device without EVER storing
 * the passphrase in plaintext in localStorage, sessionStorage, Firestore, or files.
 */
export async function saveAutoBackupDevicePassphrase(passphrase: string): Promise<void> {
  const clean = validateBackupPassphrase(passphrase);
  if (typeof globalThis.crypto?.subtle === 'undefined') {
    throw new Error('واجهة التشفير (Web Crypto) غير متوفرة في هذا المتصفح.');
  }

  const wrappingKey = await globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // NON-EXTRACTABLE: key bytes can NEVER be exported out of WebCrypto
    ['encrypt', 'decrypt']
  );
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(clean);
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    encoded
  );

  const db = await openKeywrapDb();
  const record: WrappedPassphraseRecord = {
    id: KEYWRAP_RECORD_ID,
    key: wrappingKey,
    iv,
    ciphertext,
    configuredAt: new Date().toISOString(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEYWRAP_STORE_NAME, 'readwrite');
    tx.objectStore(KEYWRAP_STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذّر تفعيل الحماية المحلية للنسخ الاحتياطي التلقائي.'));
    };
  });
}

export async function loadAutoBackupDevicePassphrase(): Promise<string | null> {
  if (!isIndexedDbAvailable() || typeof globalThis.crypto?.subtle === 'undefined') {
    return null;
  }
  const db = await openKeywrapDb();
  const record = await new Promise<WrappedPassphraseRecord | null>((resolve, reject) => {
    const tx = db.transaction(KEYWRAP_STORE_NAME, 'readonly');
    const req = tx.objectStore(KEYWRAP_STORE_NAME).get(KEYWRAP_RECORD_ID);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as WrappedPassphraseRecord) || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('تعذّرت قراءة مفتاح النسخ الاحتياطي التلقائي.'));
    };
  });

  if (!record || !record.key || !record.iv || !record.ciphertext) {
    return null;
  }

  try {
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv as BufferSource },
      record.key,
      record.ciphertext
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return null;
  }
}

export async function hasAutoBackupDevicePassphrase(): Promise<boolean> {
  if (!isIndexedDbAvailable()) return false;
  try {
    const db = await openKeywrapDb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(KEYWRAP_STORE_NAME, 'readonly');
      const req = tx.objectStore(KEYWRAP_STORE_NAME).get(KEYWRAP_RECORD_ID);
      req.onsuccess = () => {
        db.close();
        resolve(Boolean(req.result));
      };
      req.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    return false;
  }
}

export async function clearAutoBackupDevicePassphrase(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openKeywrapDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEYWRAP_STORE_NAME, 'readwrite');
    tx.objectStore(KEYWRAP_STORE_NAME).delete(KEYWRAP_RECORD_ID);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذّر إلغاء تفعيل النسخ التلقائي على هذا الجهاز.'));
    };
  });
}

/**
 * Generates or retrieves an opaque random device identifier (zero PII or paths)
 * used solely to identify which browser session holds `office_backup_status/daily_lock`.
 */
export function getOrCreateBackupDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && /^dev_[a-f0-9]{16}$/.test(existing)) {
        return existing;
      }
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
      const hex = Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const next = `dev_${hex}`;
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
      return next;
    }
  } catch {
    // Fallback to per-session random ID
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `dev_${hex}`;
}
