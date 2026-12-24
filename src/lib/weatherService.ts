export type WeatherIconKind =
  | 'sun'
  | 'moon'
  | 'partly_cloudy'
  | 'cloud'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'heavy_rain'
  | 'snow'
  | 'thunderstorm';

export interface JordanCity {
  id: string;
  nameAr: string;
  latitude: number;
  longitude: number;
  featured?: boolean;
}

export interface WeatherForecastDay {
  date: string;
  dayNameAr: string;
  weatherCode: number;
  descriptionAr: string;
  icon: WeatherIconKind;
  tempMax: number;
  tempMin: number;
  precipProbability: number;
}

export interface WeatherSnapshot {
  cityId: string;
  cityNameAr: string;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windSpeedKmh: number;
  precipProbabilityToday: number;
  weatherCode: number;
  descriptionAr: string;
  icon: WeatherIconKind;
  isDay: boolean;
  forecast: WeatherForecastDay[];
  fetchedAtMs: number;
  isStale?: boolean;
}

export const JORDAN_CITIES: JordanCity[] = [
  { id: 'amman', nameAr: 'عمّان', latitude: 31.9539, longitude: 35.9106, featured: true },
  { id: 'irbid', nameAr: 'إربد', latitude: 32.5568, longitude: 35.8469, featured: true },
  { id: 'zarqa', nameAr: 'الزرقاء', latitude: 32.0728, longitude: 36.088, featured: true },
  { id: 'aqaba', nameAr: 'العقبة', latitude: 29.5321, longitude: 35.0063, featured: true },
  { id: 'salt', nameAr: 'السلط', latitude: 32.0392, longitude: 35.7272 },
  { id: 'karak', nameAr: 'الكرك', latitude: 31.1853, longitude: 35.7048 },
  { id: 'madaba', nameAr: 'مأدبا', latitude: 31.7197, longitude: 35.7956 },
  { id: 'jerash', nameAr: 'جرش', latitude: 32.2747, longitude: 35.8961 },
  { id: 'ajloun', nameAr: 'عجلون', latitude: 32.3326, longitude: 35.7517 },
  { id: 'mafraq', nameAr: 'المفرق', latitude: 32.3429, longitude: 36.208 },
  { id: 'tafilah', nameAr: 'الطفيلة', latitude: 30.8375, longitude: 35.6044 },
  { id: 'maan', nameAr: 'معان', latitude: 30.1927, longitude: 35.7342 },
];

export const DEFAULT_CITY_ID = 'amman';
export const WEATHER_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes
const SELECTED_CITY_STORAGE_KEY = 'maktabi_weather_city_v1';
const WEATHER_CACHE_PREFIX = 'maktabi_weather_cache_v1:';
const WEATHER_FETCH_TIMEOUT_MS = 8000;

const ARABIC_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export function getJordanCityById(cityId: string): JordanCity {
  return JORDAN_CITIES.find((c) => c.id === cityId) ?? JORDAN_CITIES[0];
}

export function loadSavedWeatherCityId(storage?: Pick<Storage, 'getItem'> | null): string {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return DEFAULT_CITY_ID;
  try {
    const saved = store.getItem(SELECTED_CITY_STORAGE_KEY);
    if (saved && JORDAN_CITIES.some((c) => c.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_CITY_ID;
}

export function saveWeatherCityId(cityId: string, storage?: Pick<Storage, 'setItem'> | null): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    const valid = getJordanCityById(cityId).id;
    store.setItem(SELECTED_CITY_STORAGE_KEY, valid);
  } catch {
    // Ignore storage access errors
  }
}

export function describeWmoWeatherCode(
  code: number,
  isDay = true
): { descriptionAr: string; icon: WeatherIconKind } {
  if (code === 0) {
    return { descriptionAr: isDay ? 'صافٍ ومشمس' : 'صافٍ', icon: isDay ? 'sun' : 'moon' };
  }
  if (code === 1) {
    return { descriptionAr: isDay ? 'مشمس غالباً' : 'صافٍ غالباً', icon: isDay ? 'sun' : 'moon' };
  }
  if (code === 2) {
    return { descriptionAr: 'غائم جزئياً', icon: 'partly_cloudy' };
  }
  if (code === 3) {
    return { descriptionAr: 'غائم كلياً', icon: 'cloud' };
  }
  if (code === 45 || code === 48) {
    return { descriptionAr: 'ضباب أو غبار خفيف', icon: 'fog' };
  }
  if (code >= 51 && code <= 57) {
    return { descriptionAr: 'رذاذ خفيف', icon: 'drizzle' };
  }
  if (code === 61 || code === 80) {
    return { descriptionAr: 'أمطار خفيفة', icon: 'rain' };
  }
  if (code === 63 || code === 81 || code === 66) {
    return { descriptionAr: 'أمطار متوسطة', icon: 'rain' };
  }
  if (code === 65 || code === 67 || code === 82) {
    return { descriptionAr: 'أمطار غزيرة', icon: 'heavy_rain' };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { descriptionAr: 'تساقط ثلوج', icon: 'snow' };
  }
  if (code === 95 || code === 96 || code === 99) {
    return { descriptionAr: 'عاصفة رعدية', icon: 'thunderstorm' };
  }
  return { descriptionAr: 'أجواء معتدلة', icon: 'partly_cloudy' };
}

export function formatArabicWeekday(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return ARABIC_WEEKDAYS[dt.getUTCDay()] ?? isoDate;
}

export function buildOpenMeteoUrl(city: JordanCity): string {
  const params = new URLSearchParams({
    latitude: String(city.latitude),
    longitude: String(city.longitude),
    current:
      'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'Asia/Amman',
    forecast_days: '5',
  });
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

interface RawOpenMeteoResponse {
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    weather_code?: number;
    is_day?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
  };
}

export function parseOpenMeteoResponse(
  city: JordanCity,
  raw: RawOpenMeteoResponse,
  nowMs = Date.now()
): WeatherSnapshot {
  const current = raw.current;
  const daily = raw.daily;
  if (!current || typeof current.temperature_2m !== 'number') {
    throw new Error('استجابة الطقس غير مكتملة.');
  }

  const isDay = current.is_day !== 0;
  const currentCode = Number.isFinite(current.weather_code) ? Number(current.weather_code) : 0;
  const currentDesc = describeWmoWeatherCode(currentCode, isDay);

  const times = Array.isArray(daily?.time) ? daily.time : [];
  const forecast: WeatherForecastDay[] = times.slice(0, 5).map((date, idx) => {
    const dayCode = Number(daily?.weather_code?.[idx] ?? 0);
    const dayDesc = describeWmoWeatherCode(dayCode, true);
    return {
      date,
      dayNameAr: idx === 0 ? 'اليوم' : formatArabicWeekday(date),
      weatherCode: dayCode,
      descriptionAr: dayDesc.descriptionAr,
      icon: dayDesc.icon,
      tempMax: Math.round(Number(daily?.temperature_2m_max?.[idx] ?? current.temperature_2m)),
      tempMin: Math.round(Number(daily?.temperature_2m_min?.[idx] ?? current.temperature_2m)),
      precipProbability: Math.max(
        0,
        Math.min(100, Math.round(Number(daily?.precipitation_probability_max?.[idx] ?? 0)))
      ),
    };
  });

  return {
    cityId: city.id,
    cityNameAr: city.nameAr,
    temperature: Math.round(current.temperature_2m),
    apparentTemperature: Math.round(
      typeof current.apparent_temperature === 'number'
        ? current.apparent_temperature
        : current.temperature_2m
    ),
    humidity: Math.max(0, Math.min(100, Math.round(Number(current.relative_humidity_2m ?? 0)))),
    windSpeedKmh: Math.max(0, Math.round(Number(current.wind_speed_10m ?? 0))),
    precipProbabilityToday: forecast[0]?.precipProbability ?? 0,
    weatherCode: currentCode,
    descriptionAr: currentDesc.descriptionAr,
    icon: currentDesc.icon,
    isDay,
    forecast,
    fetchedAtMs: nowMs,
    isStale: false,
  };
}

export function readCachedWeather(
  cityId: string,
  storage?: Pick<Storage, 'getItem'> | null
): WeatherSnapshot | null {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return null;
  try {
    const raw = store.getItem(`${WEATHER_CACHE_PREFIX}${cityId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WeatherSnapshot;
    if (
      !parsed ||
      typeof parsed.temperature !== 'number' ||
      typeof parsed.fetchedAtMs !== 'number' ||
      !Array.isArray(parsed.forecast)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedWeather(
  snapshot: WeatherSnapshot,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    store.setItem(`${WEATHER_CACHE_PREFIX}${snapshot.cityId}`, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchJordanWeather(
  cityId: string,
  options: {
    forceRefresh?: boolean;
    nowMs?: number;
    fetchImpl?: typeof fetch;
    storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    timeoutMs?: number;
  } = {}
): Promise<WeatherSnapshot> {
  const city = getJordanCityById(cityId);
  const nowMs = options.nowMs ?? Date.now();
  const cached = readCachedWeather(city.id, options.storage);

  if (!options.forceRefresh && cached && nowMs - cached.fetchedAtMs < WEATHER_CACHE_TTL_MS) {
    return { ...cached, isStale: false };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? WEATHER_FETCH_TIMEOUT_MS
  );

  try {
    const res = await fetchFn(buildOpenMeteoUrl(city), {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`تعذّر جلب حالة الطقس (HTTP ${res.status}).`);
    }
    const json = (await res.json()) as RawOpenMeteoResponse;
    const snapshot = parseOpenMeteoResponse(city, json, nowMs);
    writeCachedWeather(snapshot, options.storage);
    return snapshot;
  } catch (err) {
    if (cached) {
      return { ...cached, isStale: true };
    }
    throw err instanceof Error ? err : new Error('تعذّر الاتصال بخدمة الطقس حالياً.');
  } finally {
    clearTimeout(timeoutId);
  }
}
