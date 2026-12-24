import type {
  AiTaskType,
  AuditAction,
  CaseStatus,
  CaseType,
  ClientRoleInCase,
  ClientStatus,
  ClientType,
  ConfidentialityLevel,
  CourtLevel,
  DocumentCategory,
  FinancialEntryType,
  HearingStatus,
  NoteVisibility,
  PaymentMethod,
  PoaStatus,
  PoaType,
  ProcedureStatus,
  ProcedureType,
  RulingOutcome,
  RulingType,
  TaskPriority,
  TaskStatus,
  UserRole,
} from '../types/legal';

export const JORDAN_COURTS: string[] = [
  'محكمة صلح حقوق عمان',
  'محكمة صلح جزاء عمان',
  'محكمة بداية حقوق عمان',
  'محكمة بداية جزاء عمان',
  'محكمة استئناف عمان',
  'محكمة التمييز الأردنية',
  'المحكمة الإدارية',
  'المحكمة الإدارية العليا',
  'دائرة تنفيذ عمان',
  'محكمة الجنايات الكبرى',
  'محكمة بداية الضريبة والجمارك',
  'المحكمة الشرعية الابتدائية - عمان',
  'محكمة بداية إربد',
  'محكمة صلح إربد',
  'محكمة بداية الزرقاء',
  'محكمة صلح الزرقاء',
  'محكمة بداية العقبة',
  'محكمة بداية السلط',
  'محكمة بداية مادبا',
  'محكمة بداية الكرك',
  'محكمة بداية جرش',
  'محكمة بداية عجلون',
  'محكمة بداية المفرق',
  'محكمة بداية معان',
  'محكمة بداية الطفيلة',
  'هيئة تحكيم خاصة',
];

export const JORDAN_CITIES: string[] = [
  'عمّان',
  'إربد',
  'الزرقاء',
  'العقبة',
  'السلط',
  'مادبا',
  'الكرك',
  'جرش',
  'عجلون',
  'المفرق',
  'معان',
  'الطفيلة',
];

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  owner: 'مدير الصيانة والنظام (Admin)',
  senior_lawyer: 'محامٍ أول',
  second_lawyer: 'محامٍ ثانٍ',
  associate_lawyer: 'محامٍ متدرب / مساعد',
  secretary: 'سكرتير/ة',
  accountant: 'محاسب مالي',
};

/**
 * السلم الموحد للرتب داخل المكتب (من الأعلى للأدنى):
 * 5: مدير الصيانة والنظام (Admin)
 * 4: محامٍ أول
 * 3: محامٍ ثانٍ
 * 2: محامٍ متدرب / مساعد
 * 1: سكرتير/ة | محاسب مالي
 */
export const USER_ROLE_RANK_LEVEL: Record<UserRole, number> = {
  owner: 5,
  senior_lawyer: 4,
  second_lawyer: 3,
  associate_lawyer: 2,
  secretary: 1,
  accountant: 1,
};

export const TEAM_ROLE_ORDER: readonly UserRole[] = [
  'senior_lawyer',
  'second_lawyer',
  'associate_lawyer',
  'secretary',
  'accountant',
] as const;

export function getUserRoleLabel(role: UserRole): string {
  return USER_ROLE_LABELS[role] ?? role;
}

export function formatUserRankDisplay(user: { role: UserRole }): string {
  return getUserRoleLabel(user.role);
}

export const CLIENT_TYPE_LABELS: Record<ClientType, string> = {
  individual: 'فرد',
  company: 'شركة / مؤسسة',
  government: 'جهة رسمية',
};

export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = {
  active: 'نشط',
  inactive: 'غير نشط',
  archived: 'مؤرشف',
};

export const CASE_TYPE_LABELS: Record<CaseType, string> = {
  civil: 'حقوقية (مدنية)',
  commercial: 'تجارية',
  criminal: 'جزائية',
  labor: 'عمالية',
  execution: 'تنفيذية',
  administrative: 'إدارية',
  sharia: 'شرعية',
  rent: 'إيجارات وإخلاء',
  tax_customs: 'ضريبية وجمركية',
  arbitration: 'تحكيم',
  consultation: 'استشارة / عقود',
};

export const COURT_LEVEL_LABELS: Record<CourtLevel, string> = {
  magistrate: 'صلح',
  first_instance: 'بداية',
  appeal: 'استئناف',
  cassation: 'تمييز',
  administrative: 'إدارية',
  high_admin: 'إدارية عليا',
  execution: 'تنفيذ',
  major_felonies: 'جنايات كبرى',
  sharia: 'شرعية',
  arbitration: 'تحكيم',
};

export const CLIENT_ROLE_LABELS: Record<ClientRoleInCase, string> = {
  plaintiff: 'مدّعٍ',
  defendant: 'مدّعى عليه',
  appellant: 'مستأنف / مميّز',
  appellee: 'مستأنف ضده / مميّز ضده',
  creditor: 'دائن / محكوم له',
  debtor: 'مدين / محكوم عليه',
  complainant: 'مشتكٍ / مدّعٍ بالحق الشخصي',
  accused: 'مشتكى عليه / ظنين / متهم',
};

export const CASE_STATUS_LABELS: Record<CaseStatus, string> = {
  preparing: 'قيد التجهيز',
  active: 'منظورة',
  postponed: 'مؤجلة',
  reserved_for_judgment: 'محجوزة للحكم',
  judgment_issued: 'صدر حكم',
  under_appeal: 'قيد الطعن',
  in_execution: 'قيد التنفيذ',
  closed: 'منتهية',
  archived: 'مؤرشفة',
};

export const CONFIDENTIALITY_LABELS: Record<ConfidentialityLevel, string> = {
  normal: 'عادي (فريق المكتب)',
  restricted: 'مقيّد (المحامون فقط)',
  owner_only: 'سري للغاية (المالك فقط)',
};

export const HEARING_STATUS_LABELS: Record<HearingStatus, string> = {
  scheduled: 'مجدولة',
  attended: 'تم الحضور',
  postponed: 'مؤجلة',
  cancelled: 'ملغاة',
};

export const PROCEDURE_TYPE_LABELS: Record<ProcedureType, string> = {
  filing: 'تسجيل دعوى / طلب',
  notification: 'تبليغ قضائي',
  memorandum: 'تقديم لائحة / مذكرة',
  evidence: 'تقديم بينات',
  appeal_deadline: 'مدة طعن حتمية',
  execution_action: 'إجراء تنفيذي',
  police_prosecution: 'مراجعة مدعي عام / مركز أمني',
  other: 'إجراء قانوني آخر',
};

export const PROCEDURE_STATUS_LABELS: Record<ProcedureStatus, string> = {
  pending: 'قيد الانتظار',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  overdue: 'متأخر',
  cancelled: 'ملغى',
};

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  pleading: 'لائحة / مذكرة',
  evidence: 'بينة / مستند إثبات',
  contract: 'عقد / اتفاقية',
  poa: 'وكالة قانونية',
  judgment: 'قرار / حكم قضائي',
  notification: 'تبليغ / إنذار عدلي',
  correspondence: 'مخاطبة رسمية',
  id_document: 'وثيقة هوية / سجل تجاري',
  receipt: 'سند قبض / إيصال مالي',
  ai_draft: 'مسودة ذكاء اصطناعي',
  other: 'أخرى',
};

export const RULING_TYPE_LABELS: Record<RulingType, string> = {
  final: 'حكم قطعي',
  preliminary: 'قرار إعدادي / تمهيدي',
  in_absentia: 'حكم غيابي / بمثابة الوجاهي',
  contested: 'حكم وجاهي قابل للطعن',
  settlement: 'مصادقة على صلح',
};

export const RULING_OUTCOME_LABELS: Record<RulingOutcome, string> = {
  favorable: 'لصالح الموكل',
  partially_favorable: 'لصالح الموكل جزئياً',
  unfavorable: 'غير لصالح الموكل',
  dismissed: 'رد الدعوى',
  settled: 'إنهاء صلحاً',
};

export const NOTE_VISIBILITY_LABELS: Record<NoteVisibility, string> = {
  case_team: 'فريق القضية',
  lawyers_only: 'المحامون فقط',
  owner_only: 'المالك فقط',
};

export const POA_TYPE_LABELS: Record<PoaType, string> = {
  general: 'وكالة عامة',
  special_case: 'وكالة خاصة بقضية',
  private_transaction: 'وكالة خاصة بمعاملة',
};

export const POA_STATUS_LABELS: Record<PoaStatus, string> = {
  active: 'سارية',
  expired: 'منتهية الصلاحية',
  revoked: 'ملغاة / معزولة',
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'منخفضة',
  medium: 'متوسطة',
  high: 'عالية',
  urgent: 'عاجلة',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'جديدة',
  in_progress: 'قيد العمل',
  in_review: 'للمراجعة',
  done: 'مكتملة',
  cancelled: 'ملغاة',
};

export const FINANCIAL_TYPE_LABELS: Record<FinancialEntryType, string> = {
  fee_agreement: 'اتفاقية أتعاب',
  fee_payment: 'دفعة أتعاب مقبوضة',
  court_expense: 'مصاريف ورسوم محكمة',
  office_expense: 'مصروف إداري للمكتب',
  refund: 'رد مبلغ للموكل',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقداً',
  bank_transfer: 'تحويل بنكي',
  cheque: 'شيك',
  cliq: 'كليك (CliQ)',
  other: 'أخرى',
};

export const AI_TASK_LABELS: Record<AiTaskType, { title: string; description: string }> = {
  summarize_pdf: {
    title: 'تلخيص مستند PDF',
    description: 'رفع ملف PDF مؤقتاً بالذاكرة العشوائية لتلخيص الوقائع والأطراف والالتزامات دون حفظ سحابي.',
  },
  extract_info: {
    title: 'استخراج البيانات المهيكلة',
    description: 'استخلاص التواريخ والمبالغ والأطراف والمواعيد الحتمية من نص أو ملف PDF.',
  },
  analyze_facts: {
    title: 'تحليل الوقائع والطلبات',
    description: 'تكييف أولي للوقائع وتحديد البينات المطلوبة والدفوع المحتملة والثغرات الإجرائية.',
  },
  draft_memo: {
    title: 'إعداد مسودة مذكرة قانونية',
    description: 'صياغة مسودة أولية للائحة دعوى أو جوابية أو مرافعة وفق الأصول الأردنية (للمراجعة فقط).',
  },
  summarize_judgment: {
    title: 'تلخيص الأحكام القضائية',
    description: 'تفكيك منطوق الحكم والأسباب الجوهرية والملاحظات الإجرائية المتعلقة بالطعن.',
  },
  office_search: {
    title: 'البحث داخل ملفات المكتب المصرح بها',
    description: 'استعلام ذكي محصور في القضايا والمستندات التي يملك المستخدم الحالي صلاحية الاطلاع عليها.',
  },
  jordan_legislation: {
    title: 'المساعدة في البحث بالتشريعات الأردنية',
    description: 'بحث تشريعي مع مصادر رسمية قابلة للتحقق وتفريق واضح بين النص والاستنتاج.',
  },
  admin_report: {
    title: 'إعداد تقرير إداري للمكتب',
    description: 'توليد ملخص تنفيذي لأداء القضايا والجلسات والمواعيد الحرجة للمكتب.',
  },
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  create: 'إنشاء سجل',
  update: 'تعديل سجل',
  soft_delete: 'نقل إلى سلة المحذوفات',
  restore: 'استعادة سجل',
  permanent_purge: 'حذف نهائي',
  export: 'تصدير بيانات',
  backup: 'نسخ احتياطي / استعادة',
  ai_send: 'إرسال للذكاء الاصطناعي',
  permission_change: 'تعديل صلاحيات',
  login: 'تسجيل دخول',
  conflict_check: 'فحص تضارب مصالح',
};

export function formatJod(amount: number | undefined | null): string {
  const num = typeof amount === 'number' && !Number.isNaN(amount) ? amount : 0;
  return `${num.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} د.أ`;
}

export function normalizeArabic(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

export function todayIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Amman',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC ISO if Intl timezone data is unavailable
  }
  return new Date().toISOString().slice(0, 10);
}

export function timestampToMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (typeof ts === 'string') {
    const ms = Date.parse(ts);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof ts === 'object' && ts !== null) {
    if ('toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().getTime();
    }
    if ('seconds' in ts && typeof (ts as { seconds: unknown }).seconds === 'number') {
      const secs = (ts as { seconds: number }).seconds;
      const nanos = 'nanoseconds' in ts && typeof (ts as { nanoseconds: unknown }).nanoseconds === 'number'
        ? (ts as { nanoseconds: number }).nanoseconds
        : 0;
      return secs * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return 0;
}

export function formatTimestamp(ts: unknown): string {
  if (!ts) return '—';
  if (typeof ts === 'string') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? ts : d.toLocaleString('ar-JO', { dateStyle: 'medium', timeStyle: 'short' });
  }
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString('ar-JO', { dateStyle: 'medium', timeStyle: 'short' });
  }
  const ms = timestampToMillis(ts);
  if (ms > 0) {
    return new Date(ms).toLocaleString('ar-JO', { dateStyle: 'medium', timeStyle: 'short' });
  }
  return '—';
}

export interface JordanDeadlinePreset {
  id: string;
  labelAr: string;
  days: number;
  basisAr: string;
  defaultTitleAr: string;
}

export const JORDAN_STATUTORY_DEADLINES: JordanDeadlinePreset[] = [
  {
    id: 'magistrate_appeal_10',
    labelAr: 'استئناف حكم محكمة صلح (10 أيام)',
    days: 10,
    basisAr: 'قانون محاكم الصلح الأردني — ميعاد الاستئناف 10 أيام من اليوم التالي للتفهيم أو التبليغ',
    defaultTitleAr: 'موعد استئناف حكم محكمة الصلح',
  },
  {
    id: 'in_absentia_objection_10',
    labelAr: 'الاعتراض على حكم غيابي / بمثابة الوجاهي (10 أيام)',
    days: 10,
    basisAr: 'أصول المحاكمات — ميعاد الاعتراض 10 أيام من اليوم التالي للتبليغ',
    defaultTitleAr: 'موعد الاعتراض على الحكم الغيابي',
  },
  {
    id: 'first_instance_appeal_30',
    labelAr: 'استئناف حكم محكمة بداية (30 يوماً)',
    days: 30,
    basisAr: 'أصول المحاكمات المدنية الأردني — ميعاد استئناف الأحكام البدائية 30 يوماً',
    defaultTitleAr: 'موعد استئناف حكم محكمة البداية',
  },
  {
    id: 'cassation_30',
    labelAr: 'الطعن بالتمييز (30 يوماً)',
    days: 30,
    basisAr: 'أصول المحاكمات المدنية الأردني — ميعاد التمييز 30 يوماً من اليوم التالي للتفهيم أو التبليغ',
    defaultTitleAr: 'موعد تقديم لائحة الطعن بالتمييز',
  },
  {
    id: 'admin_court_60',
    labelAr: 'الطعن أمام المحكمة الإدارية (60 يوماً)',
    days: 60,
    basisAr: 'قانون القضاء الإداري الأردني — ميعاد رفع دعوى الإلغاء 60 يوماً من اليوم التالي للتبليغ أو النشر',
    defaultTitleAr: 'موعد رفع دعوى الطعن الإداري',
  },
  {
    id: 'answer_pleading_15',
    labelAr: 'تقديم اللائحة الجوابية - محكمة صلح (15 يوماً)',
    days: 15,
    basisAr: 'قانون محاكم الصلح الأردني — 15 يوماً من اليوم التالي لتبليغ لائحة الدعوى',
    defaultTitleAr: 'تقديم اللائحة الجوابية والبينات الدفاعية',
  },
  {
    id: 'answer_pleading_30',
    labelAr: 'تقديم اللائحة الجوابية - محكمة بداية (30 يوماً)',
    days: 30,
    basisAr: 'أصول المحاكمات المدنية الأردني — 30 يوماً من اليوم التالي لتبليغ لائحة الدعوى',
    defaultTitleAr: 'تقديم اللائحة الجوابية والبينات (بداية)',
  },
  {
    id: 'execution_notice_7',
    labelAr: 'مهلة إخطار تنفيذي / اعتراض تنفيذي (7 أيام)',
    days: 7,
    basisAr: 'قانون التنفيذ الأردني — 7 أيام من اليوم التالي لتبليغ الإخطار التنفيذي',
    defaultTitleAr: 'انتهاء مهلة الإخطار التنفيذي',
  },
];

const ARABIC_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export interface CalculatedJordanDeadline {
  dueDateIso: string;
  rawDateIso: string;
  shiftedForWeekend: boolean;
  weekdayAr: string;
}

/**
 * Computes a Jordanian statutory deadline starting from startDateIso + days.
 * Under Jordanian procedural law, if the final day falls on an official weekend
 * (Friday=5 or Saturday=6), the deadline rolls forward to the next working day (Sunday=0).
 * Note: Official public holidays should still be verified manually by counsel.
 */
export function calculateJordanDeadline(startDateIso: string, days: number): CalculatedJordanDeadline | null {
  if (!startDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(startDateIso) || !Number.isFinite(days) || days < 1) {
    return null;
  }
  const [y, m, d] = startDateIso.split('-').map(Number);
  const baseUtc = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(baseUtc.getTime())) return null;

  baseUtc.setUTCDate(baseUtc.getUTCDate() + Math.floor(days));
  const rawDateIso = baseUtc.toISOString().slice(0, 10);

  let shiftedForWeekend = false;
  const dow = baseUtc.getUTCDay();
  if (dow === 5) {
    // Friday -> roll +2 days to Sunday
    baseUtc.setUTCDate(baseUtc.getUTCDate() + 2);
    shiftedForWeekend = true;
  } else if (dow === 6) {
    // Saturday -> roll +1 day to Sunday
    baseUtc.setUTCDate(baseUtc.getUTCDate() + 1);
    shiftedForWeekend = true;
  }

  return {
    dueDateIso: baseUtc.toISOString().slice(0, 10),
    rawDateIso,
    shiftedForWeekend,
    weekdayAr: ARABIC_WEEKDAYS[baseUtc.getUTCDay()] ?? '',
  };
}

