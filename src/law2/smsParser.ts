import {
  JORDAN_COURTS,
  calculateJordanDeadline,
  todayIso,
} from '../lib/jordanCatalog';

export type ParsedMojEventKind =
  | 'hearing'
  | 'judgment_appeal'
  | 'execution_notice'
  | 'payment_bill'
  | 'notification'
  | 'unknown';

export interface ParsedMojMessage {
  eventKind: ParsedMojEventKind;
  eventKindLabel: string;
  caseNumber?: string;
  caseYear?: string;
  courtName?: string;
  extractedDate?: string;
  extractedTime?: string;
  efawateercomRef?: string;
  feeAmountJod?: number;
  suggestedDeadlineDays?: number;
  suggestedDeadlineLabel?: string;
  calculatedDeadlineDate?: string;
  calculatedDeadlineWeekday?: string;
  shiftedForWeekend?: boolean;
  summaryTitle: string;
  rawText: string;
}

function normalizeDigits(text: string): string {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩';
  const easternArabic = '۰۱۲۳۴۵۶۷۸۹';
  return text
    .replace(/[٠-٩]/g, (d) => String(arabicIndic.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(easternArabic.indexOf(d)));
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseDateFromText(text: string): string | undefined {
  // Match YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    if (isValidCalendarDate(Number(y), Number(m), Number(d))) {
      return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }
  // Match DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    if (isValidCalendarDate(Number(y), Number(m), Number(d))) {
      return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }
  return undefined;
}

function parseTimeFromText(text: string): string | undefined {
  const timeMatch = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (timeMatch) {
    return `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`;
  }
  return undefined;
}

function parseCaseNumberYear(text: string): { caseNumber?: string; caseYear?: string } {
  // Pattern 1: 4821/2025 or 2025/4821
  const slashMatch = text.match(/(?:رقم\s*)?(\d{1,6})\s*[/\\-]\s*(20\d{2})/);
  if (slashMatch) {
    return { caseNumber: slashMatch[1], caseYear: slashMatch[2] };
  }
  const reverseSlash = text.match(/(?:رقم\s*)?(20\d{2})\s*[/\\-]\s*(\d{1,6})/);
  if (reverseSlash) {
    return { caseNumber: reverseSlash[2], caseYear: reverseSlash[1] };
  }
  // Pattern 2: رقم 4821 لسنة 2025
  const sanaMatch = text.match(/رقم\s*(\d{1,6})\s*(?:لسنة|سنة)\s*(20\d{2})/);
  if (sanaMatch) {
    return { caseNumber: sanaMatch[1], caseYear: sanaMatch[2] };
  }
  return {};
}

function parseCourtName(text: string): string | undefined {
  for (const court of JORDAN_COURTS) {
    if (text.includes(court)) return court;
  }
  const regexMatch = text.match(
    /(?:محكمة|دائرة\s+تنفيذ)\s+[\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+){0,3}/
  );
  if (regexMatch) {
    return regexMatch[0].trim();
  }
  return undefined;
}

/**
 * Parses raw Arabic SMS alerts or copied text from old-services.moj.gov.jo/Search
 * into structured dates, court metadata, eFAWATEERcom bills, and statutory deadlines.
 */
export function parseMojMessageText(rawInput: string): ParsedMojMessage {
  const normalized = normalizeDigits(rawInput).trim();
  const { caseNumber, caseYear } = parseCaseNumberYear(normalized);
  const courtName = parseCourtName(normalized);
  const extractedDate = parseDateFromText(normalized);
  const extractedTime = parseTimeFromText(normalized);

  // Extract eFAWATEERcom reference
  const efawMatch = normalized.match(
    /(?:eFAWATEERcom|إي\s*فواتيركم|فواتيركم|رقم\s*الدفع|الرقم\s*المرجعي|فاتورة\s*رقم)[^\dA-Za-z]{0,12}([A-Za-z0-9-]{6,24})/i
  );
  const efawateercomRef = efawMatch?.[1];

  // Extract JOD amount
  const feeMatch = normalized.match(
    /(\d+(?:[.,]\d{1,3})?)\s*(?:دينار|د\.أ|د\.ا|JOD)/i
  );
  const feeAmountJod = feeMatch ? Number(feeMatch[1].replace(',', '.')) : undefined;

  // Detect event kind & statutory deadline
  let eventKind: ParsedMojEventKind = 'unknown';
  let eventKindLabel = 'تحديث قضائي عام';
  let suggestedDeadlineDays: number | undefined;
  let suggestedDeadlineLabel: string | undefined;

  if (/جلسة|موعد\s+الجلسة|تأجلت|تأجيل/i.test(normalized)) {
    eventKind = 'hearing';
    eventKindLabel = 'موعد جلسة محكمة';
  } else if (/إخطار\s*تنفيذي|اخطار\s*تنفيذي|دائرة\s*تنفيذ|ملف\s*تنفيذ/i.test(normalized)) {
    eventKind = 'execution_notice';
    eventKindLabel = 'إخطار / إجراء تنفيذي';
    suggestedDeadlineDays = 7;
    suggestedDeadlineLabel = 'مهلة الإخطار التنفيذي (7 أيام)';
  } else if (/حكم|قرار\s*قطعي|فصل\s*الدعوى|استئناف|تفهيم/i.test(normalized)) {
    eventKind = 'judgment_appeal';
    eventKindLabel = 'صدور / تبليغ حكم (حساب مدة الطعن)';
    const isBidaya = normalized.includes('بداية');
    suggestedDeadlineDays = isBidaya ? 30 : 10;
    suggestedDeadlineLabel = isBidaya
      ? 'مدة استئناف حكم محكمة البداية (30 يوماً)'
      : 'مدة استئناف حكم محكمة الصلح / القرارات (10 أيام)';
  } else if (/فواتيركم|eFAWATEERcom|دفع\s*الرسوم|أمر\s*دفع|فاتورة/i.test(normalized)) {
    eventKind = 'payment_bill';
    eventKindLabel = 'أمر دفع رسوم إلكتروني (eFAWATEERcom)';
  } else if (/تبليغ|تبلغ|لائحة\s*الدعوى/i.test(normalized)) {
    eventKind = 'notification';
    eventKindLabel = 'تبليغ قضائي (حساب مهلة اللائحة الجوابية)';
    const isBidaya = normalized.includes('بداية');
    suggestedDeadlineDays = isBidaya ? 30 : 15;
    suggestedDeadlineLabel = isBidaya
      ? 'مهلة تقديم اللائحة الجوابية — بداية (30 يوماً)'
      : 'مهلة تقديم اللائحة الجوابية — صلح (15 يوماً)';
  }

  let calculatedDeadlineDate: string | undefined;
  let calculatedDeadlineWeekday: string | undefined;
  let shiftedForWeekend = false;

  if (suggestedDeadlineDays) {
    const startDate = extractedDate || todayIso();
    const calc = calculateJordanDeadline(startDate, suggestedDeadlineDays);
    if (calc) {
      calculatedDeadlineDate = calc.dueDateIso;
      calculatedDeadlineWeekday = calc.weekdayAr;
      shiftedForWeekend = calc.shiftedForWeekend;
    }
  }

  const caseTag = caseNumber ? `دعوى ${caseNumber}/${caseYear ?? ''}` : 'معاملة قضائية';
  const summaryTitle = `${eventKindLabel} — ${caseTag}${courtName ? ` (${courtName})` : ''}`;

  return {
    eventKind,
    eventKindLabel,
    caseNumber,
    caseYear,
    courtName,
    extractedDate,
    extractedTime,
    efawateercomRef,
    feeAmountJod,
    suggestedDeadlineDays,
    suggestedDeadlineLabel,
    calculatedDeadlineDate,
    calculatedDeadlineWeekday,
    shiftedForWeekend,
    summaryTitle,
    rawText: rawInput.trim(),
  };
}

/**
 * Generates and downloads an RFC 5545 .ics calendar invite (with 1-day and 2-hour alerts)
 * compatible with Google Calendar, Apple Calendar, and Outlook.
 */
export function downloadCalendarIcs(params: {
  title: string;
  dateIso: string;
  timeHm?: string;
  location?: string;
  description: string;
}): void {
  const [yearNum, monthNum, dayNum] = params.dateIso.split('-').map(Number);
  const timeMatch = (params.timeHm || '09:30').trim().match(/^(\d{1,2}):(\d{1,2})$/);
  const hhNum = timeMatch ? Math.min(23, Math.max(0, Number(timeMatch[1]))) : 9;
  const mmNum = timeMatch ? Math.min(59, Math.max(0, Number(timeMatch[2]))) : 30;

  const startDt = new Date(
    Date.UTC(
      Number.isFinite(yearNum) ? yearNum : new Date().getUTCFullYear(),
      Number.isFinite(monthNum) ? monthNum - 1 : 0,
      Number.isFinite(dayNum) ? dayNum : 1,
      hhNum,
      mmNum,
      0
    )
  );
  const endDt = new Date(startDt.getTime() + 60 * 60 * 1000);
  const formatIcsLocal = (dt: Date) =>
    `${dt.getUTCFullYear()}${String(dt.getUTCMonth() + 1).padStart(2, '0')}${String(dt.getUTCDate()).padStart(2, '0')}T${String(dt.getUTCHours()).padStart(2, '0')}${String(dt.getUTCMinutes()).padStart(2, '0')}00`;
  const startStamp = formatIcsLocal(startDt);
  const endStamp = formatIcsLocal(endDt);
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';

  const esc = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Maktabi Al-Qanuni//Law2 MOJ Jordan//AR',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:law2-${Date.now()}@hamza-law.jo`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART:${startStamp}`,
    `DTEND:${endStamp}`,
    `SUMMARY:${esc(params.title)}`,
    params.location ? `LOCATION:${esc(params.location)}` : '',
    `DESCRIPTION:${esc(params.description)}`,
    'BEGIN:VALARM',
    'TRIGGER:-P1D',
    'ACTION:DISPLAY',
    'DESCRIPTION:تذكير قبل 24 ساعة بموعد قضائي',
    'END:VALARM',
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'ACTION:DISPLAY',
    'DESCRIPTION:تذكير قبل ساعتين بموعد قضائي',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `موعد-قضائي-${params.dateIso}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const MOJ_SMS_EXAMPLES: Array<{ label: string; text: string }> = [
  {
    label: 'مثال: رسالة موعد جلسة',
    text: 'وزارة العدل: تم تحديد موعد الجلسة القادمة في القضية رقم 4821/2025 لدى محكمة صلح حقوق عمان بتاريخ 2026-04-22 الساعة 09:30 صباحاً لتقديم البينات.',
  },
  {
    label: 'مثال: تبليغ حكم (حساب مدة الاستئناف)',
    text: 'إشعار قضائي: تم تبليغ الحكم الصادر في الدعوى رقم 1904/2025 لدى محكمة بداية حقوق عمان بتاريخ 2026-03-15. يُرجى متابعة مدد الطعن القانونية.',
  },
  {
    label: 'مثال: إخطار تنفيذي وفاتورة eFAWATEERcom',
    text: 'دائرة تنفيذ عمان — ملف تنفيذ رقم 712/2026: تم إصدار أمر دفع رسوم عبر eFAWATEERcom رقم 88412093 بمبلغ 215 دينار، وتبليغ الإخطار التنفيذي بتاريخ 2026-03-18.',
  },
];
