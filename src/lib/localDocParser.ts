import type { Client, DocumentCategory, LegalCase } from '../types/legal';
import { normalizeArabic } from './jordanCatalog';

export interface ParsedDocumentDraft {
  title?: string;
  category?: DocumentCategory;
  caseId?: string;
  caseLabel?: string;
  detectedCaseNumber?: string;
  clientId?: string;
  clientName?: string;
  extractedTextSummary: string;
  missingNotes: string[];
}

function toAsciiDigits(raw: string): string {
  return raw.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function detectCategory(normalizedText: string): DocumentCategory | undefined {
  const rules: Array<{ category: DocumentCategory; keywords: string[] }> = [
    { category: 'judgment', keywords: ['قرار حكم', 'الحكم الصادر', 'حكم وجاهي', 'حكم غيابي', 'باسم جلالة الملك', 'لذلك حكمت المحكمة', 'حكم'] },
    { category: 'poa', keywords: ['وكالة خاصة', 'وكالة عامة', 'وكالة قضائية', 'اوكل المحامي', 'بموجب هذه الوكالة', 'وكالة'] },
    { category: 'notification', keywords: ['انذار عدلي', 'مذكرة تبليغ', 'تبليغ قضائي', 'المنذر اليه', 'الكاتب العدل', 'انذار'] },
    { category: 'contract', keywords: ['عقد ايجار', 'عقد عمل', 'عقد بيع', 'اتفاقية اتعاب', 'اتفاقية عدم افشاء', 'الفريق الاول', 'الفريق الثاني', 'عقد', 'اتفاقية'] },
    { category: 'pleading', keywords: ['لائحة دعوى', 'لائحة جوابية', 'لائحة استئناف', 'لائحة تمييز', 'مذكرة دفاع', 'مرافعة', 'لدى محكمة', 'لائحة'] },
    { category: 'receipt', keywords: ['سند قبض', 'وصل مالي', 'ايصال دفع', 'فاتورة', 'ايصال', 'ايصالات'] },
    { category: 'id_document', keywords: ['بطاقة شخصية', 'الاحوال المدنية', 'جواز سفر', 'دفتر عائلة', 'شهادة تسجيل شركة'] },
    { category: 'correspondence', keywords: ['السادة المحترمين', 'تحية طيبة وبعد', 'الموضوع:', 'كتاب رسمي', 'مخاطبة'] },
    { category: 'evidence', keywords: ['حافظة بينات', 'بينة خطية', 'مبرز', 'شهادة شاهد', 'تقرير خبرة'] },
  ];

  let best: { category: DocumentCategory; score: number } | null = null;
  for (const rule of rules) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (normalizedText.includes(normalizeArabic(kw))) {
        score += kw.includes(' ') ? 3 : 1;
      }
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { category: rule.category, score };
    }
  }
  return best?.category;
}

function detectTitle(text: string, fileName: string): string | undefined {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && !/^---\s*صفحة\s*\d+\s*---$/.test(l));

  const firstUseful = lines.find((l) => !/^(بسم الله|المملكة الأردنية الهاشمية)$/i.test(l));
  if (firstUseful) {
    const cleaned = firstUseful.replace(/^[\-•*#:\s]+/, '').trim();
    if (cleaned.length >= 4) {
      return cleaned.slice(0, 160);
    }
  }

  const baseName = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return baseName.length >= 3 ? baseName.slice(0, 160) : undefined;
}

function detectCaseNumber(rawText: string): string | undefined {
  const ascii = toAsciiDigits(rawText);
  const patterns = [
    /(?:دعوى|قضية|ملف|رقم)\s*(?:رقم\s*)?[:：\-]?\s*(\d{1,6}\s*\/\s*(?:19|20)\d{2})/,
    /\b(\d{1,6}\s*\/\s*(?:19|20)\d{2})\b/,
  ];
  for (const re of patterns) {
    const match = ascii.match(re);
    if (match?.[1]) {
      return match[1].replace(/\s+/g, '');
    }
  }
  return undefined;
}

/**
 * Deterministically parses extracted OCR/PDF text locally in the browser
 * to suggest document metadata fields with zero external API calls and zero cost.
 */
export function parseExtractedDocumentFields(params: {
  text: string;
  fileName: string;
  cases: LegalCase[];
  clients: Client[];
}): ParsedDocumentDraft {
  const text = params.text.trim();
  const normalized = normalizeArabic(text);
  const missingNotes: string[] = [];

  const title = detectTitle(text, params.fileName);
  if (!title) {
    missingNotes.push('لم يُستخرج عنوان واضح للمستند — يرجى كتابة العنوان يدوياً.');
  }

  const category = detectCategory(normalized);
  if (!category) {
    missingNotes.push('تعذّر تحديد تصنيف المستند تلقائياً — يرجى اختيار التصنيف المناسب.');
  }

  const detectedCaseNumber = detectCaseNumber(text);
  let matchedCase: LegalCase | undefined;
  if (detectedCaseNumber) {
    const target = toAsciiDigits(detectedCaseNumber).replace(/\s+/g, '');
    matchedCase = params.cases.find((c) => {
      if (c.isDeleted) return false;
      const candidate = toAsciiDigits(c.caseNumber || '').replace(/\s+/g, '');
      return candidate === target || candidate.includes(target);
    });
  }

  let matchedClient: Client | undefined;
  if (matchedCase?.clientId) {
    matchedClient = params.clients.find((cl) => !cl.isDeleted && cl.id === matchedCase!.clientId);
  }
  if (!matchedClient) {
    matchedClient = params.clients.find((cl) => {
      if (cl.isDeleted) return false;
      const nameNorm = normalizeArabic(cl.fullName || '');
      return nameNorm.length >= 6 && normalized.includes(nameNorm);
    });
  }

  if (!matchedCase) {
    if (detectedCaseNumber) {
      missingNotes.push(
        `وُجد رقم قضية (${detectedCaseNumber}) في النص لكنه غير مطابق لأي قضية مسجّلة — يمكنك ربطها يدوياً.`
      );
    } else {
      missingNotes.push('لم يُعثر على رقم قضية داخل النص — يمكنك ربط القضية يدوياً إذا لزم الأمر.');
    }
  }

  if (!matchedClient) {
    missingNotes.push('لم يُعثر على اسم موكل مطابق تلقائياً — يمكنك اختياره يدوياً.');
  }

  return {
    title,
    category,
    caseId: matchedCase?.id,
    caseLabel: matchedCase ? `${matchedCase.caseNumber} — ${matchedCase.title}` : undefined,
    detectedCaseNumber,
    clientId: matchedClient?.id,
    clientName: matchedClient?.fullName,
    extractedTextSummary: text.slice(0, 12000),
    missingNotes,
  };
}
