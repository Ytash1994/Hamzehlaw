import type {
  AppealTrackType,
  ExecutionInstrumentType,
  FilingChecklistItem,
  MojFilingStatus,
  MojOfficialSource,
  MojServiceTrack,
  NotaryServiceKind,
  PleadingKind,
} from './types';

export const MOJ_SERVICE_TRACK_META: Record<
  MojServiceTrack,
  {
    title: string;
    shortTitle: string;
    subtitle: string;
    officialUrl: string;
    manualUrl?: string;
    defaultPartyRole: string;
    defaultChecklist: Array<{ label: string; required: boolean }>;
  }
> = {
  civil_lawsuit: {
    title: 'تسجيل الدعاوى الحقوقية',
    shortTitle: 'دعوى حقوقية',
    subtitle: 'بيانات المحكمة، أطراف الدعوى، نوع وقيمة الدعوى، الوكلاء والوكالات، المرفقات وحفظ الطلب',
    officialUrl: 'https://old-services.moj.gov.jo/services?id=1',
    manualUrl: 'https://old-services.moj.gov.jo/Files/6/6_Kadaya7okok_UserManual.pdf',
    defaultPartyRole: 'مدّعٍ',
    defaultChecklist: [
      { label: 'لائحة الدعوى موقّعة وممهورة بختم المحامي (PDF)', required: true },
      { label: 'سند الوكالة القضائية مصدّق ومطابق لأسماء الأطراف', required: true },
      { label: 'حافظة المستندات والبينات الخطية (عقود، فواتير، إنذارات)', required: true },
      { label: 'صورة الهوية الشخصية أو السجل التجاري وشهادة التسجيل', required: true },
      { label: 'التحقق من الاختصاص القيمي والمكاني وتقدير الرسم القانوني', required: true },
    ],
  },
  execution_case: {
    title: 'تسجيل قضايا التنفيذ',
    shortTitle: 'قضية تنفيذ',
    subtitle: 'الأحكام، الشيكات، الكمبيالات، السندات التنفيذية، أطراف التنفيذ، الرسوم والدفع الإلكتروني',
    officialUrl: 'https://old-services.moj.gov.jo/services?id=1',
    manualUrl: 'https://old-services.moj.gov.jo/Files/2/2_TalabTanfeethUserManual.pdf',
    defaultPartyRole: 'محكوم له / دائن',
    defaultChecklist: [
      { label: 'صورة مصدّقة عن السند التنفيذي (حكم قطعي / شيك مرتجع / كمبيالة / سند عدلي)', required: true },
      { label: 'ورقة الإرجاع البنكي الأصلية (في حال الشيكات)', required: false },
      { label: 'سند الوكالة التنفيذية وتحديد الوكلاء', required: true },
      { label: 'التحقق من إتمام ترسيم الحكم قبل التسجيل (إذا كان السند حكماً)', required: true },
      { label: 'سداد رسوم التنفيذ عبر eFAWATEERcom وحفظ الرقم المرجعي', required: true },
    ],
  },
  pleading_submission: {
    title: 'تقديم اللوائح على الدعاوى',
    shortTitle: 'تقديم لائحة',
    subtitle: 'تقديم اللوائح الجوابية والرد والبينات والمرافعات على دعوى قائمة ومتابعة القبول والرفض',
    officialUrl: 'https://old-services.moj.gov.jo/services?id=1',
    manualUrl: 'https://old-services.moj.gov.jo/Files/4/4_TaqdeemLawa2e7_UserManual.pdf',
    defaultPartyRole: 'وكيل المدّعى عليه',
    defaultChecklist: [
      { label: 'التحقق الدقيق من رقم الدعوى، السنة، والمحكمة المختصة', required: true },
      { label: 'ملف اللائحة بصيغة PDF واضحة وموقّعة من الوكيل', required: true },
      { label: 'إرفاق قائمة البينات والمستندات المؤيدة للائحة', required: true },
      { label: 'التأكد من تقديم اللائحة ضمن الميعاد القانوني (15 يوماً صلح / 30 يوماً بداية)', required: true },
    ],
  },
  appeal_filing: {
    title: 'تسجيل الاستئناف',
    shortTitle: 'استئناف',
    subtitle: 'تسجيل الاستئناف الحقوقي والجزائي والتنفيذي، بيانات الدعوى، الرسوم ومتابعة الطلب',
    officialUrl: 'https://old-services.moj.gov.jo/services?id=1',
    manualUrl: 'https://old-services.moj.gov.jo/Files/4/4_Appeal_UserManual.pdf',
    defaultPartyRole: 'مستأنف',
    defaultChecklist: [
      { label: 'لائحة الاستئناف متضمنة أسباب الطعن القانونية والموضوعية', required: true },
      { label: 'صورة عن القرار أو الحكم المستأنف وتاريخ التفهيم/التبليغ', required: true },
      { label: 'التحقق من عدم فوات ميعاد الاستئناف القانوني', required: true },
      { label: 'الوكالة الاستئنافية وسداد رسم الاستئناف الإلكتروني', required: true },
    ],
  },
  civil_motion: {
    title: 'تسجيل الطلبات الحقوقية',
    shortTitle: 'طلب حقوقي',
    subtitle: 'الطلبات المرتبطة بالدعاوى والطلبات المستقلة (حجز تحفظي، كشف مستعجل، منع سفر) وموافقة الموظف',
    officialUrl: 'https://old-services.moj.gov.jo/services?id=1',
    manualUrl: 'https://old-services.moj.gov.jo/Files/6/6_RegisterCivilMotion.pdf',
    defaultPartyRole: 'مستدعي الطلب',
    defaultChecklist: [
      { label: 'لائحة الطلب الحقوقي مبيّناً فيها صفة الاستعجال والأسانيد القانونية', required: true },
      { label: 'المستندات المؤيدة للطلب (إثبات الدين أو الخشية من ضياع الحق)', required: true },
      { label: 'تحديد نوع الطلب (مرتبط بدعوى قائمة أو طلب مستقل)', required: true },
      { label: 'متابعة موافقة الموظف المختص ودفع رسوم الطلب بعد التدقيق', required: true },
    ],
  },
  judgment_tarseem: {
    title: 'ترسيم الأحكام لتنفيذها',
    shortTitle: 'ترسيم حكم',
    subtitle: 'ترسيم الأحكام القضائية، التحقق من بيانات المحكمة ورقم الدعوى والسنة والأطراف قبل فتح ملف التنفيذ',
    officialUrl: 'https://old-services.moj.gov.jo/services?id=1',
    manualUrl: 'https://old-services.moj.gov.jo/Files/2/2_TarseemA7kamUserManual.pdf',
    defaultPartyRole: 'محكوم له',
    defaultChecklist: [
      { label: 'التحقق من رقم الدعوى والسنة واسم المحكمة المصدرة للحكم', required: true },
      { label: 'التأكد من اكتساب الحكم الدرجة القطعية أو شموله بالنفاذ المعجل', required: true },
      { label: 'مطابقة أسماء أطراف الدعوى والأرقام الوطنية كما وردت بالحكم', required: true },
      { label: 'إتمام التحقق من البيانات وسداد رسم الترسيم لغايات التنفيذ', required: true },
    ],
  },
  notary_notifications: {
    title: 'كاتب العدل، التباليغ، الاستدعاءات وكف الطلب',
    shortTitle: 'كاتب عدل وتباليغ',
    subtitle: 'معاملات كاتب العدل، متابعة التباليغ القضائية، الاستدعاءات الإجرائية، وطلبات كف الطلب',
    officialUrl: 'https://old-services.moj.gov.jo/services?id=1',
    manualUrl: 'https://moj.gov.jo/ebv4.0/root_storage/ar/eb_list_page/%D8%A7%D9%84%D8%AA%D9%82%D8%B1%D9%8A%D8%B1_%D8%A7%D9%84%D8%B3%D9%86%D9%88%D9%8A2021.pdf',
    defaultPartyRole: 'طالب الإجراء / الوكيل',
    defaultChecklist: [
      { label: 'تحديد نوع الخدمة بدقة (كاتب عدل / تبليغ / استدعاء / كف طلب)', required: true },
      { label: 'إرفاق سند التسوية أو الإيصال أو القرار المؤيد للاستدعاء/كف الطلب', required: true },
      { label: 'مراجعة العنوان المختار للتبليغ وتوثيق نتيجة التبليغ', required: true },
    ],
  },
};

export const MOJ_STATUS_LABELS: Record<MojFilingStatus, string> = {
  draft: 'مسودة قيد التجهيز',
  ready_to_submit: 'جاهز للتقديم الإلكتروني',
  submitted_pending_review: 'مقدّم — قيد تدقيق الموظف',
  awaiting_payment: 'معتمد — بانتظار دفع الرسوم',
  accepted: 'مقبول ومسجّل رسمياً',
  rejected_needs_fix: 'مرفوض — يتطلب تعديل',
};

export const EXECUTION_INSTRUMENT_LABELS: Record<ExecutionInstrumentType, string> = {
  court_judgment: 'حكم قضائي مرسّم',
  cheque: 'شيك مرتجع بدون رصيد',
  promissory_note: 'كمبيالة مستحقة الأداء',
  notarized_deed: 'سند تنفيذي / اتفاقية مصدّقة لدى كاتب العدل',
};

export const APPEAL_TRACK_LABELS: Record<AppealTrackType, string> = {
  civil_appeal: 'استئناف حقوقي',
  criminal_appeal: 'استئناف جزائي',
  execution_appeal: 'استئناف تنفيذي',
};

export const PLEADING_KIND_LABELS: Record<PleadingKind, string> = {
  statement_of_claim: 'لائحة دعوى معدّلة',
  defense_statement: 'لائحة جوابية',
  reply_pleading: 'لائحة رد على الجوابية',
  evidence_list: 'قائمة بينات ومفرداتها',
  closing_argument: 'مرافعة خطية نهائية',
  counterclaim: 'لائحة ادعاء متقابل',
  procedural_memo: 'مذكرة دفوع وطلبات إجرائية',
};

export const NOTARY_SERVICE_LABELS: Record<NotaryServiceKind, string> = {
  notary_poa: 'تنظيم / تصديق وكالة لدى كاتب العدل',
  legal_warning: 'إنذار عدلي وتبليغه',
  judicial_notification: 'متابعة وتجديد تبليغ قضائي',
  procedural_petition: 'استدعاء إجرائي على ملف دعوى / تنفيذ',
  lift_warrant_kaf_talab: 'طلب كف طلب (إلغاء أمر حبس / منع سفر)',
};

export const MOJ_OFFICIAL_SOURCES: MojOfficialSource[] = [
  {
    index: 1,
    id: 'moj-lawyer-services',
    title: 'خدمات المحامين – وزارة العدل',
    url: 'https://old-services.moj.gov.jo/services?id=1',
    sourceType: 'portal',
    linkedTrack: 'civil_lawsuit',
    keywords: [
      'تسجيل القضايا',
      'قضايا التنفيذ',
      'الطلبات الحقوقية',
      'الاستئناف',
      'اللوائح',
      'كاتب العدل',
      'التباليغ',
      'الاستعلام',
    ],
    summary:
      'البوابة المركزية لخدمات المحامين المزاولين المسجلين في نقابة المحامين الأردنيين، وتجمع جميع المسارات الإلكترونية لرفع القضايا وتقديم اللوائح ومتابعة التنفيذ وكاتب العدل.',
    conditions: [
      'حساب محامٍ مزاول مفعّل ومرتبط بمنصة سند الرقمية ونقابة المحامين.',
      'رفع جميع المرفقات بصيغة PDF واضحة ومقروءة ضمن الحد الحجمي المسموح.',
    ],
    requiredDocs: ['رقم القيد النقابي الساري', 'سند الوكالة القضائية', 'بيانات الأطراف والهويات'],
    steps: [
      'تسجيل الدخول عبر حساب المحامي المعتمد في بوابة وزارة العدل.',
      'اختيار فئة الخدمة (تسجيل قضايا، تنفيذ، لوائح، استئناف، طلبات، كاتب عدل).',
      'تعبئة النموذج وإرفاق المستندات وحفظ رقم الطلب لمتابعة حالة التدقيق والدفع.',
    ],
    feesNote: 'تُدفع الرسوم إلكترونياً عبر eFAWATEERcom بعد تدقيق القلم واعتماد الطلب.',
    timeframeNote: 'التقديم فوري على مدار الساعة؛ التدقيق من الموظف خلال ساعات الدوام الرسمي.',
  },
  {
    index: 2,
    id: 'manual-civil-lawsuit',
    title: 'دليل تسجيل الدعاوى الحقوقية',
    url: 'https://old-services.moj.gov.jo/Files/6/6_Kadaya7okok_UserManual.pdf',
    sourceType: 'manual_pdf',
    linkedTrack: 'civil_lawsuit',
    keywords: [
      'بيانات المحكمة',
      'أطراف الدعوى',
      'نوع الدعوى',
      'قيمة الدعوى',
      'الوكلاء',
      'الوكالات',
      'المرفقات',
      'حفظ الطلب',
      'متابعة الحالة',
    ],
    summary:
      'الدليل الرسمي لخطوات تسجيل الدعوى الحقوقية (صلح أو بداية) إلكترونياً من لحظة تحديد المحكمة المختصة وحتى صدور رقم الدعوى.',
    conditions: [
      'تحديد المحكمة المختصة مكانياً وقيمياً (صلح حتى 10,000 د.أ، بداية فوق 10,000 د.أ ما لم ينص القانون على خلاف ذلك).',
      'إدخال الرقم الوطني للأفراد أو الرقم الوطني للمنشأة للشركات بدقة.',
    ],
    requiredDocs: ['لائحة الدعوى الموقّعة', 'الوكالة القضائية', 'قائمة البينات والمستندات', 'إثبات الشخصية / السجل التجاري'],
    steps: [
      'اختيار المحكمة ونوع الدعوى وتحديد قيمة الدعوى بالدينار الأردني.',
      'إضافة أطراف الدعوى (المدعين والمدعى عليهم) وتعيين الوكلاء والوكالات.',
      'رفع المرفقات ثم «حفظ الطلب» وإرساله للتدقيق، ومتابعة الحالة حتى إصدار أمر الدفع.',
    ],
    feesNote: 'رسم نسبي وفق نظام رسوم المحاكم (عادةً 3% من قيمة الدعوى بحد أدنى وأعلى حسب نوع المحكمة) + رسوم تبليغ وطوابع.',
    timeframeNote: '1 – 2 يوم عمل لتدقيق الموظف وإصدار أمر الدفع وتوليد رقم الدعوى.',
  },
  {
    index: 3,
    id: 'manual-execution-case',
    title: 'دليل تسجيل قضايا التنفيذ',
    url: 'https://old-services.moj.gov.jo/Files/2/2_TalabTanfeethUserManual.pdf',
    sourceType: 'manual_pdf',
    linkedTrack: 'execution_case',
    keywords: [
      'الأحكام',
      'الشيكات',
      'الكمبيالات',
      'السندات التنفيذية',
      'أطراف التنفيذ',
      'الوكلاء',
      'الرسوم',
      'الدفع',
      'متابعة الطلب',
    ],
    summary:
      'الدليل الرسمي لفتح ملفات التنفيذ القضائي للأحكام المرسّمة والشيكات والكمبيالات والسندات العدلية ومتابعة السداد والإخطار التنفيذي.',
    conditions: [
      'وجود سند تنفيذي صالح للتنفيذ الجبري (حكم مرسّم أو ورقة تجارية أو سند عدلي).',
      'مطابقة المبلغ المطلوب تنفيذه لما ورد بالسند مع بيان أي دفعات سابقة.',
    ],
    requiredDocs: ['السند التنفيذي (الحكم/الشيك وورقة الإرجاع/الكمبيالة)', 'سند الوكالة', 'هويات أطراف التنفيذ'],
    steps: [
      'اختيار دائرة التنفيذ المختصة وتحديد نوع السند التنفيذي وإدخال بياناته ومبلغه.',
      'إدخال أطراف التنفيذ (الدائن والمدين) وتعيين الوكلاء وإرفاق صور السندات.',
      'إرسال الطلب للتدقيق، سداد الرسوم إلكترونياً عبر eFAWATEERcom، ومتابعة إصدار الإخطار التنفيذي.',
    ],
    feesNote: 'رسم نسبي وفق قانون التنفيذ ونظام رسوم المحاكم (عادةً 2% – 3% ضمن الحدود المقررة) + رسوم تبليغ الإخطار.',
    timeframeNote: '1 – 2 يوم عمل للتدقيق وفتح الملف؛ تليها مهلة الإخطار التنفيذي (7 أيام من التبليغ).',
  },
  {
    index: 4,
    id: 'manual-pleadings',
    title: 'دليل تقديم اللوائح على الدعاوى',
    url: 'https://old-services.moj.gov.jo/Files/4/4_TaqdeemLawa2e7_UserManual.pdf',
    sourceType: 'manual_pdf',
    linkedTrack: 'pleading_submission',
    keywords: ['رقم الدعوى', 'المحكمة', 'الطرف', 'نوع اللائحة', 'المرفقات', 'تقديم الطلب', 'القبول والرفض'],
    summary:
      'الدليل الإجرائي لإيداع اللوائح الجوابية ولوائح الرد والبينات والمرافعات على الدعاوى القائمة ومعالجة حالات القبول والرفض.',
    conditions: [
      'وجود دعوى قائمة ومسجلة ووكالة سارية للوكيل المقدم للائحة.',
      'الالتزام بالمدد القانونية لتقديم اللائحة الجوابية والبينات.',
    ],
    requiredDocs: ['ملف اللائحة بصيغة PDF موقّعاً', 'مرفقات البينات وقائمة المفردات', 'صورة الوكالة إن لم تكن مودعة سابقاً'],
    steps: [
      'البحث برقم الدعوى والسنة والمحكمة واختيار صفة الطرف المودِع.',
      'تحديد نوع اللائحة وإرفاق ملف اللائحة والمستندات المؤيدة.',
      'تقديم الطلب ومتابعة حالة «القبول أو الرفض» مع معالجة أي ملاحظة يدوّنها قلم المحكمة.',
    ],
    feesNote: 'غالباً دون رسم نسبي (باستثناء الادعاء المتقابل الذي يخضع لرسم الدعوى) أو طوابع مقررة حسب النوع.',
    timeframeNote: 'تدقيق وقبول خلال نفس يوم العمل أو يوم العمل التالي.',
  },
  {
    index: 5,
    id: 'manual-appeal',
    title: 'دليل تسجيل الاستئناف',
    url: 'https://old-services.moj.gov.jo/Files/4/4_Appeal_UserManual.pdf',
    sourceType: 'manual_pdf',
    linkedTrack: 'appeal_filing',
    keywords: [
      'الاستئناف الحقوقي',
      'الجزائي',
      'التنفيذي',
      'بيانات الدعوى',
      'تسجيل الاستئناف',
      'الرسوم',
      'متابعة الطلب',
    ],
    summary:
      'الدليل الإرشادي لتسجيل طعون الاستئناف الحقوقية والجزائية والتنفيذية إلكترونياً وربطها بالدعوى الأصلية وسداد الرسوم.',
    conditions: [
      'أن يكون الحكم أو القرار قابلاً للاستئناف قانوناً.',
      'تقديم الطعن ضمن الميعاد الحتمي (10 أيام صلح/تنفيذ/جزائي صلح، 15 يوماً جزائي بداية، 30 يوماً بداية حقوق).',
    ],
    requiredDocs: ['لائحة الاستئناف متضمنة الأسباب', 'صورة الحكم المستأنف', 'الوكالة الاستئنافية'],
    steps: [
      'اختيار نوع الاستئناف (حقوقي / جزائي / تنفيذي) واستدعاء بيانات الدعوى الأصلية.',
      'إرفاق لائحة الاستئناف والمرفقات المطلوبة وإرسال الطلب.',
      'سداد رسم الاستئناف الإلكتروني ومتابعة إحالة الملف لمحكمة الاستئناف المختصة.',
    ],
    feesNote: 'نصف رسم الدعوى الأصلية للاستئناف الحقوقي ضمن الحد الأدنى والأعلى القانوني؛ رسوم مقطوعة للاستئناف التنفيذي والجزائي.',
    timeframeNote: 'فوري التسجيل لحفظ المدة القانونية؛ تدقيق القلم خلال 1 يوم عمل.',
  },
  {
    index: 6,
    id: 'manual-civil-motion',
    title: 'دليل تسجيل الطلبات الحقوقية',
    url: 'https://old-services.moj.gov.jo/Files/6/6_RegisterCivilMotion.pdf',
    sourceType: 'manual_pdf',
    linkedTrack: 'civil_motion',
    keywords: [
      'الطلبات المرتبطة بالدعاوى',
      'الطلبات المستقلة',
      'بيانات الطلب',
      'المرفقات',
      'موافقة الموظف',
      'الرسوم',
    ],
    summary:
      'دليل تقديم الطلبات المستعجلة والفرعية سواء كانت مرتبطة بدعوى منظورة أو مستقلة (كالحجز التحفظي والكشف المستعجل ومنع السفر).',
    conditions: [
      'توضيح نوع الطلب بدقة (مرتبط بدعوى قائمة أم طلب مستقل).',
      'تقديم الكفالة أو المستندات المثبتة لجدية الطلب عند الاقتضاء (مثل الحجز التحفظي).',
    ],
    requiredDocs: ['لائحة الطلب الحقوقي', 'المستندات والبينات المؤيدة للاستعجال', 'سند الوكالة'],
    steps: [
      'تحديد المحكمة ونوع الطلب (مرتبط بدعوى / مستقل) وإدخال بيانات الأطراف والطلب.',
      'رفع المرفقات وإرسال الطلب بانتظار «موافقة الموظف».',
      'دفع رسوم الطلب بعد الموافقة ومتابعة قرار القاضي بالطلب.',
    ],
    feesNote: 'رسم مقطوع أو نسبي مخفّض حسب نوع الطلب المستعجل وطبيعة الإجراء المطلوب.',
    timeframeNote: 'معالجة مستعجلة خلال 24 – 48 ساعة عمل بعد استيفاء موافقة الموظف والرسوم.',
  },
  {
    index: 7,
    id: 'manual-tarseem',
    title: 'دليل ترسيم الأحكام لتنفيذها',
    url: 'https://old-services.moj.gov.jo/Files/2/2_TarseemA7kamUserManual.pdf',
    sourceType: 'manual_pdf',
    linkedTrack: 'judgment_tarseem',
    keywords: [
      'ترسيم الأحكام',
      'بيانات المحكمة',
      'رقم الدعوى',
      'السنة',
      'أطراف الدعوى',
      'التحقق من البيانات',
    ],
    summary:
      'خطوة إجبارية قبل فتح ملف التنفيذ للأحكام القضائية؛ تتيح التحقق من بيانات الحكم وأطرافه واستيفاء رسم الترسيم إلكترونياً.',
    conditions: [
      'صدور حكم قضائي قابل للتنفيذ أو مكتسب الدرجة القطعية.',
      'تطابق رقم الدعوى والسنة والمحكمة وأسماء الأطراف مع السجل القضائي.',
    ],
    requiredDocs: ['بيانات المحكمة ورقم الدعوى والسنة', 'أسماء أطراف الدعوى', 'الوكالة السارية'],
    steps: [
      'إدخال بيانات المحكمة ورقم الدعوى والسنة لاستدعاء سجل الحكم.',
      'إجراء «التحقق من البيانات» والتأكد من صحة أسماء الأطراف والمبالغ المحكوم بها.',
      'اعتماد طلب الترسيم ودفع الرسم تمهيداً لتسجيل قضية التنفيذ.',
    ],
    feesNote: 'يُحتسب رسم الترسيم وفق نظام رسوم المحاكم بحسب نوع الحكم والمبلغ المحكوم به.',
    timeframeNote: 'تدقيق واعتماد خلال 1 يوم عمل.',
  },
  {
    index: 8,
    id: 'moj-search-inquiry',
    title: 'الاستعلام عن الدعاوى',
    url: 'https://old-services.moj.gov.jo/Search',
    sourceType: 'portal',
    linkedTrack: 'inquiry',
    keywords: [
      'معلومات القضية',
      'مواعيد الجلسات',
      'التباليغ',
      'محاضر الجلسات',
      'الطلبات',
      'الأحكام',
      'ملفات التنفيذ',
    ],
    summary:
      'منصة الاستعلام القضائي الرسمي لمتابعة كافة تفاصيل الدعاوى المنظورة وملفات التنفيذ، الجلسات، التباليغ، محاضر الجلسات، الطلبات والأحكام.',
    conditions: ['معرفة المحكمة ورقم الدعوى والسنة أو الاستعلام عبر حساب المحامي المعتمد.'],
    requiredDocs: ['رقم الدعوى والسنة واسم المحكمة (أو رقم ملف التنفيذ)'],
    steps: [
      'فتح بوابة الاستعلام واختيار المحكمة أو دائرة التنفيذ وإدخال رقم القضية والسنة.',
      'مراجعة تبويبات: معلومات القضية، مواعيد الجلسات، التباليغ، محاضر الجلسات، الطلبات، والأحكام.',
      'توثيق آخر التحديثات داخل سجل الاستعلام في Law2 لمتابعة المواعيد الحتمية.',
    ],
    feesNote: 'خدمة مجانية بالكامل عبر البوابة الإلكترونية.',
    timeframeNote: 'فوري ومحدّث مباشرة من سجلات المحاكم.',
  },
  {
    index: 9,
    id: 'moj-annual-report-2021',
    title: 'التقرير السنوي لوزارة العدل 2021',
    url: 'https://moj.gov.jo/ebv4.0/root_storage/ar/eb_list_page/%D8%A7%D9%84%D8%AA%D9%82%D8%B1%D9%8A%D8%B1_%D8%A7%D9%84%D8%B3%D9%86%D9%88%D9%8A2021.pdf',
    sourceType: 'annual_report',
    linkedTrack: 'notary_notifications',
    keywords: [
      'الخدمات الإلكترونية للمحامين',
      'تسجيل القضايا',
      'الطلبات الإجرائية',
      'الاستئناف',
      'اللوائح',
      'الاستدعاءات',
      'كف الطلب',
    ],
    summary:
      'مرجع رسمي يوثّق منظومة التحول الرقمي والخدمات الإلكترونية للمحامين في وزارة العدل بما في ذلك الاستدعاءات الإجرائية وخدمات كف الطلب.',
    conditions: ['الالتزام بالقنوات الإلكترونية المعتمدة في تقديم الاستدعاءات وطلبات كف الطلب بعد التسوية أو السداد.'],
    requiredDocs: ['الاستدعاء الموقّع', 'إثبات السداد أو المصالحة (لطلبات كف الطلب)', 'رقم القضية أو ملف التنفيذ'],
    steps: [
      'تحديد نوع الاستدعاء أو طلب كف الطلب المرتبط بالقضية أو ملف التنفيذ.',
      'تقديم الطلب إلكترونياً وإرفاق إثبات التسوية أو وصل الدفع.',
      'متابعة صدور كتاب كف الطلب والتأكد من تعميمه لدى الجهات المختصة.',
    ],
    feesNote: 'معفاة أو خاضعة لرسوم طوابع رمزية حسب نوع الاستدعاء.',
    timeframeNote: 'يُنجز كف الطلب عادةً خلال نفس اليوم بعد تحقق السداد وموافقة قاضي التنفيذ.',
  },
  {
    index: 10,
    id: 'moj-court-services-details',
    title: 'خدمات المحاكم – وزارة العدل',
    url: 'https://moj.gov.jo/AR/ListDetails/%D8%AE%D8%AF%D9%85%D8%A7%D8%AA_%D9%85%D8%AD%D8%A7%D9%83%D9%85/2303/9',
    sourceType: 'service_card',
    linkedTrack: 'matrix',
    keywords: ['شروط تقديم الخدمات', 'الوثائق المطلوبة', 'الإجراءات', 'الرسوم', 'المدد الزمنية'],
    summary:
      'بطاقة الخدمات الرسمية لوزارة العدل الأردنية التي تفصّل شروط تقديم خدمات المحاكم والوثائق المطلوبة وتسلسل الإجراءات والرسوم والمدد الزمنية المعيارية.',
    conditions: [
      'تقديم الطلب من صاحب العلاقة أو وكيله القانوني بموجب وكالة مصدّقة.',
      'اكتمال الوثائق المطلوبة وسداد الرسوم المقررة وفق نظام رسوم المحاكم الأردني.',
    ],
    requiredDocs: ['إثبات الشخصية / السجل التجاري', 'الوكالة القانونية', 'النماذج واللوائح الموقّعة', 'إيصال الدفع الإلكتروني'],
    steps: [
      'التأكد من استيفاء شروط الخدمة والوثائق قبل التقديم لتجنب الرفض.',
      'تقديم الطلب عبر البوابة الإلكترونية أو قلم المحكمة المختص.',
      'استيفاء الرسوم واستلام الرقم المرجعي ومتابعة الإنجاز ضمن المدة المعيارية.',
    ],
    feesNote: 'تُحدّد الرسوم وفق نظام رسوم المحاكم رقم 43 لسنة 2005 وتعديلاته وتُدفع عبر eFAWATEERcom.',
    timeframeNote: 'تتراوح بين فوري (الاستعلام) و1–3 أيام عمل لتسجيل الدعاوى والتنفيذ والترسيم.',
  },
];

export function buildDefaultChecklist(track: MojServiceTrack): FilingChecklistItem[] {
  return MOJ_SERVICE_TRACK_META[track].defaultChecklist.map((item, idx) => ({
    id: `${track}-chk-${idx + 1}`,
    label: item.label,
    required: item.required,
    checked: false,
  }));
}

export interface EstimatedMojFeeResult {
  baseFeeJod: number;
  notificationAndStampsJod: number;
  totalEstimatedJod: number;
  formulaNote: string;
}

/**
 * Provides an indicative Jordanian court fee estimate (استرشادية) based on
 * the Jordanian Court Fees Regulation. Final official assessment is always
 * issued by the court clerk (قلم المحكمة).
 */
export function estimateMojCourtFee(
  track: MojServiceTrack,
  claimAmountJod: number,
  appealTrack?: AppealTrackType
): EstimatedMojFeeResult {
  const amount = Number.isFinite(claimAmountJod) && claimAmountJod > 0 ? claimAmountJod : 0;

  if (track === 'civil_lawsuit') {
    const raw = amount * 0.03;
    const baseFee = amount === 0 ? 15 : Math.min(Math.max(raw, 15), 1200);
    const extras = 12;
    return {
      baseFeeJod: roundJod(baseFee),
      notificationAndStampsJod: extras,
      totalEstimatedJod: roundJod(baseFee + extras),
      formulaNote: 'تقدير استرشادي: 3% من قيمة الدعوى (حد أدنى 15 د.أ وحد أقصى 1,200 د.أ) + تقدير تباليغ وطوابع.',
    };
  }

  if (track === 'execution_case') {
    const raw = amount * 0.025;
    const baseFee = amount === 0 ? 10 : Math.min(Math.max(raw, 10), 600);
    const extras = 10;
    return {
      baseFeeJod: roundJod(baseFee),
      notificationAndStampsJod: extras,
      totalEstimatedJod: roundJod(baseFee + extras),
      formulaNote: 'تقدير استرشادي لملف التنفيذ: ~2.5% من قيمة السند التنفيذي (حد أدنى 10 د.أ) + رسم إخطار تنفيذي.',
    };
  }

  if (track === 'appeal_filing') {
    if (appealTrack === 'criminal_appeal' || appealTrack === 'execution_appeal') {
      return {
        baseFeeJod: 15,
        notificationAndStampsJod: 8,
        totalEstimatedJod: 23,
        formulaNote: 'تقدير استرشادي: رسم مقطوع للاستئناف التنفيذي أو الجزائي + طوابع وتباليغ.',
      };
    }
    const raw = amount * 0.015;
    const baseFee = amount === 0 ? 15 : Math.min(Math.max(raw, 15), 600);
    const extras = 10;
    return {
      baseFeeJod: roundJod(baseFee),
      notificationAndStampsJod: extras,
      totalEstimatedJod: roundJod(baseFee + extras),
      formulaNote: 'تقدير استرشادي للاستئناف الحقوقي: نصف رسم الدعوى (~1.5% بحد أدنى 15 د.أ وأقصى 600 د.أ) + تباليغ.',
    };
  }

  if (track === 'civil_motion') {
    return {
      baseFeeJod: 15,
      notificationAndStampsJod: 6,
      totalEstimatedJod: 21,
      formulaNote: 'تقدير استرشادي للطلب الحقوقي المستعجل أو المرتبط بدعوى (يُدقّق من الموظف المختص).',
    };
  }

  if (track === 'judgment_tarseem') {
    const raw = amount * 0.01;
    const baseFee = amount === 0 ? 10 : Math.min(Math.max(raw, 10), 300);
    return {
      baseFeeJod: roundJod(baseFee),
      notificationAndStampsJod: 5,
      totalEstimatedJod: roundJod(baseFee + 5),
      formulaNote: 'تقدير استرشادي لترسيم الحكم لغايات التنفيذ (يُعتمد الرسم النهائي من قلم المحكمة).',
    };
  }

  if (track === 'notary_notifications') {
    return {
      baseFeeJod: 10,
      notificationAndStampsJod: 5,
      totalEstimatedJod: 15,
      formulaNote: 'تقدير استرشادي لمعاملات كاتب العدل أو التبليغ؛ طلبات كف الطلب والاستدعاءات عادةً رسومها رمزية أو معفاة.',
    };
  }

  return {
    baseFeeJod: 0,
    notificationAndStampsJod: 2,
    totalEstimatedJod: 2,
    formulaNote: 'تقديم اللوائح على الدعاوى القائمة معفى من الرسم النسبي (باستثناء الادعاء المتقابل).',
  };
}

function roundJod(n: number): number {
  return Math.round(n * 1000) / 1000;
}
