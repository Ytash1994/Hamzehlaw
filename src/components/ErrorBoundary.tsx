import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { captureClientException } from '../lib/errorMonitoring';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'حدث خطأ غير متوقع في الواجهة.' };
  }

  componentDidCatch(error: Error) {
    captureClientException(error, { boundary: 'app_root' });
    console.error('Application ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center clay-canvas-bg p-6" dir="rtl">
          <div className="max-w-lg w-full clay-card p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-bold">تعذّر عرض هذه الصفحة</h1>
            </div>
            <p className="text-sm text-[#5E4E4A] dark:text-[#D9C7BE] leading-relaxed">
              حدث خلل أثناء معالجة العملية أو التحقق من الصلاحيات. يمكنك إعادة تحميل الصفحة للمتابعة بأمان.
            </p>
            <div className="text-xs font-mono clay-recessed text-[#3E322F] dark:text-[#E5D5CC] p-3 rounded-xl break-all max-h-40 overflow-auto">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold clay-btn-primary rounded-xl cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              إعادة تحميل النظام
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
