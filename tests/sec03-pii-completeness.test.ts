import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  createApiApp,
  fetchAuthorizedPartiesFromFirestore,
  PartyLookupError,
  type VerifiedUser,
} from '../server';
import { redactPiiServerSide } from '../src/lib/serverPiiGuard';

const DEMO_CONFIG = {
  projectId: 'demo-hamzehlaw',
  apiKey: 'demo-key',
  firestoreDatabaseId: '(default)',
};

interface MockFirestoreDoc {
  name: string;
  fields: Record<
    string,
    {
      stringValue?: string;
      booleanValue?: boolean;
      arrayValue?: { values: Array<{ stringValue: string }> };
    }
  >;
}

interface FilterNode {
  fieldFilter?: {
    field: { fieldPath: string };
    op: 'EQUAL' | 'ARRAY_CONTAINS' | 'IN';
    value: {
      stringValue?: string;
      arrayValue?: { values: Array<{ stringValue: string }> };
    };
  };
  compositeFilter?: {
    op: 'AND';
    filters: FilterNode[];
  };
}

function matchesFilter(doc: MockFirestoreDoc, filter?: FilterNode): boolean {
  if (!filter) return true;
  if (filter.compositeFilter) {
    return filter.compositeFilter.filters.every((sub) => matchesFilter(doc, sub));
  }
  const ff = filter.fieldFilter;
  if (!ff) return true;
  const fieldVal = doc.fields[ff.field.fieldPath];
  if (ff.op === 'EQUAL') {
    return fieldVal?.stringValue === ff.value.stringValue;
  }
  if (ff.op === 'ARRAY_CONTAINS') {
    const arr = fieldVal?.arrayValue?.values ?? [];
    return arr.some((v) => v.stringValue === ff.value.stringValue);
  }
  if (ff.op === 'IN') {
    const allowed = (ff.value.arrayValue?.values ?? []).map((v) => v.stringValue);
    return typeof fieldVal?.stringValue === 'string' && allowed.includes(fieldVal.stringValue);
  }
  return false;
}

/**
 * Rules-aware Firestore REST `documents:runQuery` simulator that evaluates real
 * structuredQuery filters (`EQUAL`, `ARRAY_CONTAINS`, `IN`, `AND`) AND enforces
 * exact `firestore.rules` `allow list` policies per caller role/scope.
 */
function createRulesEnforcingFirestoreFetch(
  collections: Record<string, MockFirestoreDoc[]>,
  caller: VerifiedUser,
  options: {
    failWhen?: (queryInfo: {
      collectionId: string;
      where?: FilterNode;
      pageNumber: number;
    }) => { status?: number; throwNetworkError?: boolean } | null;
  } = {}
) {
  const executedQueries: Array<{ collectionId: string; where?: FilterNode; pageNumber: number }> = [];
  const pageCountByKey = new Map<string, number>();

  const isOwner = caller.role === 'owner';
  const allOffice = isOwner || caller.scope === 'all_office';
  const canReadAllClients =
    isOwner ||
    (allOffice && ['senior_lawyer', 'second_lawyer', 'secretary', 'accountant'].includes(caller.role));
  const isScopedClientReader =
    caller.role === 'associate_lawyer' ||
    (!isOwner &&
      !allOffice &&
      ['senior_lawyer', 'second_lawyer', 'secretary', 'accountant'].includes(caller.role));
  const canReadAllOpponentsOrPoas =
    isOwner || (allOffice && ['senior_lawyer', 'second_lawyer', 'secretary'].includes(caller.role));
  const isScopedLegalReader =
    caller.role === 'associate_lawyer' ||
    (!isOwner && !allOffice && ['senior_lawyer', 'second_lawyer', 'secretary'].includes(caller.role));

  function isQueryPermittedByRules(collectionId: string, where?: FilterNode): boolean {
    if (!caller.isActive) return false;
    if (collectionId === 'clients') {
      if (canReadAllClients) return true;
      if (!isScopedClientReader) return false;
      const ff = where?.fieldFilter;
      return Boolean(
        ff &&
          ((ff.field.fieldPath === 'assignedLawyerIds' &&
            ff.op === 'ARRAY_CONTAINS' &&
            ff.value.stringValue === caller.uid) ||
            (ff.field.fieldPath === 'createdBy' &&
              ff.op === 'EQUAL' &&
              ff.value.stringValue === caller.uid))
      );
    }
    if (collectionId === 'opponents' || collectionId === 'power_of_attorneys') {
      if (canReadAllOpponentsOrPoas) return true;
      if (!isScopedLegalReader) return false;
      const ff = where?.fieldFilter;
      return Boolean(
        ff &&
          ((ff.field.fieldPath === 'assignedLawyerIds' &&
            ff.op === 'ARRAY_CONTAINS' &&
            ff.value.stringValue === caller.uid) ||
            (ff.field.fieldPath === 'createdBy' &&
              ff.op === 'EQUAL' &&
              ff.value.stringValue === caller.uid))
      );
    }
    if (collectionId === 'cases') {
      if (isOwner) return true;
      const filters = where?.compositeFilter?.filters ?? (where ? [where] : []);
      const hasConfFilter = filters.some(
        (f) =>
          f.fieldFilter?.field.fieldPath === 'confidentialityLevel' &&
          f.fieldFilter?.op === 'IN' &&
          (f.fieldFilter.value.arrayValue?.values ?? []).every((v) =>
            ['normal', 'restricted'].includes(v.stringValue)
          )
      );
      if (!hasConfFilter) return false;
      if (canReadAllClients) return true;
      if (isScopedClientReader) {
        return filters.some(
          (f) =>
            f.fieldFilter?.field.fieldPath === 'assignedLawyerId' &&
            f.fieldFilter?.op === 'EQUAL' &&
            f.fieldFilter.value.stringValue === caller.uid
        );
      }
      return false;
    }
    return false;
  }

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
    assert.equal(authHeader, `Bearer ${caller.idToken}`, 'Must forward caller ID token to Firestore');

    const body = JSON.parse(String(init?.body ?? '{}')) as {
      structuredQuery: {
        from: Array<{ collectionId: string }>;
        where?: FilterNode;
        limit: number;
        startAt?: { values: Array<{ referenceValue: string }>; before: boolean };
      };
    };

    const collectionId = body.structuredQuery.from[0].collectionId;
    const where = body.structuredQuery.where;
    const queryKey = `${collectionId}:${JSON.stringify(where ?? {})}`;
    const pageNumber = (pageCountByKey.get(queryKey) ?? 0) + 1;
    pageCountByKey.set(queryKey, pageNumber);

    executedQueries.push({ collectionId, where, pageNumber });

    if (options.failWhen) {
      const failSpec = options.failWhen({ collectionId, where, pageNumber });
      if (failSpec) {
        if (failSpec.throwNetworkError) {
          throw new Error(`Simulated network failure on ${collectionId} page ${pageNumber}`);
        }
        return new Response(JSON.stringify({ error: { message: 'SIMULATED_FAILURE' } }), {
          status: failSpec.status ?? 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    if (!isQueryPermittedByRules(collectionId, where)) {
      return new Response(
        JSON.stringify({ error: { code: 403, message: 'PERMISSION_DENIED' } }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const filtered = (collections[collectionId] ?? [])
      .filter((d) => matchesFilter(d, where))
      .sort((a, b) => a.name.localeCompare(b.name));

    const cursorName = body.structuredQuery.startAt?.values?.[0]?.referenceValue;
    let startIdx = 0;
    if (cursorName) {
      const idx = filtered.findIndex((d) => d.name === cursorName);
      startIdx = idx >= 0 ? idx + 1 : filtered.length;
    }

    const slice = filtered.slice(startIdx, startIdx + body.structuredQuery.limit);
    const payload =
      slice.length === 0
        ? [{ readTime: new Date().toISOString() }]
        : slice.map((d) => ({ document: d }));

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  return { mockFetch, executedQueries };
}

function makeUser(overrides: Partial<VerifiedUser>): VerifiedUser {
  return {
    uid: 'user_1',
    email: 'user1@hamza-law.jo',
    emailVerified: true,
    idToken: 'tok_user_1',
    role: 'associate_lawyer',
    scope: 'assigned_only',
    isActive: true,
    canUseAi: true,
    officeAiEnabled: true,
    officeRequirePiiRedaction: true,
    ...overrides,
  };
}

function buildDataset(): Record<string, MockFirestoreDoc[]> {
  return {
    clients: [
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/clients/cl_created_only',
        fields: {
          fullName: { stringValue: 'سامي فؤاد العمري' },
          nationalOrCommercialId: { stringValue: '9881011223' },
          phone: { stringValue: '0791112233' },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/clients/cl_assigned_only',
        fields: {
          fullName: { stringValue: 'نادية حسام الزعبي' },
          nationalOrCommercialId: { stringValue: '9912022334' },
          phone: { stringValue: '0792223344' },
          createdBy: { stringValue: 'owner_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_1' }] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/clients/cl_both_overlap',
        fields: {
          fullName: { stringValue: 'طارق جمال الحديد' },
          nationalOrCommercialId: { stringValue: '9923033445' },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_1' }] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/clients/cl_forbidden_other',
        fields: {
          fullName: { stringValue: 'عميل سري لمحام آخر' },
          nationalOrCommercialId: { stringValue: '9999999991' },
          createdBy: { stringValue: 'owner_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_2' }] } },
          isDeleted: { booleanValue: false },
        },
      },
    ],
    opponents: [
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/opponents/opp_created_only',
        fields: {
          fullName: { stringValue: 'شركة المدار للتجارة' },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/opponents/opp_assigned_only',
        fields: {
          fullName: { stringValue: 'شركة الأفق للمقاولات' },
          createdBy: { stringValue: 'owner_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_1' }] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/opponents/opp_both_overlap',
        fields: {
          fullName: { stringValue: 'مؤسسة الشرق الأوسط' },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_1' }] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/opponents/opp_forbidden',
        fields: {
          fullName: { stringValue: 'خصم خاص غير مصرح' },
          createdBy: { stringValue: 'owner_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_2' }] } },
          isDeleted: { booleanValue: false },
        },
      },
    ],
    power_of_attorneys: [
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/power_of_attorneys/poa_created_only',
        fields: {
          clientNameSnapshot: { stringValue: 'وليد منصور العتوم' },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/power_of_attorneys/poa_duplicate_client',
        fields: {
          clientNameSnapshot: { stringValue: 'طارق جمال الحديد' },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_1' }] } },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/power_of_attorneys/poa_forbidden',
        fields: {
          clientNameSnapshot: { stringValue: 'موكل وكالة محام آخر' },
          createdBy: { stringValue: 'owner_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_2' }] } },
          isDeleted: { booleanValue: false },
        },
      },
    ],
    cases: [
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/cases/case_assoc_1',
        fields: {
          clientNameSnapshot: { stringValue: 'نادية حسام الزعبي' },
          opponentNamesSnapshot: {
            arrayValue: { values: [{ stringValue: 'خصم من قضية assoc_1' }] },
          },
          assignedLawyerId: { stringValue: 'assoc_1' },
          confidentialityLevel: { stringValue: 'normal' },
          createdBy: { stringValue: 'owner_1' },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/cases/case_owner_only',
        fields: {
          clientNameSnapshot: { stringValue: 'موكل قضية سرية للمالك فقط' },
          opponentNamesSnapshot: {
            arrayValue: { values: [{ stringValue: 'خصم سري للمالك فقط' }] },
          },
          assignedLawyerId: { stringValue: 'assoc_1' },
          confidentialityLevel: { stringValue: 'owner_only' },
          createdBy: { stringValue: 'owner_1' },
          isDeleted: { booleanValue: false },
        },
      },
      {
        name: 'projects/demo-hamzehlaw/databases/(default)/documents/cases/case_other',
        fields: {
          clientNameSnapshot: { stringValue: 'موكل قضية لمحام آخر' },
          opponentNamesSnapshot: {
            arrayValue: { values: [{ stringValue: 'خصم قضية لمحام آخر' }] },
          },
          assignedLawyerId: { stringValue: 'assoc_2' },
          confidentialityLevel: { stringValue: 'normal' },
          createdBy: { stringValue: 'owner_1' },
          isDeleted: { booleanValue: false },
        },
      },
    ],
  };
}

describe('SEC-03: Complete PII Data Aligned with Firestore Rules (createdBy + assignedLawyerIds + POAs)', () => {
  it('includes createdBy AND assignedLawyerIds records for scoped associate_lawyer, excludes unauthorized records, and deduplicates overlap', async () => {
    const assoc = makeUser({ uid: 'assoc_1', role: 'associate_lawyer', scope: 'assigned_only' });
    const { mockFetch } = createRulesEnforcingFirestoreFetch(buildDataset(), assoc);

    const parties = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, assoc, {
      fetchImpl: mockFetch,
    });

    const clientNames = parties.clients.map((c) => c.fullName);
    const opponentNames = parties.opponents.map((o) => o.fullName);

    // 1. createdBy-only client, opponent, and POA snapshot MUST be included
    assert.ok(clientNames.includes('سامي فؤاد العمري'), 'createdBy client must be included');
    assert.ok(opponentNames.includes('شركة المدار للتجارة'), 'createdBy opponent must be included');
    assert.ok(clientNames.includes('وليد منصور العتوم'), 'createdBy POA client snapshot must be included');

    // 2. assignedLawyerIds client, opponent, and case snapshot MUST be included
    assert.ok(clientNames.includes('نادية حسام الزعبي'), 'assigned client must be included');
    assert.ok(opponentNames.includes('شركة الأفق للمقاولات'), 'assigned opponent must be included');
    assert.ok(opponentNames.includes('خصم من قضية assoc_1'), 'assigned case opponent snapshot must be included');

    // 3. Unauthorized records MUST NOT appear
    assert.equal(clientNames.includes('عميل سري لمحام آخر'), false);
    assert.equal(opponentNames.includes('خصم خاص غير مصرح'), false);
    assert.equal(clientNames.includes('موكل وكالة محام آخر'), false);
    assert.equal(clientNames.includes('موكل قضية سرية للمالك فقط'), false);
    assert.equal(clientNames.includes('موكل قضية لمحام آخر'), false);

    // 4. Overlapping record (both createdBy AND assignedLawyerIds AND POA) MUST NOT duplicate
    assert.equal(
      clientNames.filter((n) => n === 'طارق جمال الحديد').length,
      1,
      'Overlapping client must appear exactly once'
    );
    assert.equal(
      opponentNames.filter((n) => n === 'مؤسسة الشرق الأوسط').length,
      1,
      'Overlapping opponent must appear exactly once'
    );
    assert.equal(
      clientNames.filter((n) => n === 'نادية حسام الزعبي').length,
      1,
      'Client snapshot already in clients collection must not duplicate'
    );

    // 5. Verify redaction actually masks the createdBy-only client & opponent!
    const redacted = redactPiiServerSide(
      'تقدم الموكل سامي فؤاد العمري رقم 9881011223 ضد شركة المدار للتجارة بموجب وكالة وليد منصور العتوم.',
      parties
    );
    assert.equal(redacted.redactedText.includes('سامي فؤاد العمري'), false);
    assert.equal(redacted.redactedText.includes('9881011223'), false);
    assert.equal(redacted.redactedText.includes('شركة المدار للتجارة'), false);
    assert.equal(redacted.redactedText.includes('وليد منصور العتوم'), false);
  });

  it('FAILS CLOSED and blocks Gemini (HTTP 503 PII_LOOKUP_UNAVAILABLE) if the createdBy query fails even when assignedLawyerIds succeeds', async () => {
    const assoc = makeUser({ uid: 'assoc_1', role: 'associate_lawyer', scope: 'assigned_only' });
    const { mockFetch } = createRulesEnforcingFirestoreFetch(buildDataset(), assoc, {
      failWhen: ({ collectionId, where }) =>
        collectionId === 'clients' && where?.fieldFilter?.field.fieldPath === 'createdBy'
          ? { status: 500 }
          : null,
    });

    let geminiCalled = 0;
    const app = createApiApp({
      authMiddleware: (req, _res, next) => {
        req.verifiedUser = assoc;
        next();
      },
      loadKnownParties: (user) =>
        fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, user, { fetchImpl: mockFetch }),
      generateContent: async () => {
        geminiCalled += 1;
        return { text: 'should never happen' };
      },
      logger: () => {},
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/ai/assist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskType: 'analyze_facts',
          prompt: 'طلب تحليل قانوني لوقائع قضية سامي فؤاد العمري.',
          explicitConsentConfirmed: true,
          piiRedacted: true,
        }),
      });
      const json = (await res.json()) as { reasonCode?: string };
      assert.equal(res.status, 503);
      assert.equal(json.reasonCode, 'PII_LOOKUP_UNAVAILABLE');
      assert.equal(geminiCalled, 0, 'Gemini MUST NEVER be called when createdBy lookup fails');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('paginates BOTH createdBy (>300) AND assignedLawyerIds (>300) completely and deduplicates overlap across pages', async () => {
    const assoc = makeUser({ uid: 'assoc_1', role: 'associate_lawyer', scope: 'assigned_only' });
    const clients: MockFirestoreDoc[] = [];

    // 320 createdBy-only clients
    for (let i = 1; i <= 320; i += 1) {
      const num = String(i).padStart(4, '0');
      clients.push({
        name: `projects/demo-hamzehlaw/databases/(default)/documents/clients/c_created_${num}`,
        fields: {
          fullName: { stringValue: `عميل منشأ رقم ${num}` },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [] } },
          isDeleted: { booleanValue: false },
        },
      });
    }
    // 320 assigned-only clients
    for (let i = 1; i <= 320; i += 1) {
      const num = String(i).padStart(4, '0');
      clients.push({
        name: `projects/demo-hamzehlaw/databases/(default)/documents/clients/c_assigned_${num}`,
        fields: {
          fullName: { stringValue: `عميل مسند رقم ${num}` },
          createdBy: { stringValue: 'owner_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_1' }] } },
          isDeleted: { booleanValue: false },
        },
      });
    }
    // 25 overlapping clients matching BOTH filters
    for (let i = 1; i <= 25; i += 1) {
      const num = String(i).padStart(4, '0');
      clients.push({
        name: `projects/demo-hamzehlaw/databases/(default)/documents/clients/c_both_${num}`,
        fields: {
          fullName: { stringValue: `عميل مشترك رقم ${num}` },
          createdBy: { stringValue: 'assoc_1' },
          assignedLawyerIds: { arrayValue: { values: [{ stringValue: 'assoc_1' }] } },
          isDeleted: { booleanValue: false },
        },
      });
    }

    const { mockFetch } = createRulesEnforcingFirestoreFetch(
      { clients, opponents: [], power_of_attorneys: [], cases: [] },
      assoc
    );

    const parties = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, assoc, {
      pageSize: 300,
      fetchImpl: mockFetch,
    });

    // Total unique clients = 320 + 320 + 25 = 665 (ZERO dropped, ZERO duplicated!)
    assert.equal(parties.clients.length, 665);
    const names = new Set(parties.clients.map((c) => c.fullName));
    assert.equal(names.has('عميل منشأ رقم 0320'), true);
    assert.equal(names.has('عميل مسند رقم 0320'), true);
    assert.equal(names.has('عميل مشترك رقم 0025'), true);
  });

  it('enforces exact role & scope matrix across ALL 5 roles without widening access for any role', async () => {
    const dataset = buildDataset();

    // 1. owner (all_office): gets EVERYTHING including owner_only case
    const owner = makeUser({ uid: 'owner_1', role: 'owner', scope: 'all_office' });
    const ownerRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, owner, {
      fetchImpl: createRulesEnforcingFirestoreFetch(dataset, owner).mockFetch,
    });
    assert.ok(ownerRes.clients.some((c) => c.fullName === 'موكل قضية سرية للمالك فقط'));
    assert.ok(ownerRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'));

    // 2. senior_lawyer (all_office): gets all clients/opponents/POAs and non-owner_only cases
    const seniorAll = makeUser({ uid: 'senior_1', role: 'senior_lawyer', scope: 'all_office' });
    const seniorAllRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, seniorAll, {
      fetchImpl: createRulesEnforcingFirestoreFetch(dataset, seniorAll).mockFetch,
    });
    assert.ok(seniorAllRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'));
    assert.equal(
      seniorAllRes.clients.some((c) => c.fullName === 'موكل قضية سرية للمالك فقط'),
      false
    );

    // 3. senior_lawyer (assigned_only): strictly scoped to createdBy + assignedLawyerIds
    const seniorScoped = makeUser({ uid: 'assoc_1', role: 'senior_lawyer', scope: 'assigned_only' });
    const seniorScopedRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, seniorScoped, {
      fetchImpl: createRulesEnforcingFirestoreFetch(dataset, seniorScoped).mockFetch,
    });
    assert.ok(seniorScopedRes.clients.some((c) => c.fullName === 'سامي فؤاد العمري'));
    assert.equal(seniorScopedRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'), false);

    // 3b. second_lawyer (all_office) vs second_lawyer (assigned_only)
    const secondAll = makeUser({ uid: 'second_1', role: 'second_lawyer', scope: 'all_office' });
    const secondAllRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, secondAll, {
      fetchImpl: createRulesEnforcingFirestoreFetch(dataset, secondAll).mockFetch,
    });
    assert.ok(secondAllRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'));
    assert.equal(
      secondAllRes.clients.some((c) => c.fullName === 'موكل قضية سرية للمالك فقط'),
      false
    );

    const secondScoped = makeUser({ uid: 'assoc_1', role: 'second_lawyer', scope: 'assigned_only' });
    const secondScopedRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, secondScoped, {
      fetchImpl: createRulesEnforcingFirestoreFetch(dataset, secondScoped).mockFetch,
    });
    assert.ok(secondScopedRes.clients.some((c) => c.fullName === 'سامي فؤاد العمري'));
    assert.equal(secondScopedRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'), false);

    // 4. associate_lawyer with misconfigured scope='all_office': STILL strictly scoped!
    const assocMisconfig = makeUser({
      uid: 'assoc_1',
      role: 'associate_lawyer',
      scope: 'all_office',
    });
    const assocMisconfigRes = await fetchAuthorizedPartiesFromFirestore(
      DEMO_CONFIG,
      assocMisconfig,
      { fetchImpl: createRulesEnforcingFirestoreFetch(dataset, assocMisconfig).mockFetch }
    );
    assert.ok(assocMisconfigRes.clients.some((c) => c.fullName === 'سامي فؤاد العمري'));
    assert.equal(
      assocMisconfigRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'),
      false
    );

    // 5. secretary (all_office) vs secretary (assigned_only)
    const secAll = makeUser({ uid: 'sec_1', role: 'secretary', scope: 'all_office' });
    const secAllRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, secAll, {
      fetchImpl: createRulesEnforcingFirestoreFetch(dataset, secAll).mockFetch,
    });
    assert.ok(secAllRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'));
    assert.ok(secAllRes.opponents.some((o) => o.fullName === 'خصم خاص غير مصرح'));

    const secScoped = makeUser({ uid: 'assoc_1', role: 'secretary', scope: 'assigned_only' });
    const secScopedRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, secScoped, {
      fetchImpl: createRulesEnforcingFirestoreFetch(dataset, secScoped).mockFetch,
    });
    assert.ok(secScopedRes.clients.some((c) => c.fullName === 'سامي فؤاد العمري'));
    assert.equal(secScopedRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'), false);

    // 6. accountant (all_office) vs accountant (assigned_only): MUST NOT query opponents or POAs
    const accAll = makeUser({ uid: 'acc_1', role: 'accountant', scope: 'all_office' });
    const accAllHarness = createRulesEnforcingFirestoreFetch(dataset, accAll);
    const accAllRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, accAll, {
      fetchImpl: accAllHarness.mockFetch,
    });
    assert.ok(accAllRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'));
    assert.equal(
      accAllHarness.executedQueries.some(
        (q) => q.collectionId === 'opponents' || q.collectionId === 'power_of_attorneys'
      ),
      false,
      'Accountant must never query opponents or power_of_attorneys'
    );

    const accScoped = makeUser({ uid: 'assoc_1', role: 'accountant', scope: 'assigned_only' });
    const accScopedHarness = createRulesEnforcingFirestoreFetch(dataset, accScoped);
    const accScopedRes = await fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, accScoped, {
      fetchImpl: accScopedHarness.mockFetch,
    });
    assert.ok(accScopedRes.clients.some((c) => c.fullName === 'سامي فؤاد العمري'));
    assert.equal(accScopedRes.clients.some((c) => c.fullName === 'عميل سري لمحام آخر'), false);
    assert.equal(
      accScopedHarness.executedQueries.some(
        (q) => q.collectionId === 'opponents' || q.collectionId === 'power_of_attorneys'
      ),
      false
    );

    // 7. inactive / unknown role fails closed
    const inactive = makeUser({ uid: 'x', role: 'senior_lawyer', isActive: false });
    await assert.rejects(
      () =>
        fetchAuthorizedPartiesFromFirestore(DEMO_CONFIG, inactive, {
          fetchImpl: createRulesEnforcingFirestoreFetch(dataset, inactive).mockFetch,
        }),
      (err: unknown) => err instanceof PartyLookupError && err.reason === 'UNAUTHORIZED_ROLE'
    );
  });
});
