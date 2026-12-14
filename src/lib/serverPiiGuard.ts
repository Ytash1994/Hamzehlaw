/**
 * SEC-03: Authoritative Server-Side PII Detection, Redaction & Attachment Guard
 *
 * Enforces mandatory PII inspection and redaction inside the backend before ANY text or
 * attachment is transmitted to Gemini, independent of client-provided `piiRedacted` flags.
 * Complies with Article 15 of the Jordanian Personal Data Protection Law No. 24 of 2023.
 */

export interface KnownClientParty {
  fullName?: string;
  representativeName?: string;
  nationalOrCommercialId?: string;
  phone?: string;
  secondaryPhone?: string;
  email?: string;
  address?: string;
}

export interface KnownOpponentParty {
  fullName?: string;
  nationalOrCommercialId?: string;
  phone?: string;
  address?: string;
  opposingLawyerName?: string;
  opposingLawyerPhone?: string;
}

export interface ServerKnownParties {
  clients: KnownClientParty[];
  opponents: KnownOpponentParty[];
}

export interface ServerRedactionResult {
  redactedText: string;
  redactionCount: number;
  categories: string[];
}

export interface RawAttachmentInput {
  name?: unknown;
  mimeType?: unknown;
  dataBase64?: unknown;
}

export interface SanitizedTextAttachment {
  kind: 'text';
  safeName: string;
  mimeType: 'text/plain';
  text: string;
  redactionCount: number;
  redactedAndVerified: boolean;
}

export interface SanitizedBinaryAttachment {
  kind: 'binary';
  safeName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';
  dataBase64: string;
  redactedAndVerified: false;
}

export type SanitizedAttachment = SanitizedTextAttachment | SanitizedBinaryAttachment;

export interface AttachmentGuardSuccess {
  ok: true;
  attachments: SanitizedAttachment[];
  allAttachmentsRedactedAndVerified: boolean;
  totalAttachmentRedactions: number;
}

export interface AttachmentGuardBlocked {
  ok: false;
  status: 400 | 413 | 422;
  error: string;
  reasonCode:
    | 'UNSUPPORTED_MIME'
    | 'INVALID_BASE64'
    | 'TOO_MANY_ATTACHMENTS'
    | 'PAYLOAD_TOO_LARGE'
    | 'MIME_SPOOFING_OR_BINARY_TEXT'
    | 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED';
}

export type AttachmentGuardResult = AttachmentGuardSuccess | AttachmentGuardBlocked;

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
]);

const BASE64_PATTERN = /^[A-Za-z0-9+/=\r\n]+$/;
const MAX_ATTACHMENTS = 5;
const MAX_TOTAL_BASE64_CHARS = 18_000_000;
const MAX_TEXT_ATTACHMENT_CHARS = 25_000;

const ARABIC_INDIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

const DIGIT_CLASS = '[0-9\\u0660-\\u0669\\u06F0-\\u06F9]';
const NON_DIGIT_LOOKBEHIND = '(?<![0-9\\u0660-\\u0669\\u06F0-\\u06F9])';
const NON_DIGIT_LOOKAHEAD = '(?![0-9\\u0660-\\u0669\\u06F0-\\u06F9])';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGIT_MAP[ch] ?? ch);
}

function digitToFlexibleClass(digit: string): string {
  const map: Record<string, string> = {
    '0': '[0٠۰]',
    '1': '[1١۱]',
    '2': '[2٢۲]',
    '3': '[3٣۳]',
    '4': '[4٤۴]',
    '5': '[5٥۵]',
    '6': '[6٦۶]',
    '7': '[7٧۷]',
    '8': '[8٨۸]',
    '9': '[9٩۹]',
  };
  return map[digit] ?? escapeRegex(digit);
}

/**
 * Builds a regex matching Arabic & Latin text across orthographic variants
 * (أ/إ/آ/ا، ة/ه، ى/ي، ؤ/و، ئ، optional diacritics/tatweel, and Arabic-Indic digits).
 */
function buildArabicFlexibleRegex(raw: string): RegExp | null {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 3) return null;
  const diacritics = '[\\u064B-\\u065F\\u0670\\u0640]*';
  let pattern = '';

  for (const ch of cleaned) {
    if (ch === ' ') {
      pattern += '\\s+';
    } else if ('أإآا'.includes(ch)) {
      pattern += `[أإآا]${diacritics}`;
    } else if ('ةه'.includes(ch)) {
      pattern += `[ةه]${diacritics}`;
    } else if ('ىي'.includes(ch)) {
      pattern += `[ىي]${diacritics}`;
    } else if ('ؤو'.includes(ch)) {
      pattern += `[ؤو]${diacritics}`;
    } else if ('ئ'.includes(ch)) {
      pattern += `[ئىي]${diacritics}`;
    } else if (/[0-9٠-٩۰-۹]/.test(ch)) {
      pattern += digitToFlexibleClass(normalizeDigits(ch));
    } else {
      pattern += `${escapeRegex(ch)}${diacritics}`;
    }
  }

  return new RegExp(pattern, 'gi');
}

function buildFlexibleIdOrPhoneRegex(raw: string, minDigits = 5): RegExp | null {
  const normalized = normalizeDigits(raw.trim());
  const core = normalized.replace(/[\s\-().+]/g, '');
  if (core.length < minDigits) return null;
  const parts: string[] = [];
  for (const ch of core) {
    if (/[0-9]/.test(ch)) {
      parts.push(digitToFlexibleClass(ch));
    } else {
      parts.push(escapeRegex(ch));
    }
  }
  return new RegExp(parts.join('[\\s\\-.]?'), 'gi');
}

function buildJordanPhoneVariants(rawPhone: string): RegExp[] {
  const digits = normalizeDigits(rawPhone).replace(/\D/g, '');
  if (digits.length < 7) return [];
  const regexes: RegExp[] = [];
  const base = buildFlexibleIdOrPhoneRegex(digits, 7);
  if (base) regexes.push(base);
  // If stored as 079xxxxxxx, also match 96279xxxxxxx and 79xxxxxxx
  if (digits.startsWith('0') && digits.length === 10) {
    const withoutZero = digits.slice(1);
    const intl = buildFlexibleIdOrPhoneRegex(`962${withoutZero}`, 9);
    if (intl) regexes.push(intl);
  } else if (digits.startsWith('962') && digits.length === 12) {
    const local = buildFlexibleIdOrPhoneRegex(`0${digits.slice(3)}`, 9);
    if (local) regexes.push(local);
  }
  return regexes;
}

/**
 * Authoritative server-side PII redaction covering:
 * - Registered clients, representatives, opponents, opposing lawyers (names, IDs, phones, emails, addresses)
 * - Unregistered personal/party names after legal/identity labels
 * - Jordanian National IDs (10 digits) & Commercial Registration IDs (9 digits / labeled)
 * - Phone numbers (Jordanian mobile/landline & international, Latin & Arabic-Indic digits)
 * - Email addresses
 * - IBANs, labeled bank account numbers, CliQ aliases, payment card numbers
 * - Physical addresses & dates of birth
 */
export function redactPiiServerSide(
  inputText: string,
  knownParties: ServerKnownParties
): ServerRedactionResult {
  if (!inputText) {
    return { redactedText: '', redactionCount: 0, categories: [] };
  }

  let text = inputText;
  let counter = 0;
  const categorySet = new Set<string>();

  const replaceDirect = (regex: RegExp, prefix: string, category: string) => {
    text = text.replace(regex, (match) => {
      if (!match.trim() || /^\[[^\]]+\]$/.test(match.trim())) return match;
      counter += 1;
      categorySet.add(category);
      return `[${prefix}-${counter}]`;
    });
  };

  const replaceLabeledValue = (regex: RegExp, prefix: string, category: string) => {
    text = text.replace(regex, (fullMatch, labelPart: string, valuePart: string) => {
      const trimmedVal = (valuePart ?? '').trim();
      if (!trimmedVal || trimmedVal.startsWith('[')) return fullMatch;
      counter += 1;
      categorySet.add(category);
      return `${labelPart}[${prefix}-${counter}]`;
    });
  };

  // -------------------------------------------------------------------------
  // 1. Registered Clients & Opponents (longest strings first)
  // -------------------------------------------------------------------------
  const sortedClients = [...(knownParties.clients ?? [])].sort(
    (a, b) => (b.fullName?.length ?? 0) - (a.fullName?.length ?? 0)
  );

  for (const cl of sortedClients) {
    if (cl.fullName && cl.fullName.trim().length >= 3) {
      const rx = buildArabicFlexibleRegex(cl.fullName);
      if (rx) replaceDirect(rx, 'موكل', 'client_name');
    }
    if (cl.representativeName && cl.representativeName.trim().length >= 3) {
      const rx = buildArabicFlexibleRegex(cl.representativeName);
      if (rx) replaceDirect(rx, 'ممثل-موكل', 'client_representative');
    }
    if (cl.nationalOrCommercialId && cl.nationalOrCommercialId.trim().length >= 5) {
      const rx = buildFlexibleIdOrPhoneRegex(cl.nationalOrCommercialId, 5);
      if (rx) replaceDirect(rx, 'هوية-موكل', 'national_or_commercial_id');
    }
    for (const phone of [cl.phone, cl.secondaryPhone]) {
      if (phone) {
        for (const rx of buildJordanPhoneVariants(phone)) {
          replaceDirect(rx, 'هاتف', 'phone');
        }
      }
    }
    if (cl.email && cl.email.includes('@')) {
      const rx = new RegExp(escapeRegex(cl.email.trim()), 'gi');
      replaceDirect(rx, 'بريد-إلكتروني', 'email');
    }
    if (cl.address && cl.address.trim().length >= 6) {
      const rx = buildArabicFlexibleRegex(cl.address);
      if (rx) replaceDirect(rx, 'عنوان', 'address');
    }
  }

  const sortedOpponents = [...(knownParties.opponents ?? [])].sort(
    (a, b) => (b.fullName?.length ?? 0) - (a.fullName?.length ?? 0)
  );

  for (const opp of sortedOpponents) {
    if (opp.fullName && opp.fullName.trim().length >= 3) {
      const rx = buildArabicFlexibleRegex(opp.fullName);
      if (rx) replaceDirect(rx, 'خصم', 'opponent_name');
    }
    if (opp.opposingLawyerName && opp.opposingLawyerName.trim().length >= 3) {
      const rx = buildArabicFlexibleRegex(opp.opposingLawyerName);
      if (rx) replaceDirect(rx, 'وكيل-خصم', 'opposing_lawyer');
    }
    if (opp.nationalOrCommercialId && opp.nationalOrCommercialId.trim().length >= 5) {
      const rx = buildFlexibleIdOrPhoneRegex(opp.nationalOrCommercialId, 5);
      if (rx) replaceDirect(rx, 'هوية-خصم', 'national_or_commercial_id');
    }
    for (const phone of [opp.phone, opp.opposingLawyerPhone]) {
      if (phone) {
        for (const rx of buildJordanPhoneVariants(phone)) {
          replaceDirect(rx, 'هاتف', 'phone');
        }
      }
    }
    if (opp.address && opp.address.trim().length >= 6) {
      const rx = buildArabicFlexibleRegex(opp.address);
      if (rx) replaceDirect(rx, 'عنوان', 'address');
    }
  }

  // -------------------------------------------------------------------------
  // 2. Bank Accounts, IBANs & Payment Cards
  // -------------------------------------------------------------------------
  // Jordanian IBAN (JO + 28 chars) & international IBANs (15–34 chars, optional spaces/dashes)
  text = text.replace(
    /\b[A-Z]{2}[0-9\u0660-\u0669]{2}(?:[\s-]?[A-Z0-9\u0660-\u0669]{4}){2,7}(?:[\s-]?[A-Z0-9\u0660-\u0669]{1,4})?\b/gi,
    (match) => {
      const compact = normalizeDigits(match).replace(/[\s-]/g, '');
      if (compact.length < 15 || compact.length > 34) return match;
      counter += 1;
      categorySet.add('iban_or_bank_account');
      return `[حساب-بنكي-${counter}]`;
    }
  );

  // Labeled bank accounts / CliQ / IBAN (supports colon, dash, or space separator)
  replaceLabeledValue(
    /((?:رقم\s+الحساب(?:\s+البنكي)?|الحساب\s+البنكي|حساب\s+بنكي|رقم\s+الآيبان|الآيبان|آيبان|حساب\s+كليك|كليك|IBAN|Bank\s+Account|Account\s+(?:No\.?|Number|#)|CliQ)(?:\s*[:：\-]\s*|\s+))([A-Za-z0-9\u0660-\u0669][A-Za-z0-9\u0660-\u0669\-/_.]{4,34})/gi,
    'حساب-بنكي',
    'iban_or_bank_account'
  );

  // Credit/debit card numbers (15-16 digits)
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:[3456٣٤٥٦]${DIGIT_CLASS}{3})[\\s-]?${DIGIT_CLASS}{4}[\\s-]?${DIGIT_CLASS}{4}[\\s-]?${DIGIT_CLASS}{3,4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'بطاقة-بنكية',
    'payment_card'
  );

  // -------------------------------------------------------------------------
  // 3. Email Addresses
  // -------------------------------------------------------------------------
  replaceDirect(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    'بريد-إلكتروني',
    'email'
  );

  // -------------------------------------------------------------------------
  // 4. Phone Numbers (Jordanian mobile/landline + international + labeled)
  // -------------------------------------------------------------------------
  // Jordanian mobile (+962 / 00962 / 0 + 7[789] + 7 digits, Latin or Arabic-Indic)
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:(?:\\+|00|٠٠)[\\s.-]?(?:962|٩٦٢)[\\s.-]?(?:0|٠)?|(?:0|٠))[\\s.-]?[7٧][789٧٨٩][\\s.-]?${DIGIT_CLASS}{3}[\\s.-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'هاتف',
    'phone'
  );

  // Jordanian landline (+962 / 00962 / 0 + [2356] + 7 digits)
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:(?:\\+|00|٠٠)[\\s.-]?(?:962|٩٦٢)[\\s.-]?|(?:0|٠))[\\s.-]?[2356٢٣٥٦][\\s.-]?${DIGIT_CLASS}{3}[\\s.-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'هاتف',
    'phone'
  );

  // International phone numbers (+XX or 00XX followed by 7-13 digits)
  replaceDirect(
    new RegExp(
      `(?:\\+|00|٠٠)${DIGIT_CLASS}{1,3}[\\s.-]?\\(?${DIGIT_CLASS}{1,4}\\)?[\\s.-]?${DIGIT_CLASS}{3,4}[\\s.-]?${DIGIT_CLASS}{3,4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'هاتف',
    'phone'
  );

  // Labeled phone numbers
  replaceLabeledValue(
    /((?:رقم\s+)?(?:الهاتف|هاتف|الجوال|جوال|الموبايل|موبايل|الخلوي|خلوي|التلفون|تلفون|الواتساب|واتساب|Phone|Mobile|Tel\.?|WhatsApp)(?:\s*[:：\-]\s*|\s+))(\+?[0-9\u0660-\u0669][0-9\u0660-\u0669\s\-().]{6,18})/gi,
    'هاتف',
    'phone'
  );

  // -------------------------------------------------------------------------
  // 5. National IDs, Commercial Registration IDs, Tax IDs, Passports
  // -------------------------------------------------------------------------
  // Labeled national / commercial / tax / passport identifiers
  replaceLabeledValue(
    /((?:الرقم\s+الوطني|رقم\s+وطني|رقم\s+الهوية(?:\s+الشخصية)?|هوية\s+رقم|الرقم\s+التجاري|رقم\s+السجل(?:\s+التجاري)?|السجل\s+التجاري|رقم\s+المنشأة|الرقم\s+الضريبي|رقم\s+جواز(?:\s+السفر)?|جواز\s+سفر|National\s+ID|Commercial\s+(?:ID|Reg(?:istration)?)|Tax\s+ID|Passport(?:\s+(?:No\.?|Number))?)(?:\s*[:：\-]\s*|\s+))([A-Za-z0-9\u0660-\u0669][A-Za-z0-9\u0660-\u0669\-/]{4,20})/gi,
    'رقم-تعريفي',
    'national_or_commercial_id'
  );

  // Standalone 10-digit Jordanian National IDs (starts with 1, 2, or 9; Latin or Arabic-Indic)
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}[129١٢٩]${DIGIT_CLASS}{9}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'رقم-وطني',
    'national_or_commercial_id'
  );

  // Standalone 9-digit Jordanian Commercial/Company Registration IDs (starts with 1 or 2)
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}[12١٢]${DIGIT_CLASS}{8}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'رقم-تجاري',
    'national_or_commercial_id'
  );

  // -------------------------------------------------------------------------
  // 6. Physical Addresses & Dates of Birth
  // -------------------------------------------------------------------------
  replaceLabeledValue(
    /((?:العنوان(?:\s+الكامل)?|عنوان\s+السكن|مكان\s+الإقامة|موطنه\s+المختار|Address|Residence)\s*[:：\-]\s*|(?:المقيم\s+في|الكائن\s+في)(?:\s*[:：\-]\s*|\s+))([^\n.;()\[\]]{4,140})/gi,
    'عنوان',
    'address'
  );

  // Street + building/apartment address fragments
  replaceDirect(
    /(?:شارع|حي|منطقة)\s+[\u0600-\u06FF0-9\u0660-\u0669\s\-]{3,45}(?:[،,\-—]\s*(?:بناية|عمارة|مجمع|طابق|شقة|مكتب)\s*[\u0600-\u06FF0-9\u0660-\u0669\s\-رقم]{1,30})+/g,
    'عنوان',
    'address'
  );

  // Date of birth
  replaceLabeledValue(
    /((?:تاريخ\s+الميلاد|مواليد|Date\s+of\s+Birth|DOB)\s*[:：\-]?\s*)([0-9\u0660-\u0669]{1,4}[/\-.][0-9\u0660-\u0669]{1,2}[/\-.][0-9\u0660-\u0669]{1,4})/gi,
    'تاريخ-ميلاد',
    'date_of_birth'
  );

  // -------------------------------------------------------------------------
  // 7. Labeled Unregistered Personal / Party Names (Client / Opponent / Individual)
  // -------------------------------------------------------------------------
  replaceLabeledValue(
    /((?:اسم\s+الموكل|الموكل|اسم\s+العميل|العميل|اسم\s+الخصم|الخصم|المدّعي|المدعي|المدّعى\s+عليه|المدعى\s+عليه|المشتكي|المشتكى\s+عليه|المستأنف\s+ضده|المستأنف|المحكوم\s+له|المحكوم\s+عليه|الدائن|المدين|المفوض\s+بالتوقيع|الاسم\s+الكامل|السيد|السيدة)\s*[:：\-]\s*)([^\n،,.;:()\[\]]{3,80})/g,
    'طرف',
    'labeled_party_name'
  );

  replaceLabeledValue(
    /((?:Client(?:\s+Name)?|Opponent(?:\s+Name)?|Full\s+Name|Plaintiff|Defendant)\s*[:\-]\s*)([A-Za-z][A-Za-z\s.'-]{2,60})/gi,
    'طرف',
    'labeled_party_name'
  );

  return {
    redactedText: text,
    redactionCount: counter,
    categories: Array.from(categorySet),
  };
}

/**
 * Post-redaction verification check to confirm no obvious raw PII survived
 * before claiming `piiRedacted: true`.
 */
export function hasResidualPii(text: string, knownParties: ServerKnownParties): boolean {
  if (!text) return false;
  // Emails
  if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(text)) return true;
  // Jordanian IBAN
  if (/\bJO[0-9\u0660-\u0669]{2}[A-Z0-9\u0660-\u0669]{26}\b/i.test(text)) return true;
  // Jordanian mobile phone
  if (
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:(?:\\+|00|٠٠)[\\s.-]?(?:962|٩٦٢)[\\s.-]?(?:0|٠)?|(?:0|٠))[\\s.-]?[7٧][789٧٨٩][\\s.-]?${DIGIT_CLASS}{3}[\\s.-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`
    ).test(text)
  ) {
    return true;
  }
  // 10-digit Jordanian national ID
  if (new RegExp(`${NON_DIGIT_LOOKBEHIND}[129١٢٩]${DIGIT_CLASS}{9}${NON_DIGIT_LOOKAHEAD}`).test(text)) {
    return true;
  }
  // Known client/opponent full names
  for (const party of [...(knownParties.clients ?? []), ...(knownParties.opponents ?? [])]) {
    if (party.fullName && party.fullName.trim().length >= 3) {
      const rx = buildArabicFlexibleRegex(party.fullName);
      if (rx && rx.test(text)) return true;
    }
    if (party.nationalOrCommercialId && party.nationalOrCommercialId.trim().length >= 5) {
      const rx = buildFlexibleIdOrPhoneRegex(party.nationalOrCommercialId, 5);
      if (rx && rx.test(text)) return true;
    }
  }
  return false;
}

function detectBinaryMagic(buf: Buffer): 'pdf' | 'png' | 'jpeg' | 'webp' | 'binary_unknown' | 'text' {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  // Detect NUL bytes or high ratio of non-text control bytes
  const sampleLen = Math.min(buf.length, 4096);
  let controlBytes = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = buf[i];
    if (b === 0x00) return 'binary_unknown';
    if (b < 0x09 || (b > 0x0d && b < 0x20)) {
      controlBytes += 1;
    }
  }
  if (sampleLen > 0 && controlBytes / sampleLen > 0.1) return 'binary_unknown';
  return 'text';
}

/**
 * Inspects and enforces SEC-03 attachment security policy:
 * - Rejects unsupported MIME types (no silent coercion to PDF).
 * - Validates magic bytes against claimed MIME type (blocks PDF/image spoofed as text/plain).
 * - For `text/plain`: decodes UTF-8 and applies server-side PII redaction when required.
 * - For binary `application/pdf` & `image/*`: BLOCKS sending with HTTP 422 when redaction
 *   is enforced/requested because complete visual/embedded PII removal cannot be guaranteed.
 */
export function inspectAndSanitizeAttachments(
  rawAttachments: RawAttachmentInput[],
  options: {
    enforceRedaction: boolean;
    knownParties: ServerKnownParties;
  }
): AttachmentGuardResult {
  if (rawAttachments.length > MAX_ATTACHMENTS) {
    return {
      ok: false,
      status: 400,
      reasonCode: 'TOO_MANY_ATTACHMENTS',
      error: `الحد الأقصى هو ${MAX_ATTACHMENTS} مرفقات في الطلب الواحد.`,
    };
  }

  let totalBase64Chars = 0;
  let totalAttachmentRedactions = 0;
  let allAttachmentsRedactedAndVerified = true;
  const sanitized: SanitizedAttachment[] = [];

  for (const item of rawAttachments) {
    const rawName = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 160) : 'attachment';
    const rawMime = typeof item.mimeType === 'string' ? item.mimeType.trim().toLowerCase() : '';
    const rawData = typeof item.dataBase64 === 'string' ? item.dataBase64.trim() : '';

    if (!ALLOWED_ATTACHMENT_MIMES.has(rawMime)) {
      return {
        ok: false,
        status: 400,
        reasonCode: 'UNSUPPORTED_MIME',
        error: 'نوع المرفق غير مدعوم. الأنواع المسموح بها هي: النصوص العادية (TXT) وملفات PDF والصور (PNG/JPEG/WEBP) وفق سياسة الخصوصية.',
      };
    }

    if (!rawData || !BASE64_PATTERN.test(rawData)) {
      return {
        ok: false,
        status: 400,
        reasonCode: 'INVALID_BASE64',
        error: 'تنسيق بيانات المرفق غير صالح.',
      };
    }

    totalBase64Chars += rawData.length;
    if (totalBase64Chars > MAX_TOTAL_BASE64_CHARS) {
      return {
        ok: false,
        status: 413,
        reasonCode: 'PAYLOAD_TOO_LARGE',
        error: 'إجمالي حجم المرفقات يتجاوز الحد المسموح به (12 ميجابايت).',
      };
    }

    const buf = Buffer.from(rawData, 'base64');
    const detected = detectBinaryMagic(buf);

    // Redact PII from attachment filename when redaction is enforced
    const nameRedaction = options.enforceRedaction
      ? redactPiiServerSide(rawName, options.knownParties)
      : { redactedText: rawName, redactionCount: 0, categories: [] };
    const safeName = nameRedaction.redactedText || 'attachment';
    totalAttachmentRedactions += nameRedaction.redactionCount;

    if (rawMime === 'text/plain') {
      if (detected !== 'text') {
        return {
          ok: false,
          status: 400,
          reasonCode: 'MIME_SPOOFING_OR_BINARY_TEXT',
          error:
            'تم رفض المرفق لأن محتواه الفعلي ثنائي (مثل PDF أو صورة) ولا يطابق ملفاً نصياً عادياً (text/plain).',
        };
      }
      const decodedText = buf.toString('utf-8').slice(0, MAX_TEXT_ATTACHMENT_CHARS);
      if (options.enforceRedaction) {
        const redacted = redactPiiServerSide(decodedText, options.knownParties);
        totalAttachmentRedactions += redacted.redactionCount;
        const residual = hasResidualPii(redacted.redactedText, options.knownParties);
        if (residual) {
          allAttachmentsRedactedAndVerified = false;
          return {
            ok: false,
            status: 422,
            reasonCode: 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED',
            error:
              'تعذّر التحقق الكامل من إزالة البيانات الشخصية من المرفق النصي. يُرجى مراجعة النص وحذف البيانات الشخصية يدوياً قبل الإرسال.',
          };
        }
        sanitized.push({
          kind: 'text',
          safeName,
          mimeType: 'text/plain',
          text: redacted.redactedText,
          redactionCount: redacted.redactionCount,
          redactedAndVerified: true,
        });
      } else {
        allAttachmentsRedactedAndVerified = false;
        sanitized.push({
          kind: 'text',
          safeName,
          mimeType: 'text/plain',
          text: decodedText,
          redactionCount: 0,
          redactedAndVerified: false,
        });
      }
      continue;
    }

    // Binary PDF or Image attachments
    const expectedMagic =
      rawMime === 'application/pdf'
        ? 'pdf'
        : rawMime === 'image/png'
          ? 'png'
          : rawMime === 'image/jpeg'
            ? 'jpeg'
            : 'webp';

    if (detected !== expectedMagic) {
      return {
        ok: false,
        status: 400,
        reasonCode: 'MIME_SPOOFING_OR_BINARY_TEXT',
        error: 'محتوى المرفق الثنائي لا يطابق نوع الملف المعلن (PDF أو صورة).',
      };
    }

    if (options.enforceRedaction) {
      return {
        ok: false,
        status: 422,
        reasonCode: 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED',
        error:
          'تم منع إرسال المرفق (PDF أو صورة) لأن سياسة الخصوصية وإخفاء البيانات الشخصية مفعّلة ومفروضة من الخادم، ولا يمكن ضمان إزالة البيانات الشخصية بالكامل من ملفات PDF أو الصور (بما فيها الصفحات المصوّرة والصور والأختام). يُرجى نسخ النص أو إرفاق ملف نصي (.txt) ليقوم الخادم بفحصه وإخفاء البيانات الشخصية تلقائياً قبل الإرسال.',
      };
    }

    // Only reachable when office policy aiRequirePiiRedaction == false AND redaction was not requested.
    // Never claim piiRedacted: true for binary attachments.
    allAttachmentsRedactedAndVerified = false;
    sanitized.push({
      kind: 'binary',
      safeName,
      mimeType: rawMime as 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp',
      dataBase64: rawData,
      redactedAndVerified: false,
    });
  }

  return {
    ok: true,
    attachments: sanitized,
    allAttachmentsRedactedAndVerified,
    totalAttachmentRedactions,
  };
}
