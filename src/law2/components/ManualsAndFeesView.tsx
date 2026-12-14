import { useState } from 'react';
import { Calculator, ExternalLink, Search } from 'lucide-react';
import {
  JORDAN_STATUTORY_DEADLINES,
  calculateJordanDeadline,
  formatJod,
  todayIso,
} from '../../lib/jordanCatalog';
import {
  APPEAL_TRACK_LABELS,
  MOJ_OFFICIAL_SOURCES,
  MOJ_SERVICE_TRACK_META,
  estimateMojCourtFee,
} from '../mojCatalog';
import type { AppealTrackType, MojServiceTrack } from '../types';

interface ManualsAndFeesViewProps {
  onStartFiling: (track: MojServiceTrack) => void;
}

export function ManualsAndFeesView({ onStartFiling }: ManualsAndFeesViewProps) {
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(MOJ_OFFICIAL_SOURCES[0].id);

  // Interactive fee estimator state
  const [calcTrack, setCalcTrack] = useState<MojServiceTrack>('civil_lawsuit');
  const [calcAmount, setCalcAmount] = useState('15000');
  const [calcAppealTrack, setCalcAppealTrack] = useState<AppealTrackType>('civil_appeal');

  // Interactive deadline estimator state
  const [deadlinePresetId, setDeadlinePresetId] = useState(JORDAN_STATUTORY_DEADLINES[0].id);
  const [deadlineStart, setDeadlineStart] = useState(todayIso());

  const filteredSources = MOJ_OFFICIAL_SOURCES.filter((src) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      src.title.toLowerCase().includes(q) ||
      src.summary.toLowerCase().includes(q) ||
      src.keywords.some((kw) => kw.toLowerCase().includes(q))
    );
  });

  const feeResult = estimateMojCourtFee(calcTrack, Number(calcAmount) || 0, calcAppealTrack);
  const activePreset =
    JORDAN_STATUTORY_DEADLINES.find((p) => p.id === deadlinePresetId) ??
    JORDAN_STATUTORY_DEADLINES[0];
  const calculatedDeadline = calculateJordanDeadline(deadlineStart, activePreset.days);

  return (
    <div className="space-y-8">
      {/* Section Header */}
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          الأدلة الإرشادية الرسمية ومصفوفة خدمات المحاكم والرسوم
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          مرجع متكامل لجميع الروابط العشرة الرسمية لوزارة العدل الأردنية، شروط تقديم الخدمات، الوثائق المطلوبة، الإجراءات، الرسوم، والمدد الزمنية.
        </p>
      </div>

      {/* Interactive Calculators Strip (Fees + Statutory Deadlines) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Fee Estimator */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              حاسبة الرسوم الاسترشادية لمحاكم الأردن
            </h3>
            <Calculator className="w-4 h-4 text-slate-400" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                نوع الخدمة القضائية
              </label>
              <select
                value={calcTrack}
                onChange={(e) => setCalcTrack(e.target.value as MojServiceTrack)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                {(Object.keys(MOJ_SERVICE_TRACK_META) as MojServiceTrack[]).map((k) => (
                  <option key={k} value={k}>
                    {MOJ_SERVICE_TRACK_META[k].title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                قيمة الدعوى / السند (د.أ)
              </label>
              <input
                type="number"
                min="0"
                step="0.001"
                value={calcAmount}
                onChange={(e) => setCalcAmount(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            {calcTrack === 'appeal_filing' && (
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  مسار الاستئناف
                </label>
                <select
                  value={calcAppealTrack}
                  onChange={(e) => setCalcAppealTrack(e.target.value as AppealTrackType)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(APPEAL_TRACK_LABELS) as AppealTrackType[]).map((k) => (
                    <option key={k} value={k}>
                      {APPEAL_TRACK_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">الرسم الأساسي</p>
              <p className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {formatJod(feeResult.baseFeeJod)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">تباليغ وطوابع</p>
              <p className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {formatJod(feeResult.notificationAndStampsJod)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">الإجمالي التقديري</p>
              <p className="text-sm font-mono font-bold tabular-nums text-[#143354] dark:text-amber-400 mt-0.5">
                {formatJod(feeResult.totalEstimatedJod)}
              </p>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            {feeResult.formulaNote} الرسم النهائي الملزم يصدر حصراً عن قلم المحكمة عبر نظام eFAWATEERcom.
          </p>
        </div>

        {/* Statutory Deadline Calculator */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              حاسبة المدد والمواعيد الحتمية (القانون الأردني)
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              ترحيل الجمعة والسبت تلقائياً
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                نوع المهلة الإجرائية
              </label>
              <select
                value={deadlinePresetId}
                onChange={(e) => setDeadlinePresetId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                {JORDAN_STATUTORY_DEADLINES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.labelAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                تاريخ التفهيم أو التبليغ
              </label>
              <input
                type="date"
                value={deadlineStart}
                onChange={(e) => setDeadlineStart(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {calculatedDeadline && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  آخر موعد لتقديم الإجراء:
                </span>
                <span className="text-base font-mono font-bold tabular-nums text-[#143354] dark:text-amber-400">
                  {calculatedDeadline.dueDateIso} ({calculatedDeadline.weekdayAr})
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {activePreset.basisAr}.
                {calculatedDeadline.shiftedForWeekend
                  ? ' (تم ترحيل التاريخ ليوم الأحد لأن نهاية المدة صادفت عطلة نهاية الأسبوع).'
                  : ''}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* All 10 Official MOJ Sources & Court Services Matrix */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            الدليل الكامل لمصادر وخدمات وزارة العدل الأردنية (10 مراجع رسمية)
          </h3>
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالكلمات المفتاحية (كف الطلب، ترسيم، شيكات...)"
              className="w-full pr-9 pl-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {filteredSources.map((src) => {
            const isExpanded = expandedId === src.id;
            const canLaunchFiling =
              src.linkedTrack && src.linkedTrack !== 'inquiry' && src.linkedTrack !== 'matrix';

            return (
              <div key={src.id} className="p-5">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : src.id)}
                      className="text-right text-sm font-bold text-slate-900 dark:text-slate-100 hover:text-[#143354] dark:hover:text-amber-400 transition-colors"
                    >
                      {String(src.index).padStart(2, '0')}. {src.title}
                    </button>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {src.summary}
                    </p>
                    {/* Unboxed clean keyword line separated by typographic dots */}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {src.keywords.join(' · ')}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {canLaunchFiling && (
                      <button
                        type="button"
                        onClick={() => onStartFiling(src.linkedTrack as MojServiceTrack)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#143354] hover:bg-[#0F2740] rounded-lg transition-colors whitespace-nowrap"
                      >
                        تجهيز طلب
                      </button>
                    )}
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      فتح المصدر الرسمي
                    </a>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : src.id)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                    >
                      {isExpanded ? 'إخفاء التفاصيل' : 'الشروط والرسوم'}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
                    <div className="space-y-1.5">
                      <h4 className="font-semibold text-slate-900 dark:text-slate-100">
                        شروط تقديم الخدمة والوثائق المطلوبة
                      </h4>
                      <ul className="space-y-1 text-slate-600 dark:text-slate-400 list-disc pr-4">
                        {src.conditions.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                      <p className="text-slate-500 dark:text-slate-400 pt-1">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          الوثائق:{' '}
                        </span>
                        {src.requiredDocs.join(' — ')}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <h4 className="font-semibold text-slate-900 dark:text-slate-100">
                        خطوات الإجراء الإلكتروني
                      </h4>
                      <ol className="space-y-1 text-slate-600 dark:text-slate-400 list-decimal pr-4">
                        {src.steps.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ol>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <h4 className="font-semibold text-slate-900 dark:text-slate-100">الرسوم</h4>
                        <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                          {src.feesNote}
                        </p>
                      </div>
                      <div>
                        <h4 className="font-semibold text-slate-900 dark:text-slate-100">
                          المدة الزمنية المعيارية
                        </h4>
                        <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                          {src.timeframeNote}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
