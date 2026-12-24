import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Sun,
  Moon,
  CloudSun,
  Cloud,
  CloudFog,
  CloudDrizzle,
  CloudRain,
  CloudLightning,
  Snowflake,
  RefreshCw,
  MapPin,
  Wind,
  Droplets,
  Umbrella,
  AlertCircle,
} from 'lucide-react';
import {
  fetchJordanWeather,
  getJordanCityById,
  JORDAN_CITIES,
  loadSavedWeatherCityId,
  readCachedWeather,
  saveWeatherCityId,
  type WeatherIconKind,
  type WeatherSnapshot,
} from '../lib/weatherService';

function WeatherGlyph({
  kind,
  className = 'w-4 h-4',
}: {
  kind: WeatherIconKind;
  className?: string;
}) {
  switch (kind) {
    case 'sun':
      return <Sun className={`${className} text-[#C98E36] dark:text-[#E6BD74]`} />;
    case 'moon':
      return <Moon className={`${className} text-[#7A6962] dark:text-[#D9C7BE]`} />;
    case 'partly_cloudy':
      return <CloudSun className={`${className} text-[#C98E36] dark:text-[#E6BD74]`} />;
    case 'cloud':
      return <Cloud className={`${className} text-[#7A6962] dark:text-[#C5B3AA]`} />;
    case 'fog':
      return <CloudFog className={`${className} text-[#8E7C74] dark:text-[#B6A69E]`} />;
    case 'drizzle':
      return <CloudDrizzle className={`${className} text-[#527C9E] dark:text-[#8FB8DC]`} />;
    case 'rain':
    case 'heavy_rain':
      return <CloudRain className={`${className} text-[#46729B] dark:text-[#8FB8DC]`} />;
    case 'snow':
      return <Snowflake className={`${className} text-[#5B8FB9] dark:text-[#A8D1F0]`} />;
    case 'thunderstorm':
      return <CloudLightning className={`${className} text-[#9E4735] dark:text-[#DF8671]`} />;
  }
}

const FEATURED_CITIES = JORDAN_CITIES.filter((c) => c.featured);

export const WeatherPopover: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [cityId, setCityId] = useState<string>(() => loadSavedWeatherCityId());
  const [weather, setWeather] = useState<WeatherSnapshot | null>(() =>
    readCachedWeather(loadSavedWeatherCityId())
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadWeather = useCallback(async (targetCityId: string, forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const snap = await fetchJordanWeather(targetCityId, { forceRefresh });
      setWeather(snap);
    } catch {
      setError('تعذّر تحديث حالة الطقس حالياً.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWeather(cityId, false);
  }, [cityId, loadWeather]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const handleSelectCity = (nextCityId: string) => {
    setCityId(nextCityId);
    saveWeatherCityId(nextCityId);
    const cachedNext = readCachedWeather(nextCityId);
    if (cachedNext) {
      setWeather(cachedNext);
    }
  };

  const activeCity = getJordanCityById(cityId);
  const lastUpdatedLabel = weather
    ? new Date(weather.fetchedAtMs).toLocaleTimeString('ar-JO', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`حالة الطقس في ${activeCity.nameAr}`}
        title={`حالة الطقس — ${activeCity.nameAr}`}
        className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9E4735]/50 ${
          open
            ? 'bg-[#EFE4D8] dark:bg-[#2F2731] border-[#9E4735]/35 text-[#2C2422] dark:text-[#F5EDE4]'
            : 'clay-recessed border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#4E3F3B] dark:text-[#E5D5CC] hover:brightness-95'
        }`}
      >
        <WeatherGlyph kind={weather?.icon ?? 'partly_cloudy'} className="w-4 h-4 shrink-0" />
        <span className="text-xs font-bold tabular-nums whitespace-nowrap">
          {weather ? `${weather.temperature}°` : loading ? '…' : '--°'}
        </span>
        <span className="hidden sm:inline text-xs font-medium text-[#6E5F5A] dark:text-[#C5B3AA] max-w-[68px] truncate">
          {activeCity.nameAr}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={`تفاصيل الطقس في ${activeCity.nameAr}`}
          className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:left-0 sm:top-auto sm:mt-2 sm:w-96 clay-card z-50 overflow-hidden"
          dir="rtl"
        >
          {/* Top Bar: Featured City Switcher + All Governorates Select + Refresh */}
          <div className="px-4 pt-3.5 pb-3 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                <MapPin className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#DF8671]" />
                <span>طقس الأردن</span>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="اختيار محافظة أردنية"
                  value={cityId}
                  onChange={(e) => handleSelectCity(e.target.value)}
                  className="text-[11px] font-semibold bg-[#F3EAE0] dark:bg-[#2B242E] text-[#2C2422] dark:text-[#F5EDE4] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-[#9E4735]/40 cursor-pointer"
                >
                  {JORDAN_CITIES.map((city) => (
                    <option key={city.id} value={city.id}>
                      {city.nameAr}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void loadWeather(cityId, true)}
                  disabled={loading}
                  title="تحديث حالة الطقس"
                  aria-label="تحديث حالة الطقس"
                  className="p-1.5 rounded-lg text-[#6E5F5A] dark:text-[#C5B3AA] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1 p-1 rounded-xl clay-recessed">
              {FEATURED_CITIES.map((city) => {
                const active = city.id === cityId;
                return (
                  <button
                    key={city.id}
                    type="button"
                    onClick={() => handleSelectCity(city.id)}
                    className={`py-1.5 px-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#9E4735] text-[#FFF9F2] shadow-sm'
                        : 'text-[#5E4E4A] dark:text-[#C5B3AA] hover:text-[#2C2422] dark:hover:text-[#F5EDE4]'
                    }`}
                  >
                    {city.nameAr}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Body */}
          <div className="p-4 space-y-3.5">
            {error && !weather ? (
              <div className="py-5 text-center space-y-2.5">
                <AlertCircle className="w-6 h-6 mx-auto text-[#9E4735] dark:text-[#DF8671]" />
                <p className="text-xs text-[#5E4E4A] dark:text-[#D9C7BE]">{error}</p>
                <button
                  type="button"
                  onClick={() => void loadWeather(cityId, true)}
                  className="px-3.5 py-1.5 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
                >
                  إعادة المحاولة
                </button>
              </div>
            ) : weather ? (
              <>
                {/* Current Weather Hero */}
                <div className="clay-recessed rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                      {weather.cityNameAr}، الأردن
                      {lastUpdatedLabel && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>تحديث {lastUpdatedLabel}</span>
                        </>
                      )}
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="text-3xl font-extrabold tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
                        {weather.temperature}°C
                      </span>
                      {weather.forecast[0] && (
                        <span className="text-xs font-medium tabular-nums text-[#6E5F5A] dark:text-[#B6A69E]">
                          {weather.forecast[0].tempMax}° / {weather.forecast[0].tempMin}°
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-semibold text-[#4E3F3B] dark:text-[#DFD1C8] mt-1">
                      {weather.descriptionAr}
                      <span aria-hidden="true" className="mx-1.5 text-[#9E8B83]">
                        ·
                      </span>
                      <span className="font-normal text-[#6E5F5A] dark:text-[#B6A69E]">
                        المحسوسة <span className="tabular-nums">{weather.apparentTemperature}°</span>
                      </span>
                    </div>
                  </div>
                  <div className="w-14 h-14 rounded-2xl bg-[#FBF7F2]/90 dark:bg-[#221D24]/80 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-center shrink-0">
                    <WeatherGlyph kind={weather.icon} className="w-8 h-8" />
                  </div>
                </div>

                {/* Clean Unboxed 3-Column Metrics Strip */}
                <div className="grid grid-cols-3 border-y border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 py-2.5 text-center">
                  <div className="px-2 space-y-0.5">
                    <div className="inline-flex items-center justify-center gap-1 text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                      <Wind className="w-3 h-3" />
                      <span>الرياح</span>
                    </div>
                    <div className="text-xs font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
                      {weather.windSpeedKmh} كم/س
                    </div>
                  </div>
                  <div className="px-2 space-y-0.5 border-x border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="inline-flex items-center justify-center gap-1 text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                      <Droplets className="w-3 h-3" />
                      <span>الرطوبة</span>
                    </div>
                    <div className="text-xs font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
                      {weather.humidity}%
                    </div>
                  </div>
                  <div className="px-2 space-y-0.5">
                    <div className="inline-flex items-center justify-center gap-1 text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                      <Umbrella className="w-3 h-3" />
                      <span>المطر</span>
                    </div>
                    <div className="text-xs font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
                      {weather.precipProbabilityToday}%
                    </div>
                  </div>
                </div>

                {/* 5-Day Forecast Strip */}
                {weather.forecast.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">
                      توقعات الأيام الخمسة القادمة
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {weather.forecast.map((day) => (
                        <div
                          key={day.date}
                          className="clay-recessed rounded-xl py-2 px-1 flex flex-col items-center gap-1 text-center"
                          title={`${day.dayNameAr}: ${day.descriptionAr}`}
                        >
                          <span className="text-[10px] font-semibold text-[#4E3F3B] dark:text-[#DFD1C8] truncate max-w-full">
                            {day.dayNameAr}
                          </span>
                          <WeatherGlyph kind={day.icon} className="w-4 h-4 my-0.5" />
                          <span className="text-[10px] font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
                            {day.tempMax}°
                            <span className="font-normal text-[#7A6962] dark:text-[#B6A69E]">
                              /{day.tempMin}°
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {weather.isStale && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 text-center">
                    يتم عرض آخر قراءة محفوظة مؤقتاً لتعذّر الاتصال حالياً.
                  </p>
                )}
              </>
            ) : (
              <div className="py-6 text-center text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
                جارٍ جلب حالة الطقس لـ {activeCity.nameAr}...
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
