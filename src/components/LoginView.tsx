import React, { useState } from 'react';
import { Scale, Lock, AlertCircle, User, KeyRound, Eye, EyeOff } from 'lucide-react';
import ammanClayScalesImg from '../assets/images/amman_clay_scales_1797460463039.jpg';
import { inputClass, labelClass } from './UiPrimitives';

interface LoginViewProps {
  onGoogleSignIn: () => void;
  onPasswordSignIn: (username: string, password: string) => void;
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
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [artLoadedError, setArtLoadedError] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    onPasswordSignIn(username.trim(), password);
  };

  return (
    <div
      className="min-h-screen clay-canvas-bg flex items-center justify-center p-4 sm:p-6 lg:p-10"
      dir="rtl"
    >
      <div className="max-w-4xl w-full clay-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Right Column (RTL First): Sculpted Marble Clay Login Panel */}
        <div className="lg:col-span-6 p-6 sm:p-8 lg:p-10 flex flex-col justify-center space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl clay-seal-badge flex items-center justify-center shrink-0">
              <Scale className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold text-[#2C2422] dark:text-[#F5EDE4] tracking-tight">
                مكتبي القانوني
              </h1>
              <p className="text-xs sm:text-sm font-medium text-[#9E4735] dark:text-[#DF8671] mt-0.5 truncate">
                مكتب المحامي حمزه الشرعة — المملكة الأردنية الهاشمية
              </p>
            </div>
          </div>

          {errorMessage && (
            <div className="p-3.5 rounded-2xl bg-red-50/90 dark:bg-red-950/35 border border-red-200 dark:border-red-900 space-y-2 text-xs text-red-800 dark:text-red-200 leading-relaxed overflow-hidden">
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
                    <li>استخدم حساباً مُنشأً مسبقاً من Firebase Authentication ← Users أو سجّل الدخول بحساب Google المصرّح به.</li>
                  </ol>
                </div>
              )}
            </div>
          )}

          {/* Username + Password Form (Firebase Email/Password Auth) */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className={labelClass}>اسم المستخدم</label>
              <div className="relative">
                <User className="w-4 h-4 text-[#8E6F64] dark:text-[#B6A69E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="اسم المستخدم أو البريد الإلكتروني"
                  className={`${inputClass} pr-10 text-left`}
                  dir="ltr"
                />
              </div>
            </div>

            <div>
              <label className={labelClass}>كلمة المرور</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[#8E6F64] dark:text-[#B6A69E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${inputClass} pr-10 pl-10 text-left`}
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 p-1.5 text-[#8E6F64] hover:text-[#2C2422] dark:text-[#B6A69E] dark:hover:text-[#F5EDE4] cursor-pointer rounded-lg transition-colors"
                  title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-xl clay-btn-primary text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Lock className="w-4 h-4" />
              {loading ? 'جارٍ التحقق...' : 'تسجيل الدخول باسم المستخدم'}
            </button>
          </form>

          <div className="relative flex items-center py-0.5">
            <div className="flex-1 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10" />
            <span className="px-3 text-[11px] text-[#7E6D67] dark:text-[#B6A69E]">أو الدخول الرسمي عبر Google</span>
            <div className="flex-1 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10" />
          </div>

          <button
            type="button"
            onClick={onGoogleSignIn}
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl clay-btn-secondary text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            تسجيل الدخول بحساب Google المصرّح به
          </button>

          <div className="pt-2 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#/Law2';
              }}
              className="w-full py-2 px-3 rounded-xl clay-recessed hover:brightness-95 text-xs font-semibold text-[#9E4735] dark:text-[#E5937F] transition-all cursor-pointer"
            >
              فتح أدوات وزارة العدل السريعة (دون مزامنة المكتب)
            </button>
          </div>
        </div>

        {/* Left Column (RTL Second): Sculpted Marble Clay & Rose Sandstone Court Scales Showcase */}
        <div className="lg:col-span-6 p-3 sm:p-4 lg:p-5 bg-[#EFE4D8]/75 dark:bg-[#1B171D] flex flex-col">
          <div className="relative flex-1 min-h-[220px] lg:min-h-[520px] rounded-2xl overflow-hidden border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 shadow-inner bg-gradient-to-br from-[#F4EAE0] via-[#EBDAC9] to-[#DFC8B4] dark:from-[#272129] dark:to-[#18141A]">
            {!artLoadedError ? (
              <img
                src={ammanClayScalesImg}
                alt="ميزان العدالة من الطين الرخامي والحجر الوردي فوق قوس معماري عمّاني"
                referrerPolicy="no-referrer"
                onError={() => setArtLoadedError(true)}
                className="w-full h-full object-cover object-center"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
                <div className="w-20 h-20 rounded-3xl clay-seal-badge flex items-center justify-center">
                  <Scale className="w-10 h-10" />
                </div>
                <div className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                  منظومة العدالة والإدارة القانونية
                </div>
              </div>
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#2C2422]/85 via-[#2C2422]/40 to-transparent p-5 text-white">
              <div className="text-xs font-semibold text-[#F2D9C2]">عمّان — المملكة الأردنية الهاشمية</div>
              <div className="text-sm font-bold mt-0.5 leading-snug">
                إدارة رقمية متكاملة للقضايا، الجلسات، الوكالات، والأتعاب
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
