import React, { useEffect, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronUp, ShieldAlert } from 'lucide-react';
import type {
  Client,
  ClientType,
  Opponent,
  PoaStatus,
  PoaType,
  UserProfile,
} from '../types/legal';
import { JORDAN_CITIES, todayIso } from '../lib/jordanCatalog';
import {
  checkConflictOfInterest,
  cleanText,
  computeNextSequentialCode,
  formatUserFriendlyError,
  makeSafeId,
  saveEntity,
  type ConflictMatch,
} from '../lib/firestoreService';
import { parseClientOrOpponentAutofill, parsePoaAutofill } from '../lib/localDocParser';
import { FileAutofillPanel } from './FileAutofillPanel';
import { inputClass, labelClass, Modal } from './UiPrimitives';

// ---------------------------------------------------------------------------
// Quick-Add Client Modal (reusable inside Case / POA forms)
// ---------------------------------------------------------------------------
export interface QuickAddClientModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  clients: Client[];
  opponents: Opponent[];
  initialName?: string;
  editingClient?: Client | null;
  onCreated: (clientId: string) => Promise<void> | void;
}

export const QuickAddClientModal: React.FC<QuickAddClientModalProps> = ({
  open,
  onClose,
  user,
  clients,
  opponents,
  initialName = '',
  editingClient = null,
  onCreated,
}) => {
  const [fullName, setFullName] = useState('');
  const [clientType, setClientType] = useState<ClientType>('individual');
  const [nationalOrCommercialId, setNationalOrCommercialId] = useState('');
  const [phone, setPhone] = useState('');
  const [secondaryPhone, setSecondaryPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('عمّان');
  const [address, setAddress] = useState('');
  const [representativeName, setRepresentativeName] = useState('');
  const [notes, setNotes] = useState('');
  const [showExtra, setShowExtra] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictMatch[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isEditMode = Boolean(editingClient);

  useEffect(() => {
    if (!open) return;
    if (editingClient) {
      setFullName(editingClient.fullName ?? '');
      setClientType(editingClient.clientType ?? 'individual');
      setNationalOrCommercialId(editingClient.nationalOrCommercialId ?? '');
      setPhone(editingClient.phone ?? '');
      setSecondaryPhone(editingClient.secondaryPhone ?? '');
      setEmail(editingClient.email ?? '');
      setCity(editingClient.city ?? 'عمّان');
      setAddress(editingClient.address ?? '');
      setRepresentativeName(editingClient.representativeName ?? '');
      setNotes(editingClient.notes ?? '');
      setShowExtra(Boolean(editingClient.email || editingClient.address || editingClient.secondaryPhone || editingClient.representativeName || editingClient.notes));
      setFormError(null);
      setConflicts([]);
      return;
    }
    setFullName(initialName);
    setClientType('individual');
    setNationalOrCommercialId('');
    setPhone('');
    setSecondaryPhone('');
    setEmail('');
    setCity('عمّان');
    setAddress('');
    setRepresentativeName('');
    setNotes('');
    setShowExtra(false);
    setFormError(null);
    setConflicts(initialName.trim() ? checkConflictOfInterest(initialName, '', clients, opponents) : []);
  }, [open, initialName, editingClient]);

  const runLiveConflictPreview = (nameVal: string, idVal: string) => {
    if (editingClient) {
      const otherClients = clients.filter((c) => c.id !== editingClient.id);
      setConflicts(checkConflictOfInterest(nameVal, idVal, otherClients, opponents));
    } else {
      setConflicts(checkConflictOfInterest(nameVal, idVal, clients, opponents));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const resolvedFullName =
      fullName.trim() ||
      (nationalOrCommercialId.trim() ? `موكل (${nationalOrCommercialId.trim()})` : '') ||
      (phone.trim() ? `موكل (${phone.trim()})` : '');
    if (!resolvedFullName) {
      setFormError('يُرجى إدخال الاسم أو الرقم الوطني أو رقم الهاتف على الأقل للموكل.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (editingClient) {
        await saveEntity(
          user,
          'clients',
          editingClient.id,
          {
            clientType,
            fullName: cleanText(resolvedFullName, 160),
            nationalOrCommercialId: cleanText(nationalOrCommercialId, 60),
            phone: cleanText(phone, 40),
            secondaryPhone: cleanText(secondaryPhone, 40),
            email: cleanText(email, 160),
            city: cleanText(city, 80),
            address: cleanText(address, 300),
            representativeName: cleanText(representativeName, 120),
            notes: cleanText(notes, 2000),
          },
          false,
          `تحديث سريع لبيانات الموكل: ${resolvedFullName}`
        );
        await onCreated(editingClient.id);
        onClose();
        return;
      }

      const id = makeSafeId('cl');
      const clientCode = computeNextSequentialCode(
        'CL',
        clients.map((c) => c.clientCode),
        3
      );
      await saveEntity(
        user,
        'clients',
        id,
        {
          clientCode,
          clientType,
          fullName: cleanText(resolvedFullName, 160),
          nationalOrCommercialId: cleanText(nationalOrCommercialId, 60),
          phone: cleanText(phone, 40),
          secondaryPhone: cleanText(secondaryPhone, 40),
          email: cleanText(email, 160),
          city: cleanText(city, 80),
          address: cleanText(address, 300),
          representativeName: cleanText(representativeName, 120),
          notes: cleanText(notes, 2000),
          status: 'active',
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `إضافة موكل جديد (إضافة سريعة): ${resolvedFullName}`
      );
      await onCreated(id);
      onClose();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ بيانات الموكل. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeDisabled={saving}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-xl"
      title={isEditMode ? 'تعديل بيانات الموكل' : 'إضافة موكل جديد'}
      subtitle={
        isEditMode
          ? 'تحديث سريع لبيانات الموكل دون مغادرة صفحة القضية'
          : 'سيُختار الموكل تلقائياً بعد الحفظ دون فقدان بيانات النموذج الحالي'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {conflicts.length > 0 && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" /> تنبيه تضارب مصالح محتمل:
            </div>
            {conflicts.map((m) => (
              <div key={`${m.source}-${m.id}`}>• {m.name} — {m.reason}</div>
            ))}
          </div>
        )}

        <FileAutofillPanel
          hint="اقرأ صورة الهوية أو السجل التجاري أو العقد (PDF أو صور) لتعبئة بيانات الموكل تلقائياً."
          parseText={(text) => parseClientOrOpponentAutofill({ text, mode: 'client' })}
          onApply={(approved) => {
            const nextName = typeof approved.fullName === 'string' ? approved.fullName : fullName;
            const nextId =
              typeof approved.nationalOrCommercialId === 'string'
                ? approved.nationalOrCommercialId
                : nationalOrCommercialId;
            if (typeof approved.clientType === 'string') setClientType(approved.clientType as ClientType);
            if (typeof approved.fullName === 'string') setFullName(approved.fullName);
            if (typeof approved.nationalOrCommercialId === 'string') {
              setNationalOrCommercialId(approved.nationalOrCommercialId);
            }
            if (typeof approved.phone === 'string') setPhone(approved.phone);
            if (typeof approved.email === 'string') {
              setEmail(approved.email);
              setShowExtra(true);
            }
            if (typeof approved.city === 'string') setCity(approved.city);
            if (typeof approved.address === 'string') {
              setAddress(approved.address);
              setShowExtra(true);
            }
            if (typeof approved.fullName === 'string' || typeof approved.nationalOrCommercialId === 'string') {
              runLiveConflictPreview(nextName, nextId);
            }
          }}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className={labelClass}>الاسم الكامل / اسم الشركة</label>
            <input
              type="text"
              maxLength={160}
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                runLiveConflictPreview(e.target.value, nationalOrCommercialId);
              }}
              placeholder="الاسم الرباعي أو اسم الشركة"
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass}>الرقم الوطني / الرقم الوطني للمنشأة</label>
            <input
              type="text"
              maxLength={60}
              value={nationalOrCommercialId}
              onChange={(e) => {
                setNationalOrCommercialId(e.target.value);
                runLiveConflictPreview(fullName, e.target.value);
              }}
              placeholder="اختياري"
              className={`${inputClass} font-mono`}
            />
          </div>

          <div>
            <label className={labelClass}>رقم الهاتف الرئيسي</label>
            <input
              type="text"
              maxLength={40}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="079XXXXXXX (اختياري)"
              className={`${inputClass} font-mono`}
            />
          </div>

          <div>
            <label className={labelClass}>نوع الموكل</label>
            <select value={clientType} onChange={(e) => setClientType(e.target.value as ClientType)} className={inputClass}>
              <option value="individual">فرد</option>
              <option value="company">شركة / مؤسسة</option>
              <option value="government">جهة رسمية</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>المدينة / المحافظة</label>
            <select value={city} onChange={(e) => setCity(e.target.value)} className={inputClass}>
              {JORDAN_CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>

        <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
          الاسم والرقم الوطني ورقم الهاتف كلها مرنة ويمكن ترك غير المتوفر منها فارغاً الآن (يكفي تعبئة أحدها على الأقل).
        </p>

        <div className="border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 pt-2">
          <button
            type="button"
            onClick={() => setShowExtra((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9E4735] dark:text-[#E5937F] hover:underline cursor-pointer"
          >
            {showExtra ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            تفاصيل إضافية (اختياري: البريد، هاتف إضافي، العنوان، ملاحظات)
          </button>

          {showExtra && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
              <div>
                <label className={labelClass}>البريد الإلكتروني (اختياري)</label>
                <input
                  type="email"
                  maxLength={160}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>هاتف إضافي</label>
                <input
                  type="text"
                  maxLength={40}
                  value={secondaryPhone}
                  onChange={(e) => setSecondaryPhone(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              {clientType !== 'individual' && (
                <div className="sm:col-span-2">
                  <label className={labelClass}>المفوض بالتوقيع / جهة الاتصال</label>
                  <input
                    type="text"
                    maxLength={120}
                    value={representativeName}
                    onChange={(e) => setRepresentativeName(e.target.value)}
                    className={inputClass}
                  />
                </div>
              )}
              <div className="sm:col-span-2">
                <label className={labelClass}>العنوان التفصيلي</label>
                <input
                  type="text"
                  maxLength={300}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>ملاحظات إدارية</label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50"
          >
            {saving ? 'جارٍ الحفظ...' : isEditMode ? 'حفظ التعديلات' : 'حفظ واختيار الموكل'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// Quick-Add / Quick-Edit Opponent Modal (reusable inside Case form & detail)
// ---------------------------------------------------------------------------
export interface QuickAddOpponentModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  initialName?: string;
  editingOpponent?: Opponent | null;
  onCreated: (opponentId: string) => Promise<void> | void;
}

export const QuickAddOpponentModal: React.FC<QuickAddOpponentModalProps> = ({
  open,
  onClose,
  user,
  initialName = '',
  editingOpponent = null,
  onCreated,
}) => {
  const [oppName, setOppName] = useState('');
  const [oppType, setOppType] = useState<ClientType>('individual');
  const [oppNatId, setOppNatId] = useState('');
  const [oppPhone, setOppPhone] = useState('');
  const [oppLawyer, setOppLawyer] = useState('');
  const [oppLawyerPhone, setOppLawyerPhone] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isEditMode = Boolean(editingOpponent);

  useEffect(() => {
    if (!open) return;
    if (editingOpponent) {
      setOppName(editingOpponent.fullName ?? '');
      setOppType(editingOpponent.opponentType ?? 'individual');
      setOppNatId(editingOpponent.nationalOrCommercialId ?? '');
      setOppPhone(editingOpponent.phone ?? '');
      setOppLawyer(editingOpponent.opposingLawyerName ?? '');
      setOppLawyerPhone(editingOpponent.opposingLawyerPhone ?? '');
      setFormError(null);
      return;
    }
    setOppName(initialName);
    setOppType('individual');
    setOppNatId('');
    setOppPhone('');
    setOppLawyer('');
    setOppLawyerPhone('');
    setFormError(null);
  }, [open, initialName, editingOpponent]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const resolvedOppName =
      oppName.trim() ||
      (oppNatId.trim() ? `خصم (${oppNatId.trim()})` : '') ||
      (oppPhone.trim() ? `خصم (${oppPhone.trim()})` : '');
    if (!resolvedOppName) {
      setFormError('يُرجى إدخال اسم الخصم أو الرقم الوطني أو رقم الهاتف على الأقل.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (editingOpponent) {
        await saveEntity(
          user,
          'opponents',
          editingOpponent.id,
          {
            fullName: cleanText(resolvedOppName, 160),
            opponentType: oppType,
            nationalOrCommercialId: cleanText(oppNatId, 60),
            phone: cleanText(oppPhone, 40),
            opposingLawyerName: cleanText(oppLawyer, 160),
            opposingLawyerPhone: cleanText(oppLawyerPhone, 40),
          },
          false,
          `تحديث سريع لبيانات الخصم: ${resolvedOppName}`
        );
        await onCreated(editingOpponent.id);
        onClose();
        return;
      }

      const id = makeSafeId('opp');
      await saveEntity(
        user,
        'opponents',
        id,
        {
          fullName: cleanText(resolvedOppName, 160),
          opponentType: oppType,
          nationalOrCommercialId: cleanText(oppNatId, 60),
          phone: cleanText(oppPhone, 40),
          opposingLawyerName: cleanText(oppLawyer, 160),
          opposingLawyerPhone: cleanText(oppLawyerPhone, 40),
          ...(user.role === 'associate_lawyer' || user.scope === 'assigned_only'
            ? { assignedLawyerIds: [user.uid] }
            : {}),
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `تسجيل خصم جديد (إضافة سريعة): ${resolvedOppName}`
      );
      await onCreated(id);
      onClose();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ بيانات الخصم. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeDisabled={saving}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-lg"
      title={isEditMode ? 'تعديل بيانات الخصم' : 'تسجيل خصم جديد'}
      subtitle={
        isEditMode
          ? 'تحديث سريع لبيانات الخصم ومحاميه دون مغادرة صفحة القضية'
          : 'سيُحدَّد الخصم تلقائياً ضمن خصوم هذه القضية بعد الحفظ'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <FileAutofillPanel
          hint="اقرأ لائحة أو تبليغ أو هوية الخصم (PDF أو صور) لتعبئة بيانات الخصم ومحاميه تلقائياً."
          parseText={(text) => parseClientOrOpponentAutofill({ text, mode: 'opponent' })}
          onApply={(approved) => {
            if (typeof approved.fullName === 'string') setOppName(approved.fullName);
            if (typeof approved.clientType === 'string') setOppType(approved.clientType as ClientType);
            if (typeof approved.nationalOrCommercialId === 'string') setOppNatId(approved.nationalOrCommercialId);
            if (typeof approved.phone === 'string') setOppPhone(approved.phone);
            if (typeof approved.lawyerName === 'string') setOppLawyer(approved.lawyerName);
          }}
        />

        <div>
          <label className={labelClass}>اسم الخصم / الجهة المقابلة</label>
          <input
            type="text"
            maxLength={160}
            value={oppName}
            onChange={(e) => setOppName(e.target.value)}
            placeholder="الاسم الكامل أو اسم الشركة"
            className={inputClass}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>الرقم الوطني / التجاري</label>
            <input
              type="text"
              maxLength={60}
              value={oppNatId}
              onChange={(e) => setOppNatId(e.target.value)}
              placeholder="اختياري"
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label className={labelClass}>هاتف الخصم</label>
            <input
              type="text"
              maxLength={40}
              value={oppPhone}
              onChange={(e) => setOppPhone(e.target.value)}
              placeholder="079XXXXXXX (اختياري)"
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label className={labelClass}>التصنيف</label>
            <select value={oppType} onChange={(e) => setOppType(e.target.value as ClientType)} className={inputClass}>
              <option value="individual">فرد</option>
              <option value="company">شركة / مؤسسة</option>
              <option value="government">جهة رسمية</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>اسم محامي الخصم</label>
            <input
              type="text"
              maxLength={160}
              value={oppLawyer}
              onChange={(e) => setOppLawyer(e.target.value)}
              placeholder="اختياري"
              className={inputClass}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>هاتف محامي الخصم</label>
            <input
              type="text"
              maxLength={40}
              value={oppLawyerPhone}
              onChange={(e) => setOppLawyerPhone(e.target.value)}
              placeholder="اختياري"
              className={`${inputClass} font-mono`}
            />
          </div>
        </div>

        <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
          يمكن ترك أي من الاسم أو الرقم الوطني أو الهاتف فارغاً الآن واستكماله لاحقاً (يكفي إدخال أحدها على الأقل).
        </p>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50"
          >
            {saving ? 'جارٍ الحفظ...' : isEditMode ? 'حفظ التعديلات' : 'حفظ وإضافة للخصوم'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// Quick-Add POA Modal (reusable inside Case form)
// ---------------------------------------------------------------------------
export interface QuickAddPoaModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  clients: Client[];
  defaultClientId?: string;
  onCreated: (poaId: string, clientId: string) => Promise<void> | void;
}

export const QuickAddPoaModal: React.FC<QuickAddPoaModalProps> = ({
  open,
  onClose,
  user,
  clients,
  defaultClientId = '',
  onCreated,
}) => {
  const [poaNumber, setPoaNumber] = useState('');
  const [poaType, setPoaType] = useState<PoaType>('special_case');
  const [clientId, setClientId] = useState('');
  const [notaryOffice, setNotaryOffice] = useState('كاتب عدل عمان');
  const [issueDate, setIssueDate] = useState(todayIso());
  const [expiryDate, setExpiryDate] = useState('');
  const [status, setStatus] = useState<PoaStatus>('active');
  const [scopeSummary, setScopeSummary] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const activeClients = React.useMemo(() => clients.filter((c) => !c.isDeleted), [clients]);

  useEffect(() => {
    if (!open) return;
    setPoaNumber('');
    setPoaType('special_case');
    setClientId(defaultClientId || activeClients[0]?.id || '');
    setNotaryOffice('كاتب عدل عمان');
    setIssueDate(todayIso());
    setExpiryDate('');
    setStatus('active');
    setScopeSummary('');
    setFormError(null);
  }, [open, defaultClientId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const client = activeClients.find((c) => c.id === clientId);
    if (!poaNumber.trim() || !client || !notaryOffice.trim() || !issueDate) {
      setFormError('يُرجى إدخال رقم الوكالة والموكل ودائرة كاتب العدل وتاريخ الإصدار بشكل صحيح.');
      return;
    }
    if (expiryDate && expiryDate < issueDate) {
      setFormError('تاريخ انتهاء الوكالة لا يمكن أن يكون قبل تاريخ إصدارها.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const id = makeSafeId('poa');
      await saveEntity(
        user,
        'power_of_attorneys',
        id,
        {
          poaNumber: cleanText(poaNumber, 60),
          poaType,
          clientId: client.id,
          clientNameSnapshot: cleanText(client.fullName, 160),
          notaryOffice: cleanText(notaryOffice, 160),
          issueDate,
          expiryDate: cleanText(expiryDate, 32),
          status,
          scopeSummary: cleanText(scopeSummary, 1000),
          linkedCaseIds: [],
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `تسجيل وكالة رقم ${poaNumber} للموكل ${client.fullName} (إضافة سريعة)`
      );
      await onCreated(id, client.id);
      onClose();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ بيانات الوكالة. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeDisabled={saving}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-xl"
      title="تسجيل وكالة قانونية جديدة"
      subtitle="ستُربط الوكالة بالقضية تلقائياً بعد الحفظ"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <FileAutofillPanel
          hint="اقرأ صورة أو PDF الوكالة العدلية لتعبئة رقم الوكالة والنوع والموكل ودائرة كاتب العدل والتواريخ تلقائياً."
          parseText={(text) => parsePoaAutofill({ text, clients })}
          onApply={(approved) => {
            if (typeof approved.poaNumber === 'string') setPoaNumber(approved.poaNumber);
            if (typeof approved.poaType === 'string') setPoaType(approved.poaType as PoaType);
            if (typeof approved.clientId === 'string') setClientId(approved.clientId);
            if (typeof approved.notaryOffice === 'string') setNotaryOffice(approved.notaryOffice);
            if (typeof approved.issueDate === 'string') setIssueDate(approved.issueDate);
            if (typeof approved.expiryDate === 'string') setExpiryDate(approved.expiryDate);
            if (typeof approved.scopeSummary === 'string') setScopeSummary(approved.scopeSummary);
          }}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>رقم الوكالة *</label>
            <input
              type="text"
              required
              maxLength={60}
              value={poaNumber}
              onChange={(e) => setPoaNumber(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label className={labelClass}>الموكل *</label>
            <select required value={clientId} onChange={(e) => setClientId(e.target.value)} className={inputClass}>
              <option value="">اختر الموكل...</option>
              {activeClients.map((c) => (
                <option key={c.id} value={c.id}>{c.fullName}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>نوع الوكالة</label>
            <select value={poaType} onChange={(e) => setPoaType(e.target.value as PoaType)} className={inputClass}>
              <option value="special_case">وكالة خاصة بقضية</option>
              <option value="general">وكالة عامة</option>
              <option value="private_transaction">وكالة خاصة بمعاملة</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>دائرة كاتب العدل *</label>
            <input
              type="text"
              required
              maxLength={160}
              value={notaryOffice}
              onChange={(e) => setNotaryOffice(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>تاريخ الإصدار *</label>
            <input
              type="date"
              required
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label className={labelClass}>تاريخ الانتهاء (إن وجد)</label>
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label className={labelClass}>الحالة</label>
            <select value={status} onChange={(e) => setStatus(e.target.value as PoaStatus)} className={inputClass}>
              <option value="active">سارية</option>
              <option value="expired">منتهية الصلاحية</option>
              <option value="revoked">ملغاة / معزولة</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>نطاق الصلاحيات والملخص</label>
            <textarea
              rows={2}
              maxLength={1000}
              value={scopeSummary}
              onChange={(e) => setScopeSummary(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ وربط الوكالة'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
