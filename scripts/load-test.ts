/**
 * 1,000-Virtual-User Load & Stress Test for Maktabi Al-Qanuni API Server
 *
 * Usage:
 *   npm run test:load
 *
 * Spins up the real Express API application (`createApiApp`) on an ephemeral
 * localhost port with deterministic, zero-cost upstream stubs (simulating
 * 15ms Gemini API latency) and drives 1,000 concurrent virtual users across:
 *   - 450 users hitting GET /api/health
 *   - 250 users hitting GET /api/server-time
 *   - 200 users hitting POST /api/ai/assist with repeated cacheable legal prompts
 *   - 75 users hitting POST /api/ai/assist with unique legal prompts
 *   - 25 burst requests from a single power user (exceeding the 20 req / 10 min limit -> 429)
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp, type VerifiedUser } from '../server';

const TOTAL_VIRTUAL_USERS = 1000;
const CONCURRENCY_WINDOW = 100;
const SIMULATED_GEMINI_LATENCY_MS = 15;

interface RequestOutcome {
  endpoint: 'health' | 'server-time' | 'ai-cached' | 'ai-unique' | 'ai-burst-rl';
  status: number;
  latencyMs: number;
  cached?: boolean;
  error?: string;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 10) / 10;
}

async function runLoadTest() {
  let upstreamGeminiCalls = 0;

  const app = createApiApp({
    authMiddleware: (req, _res, next) => {
      const uidHeader = req.header('x-loadtest-uid') || 'vu_default';
      const user: VerifiedUser = {
        uid: uidHeader,
        email: `${uidHeader}@hamza-law.jo`,
        emailVerified: true,
        idToken: `tok_${uidHeader}`,
        role: 'senior_lawyer',
        scope: 'all_office',
        isActive: true,
        canUseAi: true,
        officeAiEnabled: true,
        officeRequirePiiRedaction: true,
      };
      req.verifiedUser = user;
      next();
    },
    loadKnownParties: async () => ({
      clients: [
        {
          fullName: 'أحمد سامي الزعبي',
          nationalOrCommercialId: '9911002233',
          phone: '0791122334',
        },
      ],
      opponents: [
        {
          fullName: 'شركة الأفق للتجارة العامة',
          nationalOrCommercialId: '200334455',
        },
      ],
    }),
    generateContent: async () => {
      upstreamGeminiCalls += 1;
      await new Promise((r) => setTimeout(r, SIMULATED_GEMINI_LATENCY_MS));
      return {
        text: '## أولاً: المبادئ القانونية العامة\nملخص استرشادي وفق التشريعات الأردنية.',
        candidates: [],
      };
    },
    logger: () => {
      // Keep stdout clean during high-volume load test
    },
  });

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const commonQuestions = [
    'ما هي مدة الاستئناف في القضايا الحقوقية وفق قانون أصول المحاكمات المدنية الأردني؟',
    'ما هي شروط رفع دعوى منع المعارضة في القانون المدني الأردني؟',
    'ما هي مدة تقادم المطالبة بالأجور وفق قانون العمل الأردني؟',
    'ما الفرق بين الوكالة العامة والوكالة الخاصة أمام المحاكم النظامية الأردنية؟',
    'كيف يتم احتساب الفائدة القانونية في القضايا التجارية في الأردن؟',
  ];

  // Build 1,000 virtual user tasks
  const tasks: Array<() => Promise<RequestOutcome>> = [];

  for (let i = 0; i < TOTAL_VIRTUAL_USERS; i++) {
    if (i < 450) {
      tasks.push(async () => {
        const t0 = performance.now();
        try {
          const res = await fetch(`${baseUrl}/api/health`);
          await res.text();
          return { endpoint: 'health', status: res.status, latencyMs: performance.now() - t0 };
        } catch (err) {
          return {
            endpoint: 'health',
            status: 0,
            latencyMs: performance.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });
    } else if (i < 700) {
      tasks.push(async () => {
        const t0 = performance.now();
        try {
          const res = await fetch(`${baseUrl}/api/server-time`);
          await res.text();
          return { endpoint: 'server-time', status: res.status, latencyMs: performance.now() - t0 };
        } catch (err) {
          return {
            endpoint: 'server-time',
            status: 0,
            latencyMs: performance.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });
    } else if (i < 900) {
      const prompt = commonQuestions[i % commonQuestions.length];
      const uid = `vu_cached_${i}`;
      tasks.push(async () => {
        const t0 = performance.now();
        try {
          const res = await fetch(`${baseUrl}/api/ai/assist`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer loadtest',
              'x-loadtest-uid': uid,
            },
            body: JSON.stringify({
              taskType: 'jordan_legislation',
              prompt,
              explicitConsentConfirmed: true,
              piiRedacted: true,
            }),
          });
          const body = (await res.json().catch(() => ({}))) as { cached?: boolean };
          return {
            endpoint: 'ai-cached',
            status: res.status,
            latencyMs: performance.now() - t0,
            cached: Boolean(body.cached),
          };
        } catch (err) {
          return {
            endpoint: 'ai-cached',
            status: 0,
            latencyMs: performance.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });
    } else if (i < 975) {
      const uid = `vu_unique_${i}`;
      tasks.push(async () => {
        const t0 = performance.now();
        try {
          const res = await fetch(`${baseUrl}/api/ai/assist`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer loadtest',
              'x-loadtest-uid': uid,
            },
            body: JSON.stringify({
              taskType: 'draft_memo',
              prompt: `أعدّ مسودة مذكرة قانونية عامة حول البند التعاقدي رقم ${i} في عقود الإيجار التجارية بالأردن.`,
              explicitConsentConfirmed: true,
              piiRedacted: true,
            }),
          });
          const body = (await res.json().catch(() => ({}))) as { cached?: boolean };
          return {
            endpoint: 'ai-unique',
            status: res.status,
            latencyMs: performance.now() - t0,
            cached: Boolean(body.cached),
          };
        } catch (err) {
          return {
            endpoint: 'ai-unique',
            status: 0,
            latencyMs: performance.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });
    } else {
      // 25 burst requests from a single user to verify per-user rate limit (20/10m)
      tasks.push(async () => {
        const t0 = performance.now();
        try {
          const res = await fetch(`${baseUrl}/api/ai/assist`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer loadtest',
              'x-loadtest-uid': 'vu_burst_single_user',
            },
            body: JSON.stringify({
              taskType: 'jordan_legislation',
              prompt: commonQuestions[0],
              explicitConsentConfirmed: true,
              piiRedacted: true,
            }),
          });
          const body = (await res.json().catch(() => ({}))) as { cached?: boolean };
          return {
            endpoint: 'ai-burst-rl',
            status: res.status,
            latencyMs: performance.now() - t0,
            cached: Boolean(body.cached),
          };
        } catch (err) {
          return {
            endpoint: 'ai-burst-rl',
            status: 0,
            latencyMs: performance.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });
    }
  }

  const startMem = process.memoryUsage();
  const startedAt = performance.now();
  const outcomes: RequestOutcome[] = [];
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      outcomes.push(await tasks[idx]());
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY_WINDOW }, () => worker()));

  const totalElapsedMs = performance.now() - startedAt;
  const endMem = process.memoryUsage();

  // Fetch final health snapshot before shutdown
  const healthSnapshot = await fetch(`${baseUrl}/api/health`).then((r) => r.json());

  await new Promise<void>((resolve) => server.close(() => resolve()));

  const latencies = outcomes.map((o) => o.latencyMs).sort((a, b) => a - b);
  const statusCounts: Record<string, number> = {};
  const byEndpoint: Record<string, { count: number; ok: number; rl429: number; err: number; cacheHits: number; latencies: number[] }> = {};

  for (const o of outcomes) {
    statusCounts[String(o.status)] = (statusCounts[String(o.status)] ?? 0) + 1;
    if (!byEndpoint[o.endpoint]) {
      byEndpoint[o.endpoint] = { count: 0, ok: 0, rl429: 0, err: 0, cacheHits: 0, latencies: [] };
    }
    const bucket = byEndpoint[o.endpoint];
    bucket.count += 1;
    bucket.latencies.push(o.latencyMs);
    if (o.status >= 200 && o.status < 300) bucket.ok += 1;
    else if (o.status === 429) bucket.rl429 += 1;
    else bucket.err += 1;
    if (o.cached) bucket.cacheHits += 1;
  }

  const rps = Math.round((outcomes.length / (totalElapsedMs / 1000)) * 10) / 10;
  const cachedEndpoint = byEndpoint['ai-cached'];
  const aiCacheSavings = cachedEndpoint ? cachedEndpoint.cacheHits : 0;

  console.log('\n=== Maktabi Al-Qanuni 1,000-Virtual-User Load Test Report ===');
  console.log(`Virtual Users Simulated : ${TOTAL_VIRTUAL_USERS} (concurrency: ${CONCURRENCY_WINDOW})`);
  console.log(`Total Duration          : ${Math.round(totalElapsedMs)} ms`);
  console.log(`Throughput              : ${rps} req/sec`);
  console.log(`Latency (all requests)  : p50=${percentile(latencies, 50)}ms | p95=${percentile(latencies, 95)}ms | p99=${percentile(latencies, 99)}ms | max=${Math.round(latencies[latencies.length - 1] ?? 0)}ms`);
  console.log(`HTTP Status Breakdown   : ${JSON.stringify(statusCounts)}`);
  console.log(`AI Upstream Calls Made  : ${upstreamGeminiCalls} (AI Cache saved ${aiCacheSavings} redundant Gemini calls out of ${cachedEndpoint?.count ?? 0} repeated prompts)`);
  console.log(`Memory Delta (MB)       : RSS ${(startMem.rss / 1048576).toFixed(1)} -> ${(endMem.rss / 1048576).toFixed(1)} | Heap ${(startMem.heapUsed / 1048576).toFixed(1)} -> ${(endMem.heapUsed / 1048576).toFixed(1)}`);
  console.log('\nPer-Endpoint Breakdown:');
  for (const [ep, b] of Object.entries(byEndpoint)) {
    b.latencies.sort((a, z) => a - z);
    console.log(
      `  - ${ep.padEnd(12)} | total=${String(b.count).padStart(3)} | 2xx=${String(b.ok).padStart(3)} | 429=${String(b.rl429).padStart(2)} | err=${b.err} | cacheHits=${String(b.cacheHits).padStart(3)} | p50=${percentile(b.latencies, 50)}ms | p95=${percentile(b.latencies, 95)}ms`
    );
  }
  console.log('\nFinal /api/health Cache & RateLimiter Snapshot:');
  console.log(JSON.stringify({ caches: healthSnapshot.caches, rateLimiterActiveUsers: healthSnapshot.rateLimiterActiveUsers }, null, 2));

  const unexpectedErrors = outcomes.filter((o) => o.status === 0 || o.status >= 500);
  if (unexpectedErrors.length > 0) {
    console.error(`\nFAIL: ${unexpectedErrors.length} unexpected 5xx/network errors detected.`);
    process.exit(1);
  }
}

runLoadTest().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
