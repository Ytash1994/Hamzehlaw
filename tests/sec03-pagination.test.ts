import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchAuthorizedPartiesFromFirestore,
  PartyLookupError,
  runPaginatedFirestoreQueryWithToken,
  type VerifiedUser,
} from '../server';
import { redactPiiServerSide } from '../src/lib/serverPiiGuard';

const DEMO_CONFIG = {
  projectId: 'demo-hamzehlaw',
  apiKey: 'demo-key',
  firestoreDatabaseId: '(default)',
};

function makeOwnerUser(): VerifiedUser {
  return {
    uid: 'owner_1',
    email: 'owner@hamza-law.jo',
    emailVerified: true,
    idToken: 'mock-id-token',
    role: 'owner',
    scope: 'all_office',
    isActive: true,
    canUseAi: true,
    officeAiEnabled: true,
    officeRequirePiiRedaction: true,
  };
}

interface MockFirestoreDoc {
  name: string;
  fields: Record<string, { stringValue?: string; booleanValue?: boolean; arrayValue?: { values: Array<{ stringValue: string }> } }>;
}

/**
 * Simulates Firestore REST `documents:runQuery` with real `__name__` ASC ordering,
 * `startAt` cursor (`before: false`), and `limit` pagination.
 */
function createMockPaginatedFirestoreFetch(
  collections: Record<string, MockFirestoreDoc[]>,
  options: {
    failOnCollectionPage?: { collection: string; pageNumber: number; status?: number; throwNetworkError?: boolean };
    omitCursorNameOnPage?: { collection: string; pageNumber: number };
  } = {}
) {
  const pageCalls: Record<string, number> = {};

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      structuredQuery: {
        from: Array<{ collectionId: string }>;
        limit: number;
        startAt?: { values: Array<{ referenceValue: string }>; before: boolean };
      };
    };

    const collectionId = body.structuredQuery.from[0].collectionId;
    const limitVal = body.structuredQuery.limit;
    const cursorName = body.structuredQuery.startAt?.values?.[0]?.referenceValue;

    pageCalls[collectionId] = (pageCalls[collectionId] ?? 0) + 1;
    const currentPage = pageCalls[collectionId];

    if (
      options.failOnCollectionPage &&
      options.failOnCollectionPage.collection === collectionId &&
      options.failOnCollectionPage.pageNumber === currentPage
    ) {
      if (options.failOnCollectionPage.throwNetworkError) {
        throw new Error('ECONNRESET: simulated network drop on page 2');
      }
      return new Response(JSON.stringify({ error: { message: 'INTERNAL_ERROR' } }), {
        status: options.failOnCollectionPage.status ?? 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const sortedDocs = [...(collections[collectionId] ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name)
    );

    let startIdx = 0;
    if (cursorName) {
      const idx = sortedDocs.findIndex((d) => d.name === cursorName);
      startIdx = idx >= 0 ? idx + 1 : sortedDocs.length;
    }

    const slice = sortedDocs.slice(startIdx, startIdx + limitVal);
    const omitName =
      options.omitCursorNameOnPage &&
      options.omitCursorNameOnPage.collection === collectionId &&
      options.omitCursorNameOnPage.pageNumber === currentPage;

    const payload =
      slice.length === 0
        ? [{ readTime: new Date().toISOString() }]
        : slice.map((d) => ({
            document: omitName ? { fields: d.fields } : { name: d.name, fields: d.fields },
          }));

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  return { mockFetch, pageCalls };
}

function generateClientDocs(count: number): MockFirestoreDoc[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(4, '0');
    return {
      name: `projects/demo-hamzehlaw/databases/(default)/documents/clients/client_${num}`,
      fields: {
        fullName: { stringValue: `عميل رقم ${num} الشرعة` },
        nationalOrCommercialId: { stringValue: `99000${num}1` },
        phone: { stringValue: `07900${num}1` },
        isDeleted: { booleanValue: false },
      },
    };
  });
}

function generateOpponentDocs(count: number): MockFirestoreDoc[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(4, '0');
    return {
      name: `projects/demo-hamzehlaw/databases/(default)/documents/opponents/opp_${num}`,
      fields: {
        fullName: { stringValue: `شركة الخصم رقم ${num} للتجارة` },
        nationalOrCommercialId: { stringValue: `2000${num}9` },
        isDeleted: { booleanValue: false },
      },
    };
  });
}

function generateCaseDocs(count: number): MockFirestoreDoc[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(4, '0');
    return {
      name: `projects/demo-hamzehlaw/databases/(default)/documents/cases/case_${num}`,
      fields: {
        clientNameSnapshot: { stringValue: `موكل قضية رقم ${num}` },
        opponentNamesSnapshot: {
          arrayValue: { values: [{ stringValue: `خصم قضية رقم ${num}` }] },
        },
        isDeleted: { booleanValue: false },
      },
    };
  });
}

describe('SEC-03-B: Complete Firestore Pagination & Fail-Closed Lookup', () => {
  it('paginates completely past 300 records (750 documents across 3 pages) without dropping any record', async () => {
    const clients = generateClientDocs(750);
    const { mockFetch, pageCalls } = createMockPaginatedFirestoreFetch({ clients });

    const docs = await runPaginatedFirestoreQueryWithToken(
      DEMO_CONFIG,
      'mock-token',
      { from: [{ collectionId: 'clients' }] },
      { pageSize: 300, fetchImpl: mockFetch }
    );

    assert.equal(docs.length, 750);
    assert.equal(pageCalls.clients, 3); // 300 + 300 + 150
    assert.equal(docs[0].fields?.fullName?.stringValue, 'عميل رقم 0001 الشرعة');
    assert.equal(docs[299].fields?.fullName?.stringValue, 'عميل رقم 0300 الشرعة');
    assert.equal(docs[300].fields?.fullName?.stringValue, 'عميل رقم 0301 الشرعة');
    assert.equal(docs[749].fields?.fullName?.stringValue, 'عميل رقم 0750 الشرعة');
  });

  it('fetchAuthorizedPartiesFromFirestore loads ALL clients (>300), opponents (>300), and cases (>300) and redacts record #350', async () => {
    const { mockFetch, pageCalls } = createMockPaginatedFirestoreFetch({
      clients: generateClientDocs(350),
      opponents: generateOpponentDocs(320),
      cases: generateCaseDocs(310),
    });

    const parties = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, makeOwnerUser(), {
      pageSize: 300,
      fetchImpl: mockFetch,
    });

    assert.equal(pageCalls.clients, 2);
    assert.equal(pageCalls.opponents, 2);
    assert.equal(pageCalls.cases, 2);
    // 350 clients + 310 case client snapshots
    assert.equal(parties.clients.length, 660);
    // 320 opponents + 310 case opponent snapshots
    assert.equal(parties.opponents.length, 630);

    // Record #350 (previously dropped by hardcoded limit: 300) MUST now be redacted
    const sampleText =
      'يطالب عميل رقم 0350 الشرعة ضد شركة الخصم رقم 0320 للتجارة بشأن القضية الخاصة بـ موكل قضية رقم 0310.';
    const redacted = redactPiiServerSide(sampleText, parties);
    assert.equal(redacted.redactedText.includes('عميل رقم 0350 الشرعة'), false);
    assert.equal(redacted.redactedText.includes('شركة الخصم رقم 0320 للتجارة'), false);
    assert.equal(redacted.redactedText.includes('موكل قضية رقم 0310'), false);
  });

  it('FAILS CLOSED with PartyLookupError when page 2 returns HTTP 500 (never returns partial page 1)', async () => {
    const { mockFetch } = createMockPaginatedFirestoreFetch(
      {
        clients: generateClientDocs(450),
        opponents: generateOpponentDocs(10),
        cases: generateCaseDocs(10),
      },
      { failOnCollectionPage: { collection: 'clients', pageNumber: 2, status: 500 } }
    );

    await assert.rejects(
      () =>
        fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, makeOwnerUser(), {
          pageSize: 300,
          fetchImpl: mockFetch,
        }),
      (err: unknown) =>
        err instanceof PartyLookupError && err.reason === 'PAGINATION_HTTP_ERROR' && err.status === 500
    );
  });

  it('FAILS CLOSED with PartyLookupError when page 2 throws a network error', async () => {
    const { mockFetch } = createMockPaginatedFirestoreFetch(
      {
        clients: generateClientDocs(450),
        opponents: generateOpponentDocs(10),
        cases: generateCaseDocs(10),
      },
      { failOnCollectionPage: { collection: 'clients', pageNumber: 2, throwNetworkError: true } }
    );

    await assert.rejects(
      () =>
        fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, makeOwnerUser(), {
          pageSize: 300,
          fetchImpl: mockFetch,
        }),
      (err: unknown) =>
        err instanceof PartyLookupError && err.reason === 'PAGINATION_NETWORK_ERROR'
    );
  });

  it('FAILS CLOSED when pagination cannot confirm completeness (missing cursor or maxPages exceeded)', async () => {
    const { mockFetch: missingCursorFetch } = createMockPaginatedFirestoreFetch(
      { clients: generateClientDocs(350) },
      { omitCursorNameOnPage: { collection: 'clients', pageNumber: 1 } }
    );

    await assert.rejects(
      () =>
        runPaginatedFirestoreQueryWithToken(
          DEMO_CONFIG,
          'mock-token',
          { from: [{ collectionId: 'clients' }] },
          { pageSize: 300, fetchImpl: missingCursorFetch }
        ),
      (err: unknown) =>
        err instanceof PartyLookupError && err.reason === 'PAGINATION_CURSOR_MISSING'
    );

    const { mockFetch: overflowFetch } = createMockPaginatedFirestoreFetch({
      clients: generateClientDocs(700),
    });

    await assert.rejects(
      () =>
        runPaginatedFirestoreQueryWithToken(
          DEMO_CONFIG,
          'mock-token',
          { from: [{ collectionId: 'clients' }] },
          { pageSize: 300, maxPages: 2, fetchImpl: overflowFetch }
        ),
      (err: unknown) =>
        err instanceof PartyLookupError && err.reason === 'PAGINATION_INCOMPLETE'
    );
  });
});
