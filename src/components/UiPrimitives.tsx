import React, { useEffect, useId } from 'react';
import { X, AlertTriangle } from 'lucide-react';

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  zIndexClass?: string;
  closeDisabled?: boolean;
  closeOnBackdropClick?: boolean;
  children: React.ReactNode;
}> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  zIndexClass = 'z-50',
  closeDisabled = false,
  closeOnBackdropClick = false,
  children,
}) => {
  const titleId = useId();

  useEffect(() => {
    if (!open || closeDisabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeDisabled, onClose]);

  if (!open) return null;
  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-[#1F1715]/55 backdrop-blur-[2px] p-4 overflow-y-auto`}
      onClick={() => {
        if (closeOnBackdropClick && !closeDisabled) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidthClass} clay-card my-auto max-h-[92vh] flex flex-col overflow-hidden`}
      >
        <div className="px-5 py-4 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-start justify-between gap-4 shrink-0">
          <div>
            <h2 id={titleId} className="text-base font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            className="p-1.5 rounded-xl text-[#574843] dark:text-[#C7B8B0] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="clay-card p-10 text-center space-y-3">
    <h3 className="text-sm font-semibold text-[#2C2422] dark:text-[#F5EDE4]">{title}</h3>
    <p className="text-xs text-[#574843] dark:text-[#C7B8B0] max-w-md mx-auto leading-relaxed">{description}</p>
    {actionLabel && onAction && (
      <div className="pt-2">
        <button
          type="button"
          onClick={onAction}
          className="px-4 py-2 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
        >
          {actionLabel}
        </button>
      </div>
    )}
  </div>
);

export const ConfirmActionModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmDisabled?: boolean;
  danger?: boolean;
  busy?: boolean;
}> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel = 'إلغاء',
  confirmDisabled = false,
  danger,
  busy,
}) => (
  <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md" closeDisabled={Boolean(busy)}>
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${danger ? 'text-red-600' : 'text-[#B6833A]'}`} />
        <p className="text-sm text-[#4A3E3B] dark:text-[#DFD1C8] leading-relaxed">{description}</p>
      </div>
      <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="px-4 py-2 text-xs font-medium rounded-xl clay-btn-secondary cursor-pointer"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy || confirmDisabled}
          className={`px-4 py-2 text-xs font-semibold rounded-xl text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
            danger
              ? 'bg-red-600 hover:bg-red-700 shadow-md'
              : 'clay-btn-primary'
          }`}
        >
          {busy ? 'جارٍ التنفيذ...' : confirmLabel}
        </button>
      </div>
    </div>
  </Modal>
);

export const StatusLabel: React.FC<{
  tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  text: string;
}> = ({ tone, text }) => {
  const colorMap: Record<typeof tone, string> = {
    neutral: 'text-[#574843] dark:text-[#C7B8B0]',
    success: 'text-emerald-700 dark:text-emerald-400',
    warning: 'text-amber-700 dark:text-amber-400',
    danger: 'text-red-700 dark:text-red-400',
    info: 'text-[#9E4735] dark:text-[#E5937F]',
  };
  return <span className={`text-xs font-semibold whitespace-nowrap ${colorMap[tone]}`}>{text}</span>;
};

export const inputClass =
  'w-full px-3.5 py-2 text-sm rounded-xl clay-recessed text-[#2C2422] dark:text-[#F5EDE4] placeholder:text-[#78655E] dark:placeholder:text-[#9A8A83] focus:outline-none focus:ring-2 focus:ring-[#9E4735]/35 focus:border-[#9E4735] transition-shadow';

export const labelClass = 'block text-xs font-semibold text-[#4E3F3B] dark:text-[#DFD1C8] mb-1.5';

export const DEFAULT_TABLE_PAGE_SIZE = 20;

export function usePagination<T>(
  items: readonly T[],
  pageSize = DEFAULT_TABLE_PAGE_SIZE,
  resetKey?: unknown
) {
  const [page, setPage] = React.useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (resetKey !== undefined) {
      setPage(1);
    }
  }, [resetKey]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const pageItems = React.useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, safePage, pageSize]);

  return {
    page: safePage,
    setPage,
    totalPages,
    totalItems: items.length,
    pageSize,
    pageItems,
  };
}

export const PaginationBar: React.FC<{
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
}> = ({ page, totalPages, totalItems, pageSize = DEFAULT_TABLE_PAGE_SIZE, onPageChange }) => {
  if (totalItems <= pageSize) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);
  return (
    <div className="px-4 py-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/45 dark:bg-[#1A161C]/65 flex flex-wrap items-center justify-between gap-3 text-xs">
      <span className="text-[#574843] dark:text-[#C7B8B0] tabular-nums">
        عرض {start}–{end} من أصل {totalItems} (صفحة {page} من {totalPages})
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          className="px-3 py-1.5 rounded-lg clay-btn-secondary font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          السابق
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          className="px-3 py-1.5 rounded-lg clay-btn-secondary font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          التالي
        </button>
      </div>
    </div>
  );
};

const skeletonBarClass = 'animate-pulse motion-reduce:animate-none bg-[#E5D7C8]/75 dark:bg-[#2F2833] rounded-lg';

export const TableSkeleton: React.FC<{
  rows?: number;
  columns?: number;
  label?: string;
}> = ({ rows = 6, columns = 5, label = 'جارٍ تحميل البيانات...' }) => (
  <div className="clay-card overflow-hidden" role="status" aria-live="polite" aria-label={label}>
    <span className="sr-only">{label}</span>
    <div className="px-4 py-3.5 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/50 dark:bg-[#1A161C]/70 flex items-center gap-4">
      {Array.from({ length: columns }).map((_, colIdx) => (
        <div
          key={colIdx}
          className={`h-3.5 ${skeletonBarClass} ${colIdx === 0 ? 'w-32' : 'flex-1 max-w-[140px]'}`}
        />
      ))}
    </div>
    <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <div key={rowIdx} className="px-4 py-3.5 flex items-center gap-4">
          {Array.from({ length: columns }).map((__, colIdx) => (
            <div
              key={colIdx}
              className={`h-4 ${skeletonBarClass} ${
                colIdx === 0 ? 'w-36' : colIdx === columns - 1 ? 'w-20 mr-auto' : 'flex-1 max-w-[160px]'
              }`}
            />
          ))}
        </div>
      ))}
    </div>
  </div>
);

export const DashboardSkeleton: React.FC = () => (
  <div className="space-y-6" role="status" aria-live="polite" aria-label="جارٍ تحميل لوحة التحكم...">
    <span className="sr-only">جارٍ تحميل لوحة التحكم...</span>
    <div className="clay-card p-6 flex flex-wrap items-center justify-between gap-4">
      <div className="space-y-2.5 flex-1 min-w-[220px]">
        <div className={`h-6 w-52 ${skeletonBarClass}`} />
        <div className={`h-4 w-72 max-w-full ${skeletonBarClass}`} />
      </div>
      <div className="flex gap-2">
        <div className={`h-9 w-28 ${skeletonBarClass} rounded-xl`} />
        <div className={`h-9 w-28 ${skeletonBarClass} rounded-xl`} />
      </div>
    </div>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, idx) => (
        <div key={idx} className="clay-card p-5 space-y-3">
          <div className={`h-3.5 w-24 ${skeletonBarClass}`} />
          <div className={`h-8 w-16 ${skeletonBarClass}`} />
          <div className={`h-3 w-32 max-w-full ${skeletonBarClass}`} />
        </div>
      ))}
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <div className="lg:col-span-2">
        <TableSkeleton rows={5} columns={4} label="جارٍ تحميل جدول الجلسات..." />
      </div>
      <div className="clay-card p-5 space-y-3.5">
        <div className={`h-5 w-36 ${skeletonBarClass}`} />
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="p-3 rounded-xl bg-[#EFE4D8]/45 dark:bg-[#1A161C]/55 space-y-2">
            <div className={`h-4 w-3/4 ${skeletonBarClass}`} />
            <div className={`h-3 w-1/2 ${skeletonBarClass}`} />
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const ModuleViewSkeleton: React.FC = () => (
  <div className="space-y-5" role="status" aria-live="polite" aria-label="جارٍ تحميل القسم...">
    <span className="sr-only">جارٍ تحميل القسم...</span>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-2">
        <div className={`h-6 w-44 ${skeletonBarClass}`} />
        <div className={`h-3.5 w-64 max-w-full ${skeletonBarClass}`} />
      </div>
      <div className={`h-9 w-32 ${skeletonBarClass} rounded-xl`} />
    </div>
    <div className="clay-card p-4 flex flex-wrap gap-3">
      <div className={`h-9 flex-1 min-w-[200px] ${skeletonBarClass} rounded-xl`} />
      <div className={`h-9 w-36 ${skeletonBarClass} rounded-xl`} />
      <div className={`h-9 w-36 ${skeletonBarClass} rounded-xl`} />
    </div>
    <TableSkeleton rows={6} columns={5} />
  </div>
);
