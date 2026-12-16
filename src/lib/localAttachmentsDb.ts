import type { DocumentAttachmentMeta } from '../types/legal';

const DB_NAME = 'maktabi_local_attachments_v1';
const STORE_NAME = 'files';

export interface StoredLocalFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
}

function openAttachmentsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('تعذّر فتح مخزن المرفقات المحلي في المتصفح.'));
  });
}

export async function saveLocalAttachment(id: string, file: File): Promise<void> {
  await saveLocalAttachmentRecord({
    id,
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    blob: file,
    savedAt: new Date().toISOString(),
  });
}

export async function saveLocalAttachmentRecord(record: StoredLocalFile): Promise<void> {
  const db = await openAttachmentsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('تعذّر حفظ الملف محلياً.'));
    };
  });
}

export async function getLocalAttachment(id: string): Promise<StoredLocalFile | null> {
  const db = await openAttachmentsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StoredLocalFile | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('تعذّر استرجاع الملف المحلي.'));
    };
  });
}

export async function listAllLocalAttachments(): Promise<StoredLocalFile[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openAttachmentsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      resolve(Array.isArray(req.result) ? (req.result as StoredLocalFile[]) : []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('تعذّر قراءة قائمة المرفقات المحلية من المتصفح.'));
    };
  });
}

export async function deleteLocalAttachment(id: string): Promise<void> {
  const db = await openAttachmentsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('تعذّر حذف الملف المحلي.'));
    };
  });
}

export function parseAttachmentsJson(raw: string | undefined): DocumentAttachmentMeta[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DocumentAttachmentMeta =>
        Boolean(item && typeof item.id === 'string' && typeof item.name === 'string')
    );
  } catch {
    return [];
  }
}

export const ATTACHMENT_META_MAX_CHARS = 5950;

export function wouldAttachmentsFit(items: DocumentAttachmentMeta[]): boolean {
  if (items.length > 15) return false;
  return JSON.stringify(items).length <= ATTACHMENT_META_MAX_CHARS;
}

export function serializeAttachmentsMeta(items: DocumentAttachmentMeta[]): string | undefined {
  if (items.length === 0) return undefined;
  const bounded = items.slice(0, 15);
  const full = JSON.stringify(bounded);
  if (full.length <= ATTACHMENT_META_MAX_CHARS) return full;

  const fitted: DocumentAttachmentMeta[] = [];
  for (const item of bounded) {
    const candidate = [...fitted, item];
    if (JSON.stringify(candidate).length <= ATTACHMENT_META_MAX_CHARS) {
      fitted.push(item);
    } else {
      break;
    }
  }
  return fitted.length > 0 ? JSON.stringify(fitted) : undefined;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
    };
    reader.onerror = () => reject(new Error('تعذّرت قراءة محتوى الملف.'));
    reader.readAsDataURL(blob);
  });
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
