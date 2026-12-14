import {
  calculateJordanDeadline,
  formatJod,
  todayIso,
} from '../lib/jordanCatalog';
import {
  APPEAL_TRACK_LABELS,
  EXECUTION_INSTRUMENT_LABELS,
  MOJ_SERVICE_TRACK_META,
  NOTARY_SERVICE_LABELS,
  PLEADING_KIND_LABELS,
  estimateMojCourtFee,
} from './mojCatalog';
import type {
  AppealTrackType,
  ExecutionInstrumentType,
  MojServiceTrack,
  MotionCategoryType,
  NotaryServiceKind,
  PleadingKind,
} from './types';

export interface Law2DraftInput {
  track: MojServiceTrack;
  courtName: string;
  courtGovernorate: string;
  caseNumber: string;
  caseYear: string;
  claimAmountJod: number;
  primaryPartyName: string;
  primaryPartyRole: string;
  primaryPartyId: string;
  primaryPartyAddress: string;
  opposingPartyName: string;
  opposingPartyId: string;
  opposingPartyAddress: string;
  lawyerName: string;
  barNumber: string;
  poaNumber: string;
  subjectTitle: string;
  factsText: string;
  requestsText: string;
  attachmentsList: string;
  // Track-specific
  executionInstrumentType: ExecutionInstrumentType;
  instrumentReference: string;
  tarseemCompleted: boolean;
  hasBankReturnSlip: boolean;
  pleadingKind: PleadingKind;
  appealTrack: AppealTrackType;
  judgmentDate: string;
  appealDays: 10 | 15 | 30;
  motionCategory: MotionCategoryType;
  notaryServiceKind: NotaryServiceKind;
  hasSettlementReceipt: boolean;
}

export interface PreflightAuditFinding {
  id: string;
  severity: 'blocker' | 'warning' | 'ok';
  title: string;
  detail: string;
}

export interface PreflightAuditReport {
  readyScore: number;
  blockerCount: number;
  warningCount: number;
  findings: PreflightAuditFinding[];
  estimatedFeesJod: number;
  feeFormulaNote: string;
  appealDeadlineIso?: string;
  appealDeadlineWeekday?: string;
}

export function createEmptyDraftInput(track: MojServiceTrack = 'civil_lawsuit'): Law2DraftInput {
  return {
    track,
    courtName:
      track === 'execution_case'
        ? 'دائرة تنفيذ عمان'
        : track === 'appeal_filing'
        ? 'محكمة استئناف عمان'
        : 'محكمة صلح حقوق عمان',
    courtGovernorate: 'عمّان',
    caseNumber: '',
    caseYear: String(new Date().getFullYear()),
    claimAmountJod: 0,
    primaryPartyName: '',
    primaryPartyRole: MOJ_SERVICE_TRACK_META[track].defaultPartyRole,
    primaryPartyId: '',
    primaryPartyAddress: 'عمّان — المملكة الأردنية الهاشمية',
    opposingPartyName: '',
    opposingPartyId: '',
    opposingPartyAddress: 'عمّان — المملكة الأردنية الهاشمية',
    lawyerName: 'المحامي حمزه الشرعة',
    barNumber: '',
    poaNumber: '',
    subjectTitle: '',
    factsText: '',
    requestsText: '',
    attachmentsList: '',
    executionInstrumentType: 'court_judgment',
    instrumentReference: '',
    tarseemCompleted: false,
    hasBankReturnSlip: false,
    pleadingKind: 'defense_statement',
    appealTrack: 'civil_appeal',
    judgmentDate: '',
    appealDays: 10,
    motionCategory: 'linked_to_case',
    notaryServiceKind: 'lift_warrant_kaf_talab',
    hasSettlementReceipt: false,
  };
}

/**
 * Runs deterministic procedural & MOJ-manual checks to catch clerk-rejection
 * causes BEFORE the lawyer uploads the filing to old-services.moj.gov.jo.
 */
export function runMojPreflightAudit(input: Law2DraftInput): PreflightAuditReport {
  const findings: PreflightAuditFinding[] = [];
  const feeEst = estimateMojCourtFee(input.track, input.claimAmountJod, input.appealTrack);

  // 1. Parties & Representation
  if (!input.primaryPartyName.trim()) {
    findings.push({
      id: 'missing-primary-party',
      severity: 'blocker',
      title: 'اسم الموكل / مقدم الطلب مفقود',
      detail: 'يرفض قلم المحكمة أي طلب لا يتضمن الاسم الرباعي للمدّعي أو الاسم التجاري الكامل للشركة.',
    });
  } else {
    findings.push({
      id: 'ok-primary-party',
      severity: 'ok',
      title: 'بيانات الطرف الأول مكتملة',
      detail: `${input.primaryPartyRole}: ${input.primaryPartyName}`,
    });
  }

  if (!input.opposingPartyName.trim() && input.track !== 'notary_notifications') {
    findings.push({
      id: 'missing-opponent',
      severity: 'blocker',
      title: 'اسم الخصم / الطرف المقابل مفقود',
      detail: 'يجب إدخال اسم الخصم وعنوان التبليغ المختار ليتمكن قلم المحكمة من إصدار مذكرة التبليغ.',
    });
  }

  if (!input.poaNumber.trim()) {
    findings.push({
      id: 'missing-poa',
      severity: 'warning',
      title: 'رقم الوكالة القضائية غير مُدخل',
      detail: 'تشترط بوابة خدمات المحامين إرفاق وكالة قضائية سارية ومطابقة لأسماء الأطراف لتجنب ردّ الطلب شكلاً.',
    });
  } else {
    findings.push({
      id: 'ok-poa',
      severity: 'ok',
      title: 'رقم الوكالة القضائية مُدرج',
      detail: `وكالة رقم: ${input.poaNumber}`,
    });
  }

  // National ID validation (Jordanian individuals = 10 digits, Companies = 9 digits)
  const cleanId = input.primaryPartyId.replace(/\D/g, '');
  if (input.primaryPartyId.trim() && cleanId.length !== 9 && cleanId.length !== 10) {
    findings.push({
      id: 'invalid-national-id',
      severity: 'warning',
      title: 'تحقق من طول الرقم الوطني / رقم المنشأة',
      detail: 'الرقم الوطني للأفراد في الأردن يتكون من 10 خانات، ورقم المنشأة للشركات يتكون من 9 خانات.',
    });
  }

  // 2. Civil lawsuit value jurisdiction check (Solh <= 10,000 JOD vs Bidaya > 10,000 JOD)
  if (input.track === 'civil_lawsuit') {
    const isSolh = input.courtName.includes('صلح');
    const isBidaya = input.courtName.includes('بداية');
    if (isSolh && input.claimAmountJod > 10000) {
      findings.push({
        id: 'jurisdiction-solh-exceeded',
        severity: 'blocker',
        title: 'تعارض اختصاص قيمي: قيمة الدعوى تتجاوز 10,000 دينار أمام محكمة صلح',
        detail:
          'وفق قانون محاكم الصلح الأردني، تختص محكمة الصلح بالدعاوى حتى 10,000 دينار (ما لم تكن ضمن الاستثناءات الخاصة كالإيجارات أو العمالية). يُنصح بالتحويل إلى محكمة البداية.',
      });
    } else if (isBidaya && input.claimAmountJod > 0 && input.claimAmountJod <= 10000) {
      findings.push({
        id: 'jurisdiction-bidaya-low',
        severity: 'warning',
        title: 'تنبيه اختصاص قيمي: قيمة الدعوى 10,000 دينار أو أقل أمام محكمة بداية',
        detail:
          'تحقق من أن نوع الدعوى يقع ضمن اختصاص محكمة البداية النوعي؛ وإلا فمحكمة الصلح هي المختصة قيمةً.',
      });
    } else if (input.claimAmountJod > 0) {
      findings.push({
        id: 'ok-jurisdiction',
        severity: 'ok',
        title: 'الاختصاص القيمي متوافق مع المحكمة المختارة',
        detail: `المحكمة: ${input.courtName} — القيمة: ${formatJod(input.claimAmountJod)}`,
      });
    }
  }

  // 3. Execution checks
  if (input.track === 'execution_case') {
    if (input.executionInstrumentType === 'court_judgment' && !input.tarseemCompleted) {
      findings.push({
        id: 'missing-tarseem',
        severity: 'blocker',
        title: 'لم يتم تأكيد «ترسيم الحكم» قبل فتح ملف التنفيذ',
        detail:
          'حسب دليل تسجيل قضايا التنفيذ ودليل ترسيم الأحكام في وزارة العدل، يجب إتمام خدمة «ترسيم الحكم» ودفع رسمه قبل قبول تسجيل قضية التنفيذ.',
      });
    }
    if (input.executionInstrumentType === 'cheque' && !input.hasBankReturnSlip) {
      findings.push({
        id: 'missing-cheque-return',
        severity: 'blocker',
        title: 'ورقة الإرجاع البنكي للشيك غير مؤكّدة',
        detail: 'يُشترط إرفاق صورة الشيك مع ورقة الإرجاع البنكي الصادرة عن البنك المسحوب عليه بصيغة PDF.',
      });
    }
    if (!input.instrumentReference.trim()) {
      findings.push({
        id: 'missing-instrument-ref',
        severity: 'warning',
        title: 'مرجع السند التنفيذي غير محدد',
        detail: 'أدخل رقم الحكم/الشيك/الكمبيالة وتاريخ الاستحقاق لتفادي إعادة الطلب من موظف التنفيذ.',
      });
    }
  }

  // 4. Case number required for pleadings, appeals, tarseem, linked motions
  const needsExistingCaseNumber =
    input.track === 'pleading_submission' ||
    input.track === 'appeal_filing' ||
    input.track === 'judgment_tarseem' ||
    (input.track === 'civil_motion' && input.motionCategory === 'linked_to_case');

  if (needsExistingCaseNumber && (!input.caseNumber.trim() || !input.caseYear.trim())) {
    findings.push({
      id: 'missing-case-number',
      severity: 'blocker',
      title: 'رقم الدعوى والسنة إلزاميان لهذا المسار',
      detail: 'لا يمكن ربط اللائحة أو الاستئناف أو الترسيم أو الطلب المرتبط بدون رقم الدعوى والسنة بدقة.',
    });
  } else if (needsExistingCaseNumber) {
    findings.push({
      id: 'ok-case-number',
      severity: 'ok',
      title: 'رقم الدعوى والسنة محددان للربط الإلكتروني',
      detail: `دعوى رقم ${input.caseNumber}/${input.caseYear}`,
    });
  }

  // 5. Appeal statutory deadline verification
  let appealDeadlineIso: string | undefined;
  let appealDeadlineWeekday: string | undefined;
  if (input.track === 'appeal_filing') {
    if (!input.judgmentDate) {
      findings.push({
        id: 'missing-judgment-date',
        severity: 'warning',
        title: 'تاريخ التفهيم أو التبليغ غير محدد',
        detail: 'أدخل تاريخ التفهيم أو التبليغ للتحقق الفوري من عدم فوات الميعاد الحتمي للاستئناف.',
      });
    } else {
      const calc = calculateJordanDeadline(input.judgmentDate, input.appealDays);
      if (calc) {
        appealDeadlineIso = calc.dueDateIso;
        appealDeadlineWeekday = calc.weekdayAr;
        const today = todayIso();
        const diffDays = Math.round(
          (Date.parse(calc.dueDateIso) - Date.parse(today)) / (1000 * 60 * 60 * 24)
        );
        if (diffDays < 0) {
          findings.push({
            id: 'appeal-expired',
            severity: 'blocker',
            title: `تحذير حرج: انتهت مدة الاستئناف القانونية منذ ${Math.abs(diffDays)} يوم`,
            detail: `آخر موعد محسوب كان ${calc.dueDateIso} (${calc.weekdayAr}). تحقق فوراً من وجود عطل رسمية مدّدت المهلة أو تاريخ تبليغ لاحق.`,
          });
        } else if (diffDays <= 3) {
          findings.push({
            id: 'appeal-urgent',
            severity: 'warning',
            title: `مهلة الاستئناف حرجة: متبقي ${diffDays} يوم فقط`,
            detail: `ينتهي الميعاد بتاريخ ${calc.dueDateIso} (${calc.weekdayAr}). يُنصح بالرفع وسداد الرسم اليوم.`,
          });
        } else {
          findings.push({
            id: 'appeal-valid',
            severity: 'ok',
            title: `الاستئناف ضمن المدة القانونية (متبقي ${diffDays} يوم)`,
            detail: `آخر موعد: ${calc.dueDateIso} (${calc.weekdayAr}).`,
          });
        }
      }
    }
  }

  // 6. Kaf Talab settlement receipt check
  if (
    input.track === 'notary_notifications' &&
    input.notaryServiceKind === 'lift_warrant_kaf_talab' &&
    !input.hasSettlementReceipt
  ) {
    findings.push({
      id: 'missing-kaf-talab-receipt',
      severity: 'blocker',
      title: 'مستند السداد أو المصالحة غير مؤكد لطلب «كف الطلب»',
      detail: 'يشترط قاضي التنفيذ إرفاق وصل التسديد أو كتاب المصالحة الصادر عن الدائن قبل إصدار كتاب كف الطلب.',
    });
  }

  // 7. Facts & Requests completeness
  if (!input.factsText.trim() && input.track !== 'judgment_tarseem') {
    findings.push({
      id: 'empty-facts',
      severity: 'warning',
      title: 'بند الوقائع والأسباب فارغ',
      detail: 'أضف ملخص الوقائع لتظهر داخل مسودة اللائحة الجاهزة للتحميل والرفع.',
    });
  }

  const blockerCount = findings.filter((f) => f.severity === 'blocker').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const readyScore = Math.max(0, 100 - blockerCount * 30 - warningCount * 10);

  return {
    readyScore,
    blockerCount,
    warningCount,
    findings,
    estimatedFeesJod: feeEst.totalEstimatedJod,
    feeFormulaNote: feeEst.formulaNote,
    appealDeadlineIso,
    appealDeadlineWeekday,
  };
}

/**
 * Generates an authentic, ready-to-file Jordanian legal pleading/motion
 * tailored to the chosen Ministry of Justice service track.
 */
export function generateOfficialJordanianDraft(input: Law2DraftInput): string {
  const today = todayIso();
  const courtHeader = input.courtName.trim() || 'المحكمة المختصة';
  const party1 = input.primaryPartyName.trim() || '[اسم الموكل الرباعي / اسم الشركة]';
  const party1Id = input.primaryPartyId.trim() ? ` (الرقم الوطني/المنشأة: ${input.primaryPartyId.trim()})` : '';
  const party2 = input.opposingPartyName.trim() || '[اسم الخصم الرباعي / اسم الشركة]';
  const party2Id = input.opposingPartyId.trim() ? ` (الرقم الوطني/المنشأة: ${input.opposingPartyId.trim()})` : '';
  const lawyer = input.lawyerName.trim() || 'المحامي حمزه الشرعة';
  const poaLine = input.poaNumber.trim()
    ? `بموجب الوكالة القضائية رقم (${input.poaNumber.trim()})`
    : 'بموجب الوكالة القضائية المرفقة';
  const caseRefLine = input.caseNumber.trim()
    ? `في الدعوى رقم (${input.caseNumber.trim()}/${input.caseYear.trim() || new Date().getFullYear()})`
    : '';
  const amountLine =
    input.claimAmountJod > 0 ? `${formatJod(input.claimAmountJod)}` : '[تُحدد القيمة بالدينار الأردني]';
  const facts =
    input.factsText.trim() ||
    '1. [تُذكر الوقائع الجوهرية للنزاع بتسلسل زمني واضح].\n2. [تُذكر المطالبة أو الإخلال العقدي أو السند المثبت للحق].\n3. [يُذكر امتناع الخصم عن الوفاء رغم المطالبة المتكررة].';
  const attachments =
    input.attachmentsList.trim() ||
    '- سند الوكالة القضائية المصدّق.\n- صورة إثبات الشخصية / السجل التجاري.\n- حافظة المستندات والبينات الخطية المؤيدة للطلب.';

  if (input.track === 'civil_lawsuit') {
    const reqs =
      input.requestsText.trim() ||
      `1. تبليغ المدّعى عليه نسخة من لائحة الدعوى ومرفقاتها ودعوته للمحاكمة.\n2. غب المحاكمة والثبوت، الحكم بإلزام المدّعى عليه بدفع مبلغ (${amountLine}) للمدّعي.\n3. تضمين المدّعى عليه الرسوم والمصاريف ومقابل أتعاب المحاماة والفائدة القانونية من تاريخ المطالبة وحتى السداد التام.`;

    return `لدى ${courtHeader} الموقرة

لائحة دعوى حقوقية

المدّعي: ${party1}${party1Id}
عنوانه: ${input.primaryPartyAddress}
وكيله: ${lawyer} ${poaLine}

المدّعى عليه: ${party2}${party2Id}
عنوانه للتبليغ: ${input.opposingPartyAddress}

موضوع الدعوى: ${input.subjectTitle.trim() || 'مطالبة مالية'}
قيمة الدعوى لغايات الرسوم: ${amountLine}

أولاً: الوقائع:
${facts}

ثانياً: الأسانيد القانونية والبينات:
يستند المدّعي إلى أحكام القانون المدني الأردني وقانون أصول المحاكمات المدنية وقانون البينات، ويحتفظ بحقه في تقديم كافة البينات الخطية والشخصية المؤيدة لدعواه وفق حافظة المستندات المرفقة.

ثالثاً: الطلبات:
يلتمس المدّعي من عدالتكم الموقرة:
${reqs}

رابعاً: قائمة المرفقات والبينات للرفع عبر بوابة وزارة العدل:
${attachments}

وتفضلوا بقبول فائق الاحترام،،،
وكيل المدّعي: ${lawyer}
التاريخ: ${today}`;
  }

  if (input.track === 'execution_case') {
    const instLabel = EXECUTION_INSTRUMENT_LABELS[input.executionInstrumentType];
    const instRef = input.instrumentReference.trim() || '[رقم السند/الحكم وتاريخه]';
    const reqs =
      input.requestsText.trim() ||
      `1. قيد هذه القضية التنفيذية وتوجيه الإخطار التنفيذي للمحكوم عليه / المدين حسب الأصول.\n2. في حال عدم السداد خلال المهلة القانونية (7 أيام)، إيقاع الحجز التنفيذي على أموال المدين المنقولة وغير المنقولة وحساباته البنكية بمقدار المبلغ المطالب به والرسوم والمصاريف وأتعاب المحاماة.`;

    return `لدى ${courtHeader} الموقرة

طلب تسجيل قضية تنفيذية

المحكوم له / الدائن: ${party1}${party1Id}
وكيله: ${lawyer} ${poaLine}

المحكوم عليه / المدين: ${party2}${party2Id}
عنوانه للتبليغ: ${input.opposingPartyAddress}

السند التنفيذي: ${instLabel} — المرجع: ${instRef}
المبلغ المطلوب تنفيذه: ${amountLine}

أولاً: بيان السند التنفيذي والوقائع:
${facts}

ثانياً: الطلبات التنفيذية:
${reqs}

ثالثاً: المرفقات المجهزة للرفع الإلكتروني:
${attachments}

وتفضلوا بقبول فائق الاحترام،،،
وكيل الدائن / طالب التنفيذ: ${lawyer}
التاريخ: ${today}`;
  }

  if (input.track === 'pleading_submission') {
    const kindLabel = PLEADING_KIND_LABELS[input.pleadingKind];
    const reqs =
      input.requestsText.trim() ||
      'قبول هذه اللائحة شكلاً وموضوعاً، وتسطير القرار الموافق للأصول والقانون، وتضمين الخصم الرسوم والمصاريف وأتعاب المحاماة.';

    return `لدى ${courtHeader} الموقرة

${kindLabel}
${caseRefLine}

مقدّم اللائحة (${input.primaryPartyRole}): ${party1}
وكيله: ${lawyer} ${poaLine}

بمواجهة: ${party2}

أولاً: الردود والوقائع والدفوع:
${facts}

ثانياً: الطلبات:
${reqs}

ثالثاً: المرفقات المودعة إلكترونياً:
${attachments}

واقبلوا فائق الاحترام،،،
الوكيل: ${lawyer}
التاريخ: ${today}`;
  }

  if (input.track === 'appeal_filing') {
    const appealLabel = APPEAL_TRACK_LABELS[input.appealTrack];
    const reqs =
      input.requestsText.trim() ||
      '1. قبول الاستئناف شكلاً لتقديمه ضمن الميعاد القانوني.\n2. وفي الموضوع: فسخ الحكم المستأنف وإصدار القرار العادل المتفق وأحكام القانون، وتضمين المستأنف ضده الرسوم والمصاريف وأتعاب المحاماة عن مرحلتي التقاضي.';

    return `لدى ${courtHeader} الموقرة

لائحة ${appealLabel}
بخصوص الحكم الصادر ${caseRefLine}${input.judgmentDate ? ` والمؤرخ / المبلّغ بتاريخ ${input.judgmentDate}` : ''}

المستأنف: ${party1}${party1Id}
وكيله: ${lawyer} ${poaLine}

المستأنف ضده: ${party2}${party2Id}
عنوانه للتبليغ: ${input.opposingPartyAddress}

موضوع الاستئناف: ${input.subjectTitle.trim() || 'الطعن استئنافاً في الحكم الصادر عن محكمة الدرجة الأولى'}

أولاً: في الشكل:
قُدّم هذا الاستئناف ضمن المدة القانونية المقررة من تاريخ التفهيم/التبليغ، لذا فهو مستوفٍ لشرائطه الشكلية ومقبول شكلاً.

ثانياً: أسباب الاستئناف والوقائع:
${facts}

ثالثاً: الطلبات:
${reqs}

رابعاً: المرفقات:
${attachments}

وتفضلوا بقبول فائق الاحترام،،،
وكيل المستأنف: ${lawyer}
التاريخ: ${today}`;
  }

  if (input.track === 'civil_motion') {
    const catLabel =
      input.motionCategory === 'linked_to_case'
        ? `طلب حقوقي مرتبط ${caseRefLine}`
        : 'طلب حقوقي مستقل مستعجل';
    const reqs =
      input.requestsText.trim() ||
      'تسطير القرار المستعجل بإجابة الطلب وفق أحكام قانون أصول المحاكمات المدنية (مع استعداد المستدعي لتقديم الكفالة القانونية عند الاقتضاء).';

    return `لدى سعادة قاضي الأمور المستعجلة / ${courtHeader} الموقر

${catLabel}
الموضوع: ${input.subjectTitle.trim() || 'طلب حجز تحفظي / إجراء مستعجل'}

المستدعي: ${party1}${party1Id}
وكيله: ${lawyer} ${poaLine}

المستدعى ضده: ${party2}${party2Id}

أولاً: الوقائع ومبررات الاستعجال:
${facts}

ثانياً: الطلب:
${reqs}

ثالثاً: المستندات المؤيدة للطلب:
${attachments}

وتفضلوا بقبول فائق الاحترام،،،
وكيل المستدعي: ${lawyer}
التاريخ: ${today}`;
  }

  if (input.track === 'judgment_tarseem') {
    return `لدى رئيس قلم ${courtHeader} المحترم

طلب ترسيم حكم قضائي لغايات التنفيذ

المحكوم له: ${party1}${party1Id}
وكيله: ${lawyer} ${poaLine}
المحكوم عليه: ${party2}${party2Id}

بيانات الحكم المطلوب ترسيمه:
- المحكمة: ${courtHeader} (${input.courtGovernorate})
- رقم الدعوى والسنة: ${input.caseNumber || '[رقم الدعوى]'}/${input.caseYear || '[السنة]'}
- قيمة المبلغ المحكوم به: ${amountLine}

الطلب:
حيث إن الحكم الصادر في الدعوى المشار إليها أعلاه قد اكتسب الدرجة القطعية وأصبح قابلاً للتنفيذ الجبري، أرجو التفضل بالتحقق من بيانات الدعوى وأطرافها وترسيم الحكم وفق الأصول لغايات تسجيل قضية تنفيذية لدى دائرة التنفيذ المختصة.

${input.factsText.trim() ? `ملاحظات إضافية:\n${input.factsText.trim()}\n\n` : ''}وتفضلوا بقبول فائق الاحترام،،،
وكيل المحكوم له: ${lawyer}
التاريخ: ${today}`;
  }

  // notary_notifications (kaf talab / notary warning / procedural petition)
  const notaryLabel = NOTARY_SERVICE_LABELS[input.notaryServiceKind];
  const defaultNotaryBody =
    input.notaryServiceKind === 'lift_warrant_kaf_talab'
      ? `حيث تم تسديد كامل المبلغ / إجراء المصالحة القانونية في الملف ${caseRefLine} وفق الوصل / كتاب المصالحة المرفق، أرجو من سعادتكم التفضل بإصدار قرار «كف الطلب» وإلغاء جميع القيود وأوامر الحبس ومنع السفر المعممة بحق المستدعي وإشعار الجهات المختصة أصولاً.`
      : facts;

  return `لدى ${courtHeader} الموقرة

${notaryLabel}
${caseRefLine}

مقدّم الطلب: ${party1}${party1Id}
وكيله: ${lawyer} ${poaLine}
${input.opposingPartyName.trim() ? `الطرف الآخر: ${party2}` : ''}

التفاصيل والطلب:
${input.factsText.trim() || defaultNotaryBody}

${input.requestsText.trim() ? `الطلبات:\n${input.requestsText.trim()}\n\n` : ''}المرفقات:
${attachments}

وتفضلوا بقبول فائق الاحترام،،،
الوكيل: ${lawyer}
التاريخ: ${today}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Exports the generated Jordanian legal filing to a crisp RTL Microsoft Word (.doc)
 * formatted for signature, PDF conversion, and direct upload to old-services.moj.gov.jo.
 */
export function exportMojFilingToWord(params: {
  title: string;
  officeName: string;
  draftText: string;
  aiAssisted?: boolean;
}): void {
  const safeOffice = escapeHtml(params.officeName || 'مكتب المحامي حمزه الشرعة');
  const safeTitle = escapeHtml(params.title || 'لائحة قانونية');
  const lines = params.draftText.split('\n');
  const bodyHtml = lines
    .map((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return '<p style="margin:4px 0;">&nbsp;</p>';
      if (index === 0) {
        return `<h1 style="text-align:center;font-size:16pt;font-weight:bold;color:#0f172a;margin:0 0 14px 0;">${escapeHtml(trimmed)}</h1>`;
      }
      if (
        trimmed.startsWith('أولاً:') ||
        trimmed.startsWith('ثانياً:') ||
        trimmed.startsWith('ثالثاً:') ||
        trimmed.startsWith('رابعاً:') ||
        trimmed.startsWith('لائحة ') ||
        trimmed.startsWith('طلب ')
      ) {
        return `<p style="font-weight:bold;font-size:13.5pt;margin:12px 0 6px 0;color:#143354;">${escapeHtml(trimmed)}</p>`;
      }
      return `<p style="margin:4px 0;line-height:1.9;">${escapeHtml(trimmed)}</p>`;
    })
    .join('\n');

  const aiNotice = params.aiAssisted
    ? `<div style="background:#fffbeb;border:1px solid #d97706;padding:8px 12px;font-size:10.5pt;color:#92400e;margin-bottom:16px;">
         تنبيه مهني: تم الاستعانة بالذكاء الاصطناعي في تحسين صياغة هذه المسودة — يُرجى مراجعة الأرقام والنصوص واعتمادها من المحامي قبل الرفع على بوابة وزارة العدل.
       </div>`
    : '';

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
      font-size: 14pt;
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
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="letterhead">
    <strong>${safeOffice}</strong> — المملكة الأردنية الهاشمية
  </div>
  ${aiNotice}
  ${bodyHtml}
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
