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

export interface SavedLocalAttachmentResult {
  name: string;
  mimeType: string;
  sizeBytes: number;
  wasCompressed: boolean;
}

const COMPRESSIBLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/bmp']);
const MAX_IMAGE_DIMENSION_PX = 1920;
const WEBP_QUALITY = 0.82;

export function toWebpFileName(originalName: string): string {
  const trimmed = originalName.trim();
  if (!trimmed) return 'image.webp';
  return trimmed.replace(/\.(?:jpe?g|png|bmp)$/i, '.webp');
}

/**
 * Compresses raster images (JPEG/PNG/BMP) to WebP via HTML5 Canvas before storing.
 * Falls back safely to the original file if Canvas/WebP isn't supported or if WebP isn't smaller.
 */
export async function compressImageToWebP(
  file: File,
  options: { maxDimension?: number; quality?: number } = {}
): Promise<{ blob: Blob; name: string; mimeType: string; sizeBytes: number; wasCompressed: boolean }> {
  const mime = (file.type || '').toLowerCase();
  if (
    !COMPRESSIBLE_IMAGE_TYPES.has(mime) ||
    typeof window === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return {
      blob: file,
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      wasCompressed: false,
    };
  }

  const maxDimension = options.maxDimension ?? MAX_IMAGE_DIMENSION_PX;
  const quality = options.quality ?? WEBP_QUALITY;

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });

      const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const targetW = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      const targetH = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable');
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/webp', quality)
      );

      if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0 && webpBlob.size < file.size) {
        return {
          blob: webpBlob,
          name: toWebpFileName(file.name),
          mimeType: 'image/webp',
          sizeBytes: webpBlob.size,
          wasCompressed: true,
        };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Graceful fallback to original file
  }

  return {
    blob: file,
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    wasCompressed: false,
  };
}

export async function saveLocalAttachment(id: string, file: File): Promise<SavedLocalAttachmentResult> {
  const prepared = await compressImageToWebP(file);
  await saveLocalAttachmentRecord({
    id,
    name: prepared.name,
    mimeType: prepared.mimeType,
    sizeBytes: prepared.sizeBytes,
    blob: prepared.blob,
    savedAt: new Date().toISOString(),
  });
  return {
    name: prepared.name,
    mimeType: prepared.mimeType,
    sizeBytes: prepared.sizeBytes,
    wasCompressed: prepared.wasCompressed,
  };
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
