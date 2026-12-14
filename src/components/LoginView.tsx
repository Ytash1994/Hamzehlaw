import React, { useState } from 'react';
import { Scale, ShieldCheck, Lock, AlertCircle, User, KeyRound } from 'lucide-react';
import { inputClass, labelClass } from './UiPrimitives';

interface LoginViewProps {
  onGoogleSignIn: () => void;
  onPasswordSignIn: (username: string, password: string, mode: 'login' | 'register_admin') => void;
  loading: boolean;
  errorMessage?: string | null;
  needsConsoleEnableHint?: boolean;
}

export const LoginView: React.FC<LoginViewProps> = ({
  onGoogleSignIn,
  onPasswordSignIn,
  loading,
  errorMessage,
  needsConsoleEnableHint,
}) => {
  const [username, setUsername] = useState('Admin');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'register_admin'>('login');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    onPasswordSignIn(username.trim(), password, mode);
  };

  return (
    <div
      className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="w-12 h-12 rounded-xl bg-[#1E3A5F] text-amber-200 flex items-center justify-center">
            <Scale className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">مكتبي القانوني</h1>
            <p className="text-sm font-medium text-[#1E3A5F] dark:text-sky-400 mt-0.5">
              مكتب المحامي حمزه الشرعة — المملكة الأردنية الهاشمية
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-2 text-xs text-red-700 dark:text-red-300 leading-relaxed overflow-hidden">
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words min-w-0 overflow-x-auto">{errorMessage}</span>
            </div>
            {needsConsoleEnableHint && (
              <div className="pt-1.5 border-t border-red-200/70 dark:border-red-900 text-[11px] space-y-1">
                <div className="font-semibold">لتفعيل الدخول باسم المستخدم وكلمة المرور في Firebase:</div>
                <ol className="list-decimal list-inside space-y-0.5">
                  <li>افتح لوحة Firebase Console ← Authentication ← Sign-in method.</li>
                  <li>فعّل مزوّد <strong>Email/Password</strong> ثم اضغط Save.</li>
                  <li>عد إلى هنا واختر «تفعيل حساب Admin لأول مرة» لتسجيل كلمة المرور.</li>
                </ol>
              </div>
            )}
          </div>
        )}

        {/* Username + Password Form (Firebase Email/Password Auth for Trial Admin) */}
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              دخول (Admin)
            </button>
            <button
              type="button"
              onClick={() => setMode('register_admin')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'register_admin'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              تفعيل Admin لأول مرة
            </button>
          </div>

          <div>
            <label className={labelClass}>اسم المستخدم</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Admin"
                className={`${inputClass} pr-9 text-left`}
                dir="ltr"
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>كلمة المرور</label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={`${inputClass} pr-9 text-left`}
                dir="ltr"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Lock className="w-4 h-4" />
            {loading
              ? 'جارٍ التحقق...'
              : mode === 'login'
                ? 'تسجيل الدخول باسم المستخدم'
                : 'إنشاء وتفعيل حساب Admin الآن'}
          </button>
        </form>

        <div className="relative flex items-center py-1">
          <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
          <span className="px-3 text-[11px] text-slate-400">أو الدخول الرسمي عبر Google</span>
          <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
        </div>

        <button
          type="button"
          onClick={onGoogleSignIn}
          disabled={loading}
          className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          تسجيل الدخول بحساب Google المصرّح به
        </button>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>مصادقة Firebase Auth مشفّرة بدون حفظ كلمات مرور داخل الكود.</span>
          </div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>قواعد أمان Default Deny وعزل صلاحيات حسب الدور (1–5 مستخدمين).</span>
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#/Law2';
              }}
              className="w-full py-2 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-[#1E3A5F] dark:text-amber-300 transition-colors cursor-pointer"
            >
              فتح المشروع الفرعي المستقل: Law2 (بوابة وزارة العدل)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
