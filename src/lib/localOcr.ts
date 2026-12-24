/**
 * 100% browser-local OCR utility for Arabic & English legal documents (images + multi-page PDFs).
 * Privacy guarantee: image and PDF bytes are processed strictly inside the user's browser
 * using PDF.js + Tesseract.js WebAssembly and are NEVER uploaded to any backend or third-party AI API.
 */

export interface LocalOcrProgress {
  status: string;
  statusAr: string;
  progress: number; // 0..100
}

export interface LocalOcrResult {
  text: string;
  confidence: number;
  language: 'ara+eng' | 'ara' | 'eng';
  pagesProcessed: number;
  totalPages: number;
  method: 'ocr' | 'pdf_text' | 'hybrid';
  truncatedPages?: boolean;
}

export const MAX_LOCAL_OCR_PDF_PAGES = 10;

const SUPPORTED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/bmp',
  'image/tiff',
]);

export function isSupportedOcrImageFile(file: File | null | undefined): boolean {
  if (!file) return false;
  if (SUPPORTED_IMAGE_MIMES.has((file.type || '').toLowerCase())) return true;
  return /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file.name || '');
}

export function isSupportedOcrPdfFile(file: File | null | undefined): boolean {
  if (!file) return false;
  if ((file.type || '').toLowerCase() === 'application/pdf') return true;
  return /\.pdf$/i.test(file.name || '');
}

export function isSupportedOcrFile(file: File | null | undefined): boolean {
  return isSupportedOcrImageFile(file) || isSupportedOcrPdfFile(file);
}

function translateTesseractStatus(status: string): string {
  switch (status) {
    case 'loading tesseract core':
      return 'جارٍ تجهيز محرك القراءة المحلي...';
    case 'initializing tesseract':
      return 'جارٍ تهيئة المحرك داخل المتصفح...';
    case 'loading language traineddata':
      return 'جارٍ تحميل بيانات اللغة العربية والإنجليزية...';
    case 'initializing api':
      return 'جارٍ إعداد واجهة استخراج النص...';
    case 'recognizing text':
      return 'جارٍ قراءة واستخراج النص...';
    default:
      return 'جارٍ المعالجة المحلية...';
  }
}

/**
 * Normalizes extracted OCR whitespace while keeping paragraph breaks intact.
 */
export function cleanExtractedOcrText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

async function runImageOcr(
  file: File,
  language: 'ara+eng' | 'ara' | 'eng',
  onProgress?: (info: LocalOcrProgress) => void
): Promise<LocalOcrResult> {
  onProgress?.({
    status: 'loading',
    statusAr: 'جارٍ تحميل محرك القراءة الضوئية المحلي...',
    progress: 5,
  });

  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(language, 1, {
    logger: (msg: { status?: string; progress?: number }) => {
      const pct = Math.max(0, Math.min(100, Math.round((msg.progress ?? 0) * 100)));
      onProgress?.({
        status: msg.status ?? 'working',
        statusAr: translateTesseractStatus(msg.status ?? ''),
        progress: pct,
      });
    },
  });

  try {
    const result = await worker.recognize(file);
    return {
      text: cleanExtractedOcrText(result.data?.text ?? ''),
      confidence: Math.round(result.data?.confidence ?? 0),
      language,
      pagesProcessed: 1,
      totalPages: 1,
      method: 'ocr',
    };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

async function runPdfOcr(
  file: File,
  language: 'ara+eng' | 'ara' | 'eng',
  maxPages: number,
  onProgress?: (info: LocalOcrProgress) => void
): Promise<LocalOcrResult> {
  onProgress?.({
    status: 'loading_pdf',
    statusAr: 'جارٍ فتح ملف PDF محلياً داخل المتصفح...',
    progress: 5,
  });

  const [pdfjsLib, workerUrlMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrlMod.default;

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const pagesToProcess = Math.min(totalPages, Math.max(1, maxPages));
  const truncatedPages = totalPages > pagesToProcess;

  let tesseractWorker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null =
    null;
  let usedEmbeddedText = false;
  let usedOcr = false;
  const confidenceSamples: number[] = [];
  const pageTexts: string[] = [];

  try {
    for (let pageNum = 1; pageNum <= pagesToProcess; pageNum++) {
      const basePct = Math.round(((pageNum - 1) / pagesToProcess) * 90) + 5;
      onProgress?.({
        status: 'page_start',
        statusAr: `جارٍ فحص الصفحة ${pageNum} من ${pagesToProcess}...`,
        progress: basePct,
      });

      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const embeddedRaw = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ');
      const embeddedClean = cleanExtractedOcrText(embeddedRaw);

      // Digital PDFs with usable selectable text skip slow canvas OCR automatically
      if (embeddedClean.length >= 25) {
        usedEmbeddedText = true;
        pageTexts.push(
          pagesToProcess > 1 ? `--- صفحة ${pageNum} ---\n${embeddedClean}` : embeddedClean
        );
        continue;
      }

      // Scanned page fallback: render locally to canvas and run Tesseract.js
      if (!tesseractWorker) {
        onProgress?.({
          status: 'loading_ocr',
          statusAr: 'صفحة ممسوحة ضوئياً — جارٍ تجهيز محرك القراءة المحلي...',
          progress: basePct,
        });
        const { createWorker } = await import('tesseract.js');
        tesseractWorker = await createWorker(language, 1);
      }

      onProgress?.({
        status: 'recognizing_pdf_page',
        statusAr: `جارٍ قراءة الصفحة الممسوحة ${pageNum} من ${pagesToProcess}...`,
        progress: Math.min(95, basePct + Math.round(45 / pagesToProcess)),
      });

      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('تعذّر تجهيز مساحة الرسم المحلية لقراءة صفحة PDF.');
      }

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const ocrOut = await tesseractWorker.recognize(canvas);
      canvas.width = 0;
      canvas.height = 0;

      const ocrClean = cleanExtractedOcrText(ocrOut.data?.text ?? '');
      if (ocrClean) {
        usedOcr = true;
        confidenceSamples.push(Math.round(ocrOut.data?.confidence ?? 0));
        pageTexts.push(
          pagesToProcess > 1 ? `--- صفحة ${pageNum} ---\n${ocrClean}` : ocrClean
        );
      }
    }
  } finally {
    if (tesseractWorker) {
      await tesseractWorker.terminate().catch(() => {});
    }
    await loadingTask.destroy().catch(() => {});
  }

  const method: LocalOcrResult['method'] =
    usedEmbeddedText && usedOcr ? 'hybrid' : usedEmbeddedText ? 'pdf_text' : 'ocr';
  const confidence =
    method === 'pdf_text'
      ? 100
      : confidenceSamples.length > 0
      ? Math.round(confidenceSamples.reduce((a, b) => a + b, 0) / confidenceSamples.length)
      : 0;

  onProgress?.({
    status: 'done',
    statusAr: 'اكتمل استخراج النص محلياً.',
    progress: 100,
  });

  return {
    text: pageTexts.join('\n\n').trim(),
    confidence,
    language,
    pagesProcessed: pagesToProcess,
    totalPages,
    method,
    truncatedPages,
  };
}

export async function runLocalArabicOcr(
  file: File,
  options?: {
    language?: 'ara+eng' | 'ara' | 'eng';
    maxPdfPages?: number;
    onProgress?: (info: LocalOcrProgress) => void;
  }
): Promise<LocalOcrResult> {
  if (!isSupportedOcrFile(file)) {
    throw new Error(
      'يدعم الاستخراج المحلي ملفات PDF والصور (PNG، JPG، WEBP، BMP، TIFF).'
    );
  }

  const language = options?.language ?? 'ara+eng';
  if (isSupportedOcrPdfFile(file)) {
    return runPdfOcr(
      file,
      language,
      options?.maxPdfPages ?? MAX_LOCAL_OCR_PDF_PAGES,
      options?.onProgress
    );
  }
  return runImageOcr(file, language, options?.onProgress);
}
