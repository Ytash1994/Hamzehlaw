import { formatJod, todayIso } from '../lib/jordanCatalog';

export type ContractTemplateId =
  | 'fee_agreement'
  | 'lease_contract'
  | 'employment_contract'
  | 'sale_contract'
  | 'nda_agreement'
  | 'legal_warning';

export interface ContractTemplateMeta {
  id: ContractTemplateId;
  title: string;
  shortDesc: string;
  lawRef: string;
  firstPartyLabel: string;
  secondPartyLabel: string;
  amountLabel: string;
  durationLabel: string;
  extraFieldLabel: string;
  extraFieldPlaceholder: string;
}

export interface ContractDraftInput {
  templateId: ContractTemplateId;
  dateIso: string;
  city: string;
  officeName: string;
  lawyerName: string;
  barNumber: string;
  officePhone: string;
  officeAddress: string;
  firstPartyName: string;
  firstPartyId: string;
  firstPartyAddress: string;
  secondPartyName: string;
  secondPartyId: string;
  secondPartyAddress: string;
  subjectTitle: string;
  amountJod: number;
  durationText: string;
  extraField: string;
  customTerms: string;
  caseNumber?: string;
}

export const CONTRACT_TEMPLATES: ContractTemplateMeta[] = [
  {
    id: 'fee_agreement',
    title: 'اتفاقية أتعاب محاماة',
    shortDesc: 'تنظيم التوكيل القانوني، قيمة الأتعاب، جدول الدفعات، ومصاريف المحاكم.',
    lawRef: 'قانون نقابة المحامين النظاميين الأردنيين',
    firstPartyLabel: 'الفريق الأول (المحامي / المكتب)',
    secondPartyLabel: 'الفريق الثاني (الموكل)',
    amountLabel: 'إجمالي الأتعاب المتفق عليها (د.أ)',
    durationLabel: 'درجة التقاضي / نطاق التوكيل',
    extraFieldLabel: 'تفصيل الدفعات ومواعيدها',
    extraFieldPlaceholder: 'مثال: 50% عند التوقيع، 25% عند إيداع اللوائح، 25% عند صدور الحكم',
  },
  {
    id: 'lease_contract',
    title: 'عقد إيجار عقار / مكتب',
    shortDesc: 'عقد إيجار سكني أو تجاري متكامل يحدد البدلات والمدة والتسليم والصيانة.',
    lawRef: 'قانون المالكين والمستأجرين الأردني',
    firstPartyLabel: 'الفريق الأول (المؤجر)',
    secondPartyLabel: 'الفريق الثاني (المستأجر)',
    amountLabel: 'بدل الإيجار السنوي (د.أ)',
    durationLabel: 'مدة الإيجار',
    extraFieldLabel: 'وصف المأجور وعنوانه / رقم القطعة والحوض',
    extraFieldPlaceholder: 'مثال: شقة رقم 4، الطابق الثاني، قطعة 120، حوض الجندويل — عمّان',
  },
  {
    id: 'employment_contract',
    title: 'عقد عمل (محدد / غير محدد المدة)',
    shortDesc: 'تنظيم العلاقة العمالية والأجر وساعات العمل وفترة التجربة والإجازات.',
    lawRef: 'قانون العمل الأردني رقم 8 لسنة 1996 وتعديلاته',
    firstPartyLabel: 'الفريق الأول (صاحب العمل)',
    secondPartyLabel: 'الفريق الثاني (العامل)',
    amountLabel: 'الأجر الشهري الإجمالي (د.أ)',
    durationLabel: 'مدة العقد',
    extraFieldLabel: 'المسمى الوظيفي ومكان العمل',
    extraFieldPlaceholder: 'مثال: مستشار قانوني / محاسب — المقر الرئيسي في عمّان',
  },
  {
    id: 'sale_contract',
    title: 'عقد بيع مركبة / منقول',
    shortDesc: 'بيع نهائي يتضمن الثمن والعربون والإقرار بالمعاينة والالتزام بالتنازل.',
    lawRef: 'القانون المدني الأردني رقم 43 لسنة 1976',
    firstPartyLabel: 'الفريق الأول (البائع)',
    secondPartyLabel: 'الفريق الثاني (المشتري)',
    amountLabel: 'الثمن الإجمالي المتفق عليه (د.أ)',
    durationLabel: 'مهلة التسليم والتنازل الرسمي',
    extraFieldLabel: 'بيانات المبيع (الرقم، الموديل، المواصفات)',
    extraFieldPlaceholder: 'مثال: مركبة خصوصي موديل 2022، رقم اللوحة / الشاصي ...',
  },
  {
    id: 'nda_agreement',
    title: 'اتفاقية عدم إفشاء سرية (NDA)',
    shortDesc: 'حماية البيانات الحساسة والأسرار التجارية وملفات الشركات والموظفين.',
    lawRef: 'القانون المدني الأردني وقانون المنافسة غير المشروعة',
    firstPartyLabel: 'الطرف المُفصِح (صاحب المعلومات)',
    secondPartyLabel: 'الطرف المُتلقّي (الملتزم بالسرية)',
    amountLabel: 'التعويض الاتفاقي عند الإخلال (د.أ - اختياري)',
    durationLabel: 'مدة الالتزام بالسرية',
    extraFieldLabel: 'الغرض من الإفصاح / نطاق المعلومات السرية',
    extraFieldPlaceholder: 'مثال: تقييم شراكة تجارية أو تقديم خدمات استشارية قانونية ومالية',
  },
  {
    id: 'legal_warning',
    title: 'إنذار عدلي / إشعار قانوني رسمي',
    shortDesc: 'مطالبة رسمية بأداء مبلغ أو إخلاء مأجور أو تنفيذ التزام عقدي خلال مهلة محددة.',
    lawRef: 'قانون الكاتب العدل وأصول المحاكمات المدنية الأردني',
    firstPartyLabel: 'المنذِر (الموكل)',
    secondPartyLabel: 'المنذَر إليه (الخصم)',
    amountLabel: 'المبلغ المطالب به (د.أ - إن وجد)',
    durationLabel: 'المهلة الممنوحة للتنفيذ',
    extraFieldLabel: 'سند الإنذار / العقد أو الكمبيالة أو الشيك',
    extraFieldPlaceholder: 'مثال: عقد إيجار مؤرخ في ... / شيك رقم ... مسحوب على بنك ...',
  },
];

export function createEmptyContractDraft(
  templateId: ContractTemplateId = 'fee_agreement'
): ContractDraftInput {
  const defaultDurations: Record<ContractTemplateId, string> = {
    fee_agreement: 'درجة التقاضي الأولى وحتى صدور الحكم الفاصل',
    lease_contract: 'سنة ميلادية واحدة تبدأ من تاريخ التوقيع',
    employment_contract: 'سنة ميلادية واحدة قابلة للتجديد (فترة تجربة 3 أشهر)',
    sale_contract: 'سبعة (7) أيام عمل من تاريخ التوقيع',
    nda_agreement: 'ثلاث (3) سنوات من تاريخ انتهاء التعامل',
    legal_warning: 'خمسة عشر (15) يوماً من تاريخ التبليغ',
  };

  return {
    templateId,
    dateIso: todayIso(),
    city: 'عمّان',
    officeName: 'مكتب المحامي حمزه الشرعة',
    lawyerName: 'المحامي حمزه الشرعة',
    barNumber: '',
    officePhone: '',
    officeAddress: 'عمّان — المملكة الأردنية الهاشمية',
    firstPartyName: '',
    firstPartyId: '',
    firstPartyAddress: 'عمّان — المملكة الأردنية الهاشمية',
    secondPartyName: '',
    secondPartyId: '',
    secondPartyAddress: 'عمّان — المملكة الأردنية الهاشمية',
    subjectTitle: '',
    amountJod: 0,
    durationText: defaultDurations[templateId],
    extraField: '',
    customTerms: '',
    caseNumber: '',
  };
}

function partyBlock(label: string, name: string, id: string, address: string): string {
  const safeName = name.trim() || '........................';
  const idPart = id.trim() ? `، رقم وطني / منشأة: ${id.trim()}` : '';
  const addrPart = address.trim() ? `، عنوانه: ${address.trim()}` : '';
  return `${label}: ${safeName}${idPart}${addrPart}.`;
}

export function generateJordanianContractDraft(input: ContractDraftInput): string {
  const meta =
    CONTRACT_TEMPLATES.find((t) => t.id === input.templateId) ?? CONTRACT_TEMPLATES[0];
  const amountLine = input.amountJod > 0 ? formatJod(input.amountJod) : '................ دينار أردني';
  const extra = input.extraField.trim() || '........................................';
  const customBlock = input.customTerms.trim()
    ? `\nشروط خاصة إضافية:\n${input.customTerms.trim()}\n`
    : '';
  const caseRef = input.caseNumber?.trim() ? ` (القضية رقم: ${input.caseNumber.trim()})` : '';
  const footer = `\nحُرّرت هذه الوثيقة في ${input.city} بتاريخ ${input.dateIso} على نسختين أصليتين لكل فريق نسخة للعمل بموجبها.\n\nتوقيع الفريق الأول: ____________________        توقيع الفريق الثاني: ____________________`;

  if (input.templateId === 'legal_warning') {
    return [
      `إنذار عدلي بوساطة الكاتب العدل في ${input.city}`,
      `التاريخ: ${input.dateIso}`,
      ``,
      `المنذِر: ${input.firstPartyName.trim() || '........................'}${input.firstPartyId.trim() ? ` (رقم وطني/منشأة: ${input.firstPartyId.trim()})` : ''}`,
      `وكيله: ${input.lawyerName.trim() || '........................'}${input.barNumber.trim() ? ` — رقم العضوية: ${input.barNumber.trim()}` : ''}، ${input.officeAddress}`,
      `المنذَر إليه: ${input.secondPartyName.trim() || '........................'}${input.secondPartyId.trim() ? ` (رقم وطني/منشأة: ${input.secondPartyId.trim()})` : ''}، عنوان التبليغ: ${input.secondPartyAddress.trim() || '........................'}`,
      ``,
      `موضوع الإنذار: ${input.subjectTitle.trim() || 'إنذار رسمي بتنفيذ التزام قانوني ومالي'}${caseRef}`,
      ``,
      `الوقائع والتنبيه القانوني:`,
      `1. استناداً إلى ${extra}، يترتب على المنذَر إليه التزام قانوني واجب الأداء لمصلحة المنذِر.`,
      input.amountJod > 0
        ? `2. تبلغ قيمة المطالبة المالية المستحقة في ذمة المنذَر إليه مبلغاً وقدره (${amountLine}).`
        : `2. أخلّ المنذَر إليه بتنفيذ التزاماته التعاقدية/القانونية رغم المطالبات الودية المتكررة.`,
      `3. وعليه، فإن المنذِر ينذركم بضرورة الوفاء وتنفيذ الالتزام المطلوب كاملاً خلال مدة أقصاها (${input.durationText.trim() || '15 يوماً'}) من تاريخ تبليغكم هذا الإنذار.`,
      `4. في حال تخلّفكم عن التنفيذ ضمن المهلة أعلاه، سيضطر المنذِر آسفاً إلى اتخاذ كافة الإجراءات القانونية والقضائية بحقكم أمام المحكمة المختصة وتحميلكم الرسوم والمصاريف وأتعاب المحاماة والفائدة القانونية.`,
      customBlock ? customBlock.trim() : '',
      ``,
      `وقد أعذر من أنذر،`,
      `وكيل المنذِر: ${input.lawyerName.trim() || '........................'}`,
      `التوقيع: ____________________`,
    ]
      .filter((line) => line !== undefined)
      .join('\n');
  }

  const header = [
    meta.title,
    `المملكة الأردنية الهاشمية — ${input.city} — بتاريخ ${input.dateIso}`,
    `وفق ${meta.lawRef}`,
    ``,
    partyBlock(meta.firstPartyLabel, input.firstPartyName, input.firstPartyId, input.firstPartyAddress),
    partyBlock(meta.secondPartyLabel, input.secondPartyName, input.secondPartyId, input.secondPartyAddress),
    ``,
    `مقدمة:`,
    `تعتبر هذه المقدمة وأي ملاحق مرفقة جزءاً لا يتجزأ من هذه الاتفاقية وتُقرأ معها كوحدة واحدة، وبعد أن أقر الفريقان بأهليتهما القانونية للتعاقد اتفقا على ما يلي:`,
    ``,
  ];

  let body: string[] = [];

  switch (input.templateId) {
    case 'fee_agreement':
      body = [
        `البند الأول — موضوع التوكيل:`,
        `كلّف الفريق الثاني الفريق الأول بتمثيله القانوني في: ${input.subjectTitle.trim() || 'متابعة الدعوى/المعاملة القانونية'}${caseRef}، ضمن نطاق: ${input.durationText.trim() || 'درجة التقاضي المتفق عليها'}.`,
        `البند الثاني — الأتعاب وطريقة الدفع:`,
        `اتفق الفريقان على تحديد أتعاب المحاماة بمبلغ إجمالي قدره (${amountLine}) غير شاملة رسوم المحاكم والطوابع ومصاريف الخبراء والتبليغ، وتُدفع وفق التفصيل التالي: ${extra}.`,
        `البند الثالث — المصاريف والرسوم القضائية:`,
        `يلتزم الفريق الثاني بتسديد جميع رسوم المحاكم والكتّاب العدل والخبراء والإنذارات فور طلبها بموجب إيصالات رسمية.`,
        `البند الرابع — التزامات الفريقين:`,
        `يلتزم الفريق الأول ببذل العناية المهنية المعتادة دون ضمان نتيجة الحكم، ويلتزم الفريق الثاني بتزويد المكتب بكافة الوثائق والمعلومات الصحيحة وعدم توكيل محامٍ آخر دون إشعار خطي.`,
        `البند الخامس — الاختصاص القضائي:`,
        `في حال نشوء أي خلاف حول تفسير أو تنفيذ هذه الاتفاقية، تكون محاكم ${input.city} هي المختصة حصراً.`,
      ];
      break;

    case 'lease_contract':
      body = [
        `البند الأول — وصف المأجور:`,
        `أجّر الفريق الأول للفريق الثاني العقار / المكتب الموصوف بـ: ${extra}، لاستعماله لغاية: ${input.subjectTitle.trim() || 'الاستعمال المتفق عليه'}.`,
        `البند الثاني — مدة الإيجار:`,
        `مدة هذا العقد هي: ${input.durationText.trim() || 'سنة ميلادية واحدة'}، تبدأ من تاريخ ${input.dateIso}.`,
        `البند الثالث — بدل الإيجار وطريقة الدفع:`,
        `بدل الإيجار المتفق عليه هو (${amountLine}) يُدفع حسب الاتفاق الموثق بين الطرفين بموجب وصولات رسمية أو حوالات بنكية.`,
        `البند الرابع — التسليم والصيانة والخدمات:`,
        `أقر الفريق الثاني بمعاينة المأجور معاينة تامة نافية للجهالة واستلامه بحالة صالحة، ويلتزم بسداد فواتير الكهرباء والمياه والخدمات طيلة مدة الإشغال وإجراء الصيانة التشغيلية المعتادة.`,
        `البند الخامس — التأجير من الباطن والإخلاء:`,
        `لا يحق للمستأجر التأجير من الباطن أو التنازل عن العقد أو تغيير معالم المأجور إلا بموافقة خطية مسبقة من المؤجر، وتختص محاكم ${input.city} بأي نزاع ناشئ عن هذا العقد.`,
      ];
      break;

    case 'employment_contract':
      body = [
        `البند الأول — طبيعة العمل ومكانه:`,
        `وافق الفريق الثاني على العمل لدى الفريق الأول بوظيفة وموقع: ${extra} (${input.subjectTitle.trim() || 'وصف المهام الوظيفية المعتمدة'}).`,
        `البند الثاني — مدة العقد وفترة التجربة:`,
        `مدة هذا العقد هي: ${input.durationText.trim() || 'سنة ميلادية واحدة'}، وتُعد الأشهر الثلاثة الأولى فترة تجربة وفق أحكام قانون العمل الأردني.`,
        `البند الثالث — الأجر والحقوق:`,
        `يتقاضى الفريق الثاني أجراً شهرياً قدره (${amountLine}) يُدفع في نهاية كل شهر، وتُطبق عليه أحكام الضمان الاجتماعي والإجازات السنوية والمرضية وساعات العمل وفق قانون العمل الأردني.`,
        `البند الرابع — السرية وعدم المنافسة:`,
        `يلتزم الفريق الثاني بالمحافظة على أسرار العمل وبيانات العملاء وعدم إفشائها أثناء سريان العقد وبعد انتهائه.`,
        `البند الخامس — القانون واجب التطبيق:`,
        `يخضع هذا العقد في كل ما لم يرد به نص صريح إلى أحكام قانون العمل الأردني النافذ وتعديلاته، وتختص محاكم ${input.city} بنظر أي خلاف.`,
      ];
      break;

    case 'sale_contract':
      body = [
        `البند الأول — موضوع البيع:`,
        `باع وأسقط الفريق الأول للفريق الثاني المبيع الموصوف بـ: ${extra} (${input.subjectTitle.trim() || 'بيع نهائي'}).`,
        `البند الثاني — الثمن الإجمالي:`,
        `تم هذا البيع بثمن إجمالي متفق عليه قدره (${amountLine}) يُسدد وفق الاتفاق عند التوقيع/التنازل الرسمي.`,
        `البند الثالث — التسليم والفراغ:`,
        `يلتزم الفريقان بإتمام إجراءات التسليم والتنازل الرسمي لدى الجهات المختصة خلال: ${input.durationText.trim() || 'سبعة أيام عمل'}.`,
        `البند الرابع — المعاينة وخلو المبيع من القيود:`,
        `أقر الفريق الثاني بمعاينة المبيع معاينة تامة نافية للجهالة، كما أقر الفريق الأول بأن المبيع خالٍ من أي رهونات أو حجوزات أو مطالبات مالية سابقة لتاريخ التسليم.`,
        `البند الخامس — الاختصاص:`,
        `تختص محاكم ${input.city} بالفصل في أي نزاع ينشأ عن تفسير أو تنفيذ هذا العقد.`,
      ];
      break;

    case 'nda_agreement':
      body = [
        `البند الأول — تعريف المعلومات السرية والغرض:`,
        `تشمل المعلومات السرية كافة البيانات التقنية والمالية والقانونية والتجارية وملفات العملاء المُسلَّمة لغاية: ${extra} (${input.subjectTitle.trim() || 'حماية السرية'}).`,
        `البند الثاني — الالتزام بالسرية:`,
        `يتعهد الطرف المتلقي بعدم إفشاء أو نسخ أو استخدام أي معلومات سرية إلا بالقدر اللازم لتحقيق الغرض المتفق عليه، وحمايتها بدرجة عناية لا تقل عن عنايته بمعلوماته الخاصة.`,
        `البند الثالث — مدة الالتزام:`,
        `يسري التزام السرية طيلة فترة التعامل ولمدة: ${input.durationText.trim() || 'ثلاث سنوات بعد انتهائه'}.`,
        `البند الرابع — التعويض والإخلال:`,
        input.amountJod > 0
          ? `في حال ثبوت الإخلال بهذه الاتفاقية، يحق للطرف المفصح المطالبة بتعويض اتفاقي قدره (${amountLine}) مع حفظ حقه في المطالبة بالضرر الفعلي والتدابير المستعجلة.`
          : `في حال الإخلال بهذه الاتفاقية، يحق للطرف المفصح اتخاذ كافة الإجراءات القانونية والمطالبة بالتعويض عن كافة الأضرار المباشرة وغير المباشرة.`,
        `البند الخامس — الاختصاص:`,
        `تخضع هذه الاتفاقية للقوانين الأردنية النافذة وتختص محاكم ${input.city} بنظر أي نزاع.`,
      ];
      break;
  }

  return [...header, ...body, customBlock.trim(), footer].filter((l) => l !== undefined).join('\n');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function exportContractToWord(params: {
  officeName: string;
  officePhone?: string;
  officeAddress?: string;
  title: string;
  bodyText: string;
}): void {
  const safeOffice = escapeHtml(params.officeName || 'مكتب المحاماة');
  const safeTitle = escapeHtml(params.title);
  const safeContact = escapeHtml(
    [params.officeAddress, params.officePhone].filter(Boolean).join(' · ')
  );

  const bodyHtml = params.bodyText
    .split('\n')
    .map((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return '<p style="margin:4px 0;">&nbsp;</p>';
      if (index === 0) {
        return `<h1 style="text-align:center;font-size:16pt;font-weight:bold;color:#143354;margin:0 0 12px 0;">${escapeHtml(trimmed)}</h1>`;
      }
      if (
        trimmed.startsWith('البند ') ||
        trimmed.startsWith('مقدمة:') ||
        trimmed.startsWith('شروط خاصة') ||
        trimmed.startsWith('الوقائع والتنبيه')
      ) {
        return `<p style="font-weight:bold;font-size:13pt;margin:10px 0 4px 0;color:#143354;">${escapeHtml(trimmed)}</p>`;
      }
      return `<p style="margin:4px 0;line-height:1.9;">${escapeHtml(trimmed)}</p>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: A4; margin: 2.2cm; }
    body {
      font-family: 'Traditional Arabic', 'Simplified Arabic', 'Arial', sans-serif;
      font-size: 13.5pt;
      direction: rtl;
      text-align: right;
      color: #0f172a;
      line-height: 1.9;
    }
    .letterhead {
      border-bottom: 1.5pt solid #143354;
      padding-bottom: 8px;
      margin-bottom: 18px;
      font-size: 11pt;
      color: #334155;
    }
    .notice {
      margin-top: 22px;
      padding-top: 8px;
      border-top: 1px dashed #cbd5e1;
      font-size: 9.5pt;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="letterhead">
    <strong>${safeOffice}</strong>${safeContact ? ` — ${safeContact}` : ''}
  </div>
  ${bodyHtml}
  <div class="notice">
    مسودة قانونية استرشادية — يُرجى مراجعتها وتدقيقها من قِبل المحامي المختص قبل التوقيع أو التوجيه الرسمي.
  </div>
</body>
</html>`;

  const blob = new Blob(['\uFEFF', html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${params.title.replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '-').slice(0, 40)}-${todayIso()}.doc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function printContractDraft(params: {
  officeName: string;
  title: string;
  bodyText: string;
}): void {
  const safeOffice = escapeHtml(params.officeName || 'مكتب المحاماة');
  const safeTitle = escapeHtml(params.title);
  const bodyHtml = params.bodyText
    .split('\n')
    .map((line) => (line.trim() ? `<p style="margin:4px 0;line-height:1.9;">${escapeHtml(line)}</p>` : '<br/>'))
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: A4; margin: 20mm; }
    body { font-family: 'Traditional Arabic', 'Arial', sans-serif; direction: rtl; text-align: right; font-size: 13pt; color: #111827; }
    .head { border-bottom: 2px solid #143354; padding-bottom: 8px; margin-bottom: 16px; }
  </style>
</head>
<body>
  <div class="head"><strong>${safeOffice}</strong> — ${safeTitle}</div>
  ${bodyHtml}
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    iframe.remove();
  };
  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (win) {
      win.addEventListener('afterprint', cleanup, { once: true });
      win.focus();
      win.print();
    }
    setTimeout(cleanup, 60000);
  };
  iframe.srcdoc = html;
}
