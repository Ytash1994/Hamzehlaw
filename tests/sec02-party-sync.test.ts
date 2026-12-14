import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextAssignedLawyerIds,
  executePartyAssignmentSync,
  hasAssignmentStructureChanged,
  MAX_ASSIGNED_LAWYERS_PER_PARTY,
  planCasePartyAssignmentDiffs,
  type CasePartySnapshot,
  type PartyAssignmentStore,
  type PartyCollection,
} from '../src/lib/partyAssignmentSync';

class InMemoryPartyStore implements PartyAssignmentStore {
  docs = new Map<string, string[]>();
  failReads = new Set<string>();
  failWrites = new Set<string>();
  writeCount = 0;

  seed(collection: PartyCollection, id: string, assignedLawyerIds: string[]) {
    this.docs.set(`${collection}:${id}`, [...assignedLawyerIds]);
  }

  read(collection: PartyCollection, id: string): string[] | undefined {
    return this.docs.get(`${collection}:${id}`);
  }

  async getAssignedLawyerIds(collection: PartyCollection, id: string) {
    const key = `${collection}:${id}`;
    if (this.failReads.has(key)) {
      throw new Error(`Simulated read failure for ${key}`);
    }
    if (!this.docs.has(key)) {
      return { exists: false, assignedLawyerIds: [] };
    }
    return { exists: true, assignedLawyerIds: [...(this.docs.get(key) ?? [])] };
  }

  async setAssignedLawyerIds(
    collection: PartyCollection,
    id: string,
    nextAssignedLawyerIds: string[]
  ) {
    const key = `${collection}:${id}`;
    if (this.failWrites.has(key)) {
      throw new Error(`Simulated write permission-denied for ${key}`);
    }
    this.writeCount += 1;
    this.docs.set(key, [...nextAssignedLawyerIds]);
  }
}

describe('SEC-02: Case Party Assignment Sync & Revocation', () => {
  it('adds assigned lawyer to client, opponents, and POA on case creation while preserving existing lawyers', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_other']);
    store.seed('opponents', 'o1', []);
    store.seed('opponents', 'o2', ['lawyer_other']);
    store.seed('power_of_attorneys', 'poa1', []);

    const newCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(null, newCase, []);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    assert.equal(res.failures.length, 0);
    assert.equal(res.updatedCount, 4);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other', 'lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o2'), ['lawyer_other', 'lawyer_1']);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), ['lawyer_1']);
  });

  it('revokes previous lawyer when reassigned to another lawyer and no other active case remains', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1', 'lawyer_other']);
    store.seed('opponents', 'o1', ['lawyer_1']);
    store.seed('power_of_attorneys', 'poa1', ['lawyer_1', 'lawyer_other']);

    const prevCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    const nextCase: CasePartySnapshot = {
      ...prevCase,
      assignedLawyerId: 'lawyer_2',
    };

    // Another case exists for lawyer_1 on c1, but it is soft-deleted -> must NOT keep access!
    const deletedOtherCase: CasePartySnapshot = {
      id: 'case_deleted',
      clientId: 'c1',
      opponentIds: ['o1'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: true,
    };

    const diffs = planCasePartyAssignmentDiffs(prevCase, nextCase, [prevCase, deletedOtherCase]);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other', 'lawyer_2']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_2']);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), ['lawyer_other', 'lawyer_2']);
  });

  it('PRESERVES previous lawyer access on parties shared with another active case while revoking unshared parties', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1', 'lawyer_3']);
    store.seed('opponents', 'o1', ['lawyer_1']);
    store.seed('opponents', 'o2', ['lawyer_1']);
    store.seed('power_of_attorneys', 'poa1', ['lawyer_1']);

    const prevCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    const nextCase: CasePartySnapshot = {
      ...prevCase,
      assignedLawyerId: 'lawyer_2',
    };
    // lawyer_1 is STILL actively assigned to case2 involving c1 and o1 (NOT o2, NOT poa1)
    const otherActiveCase: CasePartySnapshot = {
      id: 'case2',
      clientId: 'c1',
      opponentIds: ['o1'],
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(prevCase, nextCase, [prevCase, otherActiveCase]);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    // c1 & o1 keep lawyer_1 AND add lawyer_2 (and preserve lawyer_3 on c1)
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_1', 'lawyer_3', 'lawyer_2']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1', 'lawyer_2']);
    // o2 & poa1 revoke lawyer_1 and grant lawyer_2
    assert.deepEqual(store.read('opponents', 'o2'), ['lawyer_2']);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), ['lawyer_2']);
  });

  it('revokes lawyer when removing an opponent, changing client, or detaching POA on edit', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1']);
    store.seed('clients', 'c2', []);
    store.seed('opponents', 'o1', ['lawyer_1']);
    store.seed('opponents', 'o2', ['lawyer_1']);
    store.seed('power_of_attorneys', 'poa1', ['lawyer_1']);

    const prevCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    const nextCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c2',
      opponentIds: ['o1'],
      poaId: undefined,
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(prevCase, nextCase, [prevCase]);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), []);
    assert.deepEqual(store.read('clients', 'c2'), ['lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o2'), []);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), []);
  });

  it('revokes lawyer when unassigning (empty assignedLawyerId) or soft-deleting a case, and restores on restore', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1', 'lawyer_other']);
    store.seed('opponents', 'o1', ['lawyer_1']);

    const activeCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1'],
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    // Soft-delete
    const softDeletedCase: CasePartySnapshot = { ...activeCase, isDeleted: true };
    const delDiffs = planCasePartyAssignmentDiffs(activeCase, softDeletedCase, [activeCase]);
    const delRes = await executePartyAssignmentSync(delDiffs, store);
    assert.equal(delRes.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other']);
    assert.deepEqual(store.read('opponents', 'o1'), []);

    // Restore from Trash
    const restoreDiffs = planCasePartyAssignmentDiffs(softDeletedCase, activeCase, [softDeletedCase]);
    const restoreRes = await executePartyAssignmentSync(restoreDiffs, store);
    assert.equal(restoreRes.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other', 'lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1']);

    // Unassign lawyer
    const unassignedCase: CasePartySnapshot = { ...activeCase, assignedLawyerId: '' };
    const unassignDiffs = planCasePartyAssignmentDiffs(activeCase, unassignedCase, [activeCase]);
    const unassignRes = await executePartyAssignmentSync(unassignDiffs, store);
    assert.equal(unassignRes.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other']);
    assert.deepEqual(store.read('opponents', 'o1'), []);
  });

  it('NEVER swallows partial or full Firestore write/read/not-found failures', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', []);
    store.seed('opponents', 'o1', []);
    // poa1 deliberately missing (NOT_FOUND); o1 fails write
    store.failWrites.add('opponents:o1');

    const newCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1'],
      poaId: 'poa_missing',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(null, newCase, []);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, false);
    assert.equal(res.updatedCount, 1); // c1 succeeded
    assert.equal(res.failures.length, 2); // o1 write failed + poa_missing not found
    assert.ok(res.failures.some((f) => f.collection === 'opponents' && f.reasonCode === 'WRITE_FAILED'));
    assert.ok(res.failures.some((f) => f.collection === 'power_of_attorneys' && f.reasonCode === 'NOT_FOUND'));
    assert.ok(res.errorMessageAr && res.errorMessageAr.includes('الخصم'));
    assert.ok(res.errorMessageAr && res.errorMessageAr.includes('الوكالة'));
  });

  it('fails explicitly when assignedLawyerIds would exceed Firestore Rules 20-element limit', async () => {
    const existing = Array.from({ length: MAX_ASSIGNED_LAWYERS_PER_PARTY }, (_, i) => `l_${i}`);
    const computed = computeNextAssignedLawyerIds(existing, ['l_overflow'], []);
    assert.equal(computed.ok, false);
    if (!computed.ok) {
      assert.equal(computed.reasonCode, 'LIMIT_EXCEEDED');
    }

    const store = new InMemoryPartyStore();
    store.seed('clients', 'c_full', existing);
    const diffs = planCasePartyAssignmentDiffs(
      null,
      { id: 'c_new', clientId: 'c_full', assignedLawyerId: 'l_overflow', isDeleted: false },
      []
    );
    const res = await executePartyAssignmentSync(diffs, store);
    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.reasonCode, 'LIMIT_EXCEEDED');
    assert.ok(res.errorMessageAr?.includes('20'));
  });

  it('handles legacy records missing assignedLawyerIds cleanly and detects structural changes accurately', () => {
    const computed = computeNextAssignedLawyerIds(undefined, ['lawyer_1'], []);
    assert.equal(computed.ok, true);
    if (computed.ok) {
      assert.deepEqual(computed.nextIds, ['lawyer_1']);
      assert.equal(computed.changed, true);
    }

    const base: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    assert.equal(hasAssignmentStructureChanged(base, { ...base, opponentIds: ['o2', 'o1'] }), false);
    assert.equal(hasAssignmentStructureChanged(base, { ...base, assignedLawyerId: 'lawyer_2' }), true);
    assert.equal(hasAssignmentStructureChanged(base, { ...base, opponentIds: ['o1'] }), true);
    assert.equal(hasAssignmentStructureChanged(base, { ...base, isDeleted: true }), true);
  });
});
