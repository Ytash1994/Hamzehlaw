import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileText,
  ScanText,
  Shield,
  X,
} from 'lucide-react';
import {
  isSupportedOcrFile,
  MAX_LOCAL_OCR_PDF_PAGES,
  runLocalArabicOcr,
  type LocalOcrProgress,
} from '../lib/localOcr';
import type { AutofillFieldItem, UniversalAutofillResult } from '../lib/localDocParser';
import { formatFileSize } from '../lib/localAttachmentsDb';
import { Modal } from './UiPrimitives';

interface ReadFileEntry {
  id: string;
  name: string;
  sizeBytes: number;
  status: 'reading' | 'done' | 'error';
  metaNote?: string;
  errorText?: string;
}

interface FileAutofillPanelProps {
  /** Parse the combined extracted text into typed review fields */
  parseText: (combinedText: string, primaryFileName: string) => UniversalAutofillResult;
  /** Apply approved fields back to the parent form */
  onApply: (approvedMap: Record<string, unknown>, combinedText: string, fileNames: string[]) => void;
  /** Optional subtitle hint tailored to the form */
  hint?: string;
}

export const FileAutofillPanel: React.FC<FileAutofillPanelProps> = ({
  parseText,
  onApply,
  hint,
}) => {
  const [files, setFiles] = useState<ReadFileEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<LocalOcrProgress | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewFields, setReviewFields] = useState<AutofillFieldItem[]>([]);
  const [reviewMissing, setReviewMissing] = useState<string[]>([]);
  const [reviewCombinedText, setReviewCombinedText] = useState('');
  const [reviewFileNames, setReviewFileNames] = useState<string[]>([]);
  const [reviewMetaSummary, setReviewMetaSummary] = useState('');

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selected.length === 0) return;

    setError(null);
    setNotice(null);

    const unsupported = selected.filter((f) => !isSupportedOcrFile(f));
    const valid = selected.filter((f) => isSupportedOcrFile(f));
    if (unsupported.length > 0 && valid.length === 0) {
      setError('يدعم الاستخراج المحلي ملفات PDF والصور (PNG، JPG، WEBP، BMP، TIFF).');
      return;
    }

    const newEntries: ReadFileEntry[] = valid.map((f, idx) => ({
      id: `rf-${Date.now()}-${idx}`,
      name: f.name,
      sizeBytes: f.size,
      status: 'reading',
    }));

    setFiles((prev) => [...prev, ...newEntries]);
    setRunning(true);

    const extractedChunks: string[] = [];
    const metaNotes: string[] = [];

    try {
      for (let i = 0; i < valid.length; i++) {
        const file = valid[i];
        const entryId = newEntries[i].id;

        setProgress({
          status: 'loading',
          statusAr:
            valid.length > 1
              ? `جارٍ قراءة الملف ${i + 1} من ${valid.length}: ${file.name}`
              : `جارٍ قراءة: ${file.name}`,
          progress: 5,
        });

        try {
          const result = await runLocalArabicOcr(file, {
            language: 'ara+eng',
            maxPdfPages: MAX_LOCAL_OCR_PDF_PAGES,
            onProgress: (info) =>
              setProgress({
                ...info,
                statusAr:
                  valid.length > 1
                    ? `(${i + 1}/${valid.length}) ${info.statusAr}`
                    : info.statusAr,
              }),
          });

          if (!result.text) {
            setFiles((prev) =>
              prev.map((item) =>
                item.id === entryId
                  ? { ...item, status: 'error', errorText: 'لم يُعثر على نص واضح' }
                  : item
              )
            );
            continue;
          }

          const note =
            result.method === 'pdf_text'
              ? `نص PDF مباشر${result.totalPages > 1 ? ` · ${result.pagesProcessed}/${result.totalPages} ص` : ''}`
              : result.method === 'hybrid'
              ? `هجين · دقة ${result.confidence}%`
              : `OCR محلي · دقة ${result.confidence}%`;

          metaNotes.push(note);
          extractedChunks.push(
            valid.length > 1 ? `--- ملف: ${file.name} ---\n${result.text}` : result.text
          );

          setFiles((prev) =>
            prev.map((item) =>
              item.id === entryId ? { ...item, status: 'done', metaNote: note } : item
            )
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'تعذّرت القراءة';
          setFiles((prev) =>
            prev.map((item) =>
              item.id === entryId ? { ...item, status: 'error', errorText: msg } : item
            )
          );
        }
      }

      const combined = extractedChunks.join('\n\n').trim();
      if (!combined) {
        setError('لم يتم العثور على نص واضح في الملفات المختارة. جرّب نسخة أوضح.');
        return;
      }

      const parsed = parseText(combined, valid[0].name);
      setReviewFields(parsed.fields);
      setReviewMissing(parsed.missingNotes);
      setReviewCombinedText(combined);
      setReviewFileNames(valid.map((f) => f.name));
      setReviewMetaSummary(metaNotes.join(' · '));
      setReviewOpen(true);
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const handleRemoveFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleDismissField = (key: string) => {
    setReviewFields((prev) => prev.filter((f) => f.key !== key));
  };

  const handleApprove = () => {
    const approvedMap: Record<string, unknown> = {};
    const labels: string[] = [];
    for (const f of reviewFields) {
      approvedMap[f.key] = f.value;
      labels.push(f.label);
    }
    onApply(approvedMap, reviewCombinedText, reviewFileNames);
    setReviewOpen(false);
    if (labels.length > 0) {
      setNotice(`تم اعتماد وتعبئة (${labels.length}) حقول. يمكنك مراجعة أو إكمال باقي الخانات ثم الحفظ.`);
    }
  };

  return (
    <>
      <div className="w-full p-3.5 rounded-xl border border-dashed border-[#9E4735]/35 dark:border-[#D2A35A]/30 bg-[#FAF6F0]/80 dark:bg-[#1A161C] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[#2C2422] dark:text-[#F5EDE4]">
            <ScanText className="w-4 h-4 text-[#9E4735] dark:text-[#D2A35A] shrink-0" />
            <span>قراءة من ملف للتعبئة التلقائية</span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
            <Shield className="w-3.5 h-3.5 shrink-0" />
            <span>محلي داخل المتصفح (PDF وصور)</span>
          </div>
        </div>

        {hint && (
          <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E] leading-relaxed">
            {hint}
          </p>
        )}

        {/* Full-width primary trigger button */}
        <label
          className={`w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold transition-all ${
            running
              ? 'opacity-65 cursor-wait bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              : 'clay-btn-primary cursor-pointer'
          }`}
        >
          <ScanText className="w-4 h-4 shrink-0" />
          <span>{running ? 'جارٍ القراءة...' : 'قراءة من ملف'}</span>
          <input
            type="file"
            multiple
            accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,image/bmp,image/tiff"
            disabled={running}
            className="sr-only"
            onChange={(e) => void handleSelectFiles(e)}
          />
        </label>

        {/* Progress bar */}
        {progress && (
          <div className="space-y-1 p-2 rounded-lg bg-white/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
              <span className="truncate">{progress.statusAr}</span>
              <span className="tabular-nums font-semibold shrink-0 mr-2">{progress.progress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full bg-[#9E4735] dark:bg-[#D2A35A] transition-all duration-200"
                style={{ width: `${progress.progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Vertically stacked list of added/read files */}
        {files.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {files.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A] shrink-0" />
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {item.name}
                  </span>
                  <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">
                    ({formatFileSize(item.sizeBytes)})
                  </span>
                  {item.status === 'done' && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      <CheckCircle2 className="w-3 h-3" />
                      {item.metaNote || 'تمت القراءة'}
                    </span>
                  )}
                  {item.status === 'reading' && (
                    <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                      جارٍ القراءة...
                    </span>
                  )}
                  {item.status === 'error' && (
                    <span className="text-[10px] font-semibold text-red-600 dark:text-red-400 shrink-0">
                      {item.errorText || 'تعذّرت القراءة'}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveFile(item.id)}
                  className="p-1 rounded text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                  title="إزالة الملف من القائمة"
                  aria-label={`إزالة ${item.name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {notice && (
          <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-[11px] text-emerald-800 dark:text-emerald-300">
            <span>{notice}</span>
            {reviewCombinedText && (
              <button
                type="button"
                onClick={() => setReviewOpen(true)}
                className="inline-flex items-center gap-1 font-semibold underline shrink-0 cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                مراجعة
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-[11px] text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Compact Auto-Fill Review Popup */}
      <Modal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title="تم ملء البيانات — للمراجعة"
        subtitle={
          reviewFileNames.length > 0
            ? `${reviewFileNames.join('، ')}${reviewMetaSummary ? ` · ${reviewMetaSummary}` : ''}`
            : undefined
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-[#5E4E4A] dark:text-[#C8B9AF] leading-relaxed">
            راجع البيانات المستخرجة أدناه. اضغط <strong>×</strong> عند أي خانة لا تريد اعتمادها، ثم اضغط <strong>موافق</strong> لتعبئة النموذج وإكمال ما تبقى يدوياً.
          </p>

          <div className="space-y-2 max-h-[45vh] overflow-y-auto pl-1">
            {reviewFields.length === 0 ? (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 text-center">
                تم استبعاد جميع الحقول المستخرجة.
              </div>
            ) : (
              reviewFields.map((field) => (
                <div
                  key={field.key}
                  className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#1A161C] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">
                      {field.label}
                    </div>
                    {field.multiline ? (
                      <div className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-[#2C2422] dark:text-[#E5DAD0]">
                        {field.displayValue.slice(0, 500)}
                        {field.displayValue.length > 500 ? '...' : ''}
                      </div>
                    ) : (
                      <div className="font-bold text-[#2C2422] dark:text-[#F5EDE4] break-words">
                        {field.displayValue}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDismissField(field.key)}
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    title={`استبعاد ${field.label}`}
                    aria-label={`استبعاد ${field.label}`}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          {reviewMissing.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-1">
              <div className="font-bold text-amber-900 dark:text-amber-200 text-[11px]">
                بيانات ناقصة أو تحتاج تعبئتها يدوياً:
              </div>
              <ul className="list-disc pr-4 space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                {reviewMissing.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setReviewOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleApprove}
              className="px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
            >
              موافق
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
};
