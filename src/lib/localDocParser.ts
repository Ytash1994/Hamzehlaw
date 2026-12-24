import type {
  CaseType,
  Client,
  ClientType,
  CourtLevel,
  DocumentCategory,
  FinancialEntryType,
  LegalCase,
  Opponent,
  PaymentMethod,
  PoaType,
  ProcedureType,
  TaskPriority,
} from '../types/legal';
import {
  CASE_TYPE_LABELS,
  COURT_LEVEL_LABELS,
  DOCUMENT_CATEGORY_LABELS,
  FINANCIAL_TYPE_LABELS,
  JORDAN_CITIES,
  JORDAN_COURTS,
  POA_TYPE_LABELS,
  PROCEDURE_TYPE_LABELS,
  normalizeArabic,
} from './jordanCatalog';

export interface AutofillFieldItem {
  key: string;
  label: string;
  displayValue: string;
  value: unknown;
  multiline?: boolean;
}

export interface UniversalAutofillResult {
  fields: AutofillFieldItem[];
  missingNotes: string[];
}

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

function firstMeaningfulLine(text: string, fallbackFileName?: string): string | undefined {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && !/^---\s*(?:صفحة|ملف)\b/.test(l));

  const firstUseful = lines.find(
    (l) => !/^(بسم الله|المملكة الأردنية الهاشمية|وزارة العدل)$/i.test(l)
  );
  if (firstUseful) {
    const cleaned = firstUseful.replace(/^[\-•*#:\s]+/, '').trim();
    if (cleaned.length >= 4) return cleaned.slice(0, 160);
  }
  if (fallbackFileName) {
    const baseName = fallbackFileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    if (baseName.length >= 3) return baseName.slice(0, 160);
  }
  return undefined;
}

function detectCaseNumber(rawText: string): string | undefined {
  const ascii = toAsciiDigits(rawText);
  const patterns = [
    /(?:دعوى|قضية|ملف|رقم)\s*(?:رقم\s*)?[:：\-]?\s*(\d{1,6}\s*\/\s*(?:19|20)\d{2})/,
    /\b(\d{1,6}\s*\/\s*(?:19|20)\d{2})\b/,
  ];
  for (const re of patterns) {
    const match = ascii.match(re);
    if (match?.[1]) return match[1].replace(/\s+/g, '');
  }
  return undefined;
}

function matchOfficeCase(
  rawText: string,
  cases: LegalCase[]
): { detectedNumber?: string; matchedCase?: LegalCase } {
  const detectedNumber = detectCaseNumber(rawText);
  if (!detectedNumber) return {};
  const target = toAsciiDigits(detectedNumber).replace(/\s+/g, '');
  const matchedCase = cases.find((c) => {
    if (c.isDeleted) return false;
    const candidate = toAsciiDigits(c.caseNumber || '').replace(/\s+/g, '');
    return candidate === target || candidate.includes(target);
  });
  return { detectedNumber, matchedCase };
}

function matchOfficeClient(
  normalizedText: string,
  clients: Client[],
  preferredClientId?: string
): Client | undefined {
  if (preferredClientId) {
    const byId = clients.find((cl) => !cl.isDeleted && cl.id === preferredClientId);
    if (byId) return byId;
  }
  return clients.find((cl) => {
    if (cl.isDeleted) return false;
    const nameNorm = normalizeArabic(cl.fullName || '');
    return nameNorm.length >= 6 && normalizedText.includes(nameNorm);
  });
}

function matchOfficeOpponents(normalizedText: string, opponents: Opponent[]): Opponent[] {
  return opponents.filter((op) => {
    if (op.isDeleted) return false;
    const nameNorm = normalizeArabic(op.fullName || '');
    return nameNorm.length >= 6 && normalizedText.includes(nameNorm);
  });
}

function detectIsoDate(rawText: string): string[] {
  const ascii = toAsciiDigits(rawText);
  const found: string[] = [];
  const ymd = ascii.matchAll(/\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g);
  for (const m of ymd) {
    const mo = Number(m[2]);
    const dy = Number(m[3]);
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      found.push(`${m[1]}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`);
    }
  }
  const dmy = ascii.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2})\b/g);
  for (const m of dmy) {
    const dy = Number(m[1]);
    const mo = Number(m[2]);
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      found.push(`${m[3]}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`);
    }
  }
  return Array.from(new Set(found));
}

function detectTimeHm(rawText: string): string | undefined {
  const ascii = toAsciiDigits(rawText);
  const m = ascii.match(/(?:الساعة|ساعة|الوقت)?\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*(صباحاً|صباحا|مساءً|مساءا|ص|م|AM|PM)?/i);
  if (!m) return undefined;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return undefined;
  const meridiem = (m[3] || '').toLowerCase();
  if ((meridiem === 'م' || meridiem.startsWith('مساء') || meridiem === 'pm') && hh < 12) {
    hh += 12;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function detectAmountJod(rawText: string): number | undefined {
  const ascii = toAsciiDigits(rawText);
  const patterns = [
    /(?:مبلغ|قيمة|بدل|أتعاب|اتعاب|المجموع|الإجمالي|الاجمالي|الثمن|المطالبة)[^\d\n]{0,25}(\d[\d,]*(?:\.\d{1,3})?)/,
    /(\d[\d,]*(?:\.\d{1,3})?)\s*(?:دينار(?:اً|ا)?|د\.أ|JOD)/i,
  ];
  for (const re of patterns) {
    const m = ascii.match(re);
    if (m?.[1]) {
      const n = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(n) && n > 0 && n < 100000000) return n;
    }
  }
  return undefined;
}

function detectJordanPhone(rawText: string): string | undefined {
  const ascii = toAsciiDigits(rawText);
  const m = ascii.match(/(?:\+?962|00962|0)?\s*7[789]\d[\s-]?\d{3}[\s-]?\d{3,4}/);
  if (!m) return undefined;
  return m[0].replace(/[\s-]+/g, '');
}

function detectEmail(rawText: string): string | undefined {
  const m = rawText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return m?.[0];
}

function detectNationalOrCommercialId(rawText: string): string | undefined {
  const ascii = toAsciiDigits(rawText);
  const labeled = ascii.match(
    /(?:الرقم الوطني|رقم وطني|رقم المنشأة|السجل التجاري|الرقم الضريبي|هوية رقم)\s*[:：\-]?\s*(\d{9,10})\b/
  );
  if (labeled?.[1]) return labeled[1];
  const tenDigit = ascii.match(/\b([129]\d{9})\b/);
  return tenDigit?.[1];
}

function detectCity(normalizedText: string): string | undefined {
  return JORDAN_CITIES.find((city) => normalizedText.includes(normalizeArabic(city)));
}

function detectDocumentCategory(normalizedText: string): DocumentCategory | undefined {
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
      if (normalizedText.includes(normalizeArabic(kw))) score += kw.includes(' ') ? 3 : 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { category: rule.category, score };
  }
  return best?.category;
}

function detectCourtName(normalizedText: string): string | undefined {
  return JORDAN_COURTS.find((court) => normalizedText.includes(normalizeArabic(court)));
}

function detectCourtLevel(normalizedText: string): CourtLevel | undefined {
  if (normalizedText.includes(normalizeArabic('محكمة التمييز'))) return 'cassation';
  if (normalizedText.includes(normalizeArabic('محكمة الاستئناف')) || normalizedText.includes(normalizeArabic('استئناف'))) return 'appeal';
  if (normalizedText.includes(normalizeArabic('المحكمة الإدارية العليا'))) return 'high_admin';
  if (normalizedText.includes(normalizeArabic('المحكمة الإدارية'))) return 'administrative';
  if (normalizedText.includes(normalizeArabic('الجنايات الكبرى'))) return 'major_felonies';
  if (normalizedText.includes(normalizeArabic('دائرة تنفيذ')) || normalizedText.includes(normalizeArabic('التنفيذ'))) return 'execution';
  if (normalizedText.includes(normalizeArabic('شرعية'))) return 'sharia';
  if (normalizedText.includes(normalizeArabic('تحكيم'))) return 'arbitration';
  if (normalizedText.includes(normalizeArabic('محكمة صلح')) || normalizedText.includes(normalizeArabic('صلح حقوق')) || normalizedText.includes(normalizeArabic('صلح جزاء'))) return 'magistrate';
  if (normalizedText.includes(normalizeArabic('محكمة بداية')) || normalizedText.includes(normalizeArabic('بداية حقوق')) || normalizedText.includes(normalizeArabic('بداية جزاء'))) return 'first_instance';
  return undefined;
}

function detectCaseType(normalizedText: string): CaseType | undefined {
  const map: Array<[CaseType, string[]]> = [
    ['execution', ['دائرة تنفيذ', 'ملف تنفيذي', 'سند تنفيذ', 'تنفيذ شيك', 'كمبيالة']],
    ['criminal', ['جزاء', 'جنايات', 'مشتكى عليه', 'المدعي العام', 'شكوى جزائية', 'جرم']],
    ['labor', ['عمالية', 'قانون العمل', 'فصل تعسفي', 'مستحقات عمالية', 'عامل']],
    ['rent', ['إخلاء مأجور', 'عقد إيجار', 'بدل إيجار', 'المالكين والمستأجرين']],
    ['commercial', ['تجارية', 'شركة', 'كمبيالة', 'شيك', 'حساب تجاري']],
    ['sharia', ['شرعية', 'نفقة', 'حضانة', 'طلاق', 'مهر', 'ارث']],
    ['administrative', ['إدارية', 'قرار إداري', 'إلغاء قرار']],
    ['tax_customs', ['ضريبة', 'جمارك', 'تقدير ضريبي']],
    ['arbitration', ['تحكيم', 'هيئة التحكيم']],
    ['civil', ['حقوق', 'مطالبة مالية', 'تعويض', 'فسخ عقد', 'مدنية']],
  ];
  for (const [type, kws] of map) {
    if (kws.some((kw) => normalizedText.includes(normalizeArabic(kw)))) return type;
  }
  return undefined;
}

/**
 * Legacy helper kept for backward compatibility & existing tests.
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

  const title = firstMeaningfulLine(text, params.fileName);
  if (!title) missingNotes.push('لم يُستخرج عنوان واضح للمستند — يرجى كتابة العنوان يدوياً.');

  const category = detectDocumentCategory(normalized);
  if (!category) missingNotes.push('تعذّر تحديد تصنيف المستند تلقائياً — يرجى اختيار التصنيف المناسب.');

  const { detectedNumber: detectedCaseNumber, matchedCase } = matchOfficeCase(text, params.cases);
  const matchedClient = matchOfficeClient(normalized, params.clients, matchedCase?.clientId);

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

/**
 * 1. Documents autofill parser
 */
export function parseDocumentAutofill(params: {
  text: string;
  fileName: string;
  cases: LegalCase[];
  clients: Client[];
}): UniversalAutofillResult {
  const draft = parseExtractedDocumentFields(params);
  const fields: AutofillFieldItem[] = [];
  if (draft.title) fields.push({ key: 'title', label: 'عنوان المستند', displayValue: draft.title, value: draft.title });
  if (draft.category) {
    fields.push({
      key: 'category',
      label: 'تصنيف المستند',
      displayValue: DOCUMENT_CATEGORY_LABELS[draft.category],
      value: draft.category,
    });
  }
  if (draft.caseId && draft.caseLabel) {
    fields.push({ key: 'caseId', label: 'القضية المرتبطة', displayValue: draft.caseLabel, value: draft.caseId });
  }
  if (draft.clientId && draft.clientName) {
    fields.push({ key: 'clientId', label: 'الموكل المرتبط', displayValue: draft.clientName, value: draft.clientId });
  }
  if (draft.extractedTextSummary) {
    fields.push({
      key: 'extractedTextSummary',
      label: `النص المفهرس (${draft.extractedTextSummary.length} حرف)`,
      displayValue: draft.extractedTextSummary,
      value: draft.extractedTextSummary,
      multiline: true,
    });
  }
  return { fields, missingNotes: draft.missingNotes };
}

/**
 * 2. Client / Opponent autofill parser
 */
export function parseClientOrOpponentAutofill(params: {
  text: string;
  mode: 'client' | 'opponent';
}): UniversalAutofillResult {
  const text = params.text.trim();
  const normalized = normalizeArabic(text);
  const fields: AutofillFieldItem[] = [];
  const missingNotes: string[] = [];

  const isCompany = /(شركة|مؤسسة|ذ\.م\.م|مساهمة|تضامن|للتجارة|للمقاولات)/.test(text);
  const isGov = /(وزارة|أمانة|امانة|بلدية|دائرة حكومية|هيئة مستقلة)/.test(text);
  const clientType: ClientType = isGov ? 'government' : isCompany ? 'company' : 'individual';
  const typeLabels: Record<ClientType, string> = {
    individual: 'فرد',
    company: 'شركة / مؤسسة',
    government: 'جهة رسمية',
  };
  fields.push({
    key: 'clientType',
    label: 'النوع',
    displayValue: typeLabels[clientType],
    value: clientType,
  });

  const nameMatch = text.match(
    /(?:الاسم(?:\s+الكامل|\s+الرباعي)?|الموكل|الخصم|المدعي|المدعى عليه|الشركة|السيد\/ة|السيد|السيدة)\s*[:：\-]\s*([^\n،,]{3,100})/
  );
  const extractedName = nameMatch?.[1]?.trim();
  if (extractedName) {
    fields.push({ key: 'fullName', label: 'الاسم الكامل / التجاري', displayValue: extractedName, value: extractedName });
  } else {
    missingNotes.push('لم يُستخرج الاسم الكامل بشكل صريح — يرجى كتابته أو مراجعته يدوياً.');
  }

  const natId = detectNationalOrCommercialId(text);
  if (natId) {
    fields.push({ key: 'nationalOrCommercialId', label: 'الرقم الوطني / المنشأة', displayValue: natId, value: natId });
  } else {
    missingNotes.push('لم يُعثر على رقم وطني (10 خانات) أو رقم منشأة (9 خانات).');
  }

  const phone = detectJordanPhone(text);
  if (phone) {
    fields.push({ key: 'phone', label: 'رقم الهاتف', displayValue: phone, value: phone });
  } else if (params.mode === 'client') {
    missingNotes.push('لم يُعثر على رقم هاتف — يرجى إدخال رقم الهاتف.');
  }

  if (params.mode === 'client') {
    const email = detectEmail(text);
    if (email) fields.push({ key: 'email', label: 'البريد الإلكتروني', displayValue: email, value: email });

    const city = detectCity(normalized);
    if (city) fields.push({ key: 'city', label: 'المدينة', displayValue: city, value: city });

    const addrMatch = text.match(/(?:العنوان|السكن|عنوان التبليغ|المقر)\s*[:：\-]\s*([^\n]{4,140})/);
    if (addrMatch?.[1]) {
      const addr = addrMatch[1].trim();
      fields.push({ key: 'address', label: 'العنوان', displayValue: addr, value: addr });
    }
  } else {
    const lawyerMatch = text.match(/(?:وكيل الخصم|المحامي|وكيله)\s*[:：\-]\s*([^\n،,]{3,90})/);
    if (lawyerMatch?.[1]) {
      const lw = lawyerMatch[1].trim();
      fields.push({ key: 'lawyerName', label: 'محامي الخصم', displayValue: lw, value: lw });
    }
  }

  return { fields, missingNotes };
}

/**
 * 3. Legal Case autofill parser
 */
export function parseCaseAutofill(params: {
  text: string;
  fileName: string;
  clients: Client[];
  opponents: Opponent[];
}): UniversalAutofillResult {
  const text = params.text.trim();
  const normalized = normalizeArabic(text);
  const fields: AutofillFieldItem[] = [];
  const missingNotes: string[] = [];

  const caseNumber = detectCaseNumber(text);
  if (caseNumber) {
    fields.push({ key: 'caseNumber', label: 'رقم الدعوى / القضية', displayValue: caseNumber, value: caseNumber });
  } else {
    missingNotes.push('لم يُعثر على رقم قضية بصيغة (رقم/سنة) — يرجى إدخاله يدوياً.');
  }

  const subjectMatch = text.match(/(?:موضوع الدعوى|الموضوع|نوع الدعوى)\s*[:：\-]\s*([^\n]{4,160})/);
  const title = subjectMatch?.[1]?.trim() || firstMeaningfulLine(text, params.fileName);
  if (title) {
    fields.push({ key: 'title', label: 'عنوان / موضوع القضية', displayValue: title, value: title });
  } else {
    missingNotes.push('لم يُستخرج عنوان واضح للقضية — يرجى إدخاله يدوياً.');
  }

  const caseType = detectCaseType(normalized);
  if (caseType) {
    fields.push({ key: 'caseType', label: 'تصنيف القضية', displayValue: CASE_TYPE_LABELS[caseType], value: caseType });
  }

  const courtLevel = detectCourtLevel(normalized);
  if (courtLevel) {
    fields.push({ key: 'courtLevel', label: 'درجة المحكمة', displayValue: COURT_LEVEL_LABELS[courtLevel], value: courtLevel });
  }

  const courtName = detectCourtName(normalized);
  if (courtName) {
    fields.push({ key: 'courtName', label: 'اسم المحكمة', displayValue: courtName, value: courtName });
  } else {
    missingNotes.push('لم تُطابق المحكمة تلقائياً — يرجى التحقق من اسم المحكمة.');
  }

  const amount = detectAmountJod(text);
  if (amount) {
    fields.push({ key: 'claimAmountJod', label: 'قيمة المطالبة (د.أ)', displayValue: `${amount} د.أ`, value: String(amount) });
  }

  const dates = detectIsoDate(text);
  if (dates[0]) {
    fields.push({ key: 'registrationDate', label: 'تاريخ التسجيل / الوثيقة', displayValue: dates[0], value: dates[0] });
  }

  const matchedClient = matchOfficeClient(normalized, params.clients);
  if (matchedClient) {
    fields.push({ key: 'clientId', label: 'الموكل', displayValue: matchedClient.fullName, value: matchedClient.id });
  } else {
    missingNotes.push('لم يُعثر على موكل مطابق من القائمة — يرجى اختيار الموكل يدوياً.');
  }

  const matchedOpponents = matchOfficeOpponents(normalized, params.opponents);
  if (matchedOpponents.length > 0) {
    fields.push({
      key: 'opponentIds',
      label: 'الخصوم المطابقون',
      displayValue: matchedOpponents.map((o) => o.fullName).join('، '),
      value: matchedOpponents.map((o) => o.id),
    });
  }

  fields.push({
    key: 'factsSummary',
    label: 'ملخص الوقائع المستخرج',
    displayValue: text.slice(0, 2000),
    value: text.slice(0, 2000),
    multiline: true,
  });

  return { fields, missingNotes };
}

/**
 * 4. Power of Attorney (POA) autofill parser
 */
export function parsePoaAutofill(params: {
  text: string;
  clients: Client[];
}): UniversalAutofillResult {
  const text = params.text.trim();
  const ascii = toAsciiDigits(text);
  const normalized = normalizeArabic(text);
  const fields: AutofillFieldItem[] = [];
  const missingNotes: string[] = [];

  const numMatch = ascii.match(
    /(?:وكالة\s*(?:(?:خاصة|عامة|قضائية|عدلية)\s+)?رقم|رقم\s*الوكالة|رقم\s*السجل)\s*[:：\-]?\s*([0-9/\-]{2,25})/
  );
  if (numMatch?.[1]) {
    fields.push({ key: 'poaNumber', label: 'رقم الوكالة', displayValue: numMatch[1].trim(), value: numMatch[1].trim() });
  } else {
    missingNotes.push('لم يُعثر على رقم الوكالة — يرجى إدخاله يدوياً.');
  }

  let poaType: PoaType = 'special_case';
  if (normalized.includes(normalizeArabic('وكالة عامة'))) poaType = 'general';
  else if (normalized.includes(normalizeArabic('معاملة خاصة'))) poaType = 'private_transaction';
  fields.push({ key: 'poaType', label: 'نوع الوكالة', displayValue: POA_TYPE_LABELS[poaType], value: poaType });

  const matchedClient = matchOfficeClient(normalized, params.clients);
  if (matchedClient) {
    fields.push({ key: 'clientId', label: 'الموكل', displayValue: matchedClient.fullName, value: matchedClient.id });
  } else {
    missingNotes.push('لم يُطابق اسم الموكل تلقائياً — يرجى اختيار الموكل يدوياً.');
  }

  const notaryMatch = text.match(/(كاتب\s+عدل[^\n،,]{2,60})/);
  if (notaryMatch?.[1]) {
    const notary = notaryMatch[1].trim();
    fields.push({ key: 'notaryOffice', label: 'دائرة كاتب العدل', displayValue: notary, value: notary });
  }

  const dates = detectIsoDate(text);
  if (dates[0]) fields.push({ key: 'issueDate', label: 'تاريخ الإصدار', displayValue: dates[0], value: dates[0] });
  if (dates[1]) fields.push({ key: 'expiryDate', label: 'تاريخ الانتهاء', displayValue: dates[1], value: dates[1] });
  if (!dates[0]) missingNotes.push('لم يُستخرج تاريخ إصدار الوكالة — يرجى التحقق منه.');

  fields.push({
    key: 'scopeSummary',
    label: 'نطاق وصلاحيات الوكالة',
    displayValue: text.slice(0, 1500),
    value: text.slice(0, 1500),
    multiline: true,
  });

  return { fields, missingNotes };
}

/**
 * 5. Hearing autofill parser
 */
export function parseHearingAutofill(params: {
  text: string;
  cases: LegalCase[];
}): UniversalAutofillResult {
  const text = params.text.trim();
  const fields: AutofillFieldItem[] = [];
  const missingNotes: string[] = [];

  const { detectedNumber, matchedCase } = matchOfficeCase(text, params.cases);
  if (matchedCase) {
    fields.push({
      key: 'caseId',
      label: 'القضية المرتبطة',
      displayValue: `${matchedCase.caseNumber} — ${matchedCase.title}`,
      value: matchedCase.id,
    });
  } else {
    missingNotes.push(
      detectedNumber
        ? `وُجد رقم قضية (${detectedNumber}) غير مطابق — يرجى اختيار القضية يدوياً.`
        : 'لم يُعثر على رقم القضية — يرجى اختيار القضية يدوياً.'
    );
  }

  const dates = detectIsoDate(text);
  if (dates[0]) {
    fields.push({ key: 'hearingDate', label: 'تاريخ الجلسة', displayValue: dates[0], value: dates[0] });
  } else {
    missingNotes.push('لم يُستخرج تاريخ الجلسة — يرجى إدخاله يدوياً.');
  }

  const time = detectTimeHm(text);
  if (time) fields.push({ key: 'hearingTime', label: 'وقت الجلسة', displayValue: time, value: time });

  const hallMatch = text.match(/(?:القاعة|قاعة|القاضي|الهيئة)\s*[:：\-]?\s*([^\n،,]{2,60})/);
  if (hallMatch?.[1]) {
    fields.push({ key: 'hallOrJudge', label: 'القاعة / القاضي', displayValue: hallMatch[1].trim(), value: hallMatch[1].trim() });
  }

  const purposeMatch = text.match(/(?:الغرض|غاية الجلسة|الموضوع|للنظر في)\s*[:：\-]?\s*([^\n]{3,140})/);
  const purpose = purposeMatch?.[1]?.trim() || firstMeaningfulLine(text);
  if (purpose) fields.push({ key: 'purpose', label: 'غرض الجلسة', displayValue: purpose, value: purpose });

  fields.push({
    key: 'minutesSummary',
    label: 'ملخص المحضر / النص المستخرج',
    displayValue: text.slice(0, 2000),
    value: text.slice(0, 2000),
    multiline: true,
  });

  return { fields, missingNotes };
}

/**
 * 6. Procedure / Statutory Deadline autofill parser
 */
export function parseProcedureAutofill(params: {
  text: string;
  fileName: string;
  cases: LegalCase[];
}): UniversalAutofillResult {
  const text = params.text.trim();
  const normalized = normalizeArabic(text);
  const fields: AutofillFieldItem[] = [];
  const missingNotes: string[] = [];

  const { detectedNumber, matchedCase } = matchOfficeCase(text, params.cases);
  if (matchedCase) {
    fields.push({
      key: 'caseId',
      label: 'القضية المرتبطة',
      displayValue: `${matchedCase.caseNumber} — ${matchedCase.title}`,
      value: matchedCase.id,
    });
  } else {
    missingNotes.push(
      detectedNumber
        ? `وُجد رقم قضية (${detectedNumber}) غير مطابق — يرجى اختيار القضية يدوياً.`
        : 'لم يُعثر على رقم قضية — يرجى اختيار القضية يدوياً.'
    );
  }

  const title = firstMeaningfulLine(text, params.fileName);
  if (title) fields.push({ key: 'title', label: 'عنوان الإجراء', displayValue: title, value: title });

  let procType: ProcedureType = 'memorandum';
  let isStatutory = false;
  if (normalized.includes(normalizeArabic('استئناف')) || normalized.includes(normalizeArabic('تمييز')) || normalized.includes(normalizeArabic('طعن'))) {
    procType = 'appeal_deadline';
    isStatutory = true;
  } else if (normalized.includes(normalizeArabic('تبليغ')) || normalized.includes(normalizeArabic('انذار'))) {
    procType = 'notification';
  } else if (normalized.includes(normalizeArabic('تنفيذ')) || normalized.includes(normalizeArabic('حجز'))) {
    procType = 'execution_action';
  } else if (normalized.includes(normalizeArabic('بينة')) || normalized.includes(normalizeArabic('حافظة'))) {
    procType = 'evidence';
  }
  fields.push({
    key: 'procedureType',
    label: 'نوع الإجراء',
    displayValue: PROCEDURE_TYPE_LABELS[procType],
    value: procType,
  });
  if (isStatutory) {
    fields.push({
      key: 'isStatutoryDeadline',
      label: 'مهلة قانونية حتمية',
      displayValue: 'نعم — موعد قانوني حتمي',
      value: true,
    });
  }

  const dates = detectIsoDate(text);
  if (dates[0]) {
    fields.push({ key: 'dueDate', label: 'تاريخ الاستحقاق', displayValue: dates[0], value: dates[0] });
  } else {
    missingNotes.push('لم يُستخرج تاريخ استحقاق الإجراء — يرجى تحديده يدوياً.');
  }

  fields.push({
    key: 'description',
    label: 'التفاصيل المستخرجة',
    displayValue: text.slice(0, 1500),
    value: text.slice(0, 1500),
    multiline: true,
  });

  return { fields, missingNotes };
}

/**
 * 7. Financial Entry autofill parser
 */
export function parseFinanceAutofill(params: {
  text: string;
  cases: LegalCase[];
  clients: Client[];
  restrictToCourtExpense?: boolean;
}): UniversalAutofillResult {
  const text = params.text.trim();
  const ascii = toAsciiDigits(text);
  const normalized = normalizeArabic(text);
  const fields: AutofillFieldItem[] = [];
  const missingNotes: string[] = [];

  let entryType: FinancialEntryType = params.restrictToCourtExpense ? 'court_expense' : 'fee_payment';
  if (!params.restrictToCourtExpense) {
    if (normalized.includes(normalizeArabic('اتفاقية اتعاب'))) entryType = 'fee_agreement';
    else if (normalized.includes(normalizeArabic('رسوم')) || normalized.includes(normalizeArabic('طوابع')) || normalized.includes(normalizeArabic('محكمة'))) entryType = 'court_expense';
    else if (normalized.includes(normalizeArabic('فاتورة كهرباء')) || normalized.includes(normalizeArabic('مصاريف مكتب'))) entryType = 'office_expense';
  }
  fields.push({
    key: 'entryType',
    label: 'نوع القيد المالي',
    displayValue: FINANCIAL_TYPE_LABELS[entryType],
    value: entryType,
  });

  const amount = detectAmountJod(text);
  if (amount) {
    fields.push({ key: 'amountJod', label: 'المبلغ (د.أ)', displayValue: `${amount} د.أ`, value: String(amount) });
  } else {
    missingNotes.push('لم يُستخرج المبلغ بالدينار — يرجى إدخاله يدوياً.');
  }

  const dates = detectIsoDate(text);
  if (dates[0]) fields.push({ key: 'entryDate', label: 'التاريخ', displayValue: dates[0], value: dates[0] });

  const receiptMatch = ascii.match(/(?:وصل|إيصال|ايصال|فاتورة|سند)\s*(?:رقم\s*)?[:：\-]?\s*([A-Z0-9/\-]{2,25})/i);
  if (receiptMatch?.[1]) {
    fields.push({ key: 'receiptNumber', label: 'رقم الوصل / الفاتورة', displayValue: receiptMatch[1], value: receiptMatch[1] });
  }

  let method: PaymentMethod = 'cash';
  if (normalized.includes('cliq') || normalized.includes(normalizeArabic('كليك'))) method = 'cliq';
  else if (normalized.includes(normalizeArabic('شيك'))) method = 'cheque';
  else if (normalized.includes(normalizeArabic('حوالة')) || normalized.includes(normalizeArabic('تحويل بنكي'))) method = 'bank_transfer';
  const methodLabels: Record<PaymentMethod, string> = {
    cash: 'نقداً',
    bank_transfer: 'تحويل بنكي',
    cheque: 'شيك',
    cliq: 'CliQ',
    other: 'أخرى',
  };
  fields.push({ key: 'paymentMethod', label: 'طريقة الدفع', displayValue: methodLabels[method], value: method });

  const { matchedCase } = matchOfficeCase(text, params.cases);
  if (matchedCase) {
    fields.push({
      key: 'caseId',
      label: 'القضية المرتبطة',
      displayValue: `${matchedCase.caseNumber} — ${matchedCase.title}`,
      value: matchedCase.id,
    });
  }

  const matchedClient = matchOfficeClient(normalized, params.clients, matchedCase?.clientId);
  if (matchedClient) {
    fields.push({ key: 'clientId', label: 'الموكل', displayValue: matchedClient.fullName, value: matchedClient.id });
  }

  const desc = firstMeaningfulLine(text) || text.slice(0, 200);
  fields.push({ key: 'description', label: 'البيان / الوصف', displayValue: desc, value: desc });

  return { fields, missingNotes };
}

/**
 * 8. Task autofill parser
 */
export function parseTaskAutofill(params: {
  text: string;
  fileName: string;
  cases: LegalCase[];
}): UniversalAutofillResult {
  const text = params.text.trim();
  const normalized = normalizeArabic(text);
  const fields: AutofillFieldItem[] = [];
  const missingNotes: string[] = [];

  const title = firstMeaningfulLine(text, params.fileName);
  if (title) fields.push({ key: 'title', label: 'عنوان المهمة', displayValue: title, value: title });
  else missingNotes.push('لم يُستخرج عنوان واضح للمهمة — يرجى إدخاله يدوياً.');

  const dates = detectIsoDate(text);
  if (dates[0]) fields.push({ key: 'dueDate', label: 'تاريخ الاستحقاق', displayValue: dates[0], value: dates[0] });
  else missingNotes.push('لم يُستخرج تاريخ استحقاق المهمة — يرجى تحديده يدوياً.');

  let priority: TaskPriority = 'medium';
  if (normalized.includes(normalizeArabic('عاجل')) || normalized.includes(normalizeArabic('فوري')) || normalized.includes(normalizeArabic('حتمي'))) {
    priority = 'urgent';
  } else if (normalized.includes(normalizeArabic('مهم'))) {
    priority = 'high';
  }
  const priorityLabels: Record<TaskPriority, string> = {
    low: 'منخفضة',
    medium: 'متوسطة',
    high: 'مرتفعة',
    urgent: 'عاجلة',
  };
  fields.push({ key: 'priority', label: 'الأولوية', displayValue: priorityLabels[priority], value: priority });

  const { matchedCase } = matchOfficeCase(text, params.cases);
  if (matchedCase) {
    fields.push({
      key: 'caseId',
      label: 'القضية المرتبطة',
      displayValue: `${matchedCase.caseNumber} — ${matchedCase.title}`,
      value: matchedCase.id,
    });
  }

  fields.push({
    key: 'description',
    label: 'التفاصيل المستخرجة',
    displayValue: text.slice(0, 1500),
    value: text.slice(0, 1500),
    multiline: true,
  });

  return { fields, missingNotes };
}
