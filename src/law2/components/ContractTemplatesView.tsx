import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  FileSignature,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { JORDAN_CITIES } from '../../lib/jordanCatalog';
import { inputClass, labelClass } from '../../components/UiPrimitives';
import type { OfficeDataBundle, UserProfile } from '../../types/legal';
import {
  CONTRACT_TEMPLATES,
  createEmptyContractDraft,
  exportContractToWord,
  generateJordanianContractDraft,
  printContractDraft,
  type ContractDraftInput,
  type ContractTemplateId,
} from '../contractTemplates';

interface ContractTemplatesViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
}

const CONTRACT_DRAFT_STORAGE_KEY = 'hamzehlaw_moj_contract_draft_v1';

function loadSavedContractDraft(): {
  input: ContractDraftInput;
  draftText: string;
  manualEdited: boolean;
} | null {
  try {
    const raw = window.localStorage.getItem(CONTRACT_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      input?: ContractDraftInput;
      draftText?: string;
      manualEdited?: boolean;
    };
    if (parsed && parsed.input && typeof parsed.draftText === 'string') {
      return {
        input: { ...createEmptyContractDraft(parsed.input.templateId || 'fee_agreement'), ...parsed.input },
        draftText: parsed.draftText,
        manualEdited: Boolean(parsed.manualEdited),
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export const ContractTemplatesView: React.FC<ContractTemplatesViewProps> = ({ user, data }) => {
  const initialSaved = useMemo(() => loadSavedContractDraft(), []);
  const [input, setInput] = useState<ContractDraftInput>(() => {
    if (initialSaved) return initialSaved.input;
    const base = createEmptyContractDraft('fee_agreement');
    const officeName = data.settings?.officeName || base.officeName;
    const city = data.settings?.city || base.city;
    return {
      ...base,
      officeName,
      city,
      lawyerName: user.fullName || base.lawyerName,
      barNumber: data.settings?.barAssociationNumber || '',
      officePhone: data.settings?.phone || '',
      officeAddress: data.settings?.address || base.officeAddress,
      firstPartyName: officeName,
      firstPartyAddress: data.settings?.address || base.officeAddress,
    };
  });

  const [draftText, setDraftText] = useState<string>(
    () => initialSaved?.draftText ?? generateJordanianContractDraft(createEmptyContractDraft('fee_agreement'))
  );
  const [manualEdited, setManualEdited] = useState<boolean>(() => initialSaved?.manualEdited ?? false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        CONTRACT_DRAFT_STORAGE_KEY,
        JSON.stringify({ input, draftText, manualEdited })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [input, draftText, manualEdited]);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [selectedCaseId, setSelectedCaseId] = useState('');
  const [copied, setCopied] = useState(false);

  const activeClients = useMemo(() => data.clients.filter((c) => !c.isDeleted), [data.clients]);
  const activeCases = useMemo(() => data.cases.filter((c) => !c.isDeleted), [data.cases]);

  const currentMeta = useMemo(
    () => CONTRACT_TEMPLATES.find((t) => t.id === input.templateId) ?? CONTRACT_TEMPLATES[0],
    [input.templateId]
  );

  useEffect(() => {
    if (!manualEdited) {
      setDraftText(generateJordanianContractDraft(input));
    }
  }, [input, manualEdited]);

  const handleSelectTemplate = (templateId: ContractTemplateId) => {
    const defaults = createEmptyContractDraft(templateId);
    setInput((prev) => ({
      ...prev,
      templateId,
      durationText: defaults.durationText,
      firstPartyName:
        templateId === 'fee_agreement'
          ? data.settings?.officeName || prev.officeName
          : prev.firstPartyName === (data.settings?.officeName || prev.officeName)
          ? ''
          : prev.firstPartyName,
    }));
    setManualEdited(false);
  };

  const handleImportClient = (clientId: string) => {
    setSelectedClientId(clientId);
    const client = activeClients.find((c) => c.id === clientId);
    if (!client) return;
    const addr = [client.address, client.city].filter(Boolean).join(' — ');
    setInput((prev) => {
      if (prev.templateId === 'fee_agreement') {
        return {
          ...prev,
          secondPartyName: client.fullName,
          secondPartyId: client.nationalOrCommercialId || '',
          secondPartyAddress: addr,
        };
      }
      return {
        ...prev,
        firstPartyName: client.fullName,
        firstPartyId: client.nationalOrCommercialId || '',
        firstPartyAddress: addr,
      };
    });
    setManualEdited(false);
  };

  const handleImportCase = (caseId: string) => {
    setSelectedCaseId(caseId);
    const found = activeCases.find((c) => c.id === caseId);
    if (!found) return;
    const client = activeClients.find((c) => c.id === found.clientId);
    const opponent = found.opponentIds?.[0]
      ? data.opponents.find((op) => op.id === found.opponentIds?.[0])
      : undefined;
    const clientAddr = [client?.address, client?.city].filter(Boolean).join(' — ');
    const opponentAddr = opponent?.address || '';

    setInput((prev) => {
      const fresh = createEmptyContractDraft(prev.templateId);
      const officeName = data.settings?.officeName || fresh.officeName;
      const officeAddress = data.settings?.address || fresh.officeAddress;
      const isFeeAgreement = prev.templateId === 'fee_agreement';
      return {
        ...fresh,
        officeName,
        city: data.settings?.city || fresh.city,
        lawyerName: user.fullName || fresh.lawyerName,
        barNumber: data.settings?.barAssociationNumber || '',
        officePhone: data.settings?.phone || '',
        officeAddress,
        caseNumber: found.caseNumber,
        subjectTitle: found.title || '',
        amountJod: found.claimAmountJod ?? fresh.amountJod,
        firstPartyName: isFeeAgreement
          ? officeName
          : client?.fullName || found.clientNameSnapshot || '',
        firstPartyId: isFeeAgreement
          ? ''
          : client?.nationalOrCommercialId || '',
        firstPartyAddress: isFeeAgreement ? officeAddress : clientAddr,
        secondPartyName: isFeeAgreement
          ? client?.fullName || found.clientNameSnapshot || ''
          : opponent?.fullName || found.opponentNamesSnapshot?.[0] || '',
        secondPartyId: isFeeAgreement
          ? client?.nationalOrCommercialId || ''
          : opponent?.nationalOrCommercialId || '',
        secondPartyAddress: isFeeAgreement ? clientAddr : opponentAddr,
      };
    });
    setManualEdited(false);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draftText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleExportWord = () => {
    exportContractToWord({
      officeName: input.officeName,
      officePhone: input.officePhone,
      officeAddress: input.officeAddress,
      title: currentMeta.title,
      bodyText: draftText,
    });
  };

  const handlePrint = () => {
    printContractDraft({
      officeName: input.officeName,
      title: currentMeta.title,
      bodyText: draftText,
    });
  };

  return (
    <div className="space-y-5">
      {/* Privacy & Legal Notice Banner */}
      <div className="clay-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[#2C2422] dark:text-[#F5EDE4]">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            يتم توليد العقود وتصديرها <strong>محلياً داخل متصفحك</strong> دون إرسال بيانات الموكلين لأي خادم خارجي.
          </span>
        </div>
        <span className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
          6 قوالب أردنية جاهزة للمراجعة والتعديل
        </span>
      </div>

      {/* Template Picker */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {CONTRACT_TEMPLATES.map((tpl) => {
          const active = tpl.id === input.templateId;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => handleSelectTemplate(tpl.id)}
              className={`text-right p-4 rounded-2xl border transition-all cursor-pointer ${
                active
                  ? 'clay-card border-[#9E4735] dark:border-[#D2A35A] ring-1 ring-[#9E4735]/30 dark:ring-[#D2A35A]/30'
                  : 'clay-recessed border-transparent hover:border-[#8E5C4A]/25'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <FileSignature
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-[#9E4735] dark:text-[#D2A35A]' : 'text-[#6E5F5A] dark:text-[#B6A69E]'
                  }`}
                />
                <span className="text-xs font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                  {tpl.title}
                </span>
              </div>
              <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E] leading-relaxed">
                {tpl.shortDesc}
              </p>
              <div className="mt-2 text-[10px] font-semibold text-[#9E4735] dark:text-[#E2B976]">
                {tpl.lawRef}
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Editor + Preview Split */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        {/* Form */}
        <div className="clay-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <h2 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              بيانات {currentMeta.title}
            </h2>
            {manualEdited && (
              <button
                type="button"
                onClick={() => setManualEdited(false)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9E4735] dark:text-[#E2B976] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                إعادة توليد النص
              </button>
            )}
          </div>

          {/* Quick Office Auto-Fill */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-[#EFE4D8]/60 dark:bg-[#1A161C]/70 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <div>
              <label className={labelClass}>استيراد موكل من المكتب</label>
              <select
                value={selectedClientId}
                onChange={(e) => handleImportClient(e.target.value)}
                className={`${inputClass} text-xs`}
              >
                <option value="">— اختر موكلاً —</option>
                {activeClients.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>أو استيراد بيانات قضية</label>
              <select
                value={selectedCaseId}
                onChange={(e) => handleImportCase(e.target.value)}
                className={`${inputClass} text-xs`}
              >
                <option value="">— اختر قضية —</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.caseNumber} — {c.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>المدينة / الاختصاص القضائي</label>
              <select
                value={input.city}
                onChange={(e) => setInput((p) => ({ ...p, city: e.target.value }))}
                className={inputClass}
              >
                {JORDAN_CITIES.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>التاريخ</label>
              <input
                type="date"
                value={input.dateIso}
                onChange={(e) => setInput((p) => ({ ...p, dateIso: e.target.value }))}
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>{currentMeta.firstPartyLabel}</label>
              <input
                value={input.firstPartyName}
                onChange={(e) => setInput((p) => ({ ...p, firstPartyName: e.target.value }))}
                placeholder="الاسم الرباعي أو الاسم التجاري الكامل"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>الرقم الوطني / المنشأة (الطرف الأول)</label>
              <input
                value={input.firstPartyId}
                onChange={(e) => setInput((p) => ({ ...p, firstPartyId: e.target.value }))}
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>العنوان (الطرف الأول)</label>
              <input
                value={input.firstPartyAddress}
                onChange={(e) => setInput((p) => ({ ...p, firstPartyAddress: e.target.value }))}
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>{currentMeta.secondPartyLabel}</label>
              <input
                value={input.secondPartyName}
                onChange={(e) => setInput((p) => ({ ...p, secondPartyName: e.target.value }))}
                placeholder="الاسم الرباعي أو الاسم التجاري الكامل"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>الرقم الوطني / المنشأة (الطرف الثاني)</label>
              <input
                value={input.secondPartyId}
                onChange={(e) => setInput((p) => ({ ...p, secondPartyId: e.target.value }))}
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>العنوان (الطرف الثاني)</label>
              <input
                value={input.secondPartyAddress}
                onChange={(e) => setInput((p) => ({ ...p, secondPartyAddress: e.target.value }))}
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>الموضوع / الغاية</label>
              <input
                value={input.subjectTitle}
                onChange={(e) => setInput((p) => ({ ...p, subjectTitle: e.target.value }))}
                placeholder="وصف مختصر لموضوع العقد أو الإنذار"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>{currentMeta.amountLabel}</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={input.amountJod || ''}
                onChange={(e) => setInput((p) => ({ ...p, amountJod: Number(e.target.value) || 0 }))}
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>{currentMeta.durationLabel}</label>
              <input
                value={input.durationText}
                onChange={(e) => setInput((p) => ({ ...p, durationText: e.target.value }))}
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>{currentMeta.extraFieldLabel}</label>
              <textarea
                rows={2}
                value={input.extraField}
                onChange={(e) => setInput((p) => ({ ...p, extraField: e.target.value }))}
                placeholder={currentMeta.extraFieldPlaceholder}
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>شروط خاصة إضافية (اختياري)</label>
              <textarea
                rows={2}
                value={input.customTerms}
                onChange={(e) => setInput((p) => ({ ...p, customTerms: e.target.value }))}
                placeholder="أي بنود خاصة متفق عليها بين الطرفين..."
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Live Editable Preview */}
        <div className="clay-card p-5 space-y-3 xl:sticky xl:top-20">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <div>
              <h2 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                معاينة وتحرير المسودة
              </h2>
              <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                يمكنك تعديل أي سطر مباشرة قبل النسخ أو الطباعة أو التصدير.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const fresh = createEmptyContractDraft(input.templateId);
                  setInput({
                    ...fresh,
                    officeName: data.settings?.officeName || fresh.officeName,
                    city: data.settings?.city || fresh.city,
                    lawyerName: user.fullName || fresh.lawyerName,
                    barNumber: data.settings?.barAssociationNumber || '',
                    officePhone: data.settings?.phone || '',
                    officeAddress: data.settings?.address || fresh.officeAddress,
                    firstPartyName: data.settings?.officeName || fresh.officeName,
                    firstPartyAddress: data.settings?.address || fresh.officeAddress,
                  });
                  setSelectedClientId('');
                  setSelectedCaseId('');
                  setManualEdited(false);
                  try {
                    window.localStorage.removeItem(CONTRACT_DRAFT_STORAGE_KEY);
                  } catch {
                    // Ignore storage errors
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg clay-recessed text-[#2C2422] dark:text-[#F5EDE4] cursor-pointer"
                title="مسح المسودة الحالية والبدء من جديد"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                بدء جديد
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg clay-recessed text-[#2C2422] dark:text-[#F5EDE4] cursor-pointer"
              >
                {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'تم النسخ' : 'نسخ'}
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg clay-recessed text-[#2C2422] dark:text-[#F5EDE4] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة
              </button>
              <button
                type="button"
                onClick={handleExportWord}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير Word
              </button>
            </div>
          </div>

          <textarea
            rows={20}
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              setManualEdited(true);
            }}
            dir="rtl"
            className="w-full rounded-xl p-4 text-xs sm:text-[13px] leading-7 font-medium bg-[#FAF6F0] dark:bg-[#171318] text-[#1E1A18] dark:text-[#F2EAE0] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 focus:outline-none focus:ring-2 focus:ring-[#9E4735]/30 resize-y"
          />

          <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
            تنبيه: هذه مسودة استرشادية جاهزة للتخصيص — يُنصح بمراجعتها واعتمادها من المحامي قبل التوقيع أو التوجيه الرسمي.
          </p>
        </div>
      </div>
    </div>
  );
};
