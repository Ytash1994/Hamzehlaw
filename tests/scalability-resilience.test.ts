import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createApiApp,
  fetchAuthorizedPartiesFromFirestore,
  fetchWithRetryAndTimeout,
  TtlCache,
  UpstreamCircuitBreaker,
  type VerifiedUser,
} from '../server';
import { toWebpFileName } from '../src/lib/localAttachmentsDb';

describe('Scalability & Resilience Hardening', () => {
  it('TtlCache expires entries and enforces maxEntries LRU bound', async () => {
    const cache = new TtlCache<string>(2, 40);
    cache.set('a', '1');
    cache.set('b', '2');
    assert.equal(cache.get('a'), '1'); // refreshes 'a' as most recent
    cache.set('c', '3'); // should evict 'b'
    assert.equal(cache.get('b'), undefined);
    assert.equal(cache.get('a'), '1');
    assert.equal(cache.get('c'), '3');

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(cache.get('a'), undefined);
    assert.equal(cache.pruneExpired() >= 0, true);
  });

  it('UpstreamCircuitBreaker opens after threshold failures and recovers after cooldown', async () => {
    const cb = new UpstreamCircuitBreaker(3, 50);
    assert.equal(cb.state, 'closed');
    assert.equal(cb.canExecute(), true);

    cb.recordFailure();
    cb.recordFailure();
    assert.equal(cb.state, 'closed');
    cb.recordFailure();
    assert.equal(cb.state, 'open');
    assert.equal(cb.canExecute(), false);

    await new Promise((r) => setTimeout(r, 65));
    assert.equal(cb.state, 'half_open');
    assert.equal(cb.canExecute(), true);

    cb.recordSuccess();
    assert.equal(cb.state, 'closed');
  });

  it('fetchWithRetryAndTimeout retries transient 503 responses and succeeds', async () => {
    let attempts = 0;
    const mockFetch = (async () => {
      attempts += 1;
      if (attempts < 3) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const res = await fetchWithRetryAndTimeout(
      'https://example.test/ping',
      { method: 'GET' },
      { timeoutMs: 2000, maxRetries: 2, baseDelayMs: 5, fetchImpl: mockFetch }
    );
    assert.equal(res.status, 200);
    assert.equal(attempts, 3);
  });

  it('fetchAuthorizedPartiesFromFirestore applies Firestore REST select field projection', async () => {
    const capturedSelectFields: string[][] = [];
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        structuredQuery?: { select?: { fields?: Array<{ fieldPath: string }> } };
      };
      const fields = (parsed.structuredQuery?.select?.fields ?? []).map((f) => f.fieldPath);
      capturedSelectFields.push(fields);
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    const mockUser: VerifiedUser = {
      uid: 'u_proj_1',
      email: 'lawyer@hamza-law.jo',
      emailVerified: true,
      idToken: 'mock-token',
      role: 'senior_lawyer',
      scope: 'all_office',
      isActive: true,
      canUseAi: true,
      officeAiEnabled: true,
      officeRequirePiiRedaction: true,
    };

    await fetchAuthorizedPartiesFromFirestore(
      { projectId: 'demo-proj', apiKey: 'demo-key', firestoreDatabaseId: '(default)' },
      mockUser,
      { fetchImpl: mockFetch }
    );

    assert.ok(capturedSelectFields.length >= 3);
    for (const fields of capturedSelectFields) {
      assert.ok(fields.length > 0, 'Expected explicit select field projection');
      assert.ok(!fields.includes('notes'), 'Non-PII heavy fields like notes must not be fetched');
      assert.ok(!fields.includes('description'), 'Non-PII heavy fields like description must not be fetched');
    }
    assert.ok(
      capturedSelectFields.some((f) => f.includes('fullName') && f.includes('nationalOrCommercialId')),
      'Expected client/opponent PII projection fields'
    );
  });

  it('toWebpFileName converts raster image extensions to .webp cleanly', () => {
    assert.equal(toWebpFileName('contract_scan.JPG'), 'contract_scan.webp');
    assert.equal(toWebpFileName('evidence.png'), 'evidence.webp');
    assert.equal(toWebpFileName('already.webp'), 'already.webp');
    assert.equal(toWebpFileName('   '), 'image.webp');
  });

  describe('API AI Response Caching, Circuit Breaker & Health Check', () => {
    let server: Server;
    let baseUrl = '';
    let geminiCalls = 0;

    before(async () => {
      const app = createApiApp({
        authMiddleware: (req, _res, next) => {
          const user: VerifiedUser = {
            uid: req.header('x-test-uid') || 'lawyer_cache_1',
            email: 'lawyer@hamza-law.jo',
            emailVerified: true,
            idToken: 'tok',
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
        loadKnownParties: async () => ({ clients: [], opponents: [] }),
        generateContent: async () => {
          geminiCalls += 1;
          return { text: 'إجابة قانونية استرشادية عامة.', candidates: [] };
        },
        logger: () => {},
      });

      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address() as AddressInfo;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('serves repeated identical general AI prompt from cache without calling Gemini twice', async () => {
      geminiCalls = 0;
      const payload = {
        taskType: 'jordan_legislation',
        prompt: 'ما هي مدة الاستئناف في القضايا الحقوقية بالأردن؟',
        explicitConsentConfirmed: true,
        piiRedacted: true,
      };

      const res1 = await fetch(`${baseUrl}/api/ai/assist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', 'x-test-uid': 'u_a' },
        body: JSON.stringify(payload),
      });
      assert.equal(res1.status, 200);
      const data1 = (await res1.json()) as { cached: boolean; text: string };
      assert.equal(data1.cached, false);
      assert.equal(geminiCalls, 1);

      const res2 = await fetch(`${baseUrl}/api/ai/assist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', 'x-test-uid': 'u_b' },
        body: JSON.stringify(payload),
      });
      assert.equal(res2.status, 200);
      const data2 = (await res2.json()) as { cached: boolean; text: string };
      assert.equal(data2.cached, true);
      assert.equal(data2.text, data1.text);
      assert.equal(geminiCalls, 1);
    });

    it('isolates context-bearing AI cache entries per user UID', async () => {
      const beforeCalls = geminiCalls;
      const payload = {
        taskType: 'analyze_facts',
        prompt: 'لخّص وقائع هذه القضية القانونية العامة',
        contextText: 'نزاع تجاري حول عقد توريد بضائع ومواعيد التسليم المتفق عليها.',
        explicitConsentConfirmed: true,
        piiRedacted: true,
      };

      const res1 = await fetch(`${baseUrl}/api/ai/assist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', 'x-test-uid': 'u_private_1' },
        body: JSON.stringify(payload),
      });
      assert.equal(res1.status, 200);
      assert.equal(((await res1.json()) as { cached: boolean }).cached, false);
      assert.equal(geminiCalls, beforeCalls + 1);

      // Different user must NOT get u_private_1's context-scoped cached response
      const res2 = await fetch(`${baseUrl}/api/ai/assist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', 'x-test-uid': 'u_private_2' },
        body: JSON.stringify(payload),
      });
      assert.equal(res2.status, 200);
      assert.equal(((await res2.json()) as { cached: boolean }).cached, false);
      assert.equal(geminiCalls, beforeCalls + 2);
    });

    it('returns minimal liveness publicly and detailed operational metrics when authenticated on GET /api/health', async () => {
      const pubRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(pubRes.status, 200);
      const pubBody = (await pubRes.json()) as Record<string, any>;
      assert.equal(pubBody.ok, true);
      assert.ok(['healthy', 'degraded'].includes(pubBody.status));
      assert.equal(pubBody.memoryMb, undefined);
      assert.equal(pubBody.caches, undefined);

      const authRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Authorization: 'Bearer tok' },
      });
      assert.equal(authRes.status, 200);
      const body = (await authRes.json()) as Record<string, any>;
      assert.equal(body.ok, true);
      assert.ok(['healthy', 'degraded'].includes(body.status));
      assert.equal(typeof body.uptimeSeconds, 'number');
      assert.equal(typeof body.memoryMb?.rss, 'number');
      assert.equal(typeof body.checks?.geminiCircuitBreaker, 'string');
      assert.equal(typeof body.caches?.aiResponse?.hits, 'number');
      assert.ok(body.caches.aiResponse.hits >= 1);
    });

    it('defaults to the lightest model (gemini-3.5-flash-lite) and deduplicates concurrent cold prompts', async () => {
      const beforeCalls = geminiCalls;
      const payload = {
        taskType: 'draft_memo',
        prompt: 'سؤال بارد متزامن لاختبار منع تدافع الطلبات في الكاش.',
        explicitConsentConfirmed: true,
        piiRedacted: true,
      };

      const responses = await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          fetch(`${baseUrl}/api/ai/assist`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer tok',
              'x-test-uid': `u_stampede_${idx}`,
            },
            body: JSON.stringify(payload),
          }).then((r) => r.json() as Promise<{ model: string; cached: boolean; text: string }>)
        )
      );

      assert.equal(geminiCalls, beforeCalls + 1, 'Expected exactly 1 upstream Gemini call for 10 simultaneous identical prompts');
      for (const item of responses) {
        assert.equal(item.model, 'gemini-3.5-flash-lite');
        assert.ok(item.text.length > 0);
      }
      const cachedCount = responses.filter((r) => r.cached).length;
      assert.equal(cachedCount, 9);
    });
  });
});
