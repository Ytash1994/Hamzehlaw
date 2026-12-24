/**
 * SEC-03: Authoritative Server-Side PII Detection, Redaction, Safety Assessment & Attachment Guard
 *
 * Enforces mandatory PII inspection and redaction inside the backend before ANY text or
 * attachment is transmitted to Gemini, independent of client-provided `piiRedacted` flags.
 *
 * IMPORTANT SECURITY DESIGN:
 * Regex alone CANNOT guarantee 100% removal of arbitrary unregistered personal names.
 * After redaction, `assessRedactionSafety()` evaluates the outbound text for residual PII
 * AND uncertain/unverified personal-name or personal-data indicators. If the server cannot
 * verify text safety with high confidence, it REJECTS the request before Gemini and asks
 * the user to manually review and anonymize the text.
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

export interface RedactionSafetyAssessment {
  safe: boolean;
  reasons: string[];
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
    | 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED'
    | 'PII_VERIFICATION_UNCERTAIN';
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

/**
 * Arabic legal verbs, prepositions, pronouns, adjectives, and case terms that indicate
 * the boundary of a natural Arabic person/entity name (so legal prose like
 * "قام الموكل برفع دعوى" or "المدعي يطالب بالتعويض" is not falsely treated as a name).
 */
const ARABIC_NAME_STOP_WORDS = new Set([
  'في', 'من', 'الي', 'إلى', 'على', 'علي', 'عن', 'مع', 'ضد', 'امام', 'أمام', 'لدى', 'لدي',
  'وفق', 'حسب', 'بشأن', 'بشان', 'حول', 'خلال', 'قبل', 'بعد', 'بين', 'تحت', 'فوق', 'دون', 'بلا',
  'بان', 'بأن', 'ان', 'أن', 'إن', 'انه', 'أنه', 'انها', 'أنها', 'قد', 'لم', 'لن', 'لا', 'ما',
  'هو', 'هي', 'هم', 'هن', 'هذا', 'هذه', 'هؤلاء', 'ذلك', 'تلك', 'الذي', 'التي', 'الذين', 'اللواتي',
  'و', 'او', 'أو', 'ثم', 'بل', 'لكن', 'ولكن', 'حيث', 'كما', 'لانه', 'لأنه', 'لانها', 'لأنها', 'بسبب',
  'قام', 'تقوم', 'يقوم', 'قامت', 'تقدم', 'يتقدم', 'تقدمت', 'طالب', 'يطالب', 'طالبت', 'رفع', 'يرفع', 'رفعت',
  'امتنع', 'يمتنع', 'امتنعت', 'حضر', 'يحضر', 'حضرت', 'قدم', 'يقدم', 'قدمت', 'وقع', 'يوقع', 'وقعت',
  'استلم', 'يستلم', 'استلمت', 'دفع', 'يدفع', 'دفعت', 'اقر', 'أقر', 'انكر', 'أنكر', 'طلب', 'يطلب', 'طلبت',
  'يملك', 'تملك', 'يمثل', 'تمثل', 'سدد', 'يسدد', 'التزم', 'يلتزم', 'خالف', 'يخالف', 'تخلف', 'يتخلف',
  'يرغب', 'ترغب', 'يدعي', 'تدعي', 'يقر', 'تقر', 'ينكر', 'تنكر', 'يرد', 'ترد', 'يعترض', 'تعترض',
  'برفع', 'بتقديم', 'بسداد', 'بدفع', 'بموجب', 'بناء', 'بناءً', 'بتاريخ', 'بمبلغ', 'بقيمة', 'بحق', 'بصفته', 'بصفتها',
  'بوكالته', 'بنفسه', 'بنفسها', 'بالاصالة', 'بالأصالة', 'بالوكالة', 'شخصيا', 'شخصياً', 'قانونيا', 'قانونياً',
  'رقم', 'مبلغ', 'قيمة', 'تاريخ', 'عقد', 'دعوى', 'دعوي', 'قضية', 'قضيه', 'محكمة', 'محكمه', 'جلسة', 'جلسه',
  'مذكرة', 'مذكره', 'لائحة', 'لائحه', 'حكم', 'قرار', 'وكالة', 'وكاله', 'سند', 'شيك', 'كمبيالة', 'كمبياله',
  'اتفاقية', 'اتفاقيه', 'فاتورة', 'فاتوره', 'انذار', 'إنذار', 'تبليغ', 'استئناف', 'تمييز', 'تنفيذ', 'طعن',
  'المذكور', 'المذكورة', 'المذكوره', 'اعلاه', 'أعلاه', 'ادناه', 'أدناه', 'السابق', 'السابقة', 'الحالي', 'الحالية',
  'الاول', 'الأول', 'الاولى', 'الأولى', 'الثاني', 'الثانية', 'الثالث', 'الثالثة', 'الاصلي', 'الأصلي',
  'المتدخل', 'المشار', 'اليه', 'إليه', 'اليها', 'إليها', 'له', 'لها', 'لهم', 'عليه', 'عليها', 'عليهم',
  'عنه', 'عنها', 'عنهم', 'منه', 'منها', 'فيه', 'فيها', 'كل', 'جميع', 'غير', 'اي', 'أي', 'بعض',
  'المدعي', 'المدّعي', 'المدعى', 'المدّعى', 'الخصم', 'الموكل', 'المشتكي', 'المشتكى', 'المستأنف', 'المستانف',
  'الدائن', 'المدين', 'المحكوم', 'والمدعي', 'والمدعى', 'والخصم', 'والموكل', 'والمستأنف', 'والمدين', 'والدائن',
  'والشاهد', 'والكفيل', 'وضد', 'وعلى', 'وفي', 'ومن', 'ولم', 'وقد', 'وهو', 'وهي', 'وذلك', 'وحيث', 'وكما',
  'والرقم', 'والهاتف', 'والعنوان', 'والبريد', 'ورقم', 'ومبلغ', 'بتوقيع', 'لصالح', 'تجاه',
  'عدم', 'بعدم', 'لعدم', 'الاختصاص', 'المكاني', 'النوعي', 'بالتعويض', 'بتعويض', 'بفسخ',
  'بإخلاء', 'باخلاء', 'بطلب', 'بإلزام', 'بالزام', 'بإبطال', 'بابطال', 'برد', 'بإحالة', 'باحالة',
  'بتسليم', 'بالدفع', 'بالسداد', 'بالوفاء', 'بحجة', 'بمقتضى', 'بمقتضي', 'باعتباره', 'باعتبارها',
  'بالطعن', 'باستئناف', 'بالاستئناف', 'بالتمييز', 'بالتنفيذ', 'بالتبليغ', 'بالانذار', 'بالإنذار',
  'بالإقرار', 'بالاقرار', 'بالانكار', 'بالإنكار',
]);

const ARABIC_ENTITY_PREFIXES = new Set([
  'شركة', 'شركه', 'مؤسسة', 'مؤسسه', 'مجموعة', 'مجموعه', 'بنك', 'مصرف', 'جمعية', 'جمعيه', 'مكتب', 'شركاء',
]);

const ARABIC_LEGAL_ENTITY_SUFFIXES = new Set([
  'ذ.م.م', 'م.ع.م', 'م.خ.م', 'المحدودة', 'المحدوده', 'المساهمة', 'المساهمه', 'العامة', 'العامه',
  'الخاصة', 'الخاصه', 'التجارية', 'التجاريه', 'للتجارة', 'للتجاره', 'للمقاولات', 'للتوريدات',
  'للاستثمار', 'للخدمات', 'الاردنية', 'الأردنية', 'الاردنيه', 'الأردنيه', 'الحديثة', 'الحديثه',
  'الدولية', 'الدوليه', 'المتحدة', 'المتحده',
]);

// Compound Arabic given-name first tokens (e.g., عبد الله / عبد الرحمن / أبو ...)
const ARABIC_COMPOUND_NAME_HEADS = new Set(['عبد', 'ابو', 'أبو', 'ام', 'أم', 'ابن', 'بن', 'بنت', 'آل', 'ال']);

const ARABIC_PARTY_ROLES_NATURAL = [
  'المدّعى\\s+عليه',
  'المدعى\\s+عليه',
  'المدّعى\\s+عليها',
  'المدعى\\s+عليها',
  'المشتكى\\s+عليه',
  'المشتكي\\s+عليه',
  'المستأنف\\s+ضده',
  'المستأنف\\s+ضدها',
  'المحكوم\\s+عليه',
  'المحكوم\\s+له',
  'المفوض\\s+بالتوقيع',
  'اسم\\s+الموكل',
  'اسم\\s+العميل',
  'اسم\\s+الخصم',
  'الاسم\\s+الكامل',
  'الموكل',
  'الموكلة',
  'العميل',
  'الخصم',
  'المدّعي',
  'المدعي',
  'المدّعية',
  'المدعية',
  'المشتكي',
  'المستأنف',
  'الدائن',
  'المدين',
  'الشاهد',
  'الكفيل',
  'المدعو',
  'المدعوة',
  'السيد',
  'السيدة',
  'الأستاذ',
  'الاستاذ',
  'الدكتور',
  'المهندس',
  'المرحوم',
];

const JORDAN_CITIES_PATTERN =
  '(?:عمّان|عمان|إربد|اربد|الزرقاء|العقبة|السلط|مأدبا|مادبا|الكرك|معان|الطفيلة|جرش|عجلون|المفرق|الرمثا|الرصيفة)';

const JORDAN_NEIGHBORHOODS_PATTERN =
  '(?:الشميساني|عبدون|تلاع\\s+العلي|دابوق|الصويفية|الرابية|الجبيهة|خلدا|مرج\\s+الحمام|دير\\s+غبار|جبل\\s+عمّان|جبل\\s+عمان|جبل\\s+الحسين|الشمالي|الهاشمي|أم\\s+أذينة|ام\\s+اذينة|البيادر|وادي\\s+السير|شفاء\\s+بدران|طبربور|ماركا|أبو\\s+نصير|ابو\\s+نصير|المقابلين|ضاحية\\s+الرشيد|ضاحية\\s+الياسمين|حي\\s+نزال)';

const ENGLISH_SAFE_PROPER_PHRASES = new Set([
  'jordan', 'amman', 'irbid', 'zarqa', 'aqaba', 'google', 'search', 'grounding', 'gemini',
  'personal', 'data', 'protection', 'law', 'civil', 'procedure', 'commercial', 'court',
  'supreme', 'cassation', 'appeal', 'magistrate', 'execution', 'notary', 'public',
  'central', 'bank', 'ministry', 'justice', 'legal', 'office', 'draft', 'report',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december', 'monday', 'tuesday', 'wednesday',
  'thursday', 'friday', 'saturday', 'sunday', 'jod', 'iban', 'cliq', 'pdf', 'txt',
]);

const SAFE_ARABIC_FILENAME_TERMS = new Set([
  'عقد', 'مذكرة', 'مذكره', 'لائحة', 'لائحه', 'دعوى', 'دعوي', 'حكم', 'قرار', 'وكالة', 'وكاله',
  'إيجار', 'ايجار', 'بيع', 'شراء', 'توريد', 'عمل', 'تمييز', 'استئناف', 'بداية', 'بدايه', 'صلح',
  'تنفيذ', 'محكمة', 'محكمه', 'جلسة', 'جلسه', 'شهادة', 'شهاده', 'إفادة', 'افاده', 'مرفق', 'مرفقات',
  'ملف', 'سند', 'شيك', 'كمبيالة', 'كمبياله', 'فاتورة', 'فاتوره', 'إيصال', 'ايصال', 'إنذار', 'انذار',
  'تبليغ', 'تقرير', 'ملخص', 'مسودة', 'مسوده', 'جوابية', 'جوابيه', 'دفاع', 'طلب', 'مستعجل', 'مستند',
  'وثيقة', 'وثيقه', 'صورة', 'صوره', 'نسخة', 'نسخه', 'رسمية', 'رسميه', 'خاصة', 'خاصه', 'عامة', 'عامه',
  'قانوني', 'قانونية', 'قانونيه', 'مالي', 'مالية', 'ماليه', 'تجاري', 'تجارية', 'تجاريه', 'مدني',
  'مدنية', 'مدنيه', 'جزائي', 'جزائية', 'جزائيه', 'عمالي', 'عمالية', 'عماليه', 'إداري', 'اداري',
  'إدارية', 'اداريه', 'شرعي', 'شرعية', 'شرعيه', 'عقاري', 'عقارية', 'عقاريه', 'الاردني', 'الأردني',
  'الاردنية', 'الأردنية', 'مكتب', 'محامي', 'موكل', 'خصم', 'مدعي', 'مدعى', 'عليه', 'شاهد',
  'جديد', 'جديدة', 'نهائي', 'نهائية', 'أولي', 'اولي', 'أولية', 'اوليه', 'معدل', 'معدلة', 'معدله',
  'اتفاقية', 'اتفاقيه', 'بينة', 'بينه', 'بينات', 'حافظة', 'حافظه', 'مرافعة', 'مرافعه', 'طعن',
  'اعتراض', 'كفالة', 'كفاله', 'رهن', 'تسوية', 'تسويه', 'مخالصة', 'مخالصه', 'أتعاب', 'اتعاب',
  'مصاريف', 'رسوم', 'هوية', 'هويه', 'جواز', 'سفر', 'سجل', 'ضريبة', 'ضريبه', 'بيان', 'كشف', 'حساب',
  'بنكي', 'شخصية', 'شخصيه', 'محضر', 'ضبط', 'شكوى', 'شكوي', 'قضية', 'قضيه', 'رقم', 'تاريخ',
  'الجزء', 'جزء', 'صفحة', 'صفحه', 'ملحق', 'مستندات', 'أوراق', 'اوراق', 'كتاب', 'مراسلة', 'مراسله',
  'دليل', 'أدلة', 'ادله', 'شركة', 'شركه', 'مؤسسة', 'مؤسسه',
]);

const SAFE_ENGLISH_FILENAME_TERMS = new Set([
  'contract', 'document', 'doc', 'docs', 'file', 'attachment', 'memo', 'memorandum', 'brief',
  'case', 'claim', 'court', 'judgment', 'judgement', 'ruling', 'hearing', 'poa', 'power',
  'attorney', 'invoice', 'receipt', 'notice', 'warning', 'report', 'summary', 'draft',
  'witness', 'note', 'notes', 'scan', 'scanned', 'copy', 'page', 'pages', 'part', 'final',
  'new', 'old', 'updated', 'revised', 'signed', 'unsigned', 'official', 'original', 'id',
  'national', 'passport', 'commercial', 'registration', 'registry', 'tax', 'bank', 'statement',
  'lease', 'rent', 'rental', 'sale', 'purchase', 'supply', 'employment', 'labor', 'agreement',
  'deed', 'evidence', 'exhibit', 'annex', 'appendix', 'letter', 'email', 'legal', 'law',
  'civil', 'criminal', 'admin', 'administrative', 'execution', 'appeal', 'cassation', 'office',
  'client', 'opponent', 'plaintiff', 'defendant', 'jordan', 'amman', 'fake', 'test', 'sample',
  'data', 'info', 'information', 'text', 'image', 'photo', 'picture', 'disguised', 'malicious',
  'pdf', 'txt', 'png', 'jpg', 'jpeg', 'webp', 'ver', 'version', 'rev', 'backup', 'export',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGIT_MAP[ch] ?? ch);
}

function normalizeArabicToken(token: string): string {
  return token
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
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

function isArabicNameStopWord(rawWord: string): boolean {
  const stripped = rawWord.replace(/[\u064B-\u065F\u0670\u0640]/g, '').trim();
  if (!stripped) return true;
  if (ARABIC_NAME_STOP_WORDS.has(stripped)) return true;
  if (ARABIC_NAME_STOP_WORDS.has(normalizeArabicToken(stripped))) return true;
  return false;
}

const STRICT_REDACTION_PLACEHOLDER_SOURCE =
  '\\[(?:موكل|ممثل-موكل|هوية-موكل|خصم|وكيل-خصم|هوية-خصم|هاتف|بريد-إلكتروني|عنوان|حساب-بنكي|بطاقة-بنكية|رقم-تعريفي|رقم-وطني|رقم-تجاري|تاريخ-ميلاد|طرف)-\\d+\\]';
const STRICT_REDACTION_PLACEHOLDER_REGEX = new RegExp(STRICT_REDACTION_PLACEHOLDER_SOURCE, 'g');
const STRICT_REDACTION_PLACEHOLDER_EXACT = new RegExp(`^${STRICT_REDACTION_PLACEHOLDER_SOURCE}$`);

function isStrictRedactionPlaceholder(value: string): boolean {
  return STRICT_REDACTION_PLACEHOLDER_EXACT.test(value.trim());
}

/**
 * Redacts natural Arabic party-name phrases WITHOUT requiring ":" or "-" after the role,
 * such as:
 *   - "الموكل فادي ناصر الزعبي"
 *   - "الخصم أحمد محمود"
 *   - "المدعي سليم الخطيب"
 *   - "المدعى عليه رامي حسان القضاة"
 *   - "المدعى عليه شركة البنيان الأردنية للتجارة"
 *
 * Safely stops before Arabic legal verbs, prepositions, punctuation, or placeholders `[...]`.
 */
function redactNaturalArabicPartyNames(
  inputText: string,
  allocatePlaceholder: (prefix: string, category: string) => string
): string {
  const roleRegex = new RegExp(
    `(^|[\\s،,.;:()«»"\\n])((?:و)?(?:${ARABIC_PARTY_ROLES_NATURAL.join('|')}))([ \\t]+)(?![\\[:：\\-])`,
    'g'
  );

  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = roleRegex.exec(inputText)) !== null) {
    const matchStart = match.index;
    const leadSep = match[1];
    const roleToken = match[2];
    const spaceAfterRole = match[3];
    const afterRoleStart = matchStart + leadSep.length + roleToken.length + spaceAfterRole.length;

    // Extract candidate Arabic tokens immediately following the role
    const tail = inputText.slice(afterRoleStart);
    const candidateTokens: Array<{ raw: string; endOffset: number }> = [];
    const tokenScanRegex = /^([ \t]*)([\u0621-\u064A\u064B-\u065F\u0670\u0640]+(?:\.[\u0621-\u064A]+)*)/;
    let offset = 0;
    let isEntityName = false;

    while (candidateTokens.length < 6) {
      const slice = tail.slice(offset);
      if (!slice) break;
      // Stop on newlines, punctuation, digits, or redaction placeholders
      if (/^[\n\r،,.;:()\[\]«»"\-—/\\0-9\u0660-\u0669]/.test(slice)) break;
      const m = tokenScanRegex.exec(slice);
      if (!m) break;
      const leadingWs = m[1];
      const word = m[2];
      // Do not consume across multiple words if leading whitespace didn't exist on token > 0
      if (candidateTokens.length > 0 && leadingWs.length === 0) break;

      const normWord = normalizeArabicToken(word);
      const isPrefixEntity = ARABIC_ENTITY_PREFIXES.has(word) || ARABIC_ENTITY_PREFIXES.has(normWord);
      const isLegalSuffix = ARABIC_LEGAL_ENTITY_SUFFIXES.has(word) || ARABIC_LEGAL_ENTITY_SUFFIXES.has(normWord);

      if (candidateTokens.length === 0 && isPrefixEntity) {
        isEntityName = true;
      }

      // Stop if we hit a stop-word (unless it is a legal entity suffix inside a company name)
      if (!isLegalSuffix && isArabicNameStopWord(word)) {
        break;
      }

      // Stop if a conjunction-prefixed verb/role starts a new clause (e.g. "والمدعى", "ويطالب", "ورقم")
      if (candidateTokens.length >= 2 && word.startsWith('و') && word.length >= 3) {
        const withoutWaw = word.slice(1);
        if (isArabicNameStopWord(withoutWaw)) {
          break;
        }
      }

      offset += leadingWs.length + word.length;
      candidateTokens.push({ raw: word, endOffset: offset });

      // Stop after entity legal-form suffix like ذ.م.م / م.ع.م
      if (isEntityName && (word === 'ذ.م.م' || word === 'م.ع.م' || word === 'م.خ.م')) {
        break;
      }
      // For personal names (non-entity), 4 tokens is typical max (first + father + grandfather + family)
      if (!isEntityName && candidateTokens.length >= 4) {
        // Allow a 5th token only if one of the previous tokens was a compound head like "عبد" / "أبو" / "بن"
        const hasCompound = candidateTokens.some((t) => ARABIC_COMPOUND_NAME_HEADS.has(normalizeArabicToken(t.raw)));
        if (!hasCompound || candidateTokens.length >= 5) break;
      }
    }

    // Require at least 2 tokens for natural Arabic person/entity names without punctuation
    // (prevents redacting single adjectives like "الموكل الجديد" or "الخصم الأول")
    if (candidateTokens.length >= 2) {
      const consumedLen = candidateTokens[candidateTokens.length - 1].endOffset;
      out += inputText.slice(lastIdx, afterRoleStart);
      out += allocatePlaceholder('طرف', 'natural_arabic_party_name');
      lastIdx = afterRoleStart + consumedLen;
      roleRegex.lastIndex = lastIdx;
    }
  }

  out += inputText.slice(lastIdx);
  return out;
}

/**
 * Authoritative server-side PII redaction covering:
 * - Registered clients, representatives, opponents, opposing lawyers (names, IDs, phones, emails, addresses)
 * - Unregistered personal/party names (both punctuated AND natural Arabic phrases without ":" / "-")
 * - Jordanian National IDs (10 digits, compact or spaced/dashed, Latin & Arabic-Indic)
 * - Commercial Registration IDs (9 digits / labeled)
 * - Phone numbers (Jordanian mobile/landline & international, Latin & Arabic-Indic digits)
 * - Email addresses
 * - IBANs (compact or spaced/dashed), labeled bank account numbers, CliQ aliases, payment card numbers
 * - Physical addresses (labeled, natural residency phrases, Jordanian city + neighborhood/street)
 * - Dates of birth & passport numbers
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

  const allocatePlaceholder = (prefix: string, category: string): string => {
    counter += 1;
    categorySet.add(category);
    return `[${prefix}-${counter}]`;
  };

  const replaceDirect = (regex: RegExp, prefix: string, category: string) => {
    text = text.replace(regex, (match) => {
      if (!match.trim() || isStrictRedactionPlaceholder(match)) return match;
      return allocatePlaceholder(prefix, category);
    });
  };

  const replaceLabeledValue = (regex: RegExp, prefix: string, category: string) => {
    text = text.replace(regex, (fullMatch, labelPart: string, valuePart: string) => {
      const trimmedVal = (valuePart ?? '').trim();
      if (!trimmedVal || isStrictRedactionPlaceholder(trimmedVal)) return fullMatch;
      return `${labelPart}${allocatePlaceholder(prefix, category)}`;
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
  text = text.replace(
    /\b[A-Z]{2}[0-9\u0660-\u0669]{2}(?:[\s-]?[A-Z0-9\u0660-\u0669]{2,4}){3,9}\b/gi,
    (match) => {
      const compact = normalizeDigits(match).replace(/[\s-]/g, '');
      if (compact.length < 15 || compact.length > 34) return match;
      return allocatePlaceholder('حساب-بنكي', 'iban_or_bank_account');
    }
  );

  replaceLabeledValue(
    /((?:رقم\s+الحساب(?:\s+البنكي)?|الحساب\s+البنكي|حساب\s+بنكي|رقم\s+الآيبان|الآيبان|آيبان|حساب\s+كليك|كليك|IBAN|Bank\s+Account|Account\s+(?:No\.?|Number|#)|CliQ)(?:\s*[:：\-]\s*|\s+))([A-Za-z0-9\u0660-\u0669][A-Za-z0-9\u0660-\u0669\-/_.]{4,34})/gi,
    'حساب-بنكي',
    'iban_or_bank_account'
  );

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
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:(?:\\+|00|٠٠)[\\s.-]?(?:962|٩٦٢)[\\s.-]?(?:0|٠)?|(?:0|٠))[\\s.-]?[7٧][789٧٨٩][\\s.-]?${DIGIT_CLASS}{3}[\\s.-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'هاتف',
    'phone'
  );

  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:(?:\\+|00|٠٠)[\\s.-]?(?:962|٩٦٢)[\\s.-]?|(?:0|٠))[\\s.-]?[2356٢٣٥٦][\\s.-]?${DIGIT_CLASS}{3}[\\s.-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'هاتف',
    'phone'
  );

  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:\\+|00|٠٠)${DIGIT_CLASS}{1,3}[\\s.-]?\\(?${DIGIT_CLASS}{1,4}\\)?[\\s.-]?${DIGIT_CLASS}{3,4}[\\s.-]?${DIGIT_CLASS}{3,4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'هاتف',
    'phone'
  );

  replaceLabeledValue(
    /((?:رقم\s+)?(?:الهاتف|هاتف|الجوال|جوال|الموبايل|موبايل|الخلوي|خلوي|التلفون|تلفون|الواتساب|واتساب|Phone|Mobile|Tel\.?|WhatsApp)(?:\s*[:：\-]\s*|\s+))(\+?[0-9\u0660-\u0669][0-9\u0660-\u0669\s\-().]{6,18})/gi,
    'هاتف',
    'phone'
  );

  // -------------------------------------------------------------------------
  // 5. National IDs, Commercial Registration IDs, Tax IDs, Passports
  // -------------------------------------------------------------------------
  replaceLabeledValue(
    /((?:الرقم\s+الوطني|رقم\s+وطني|رقم\s+الهوية(?:\s+الشخصية)?|هوية\s+رقم|الرقم\s+التجاري|رقم\s+السجل(?:\s+التجاري)?|السجل\s+التجاري|رقم\s+المنشأة|الرقم\s+الضريبي|رقم\s+جواز(?:\s+السفر)?|جواز\s+سفر|National\s+ID|Commercial\s+(?:ID|Reg(?:istration)?)|Tax\s+ID|Passport(?:\s+(?:No\.?|Number))?)(?:\s*[:：\-]\s*|\s+))([A-Za-z0-9\u0660-\u0669](?:[\s\-/]?[A-Za-z0-9\u0660-\u0669]){4,19})/gi,
    'رقم-تعريفي',
    'national_or_commercial_id'
  );

  // Standalone 10-digit Jordanian National IDs (compact or grouped like 998-102-3456 / 998 102 3456)
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}[129١٢٩]${DIGIT_CLASS}{2}[\\s-]?${DIGIT_CLASS}{3}[\\s-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'رقم-وطني',
    'national_or_commercial_id'
  );

  // Standalone 9-digit Jordanian Commercial/Company Registration IDs (compact or grouped)
  replaceDirect(
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}[12١٢]${DIGIT_CLASS}{2}[\\s-]?${DIGIT_CLASS}{3}[\\s-]?${DIGIT_CLASS}{3}${NON_DIGIT_LOOKAHEAD}`,
      'g'
    ),
    'رقم-تجاري',
    'national_or_commercial_id'
  );

  // -------------------------------------------------------------------------
  // 6. Physical Addresses & Dates of Birth
  // -------------------------------------------------------------------------
  replaceLabeledValue(
    /((?:العنوان(?:\s+الكامل)?|عنوان\s+السكن|مكان\s+الإقامة|موطنه\s+المختار|Address|Residence)\s*[:：\-]\s*|(?:المقيم\s+في|المقيمة\s+في|الكائن\s+في|الكائنة\s+في|يسكن\s+في|تسكن\s+في|تقطن\s+في|يقطن\s+في|عنوانه\s+في|عنوانها\s+في)(?:\s*[:：\-]\s*|\s+))([^\n.;()\[\]]{4,140})/gi,
    'عنوان',
    'address'
  );

  // Jordanian city + neighborhood / street address patterns
  replaceDirect(
    new RegExp(
      `${JORDAN_CITIES_PATTERN}\\s*(?:[-—،,]\\s*|\\s+)(?:${JORDAN_NEIGHBORHOODS_PATTERN}|شارع\\s+[\\u0600-\\u06FF0-9\\u0660-\\u0669\\s\\-]{3,45})(?:\\s*[-—،,]\\s*(?:شارع|بناية|عمارة|مجمع|طابق|شقة|مكتب|حي|رقم)[\\u0600-\\u06FF0-9\\u0660-\\u0669\\s\\-]{1,40})*`,
      'g'
    ),
    'عنوان',
    'address'
  );

  // Street + building/apartment address fragments (comma, dash, or space separated)
  replaceDirect(
    /(?:شارع|حي|منطقة)\s+[\u0600-\u06FF0-9\u0660-\u0669\s\-]{2,45}?(?:(?:[،,\-—]\s*|\s+)(?:بناية|عمارة|مجمع|طابق|شقة|مكتب)\s*[\u0600-\u06FF0-9\u0660-\u0669\-رقم]{1,20})+/g,
    'عنوان',
    'address'
  );

  replaceLabeledValue(
    /((?:تاريخ\s+الميلاد|مواليد|Date\s+of\s+Birth|DOB)\s*[:：\-]?\s*)([0-9\u0660-\u0669]{1,4}[/\-.][0-9\u0660-\u0669]{1,2}[/\-.][0-9\u0660-\u0669]{1,4})/gi,
    'تاريخ-ميلاد',
    'date_of_birth'
  );

  // -------------------------------------------------------------------------
  // 7. Unregistered Party / Personal Names (Punctuated AND Natural Arabic)
  // -------------------------------------------------------------------------
  // 7a. Punctuated Arabic labels ("الموكل: فادي ناصر الزعبي")
  replaceLabeledValue(
    new RegExp(
      `((?:${ARABIC_PARTY_ROLES_NATURAL.join('|')})\\s*[:：\\-]\\s*)([^\\n،,.;:()\\[\\]]{3,80})`,
      'g'
    ),
    'طرف',
    'labeled_party_name'
  );

  // 7b. Natural Arabic phrasing WITHOUT ":" or "-" ("الموكل فادي ناصر الزعبي", "الخصم أحمد محمود", "المدعي سليم الخطيب")
  text = redactNaturalArabicPartyNames(text, allocatePlaceholder);

  // 7c. English labeled party names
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
 * Assesses whether the text is reliably free of residual PII AND free of uncertain
 * unregistered personal-name or personal-data indicators that Regex alone cannot
 * safely guarantee removing.
 *
 * Returns `{ safe: false, reasons }` whenever the server cannot guarantee text safety
 * with high confidence, allowing `/api/ai/assist` to fail-closed before calling Gemini.
 */
export function assessRedactionSafety(
  text: string,
  knownParties: ServerKnownParties
): RedactionSafetyAssessment {
  if (!text || !text.trim()) return { safe: true, reasons: [] };
  const reasons: string[] = [];

  // Strip ONLY exact server/client-generated redaction placeholders into a non-Arabic boundary ` | `
  // (so "الموكل [طرف-1] بدعوى..." does not collapse into "الموكل بدعوى..."),
  // and unwrap any arbitrary user-supplied `[...]` brackets so bracketed PII cannot bypass the gate.
  const withoutPlaceholders = text
    .replace(STRICT_REDACTION_PLACEHOLDER_REGEX, ' | ')
    .replace(/[\[\]]/g, ' ');

  // 1. Emails
  if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(withoutPlaceholders)) {
    reasons.push('residual_email');
  }

  // 2. IBANs (compact or spaced/dashed)
  const ibanCandidate = withoutPlaceholders.match(
    /\b[A-Z]{2}[0-9\u0660-\u0669]{2}(?:[\s-]?[A-Z0-9\u0660-\u0669]{2,4}){3,9}\b/gi
  );
  if (
    ibanCandidate?.some((m) => {
      const len = normalizeDigits(m).replace(/[\s-]/g, '').length;
      return len >= 15 && len <= 34;
    })
  ) {
    reasons.push('residual_iban');
  }

  // 3. Phone numbers (Jordanian mobile/landline + international, Latin & Arabic-Indic)
  if (
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:(?:\\+|00|٠٠)[\\s.-]?(?:962|٩٦٢)[\\s.-]?(?:0|٠)?|(?:0|٠))[\\s.-]?[7٧][789٧٨٩][\\s.-]?${DIGIT_CLASS}{3}[\\s.-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`
    ).test(withoutPlaceholders) ||
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:(?:\\+|00|٠٠)[\\s.-]?(?:962|٩٦٢)[\\s.-]?|(?:0|٠))[\\s.-]?[2356٢٣٥٦][\\s.-]?${DIGIT_CLASS}{3}[\\s.-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`
    ).test(withoutPlaceholders) ||
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}(?:\\+|00|٠٠)${DIGIT_CLASS}{1,3}[\\s.-]?\\(?${DIGIT_CLASS}{1,4}\\)?[\\s.-]?${DIGIT_CLASS}{3,4}[\\s.-]?${DIGIT_CLASS}{3,4}${NON_DIGIT_LOOKAHEAD}`
    ).test(withoutPlaceholders)
  ) {
    reasons.push('residual_phone');
  }

  // 4. National IDs (10-digit) & Commercial IDs (9-digit), compact or spaced/dashed, Latin & Arabic-Indic
  if (
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}[129١٢٩]${DIGIT_CLASS}{2}[\\s-]?${DIGIT_CLASS}{3}[\\s-]?${DIGIT_CLASS}{4}${NON_DIGIT_LOOKAHEAD}`
    ).test(withoutPlaceholders) ||
    new RegExp(
      `${NON_DIGIT_LOOKBEHIND}[12١٢]${DIGIT_CLASS}{2}[\\s-]?${DIGIT_CLASS}{3}[\\s-]?${DIGIT_CLASS}{3}${NON_DIGIT_LOOKAHEAD}`
    ).test(withoutPlaceholders)
  ) {
    reasons.push('residual_national_or_commercial_id');
  }

  // 5. Unexplained long numeric identifiers (8+ consecutive digits, e.g. bank account / ID / phone fragment)
  if (new RegExp(`${NON_DIGIT_LOOKBEHIND}${DIGIT_CLASS}{8,19}${NON_DIGIT_LOOKAHEAD}`).test(withoutPlaceholders)) {
    reasons.push('residual_long_numeric_identifier');
  }

  // 6. Known registered clients & opponents (names, representatives, IDs, phones, emails, addresses)
  for (const cl of knownParties.clients ?? []) {
    for (const field of [cl.fullName, cl.representativeName, cl.address]) {
      if (field && field.trim().length >= 3) {
        const rx = buildArabicFlexibleRegex(field);
        if (rx && rx.test(withoutPlaceholders)) {
          reasons.push('residual_registered_client');
          break;
        }
      }
    }
    if (cl.nationalOrCommercialId && cl.nationalOrCommercialId.trim().length >= 5) {
      const rx = buildFlexibleIdOrPhoneRegex(cl.nationalOrCommercialId, 5);
      if (rx && rx.test(withoutPlaceholders)) reasons.push('residual_registered_client_id');
    }
    for (const phone of [cl.phone, cl.secondaryPhone]) {
      if (phone) {
        if (buildJordanPhoneVariants(phone).some((rx) => rx.test(withoutPlaceholders))) {
          reasons.push('residual_registered_client_phone');
          break;
        }
      }
    }
    if (cl.email && cl.email.includes('@')) {
      const rx = new RegExp(escapeRegex(cl.email.trim()), 'gi');
      if (rx.test(withoutPlaceholders)) reasons.push('residual_registered_client_email');
    }
  }
  for (const opp of knownParties.opponents ?? []) {
    for (const field of [opp.fullName, opp.opposingLawyerName, opp.address]) {
      if (field && field.trim().length >= 3) {
        const rx = buildArabicFlexibleRegex(field);
        if (rx && rx.test(withoutPlaceholders)) {
          reasons.push('residual_registered_opponent');
          break;
        }
      }
    }
    if (opp.nationalOrCommercialId && opp.nationalOrCommercialId.trim().length >= 5) {
      const rx = buildFlexibleIdOrPhoneRegex(opp.nationalOrCommercialId, 5);
      if (rx && rx.test(withoutPlaceholders)) reasons.push('residual_registered_opponent_id');
    }
    for (const phone of [opp.phone, opp.opposingLawyerPhone]) {
      if (phone) {
        if (buildJordanPhoneVariants(phone).some((rx) => rx.test(withoutPlaceholders))) {
          reasons.push('residual_registered_opponent_phone');
          break;
        }
      }
    }
  }

  // 7. Residual physical addresses (labeled, residency verb, or city + neighborhood/street)
  if (
    /(?:العنوان(?:\s+الكامل)?|عنوان\s+السكن|مكان\s+الإقامة|موطنه\s+المختار|Address|Residence)\s*[:：\-]\s*[^\s\[|]/i.test(withoutPlaceholders) ||
    /(?:المقيم\s+في|المقيمة\s+في|الكائن\s+في|يسكن\s+في|تسكن\s+في|تقطن\s+في|يقطن\s+في)\s+[^\s\[|]/.test(withoutPlaceholders) ||
    new RegExp(`${JORDAN_CITIES_PATTERN}\\s*(?:[-—،,]\\s*|\\s+)(?:${JORDAN_NEIGHBORHOODS_PATTERN}|شارع\\s+)`).test(withoutPlaceholders) ||
    /(?:شارع|حي|منطقة)\s+[\u0600-\u06FF0-9\u0660-\u0669\s\-]{2,45}?(?:[،,\-—]\s*|\s+)(?:بناية|عمارة|مجمع|طابق|شقة|مكتب)/.test(withoutPlaceholders)
  ) {
    reasons.push('residual_address');
  }

  // 8. Residual natural or punctuated Arabic/English party-role + name phrase
  const probeNatural = redactNaturalArabicPartyNames(withoutPlaceholders, () => '[PROBE]');
  const punctuatedRoleResidual =
    new RegExp(
      `(?:${ARABIC_PARTY_ROLES_NATURAL.join('|')}|الاسم)\\s*[:：\\-]\\s*[\\u0621-\\u064AA-Za-z]{2,}`
    ).test(withoutPlaceholders) ||
    /(?:Client(?:\s+Name)?|Opponent(?:\s+Name)?|Full\s+Name|Plaintiff|Defendant)\s*[:\-]\s*[A-Za-z\u0621-\u064A]{2,}/i.test(
      withoutPlaceholders
    );
  if (probeNatural !== withoutPlaceholders || punctuatedRoleResidual) {
    reasons.push('residual_natural_party_name');
  }

  // 9. Uncertain / unverified unregistered personal names that Regex CANNOT safely guarantee removing:
  //    a) Arabic patronymic or compound personal-name cues (e.g. "محمد بن علي", "عبد الله السالم", "أبو طارق الخالدي")
  const patronymicPattern =
    /(?:^|[\s،,.;:()«»"\n])(?:[\u0621-\u064A]{2,15}\s+(?:بن|ابن|بنت)\s+[\u0621-\u064A]{2,15}|(?:عبد)\s+(?:الله|الرحمن|الرحيم|الكريم|العزيز|الحميد|القادر|المجيد|اللطيف|الوهاب|الفتاح|السلام|المالك|الرزاق|الحكيم|الناصر|الهادي)\s+[\u0621-\u064A]{2,18}|(?:أبو|ابو)\s+[\u0621-\u064A]{2,15}\s+[\u0621-\u064A]{2,18})(?=$|[\s،,.;:()«»"\n])/;
  if (patronymicPattern.test(withoutPlaceholders)) {
    reasons.push('uncertain_unregistered_arabic_name');
  }

  //    b) Explicit personal-identity narrative cues left unredacted (e.g. "اسمه ...", "اسمها ...", "هويته ...", "حسابه ...")
  const identityNarrativeCue =
    /(?:^|[\s،,.;:()«»"\n])(?:اسمه|اسمها|باسم\s+(?:السيد|السيدة|المدعو|المدعوة)?|يدعى|تدعى|هويته|هويتها|رقمه\s+الوطني|رقمها\s+الوطني|حسابه\s+البنكي|حسابها\s+البنكي|عنوانه|عنوانها|هاتفه|هاتفها|جواله|جوالها|بريده|بريدها)(?:\s*[:：\-]?\s*)([\u0621-\u064AA-Za-z0-9\u0660-\u0669]{2,})/;
  const cueMatch = identityNarrativeCue.exec(withoutPlaceholders);
  if (cueMatch) {
    const followedToken = cueMatch[1];
    if (!isArabicNameStopWord(followedToken)) {
      reasons.push('uncertain_personal_identity_reference');
    }
  }

  //    c) Unregistered English full names (2-3 consecutive capitalized words not in safe legal terms)
  const englishFullNameMatches = withoutPlaceholders.match(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,2}\b/g) ?? [];
  for (const phrase of englishFullNameMatches) {
    const words = phrase.toLowerCase().split(/\s+/);
    const allSafe = words.every((w) => ENGLISH_SAFE_PROPER_PHRASES.has(w));
    if (!allSafe) {
      reasons.push('uncertain_unregistered_latin_name');
      break;
    }
  }

  return {
    safe: reasons.length === 0,
    reasons: Array.from(new Set(reasons)),
  };
}

/**
 * Post-redaction verification check: returns `true` whenever residual PII OR uncertain
 * unverified personal-name/data indicators remain in the text.
 */
export function hasResidualPii(text: string, knownParties: ServerKnownParties): boolean {
  return !assessRedactionSafety(text, knownParties).safe;
}

const KNOWN_ATTACHMENT_EXT_REGEX = /(\.(?:txt|pdf|png|jpe?g|webp))$/i;

function splitFilenameExtension(filename: string): { stem: string; ext: string } {
  const trimmed = filename.trim();
  const match = KNOWN_ATTACHMENT_EXT_REGEX.exec(trimmed);
  if (!match) return { stem: trimmed, ext: '' };
  return {
    stem: trimmed.slice(0, trimmed.length - match[1].length),
    ext: match[1].toLowerCase(),
  };
}

/**
 * Redacts PII inside an attachment filename while normalizing common filename word
 * separators (`_`, `-`, `.`) so registered/natural names and grouped IDs in filenames
 * are detected accurately.
 */
export function redactAttachmentFilename(
  rawName: string,
  knownParties: ServerKnownParties
): ServerRedactionResult {
  const { stem, ext } = splitFilenameExtension(rawName);
  const normalizedStem = stem.replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const res = redactPiiServerSide(normalizedStem, knownParties);
  const finalStem = res.redactedText.trim() || 'attachment';
  return {
    redactedText: `${finalStem}${ext}`,
    redactionCount: res.redactionCount,
    categories: res.categories,
  };
}

/**
 * SEC-03-A: Strictly verifies that a post-redaction attachment filename is free of
 * residual PII and unregistered Arabic or English personal names.
 *
 * Applies both `assessRedactionSafety` (after normalizing `_`/`-`/`.` separators) AND
 * filename-specific detection for unprefixed unregistered Arabic/Latin personal names.
 */
export function assessAttachmentFilenameSafety(
  safeName: string,
  knownParties: ServerKnownParties
): RedactionSafetyAssessment {
  if (!safeName || !safeName.trim()) return { safe: true, reasons: [] };

  const { stem } = splitFilenameExtension(safeName);
  const normalizedStem = stem.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalizedStem) return { safe: true, reasons: [] };

  const baseAssessment = assessRedactionSafety(normalizedStem, knownParties);
  const reasons = [...baseAssessment.reasons];

  // Strip ONLY exact redaction placeholders `[...]` before inspecting remaining filename tokens
  const withoutPlaceholders = normalizedStem
    .replace(STRICT_REDACTION_PLACEHOLDER_REGEX, ' | ')
    .replace(/[\[\]]/g, ' ');

  // Check for 2+ consecutive Arabic words that are NOT safe legal-document terms or stop words
  // (e.g. "فادي ناصر الزعبي" or "خالد السالم" in a filename without a role prefix)
  const segments = withoutPlaceholders.split('|');
  for (const segment of segments) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean);
    let consecutiveUnknownArabic = 0;
    let consecutiveUnknownLatin = 0;

    for (const token of tokens) {
      if (/^[\u0621-\u064A\u064B-\u065F\u0670\u0640]+$/.test(token)) {
        consecutiveUnknownLatin = 0;
        const stripped = token.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
        const norm = normalizeArabicToken(stripped);
        const isSafeArabicTerm =
          SAFE_ARABIC_FILENAME_TERMS.has(stripped) ||
          SAFE_ARABIC_FILENAME_TERMS.has(norm) ||
          isArabicNameStopWord(stripped);
        if (isSafeArabicTerm) {
          consecutiveUnknownArabic = 0;
        } else {
          consecutiveUnknownArabic += 1;
          if (consecutiveUnknownArabic >= 2) {
            reasons.push('uncertain_filename_arabic_name');
            break;
          }
        }
      } else if (/^[A-Za-z]{2,}$/.test(token)) {
        consecutiveUnknownArabic = 0;
        const lower = token.toLowerCase();
        const isSafeLatinTerm =
          SAFE_ENGLISH_FILENAME_TERMS.has(lower) || ENGLISH_SAFE_PROPER_PHRASES.has(lower);
        if (isSafeLatinTerm) {
          consecutiveUnknownLatin = 0;
        } else {
          consecutiveUnknownLatin += 1;
          if (consecutiveUnknownLatin >= 2) {
            reasons.push('uncertain_filename_latin_name');
            break;
          }
        }
      } else {
        consecutiveUnknownArabic = 0;
        consecutiveUnknownLatin = 0;
      }
    }
  }

  return {
    safe: reasons.length === 0,
    reasons: Array.from(new Set(reasons)),
  };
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
 * - For `text/plain`: decodes UTF-8, applies server-side PII redaction, and verifies safety
 *   with `assessRedactionSafety` (rejecting uncertain text before Gemini).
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

    // Validate magic bytes against declared MIME BEFORE content/filename redaction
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
    } else {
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
    }

    // SEC-03-A: Redact AND verify filename safety for ALL attachment types (TXT, PDF, images)
    const nameRedaction = options.enforceRedaction
      ? redactAttachmentFilename(rawName, options.knownParties)
      : { redactedText: rawName, redactionCount: 0, categories: [] };
    const safeName = nameRedaction.redactedText || 'attachment';
    totalAttachmentRedactions += nameRedaction.redactionCount;

    if (options.enforceRedaction) {
      const nameSafety = assessAttachmentFilenameSafety(safeName, options.knownParties);
      if (!nameSafety.safe) {
        return {
          ok: false,
          status: 422,
          reasonCode: 'PII_VERIFICATION_UNCERTAIN',
          error:
            'تعذّر التحقق بدرجة موثوقة من خلوّ اسم المرفق من الأسماء أو البيانات الشخصية. يُرجى إعادة تسمية الملف باسم عام (مثل: عقد_إيجار.txt أو مستند_1.pdf) دون أسماء شخصية قبل إعادة الإرسال.',
        };
      }
    }

    if (rawMime === 'text/plain') {
      const decodedText = buf.toString('utf-8').slice(0, MAX_TEXT_ATTACHMENT_CHARS);
      if (options.enforceRedaction) {
        const redacted = redactPiiServerSide(decodedText, options.knownParties);
        totalAttachmentRedactions += redacted.redactionCount;
        const safety = assessRedactionSafety(redacted.redactedText, options.knownParties);
        if (!safety.safe) {
          allAttachmentsRedactedAndVerified = false;
          return {
            ok: false,
            status: 422,
            reasonCode: 'PII_VERIFICATION_UNCERTAIN',
            error:
              'تعذّر التحقق بدرجة موثوقة من خلوّ المرفق النصي من جميع الأسماء أو البيانات الشخصية. يُرجى مراجعة المرفق يدوياً واستبدال أي أسماء أو بيانات شخصية برموز مستعارة قبل إعادة الإرسال.',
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

    if (options.enforceRedaction) {
      return {
        ok: false,
        status: 422,
        reasonCode: 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED',
        error:
          'تم منع إرسال المرفق (PDF أو صورة) لأن سياسة الخصوصية وإخفاء البيانات الشخصية مفعّلة ومفروضة من الخادم، ولا يمكن ضمان إزالة البيانات الشخصية بالكامل من ملفات PDF أو الصور (بما فيها الصفحات المصوّرة والصور والأختام). يُرجى نسخ النص أو إرفاق ملف نصي (.txt) ليقوم الخادم بفحصه وإخفاء البيانات الشخصية تلقائياً قبل الإرسال.',
      };
    }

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
