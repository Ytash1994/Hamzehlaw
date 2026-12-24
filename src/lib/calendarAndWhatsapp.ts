/**
 * Zero-cost calendar (.ics) and WhatsApp Web reminder (wa.me) helpers.
 * Runs 100% client-side with zero paid APIs or external data transmission.
 */

export function normalizeJordanPhoneForWhatsapp(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00962') && digits.length >= 13) return digits.slice(2);
  if (digits.startsWith('962') && digits.length >= 11) return digits;
  if (digits.startsWith('07') && digits.length === 10) return `962${digits.slice(1)}`;
  if (digits.startsWith('7') && digits.length === 9) return `962${digits}`;
  if (digits.length >= 8 && digits.length <= 15) return digits;
  return null;
}

export function buildWhatsappReminderUrl(params: {
  phone?: string | null;
  message: string;
}): string {
  const encodedText = encodeURIComponent(params.message.trim());
  const normalizedPhone = normalizeJordanPhoneForWhatsapp(params.phone);
  if (normalizedPhone) {
    return `https://wa.me/${normalizedPhone}?text=${encodedText}`;
  }
  // Falls back to WhatsApp share picker so user can choose contact manually
  return `https://wa.me/?text=${encodedText}`;
}

export function buildHearingReminderMessage(params: {
  officeName?: string;
  clientName?: string;
  caseNumber?: string;
  courtName?: string;
  dateIso: string;
  time?: string;
  purpose?: string;
}): string {
  const office = params.officeName?.trim() || 'مكتب المحامي حمزه الشرعة';
  const greeting = params.clientName?.trim() ? `تحية طيبة ${params.clientName.trim()}،` : 'تحية طيبة،';
  const lines = [
    greeting,
    `نذكّركم بموعد جلسة قضائية لدى ${office}:`,
    params.caseNumber ? `• رقم القضية: ${params.caseNumber}` : '',
    params.courtName ? `• المحكمة: ${params.courtName}` : '',
    `• التاريخ: ${params.dateIso}${params.time ? ` — الساعة ${params.time}` : ''}`,
    params.purpose ? `• موضوع الجلسة: ${params.purpose}` : '',
    `لأي استفسار يرجى التواصل مع المكتب قبل الموعد.`,
  ].filter(Boolean);
  return lines.join('\n');
}

export function buildProcedureReminderMessage(params: {
  officeName?: string;
  title: string;
  caseNumber?: string;
  dueDate: string;
  isStatutory?: boolean;
}): string {
  const office = params.officeName?.trim() || 'مكتب المحامي حمزه الشرعة';
  return [
    `تذكير بإجراء قانوني — ${office}`,
    `• الإجراء: ${params.title}`,
    params.caseNumber ? `• رقم القضية: ${params.caseNumber}` : '',
    `• الموعد النهائي: ${params.dueDate}${params.isStatutory ? ' (مهلة قانونية حتمية)' : ''}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * Generates and downloads an RFC 5545 .ics calendar event with 1-day and 2-hour alerts.
 * Works natively with Google Calendar, Apple Calendar, and Outlook at zero cost.
 */
export function downloadEventIcs(params: {
  title: string;
  description?: string;
  location?: string;
  dateIso: string; // YYYY-MM-DD
  timeHm?: string; // HH:mm
  durationMinutes?: number;
  filenamePrefix?: string;
}): void {
  const [y, m, d] = params.dateIso.split('-').map(Number);
  if (!y || !m || !d) return;

  const [hh, mm] = (params.timeHm || '09:00').split(':').map((n) => Number(n) || 0);
  const startDt = new Date(y, m - 1, d, hh, mm, 0);
  const endDt = new Date(startDt.getTime() + (params.durationMinutes ?? 60) * 60 * 1000);

  const fmt = (dt: Date) =>
    `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}${String(dt.getDate()).padStart(2, '0')}T${String(dt.getHours()).padStart(2, '0')}${String(dt.getMinutes()).padStart(2, '0')}00`;

  const uid = `maktabi-${params.dateIso}-${Math.random().toString(36).slice(2, 10)}@hamzehlaw.local`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Maktabi Legal//Hamzehlaw//AR',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(startDt)}`,
    `DTEND:${fmt(endDt)}`,
    `SUMMARY:${escapeIcsText(params.title)}`,
    params.location ? `LOCATION:${escapeIcsText(params.location)}` : '',
    params.description ? `DESCRIPTION:${escapeIcsText(params.description)}` : '',
    'BEGIN:VALARM',
    'TRIGGER:-P1D',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`تذكير غداً: ${params.title}`)}`,
    'END:VALARM',
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`تذكير بعد ساعتين: ${params.title}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${params.filenamePrefix || 'موعد-قانوني'}-${params.dateIso}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
