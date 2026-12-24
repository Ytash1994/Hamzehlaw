import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenMeteoUrl,
  describeWmoWeatherCode,
  fetchJordanWeather,
  getJordanCityById,
  JORDAN_CITIES,
  loadSavedWeatherCityId,
  saveWeatherCityId,
  WEATHER_CACHE_TTL_MS,
} from '../src/lib/weatherService';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

const SAMPLE_OPEN_METEO_PAYLOAD = {
  current: {
    temperature_2m: 16.4,
    apparent_temperature: 15.1,
    relative_humidity_2m: 52,
    wind_speed_10m: 14.3,
    weather_code: 2,
    is_day: 1,
  },
  daily: {
    time: ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'],
    weather_code: [2, 61, 63, 0, 1],
    temperature_2m_max: [18.2, 13.4, 14.1, 17.8, 19.0],
    temperature_2m_min: [8.7, 6.8, 7.5, 9.1, 10.2],
    precipitation_probability_max: [20, 75, 60, 5, 10],
  },
};

describe('Jordan Weather Service (Open-Meteo)', () => {
  it('covers all 12 Jordanian governorates and persists selected city safely', () => {
    assert.equal(JORDAN_CITIES.length, 12);
    assert.equal(getJordanCityById('amman').nameAr, 'عمّان');
    assert.equal(getJordanCityById('unknown_city').id, 'amman');

    const storage = createMemoryStorage();
    assert.equal(loadSavedWeatherCityId(storage), 'amman');
    saveWeatherCityId('irbid', storage);
    assert.equal(loadSavedWeatherCityId(storage), 'irbid');

    const url = buildOpenMeteoUrl(getJordanCityById('amman'));
    assert.ok(url.startsWith('https://api.open-meteo.com/v1/forecast?'));
    assert.ok(url.includes('timezone=Asia%2FAmman'));
    assert.ok(url.includes('forecast_days=5'));
  });

  it('translates WMO weather codes into accurate Arabic descriptions and icon kinds', () => {
    assert.deepEqual(describeWmoWeatherCode(0, true), { descriptionAr: 'صافٍ ومشمس', icon: 'sun' });
    assert.deepEqual(describeWmoWeatherCode(0, false), { descriptionAr: 'صافٍ', icon: 'moon' });
    assert.deepEqual(describeWmoWeatherCode(2, true), { descriptionAr: 'غائم جزئياً', icon: 'partly_cloudy' });
    assert.deepEqual(describeWmoWeatherCode(61, true), { descriptionAr: 'أمطار خفيفة', icon: 'rain' });
    assert.deepEqual(describeWmoWeatherCode(95, true), { descriptionAr: 'عاصفة رعدية', icon: 'thunderstorm' });
  });

  it('fetches, parses, caches for 20 minutes, and falls back to stale cache on network error', async () => {
    const storage = createMemoryStorage();
    let fetchCalls = 0;

    const mockFetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify(SAMPLE_OPEN_METEO_PAYLOAD), { status: 200 });
    }) as typeof fetch;

    const t0 = 1_700_000_000_000;
    const first = await fetchJordanWeather('amman', {
      nowMs: t0,
      fetchImpl: mockFetch,
      storage,
    });
    assert.equal(fetchCalls, 1);
    assert.equal(first.temperature, 16);
    assert.equal(first.apparentTemperature, 15);
    assert.equal(first.humidity, 52);
    assert.equal(first.windSpeedKmh, 14);
    assert.equal(first.precipProbabilityToday, 20);
    assert.equal(first.forecast.length, 5);
    assert.equal(first.forecast[0].dayNameAr, 'اليوم');
    assert.equal(first.isStale, false);

    // Within 20m TTL -> served from cache without calling Open-Meteo
    const cached = await fetchJordanWeather('amman', {
      nowMs: t0 + WEATHER_CACHE_TTL_MS - 1000,
      fetchImpl: mockFetch,
      storage,
    });
    assert.equal(fetchCalls, 1);
    assert.equal(cached.temperature, 16);
    assert.equal(cached.isStale, false);

    // After TTL expires + upstream fails -> graceful stale fallback
    const failingFetch = (async () => {
      throw new Error('Network offline');
    }) as typeof fetch;
    const stale = await fetchJordanWeather('amman', {
      nowMs: t0 + WEATHER_CACHE_TTL_MS + 1000,
      fetchImpl: failingFetch,
      storage,
    });
    assert.equal(stale.temperature, 16);
    assert.equal(stale.isStale, true);
  });
});
