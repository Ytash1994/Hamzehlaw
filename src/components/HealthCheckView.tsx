import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';

interface CacheStat {
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
}

interface HealthPayload {
  ok: boolean;
  status: 'healthy' | 'degraded';
  service: string;
  uptimeSeconds?: number;
  timestamp: string;
  memoryMb?: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
  };
  checks?: {
    firebaseConfigLoaded: boolean;
    geminiConfigured: boolean;
    sentryEnabled: boolean;
    geminiCircuitBreaker: 'closed' | 'open' | 'half_open';
  };
  caches?: {
    aiResponse: CacheStat;
    authSession: CacheStat;
    knownParties: CacheStat;
  };
  rateLimiterActiveUsers?: number;
}

function formatUptime(totalSeconds: number): string {
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} يوم`);
  if (hours > 0) parts.push(`${hours} ساعة`);
  if (mins > 0) parts.push(`${mins} دقيقة`);
  parts.push(`${secs} ثانية`);
  return parts.join(' و ');
}

function calcHitRate(stat: CacheStat): string {
  const total = stat.hits + stat.misses;
  if (total === 0) return '0%';
  return `${Math.round((stat.hits / total) * 100)}%`;
}

export function HealthCheckView() {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);

  const fetchHealth = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    const startedAt = performance.now();
    try {
      const headers: Record<string, string> = {};
      if (auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // Proceed with basic public liveness check
        }
      }
      const res = await fetch('/api/health', {
        cache: 'no-store',
        headers,
        signal: controller.signal,
      });
      const elapsed = Math.round(performance.now() - startedAt);
      setLatencyMs(elapsed);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as HealthPayload;
      setHealth(data);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'تعذّر الاتصال بالخادم.');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, () => {
      void fetchHealth();
    });
    return () => {
      unsub();
      abortRef.current?.abort();
    };
  }, [fetchHealth]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void fetchHealth();
    }, 15_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchHealth]);

  const navigateBack = () => {
    if (window.location.pathname.toLowerCase().startsWith('/health')) {
      window.location.href = '/';
      return;
    }
    window.location.hash = '';
  };

  const isHealthy = health?.status === 'healthy' && !error;

  return (
    <div className="min-h-screen clay-canvas-bg p-4 sm:p-8" dir="rtl">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl clay-card flex items-center justify-center text-[#9E4735]">
              <Activity className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                مراقبة صحة الخادم (Health Check)
              </h1>
              <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
                فحص فوري لجاهزية خادم API والذاكرة والـ Cache وقاطع الدائرة (Circuit Breaker)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#5E4E4A] dark:text-[#D9C7BE] clay-card px-3 py-2 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="accent-[#9E4735]"
              />
              تحديث تلقائي (15ث)
            </label>
            <button
              type="button"
              onClick={() => void fetchHealth()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              فحص الآن
            </button>
            <button
              type="button"
              onClick={navigateBack}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-card text-[#3E322F] dark:text-[#E5D5CC] rounded-xl cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              العودة للمكتب
            </button>
          </div>
        </div>

        {error && (
          <div className="clay-card border border-red-300 dark:border-red-800/60 p-4 flex items-center gap-3 text-red-700 dark:text-red-300">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <div className="text-sm">
              <p className="font-bold">فشل الاتصال بنقطة الفحص /api/health</p>
              <p className="text-xs mt-0.5">{error}</p>
            </div>
          </div>
        )}

        {health && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="clay-card p-5 space-y-2">
                <div className="flex items-center justify-between text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
                  <span>الحالة العامة للخادم</span>
                  {isHealthy ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                  )}
                </div>
                <div
                  className={`text-lg font-bold ${
                    isHealthy ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {isHealthy ? 'سليم ويعمل بكفاءة' : 'يعمل بوضع متدهور (Degraded)'}
                </div>
                <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                  زمن الاستجابة: {latencyMs !== null ? `${latencyMs} ms` : '—'}
                </p>
              </div>

              <div className="clay-card p-5 space-y-2">
                <div className="flex items-center justify-between text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
                  <span>مدة التشغيل المتواصل</span>
                  <Server className="w-4 h-4 text-[#9E4735]" />
                </div>
                <div className="text-base font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                  {typeof health.uptimeSeconds === 'number' ? formatUptime(health.uptimeSeconds) : 'محمية بصلاحية الإدارة'}
                </div>
                <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]" dir="ltr">
                  {health.timestamp}
                </p>
              </div>

              <div className="clay-card p-5 space-y-2">
                <div className="flex items-center justify-between text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
                  <span>استهلاك الذاكرة (Node.js)</span>
                  <Cpu className="w-4 h-4 text-[#9E4735]" />
                </div>
                <div className="text-base font-bold text-[#2D221E] dark:text-[#F4ECE7]" dir="ltr">
                  {health.memoryMb
                    ? `${health.memoryMb.heapUsed} MB / ${health.memoryMb.heapTotal} MB`
                    : '—'}
                </div>
                <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                  {health.memoryMb
                    ? `إجمالي RSS: ${health.memoryMb.rss} MB · مستخدمو AI النشطون: ${health.rateLimiterActiveUsers ?? 0}`
                    : 'سجّل الدخول بحساب المالك أو المحامي الأول لعرض المؤشرات التفصيلية.'}
                </p>
              </div>
            </div>

            {!health.checks && (
              <div className="clay-card p-4 text-xs text-[#6E5F5A] dark:text-[#B6A69E] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#9E4735] shrink-0" />
                <span>المؤشرات التشغيلية التفصيلية محمية وتظهر فقط بعد تسجيل الدخول بحساب المالك أو المحامي الأول.</span>
              </div>
            )}

            {health.checks && (
            <div className="clay-card p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                <ShieldCheck className="w-4 h-4 text-[#9E4735]" />
                جاهزية الخدمات الخارجية والتكاملات
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="clay-recessed p-3 rounded-xl space-y-1">
                  <div className="text-[#6E5F5A] dark:text-[#B6A69E]">إعدادات Firebase</div>
                  <div className="font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                    {health.checks.firebaseConfigLoaded ? 'متصل ومهيّأ' : 'غير مهيّأ'}
                  </div>
                </div>
                <div className="clay-recessed p-3 rounded-xl space-y-1">
                  <div className="text-[#6E5F5A] dark:text-[#B6A69E]">واجهة Gemini AI</div>
                  <div className="font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                    {health.checks.geminiConfigured ? 'مفتاح الخادم مفعّل' : 'غير مفعّل'}
                  </div>
                </div>
                <div className="clay-recessed p-3 rounded-xl space-y-1">
                  <div className="text-[#6E5F5A] dark:text-[#B6A69E]">قاطع الدائرة (Gemini CB)</div>
                  <div className="font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                    {health.checks.geminiCircuitBreaker === 'closed'
                      ? 'مغلق (طبيعي)'
                      : health.checks.geminiCircuitBreaker === 'half_open'
                        ? 'نصف مفتوح (تجربة تعافٍ)'
                        : 'مفتوح (حماية مؤقتة)'}
                  </div>
                </div>
                <div className="clay-recessed p-3 rounded-xl space-y-1">
                  <div className="text-[#6E5F5A] dark:text-[#B6A69E]">رصد الأخطاء (Sentry)</div>
                  <div className="font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                    {health.checks.sentryEnabled ? 'مفعّل' : 'بانتظار SENTRY_DSN'}
                  </div>
                </div>
              </div>
            </div>
            )}

            {health.caches && (
            <div className="clay-card p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-[#2D221E] dark:text-[#F4ECE7]">
                <Database className="w-4 h-4 text-[#9E4735]" />
                كفاءة الذاكرة المؤقتة (In-Memory TTL Caches)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                {[
                  { label: 'استجابات الذكاء الاصطناعي (AI Cache)', stat: health.caches.aiResponse },
                  { label: 'جلسات المصادقة الموثّقة (Auth Cache)', stat: health.caches.authSession },
                  { label: 'أطراف القضايا لتنقيح PII (Parties Cache)', stat: health.caches.knownParties },
                ].map(({ label, stat }) => (
                  <div key={label} className="clay-recessed p-3.5 rounded-xl space-y-1.5">
                    <div className="font-semibold text-[#2D221E] dark:text-[#F4ECE7] flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-[#9E4735] shrink-0" />
                      <span>{label}</span>
                    </div>
                    <div className="flex justify-between text-[#6E5F5A] dark:text-[#B6A69E]">
                      <span>العناصر المخزّنة</span>
                      <span className="font-mono font-semibold">
                        {stat.size} / {stat.maxEntries}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#6E5F5A] dark:text-[#B6A69E]">
                      <span>نسبة الإصابة (Hit Rate)</span>
                      <span className="font-mono font-semibold">{calcHitRate(stat)}</span>
                    </div>
                    <div className="flex justify-between text-[#6E5F5A] dark:text-[#B6A69E]">
                      <span>Hits / Misses</span>
                      <span className="font-mono">
                        {stat.hits} / {stat.misses}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
