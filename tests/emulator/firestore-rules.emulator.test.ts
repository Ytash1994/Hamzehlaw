import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  executePartyAssignmentSync,
  planCasePartyAssignmentDiffs,
  type CasePartySnapshot,
  type PartyAssignmentStore,
  type PartyCollection,
} from '../../src/lib/partyAssignmentSync';

const PROJECT_ID = 'demo-hamzehlaw';
let testEnv: RulesTestEnvironment;

function makeClientDoc(overrides: Record<string, unknown> = {}) {
  return {
    clientCode: 'CL-0001',
    clientType: 'individual',
    fullName: 'أحمد محمود الشرعة',
    phone: '0791234567',
    status: 'active',
    assignedLawyerIds: ['assoc_1'],
    isDeleted: false,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeOpponentDoc(overrides: Record<string, unknown> = {}) {
  return {
    fullName: 'شركة البنيان للتجارة',
    opponentType: 'company',
    assignedLawyerIds: ['assoc_1'],
    isDeleted: false,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makePoaDoc(overrides: Record<string, unknown> = {}) {
  return {
    poaNumber: 'POA-2026-01',
    clientId: 'client_1',
    clientNameSnapshot: 'أحمد محمود الشرعة',
    poaType: 'special',
    issueDate: '2026-01-10',
    status: 'active',
    assignedLawyerIds: ['assoc_1'],
    isDeleted: false,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeCaseDoc(overrides: Record<string, unknown> = {}) {
  return {
    caseNumber: '124/2026',
    internalFileNumber: 'HS-2026-0001',
    title: 'مطالبة مالية',
    caseType: 'civil',
    courtLevel: 'first_instance',
    courtName: 'محكمة بداية حقوق عمّان',
    clientId: 'client_1',
    clientNameSnapshot: 'أحمد محمود الشرعة',
    clientRole: 'plaintiff',
    opponentIds: ['opp_1'],
    opponentNamesSnapshot: ['شركة البنيان للتجارة'],
    assignedLawyerId: 'assoc_1',
    assignedLawyerName: 'المحامي المتدرب 1',
    registrationDate: '2026-01-15',
    status: 'active',
    confidentialityLevel: 'normal',
    isDeleted: false,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

before(async () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf-8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // Seed 5 roles
    await setDoc(doc(db, 'users', 'owner_uid'), {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    });
    await setDoc(doc(db, 'users', 'senior_uid'), {
      uid: 'senior_uid',
      email: 'senior@hamza-law.jo',
      fullName: 'محامي أول',
      role: 'senior_lawyer',
      scope: 'all_office',
      isActive: true,
    });
    await setDoc(doc(db, 'users', 'assoc_1'), {
      uid: 'assoc_1',
      email: 'assoc1@hamza-law.jo',
      fullName: 'محامي مساعد 1',
      role: 'associate_lawyer',
      scope: 'assigned_only',
      isActive: true,
    });
    await setDoc(doc(db, 'users', 'assoc_2'), {
      uid: 'assoc_2',
      email: 'assoc2@hamza-law.jo',
      fullName: 'محامي مساعد 2',
      role: 'associate_lawyer',
      scope: 'assigned_only',
      isActive: true,
    });
    await setDoc(doc(db, 'users', 'sec_uid'), {
      uid: 'sec_uid',
      email: 'sec@hamza-law.jo',
      fullName: 'سكرتير المكتب',
      role: 'secretary',
      scope: 'all_office',
      isActive: true,
    });
    await setDoc(doc(db, 'users', 'acc_uid'), {
      uid: 'acc_uid',
      email: 'acc@hamza-law.jo',
      fullName: 'محاسب المكتب',
      role: 'accountant',
      scope: 'all_office',
      isActive: true,
    });

    // Seed clients, opponents, POAs, cases
    await setDoc(doc(db, 'clients', 'client_1'), makeClientDoc({ assignedLawyerIds: ['assoc_1'] }));
    await setDoc(doc(db, 'clients', 'client_2'), makeClientDoc({ clientCode: 'CL-0002', fullName: 'عميل آخر', assignedLawyerIds: ['assoc_2'] }));
    await setDoc(doc(db, 'clients', 'client_shared'), makeClientDoc({ clientCode: 'CL-0003', fullName: 'عميل مشترك', assignedLawyerIds: [] }));

    await setDoc(doc(db, 'opponents', 'opp_1'), makeOpponentDoc({ assignedLawyerIds: ['assoc_1'] }));
    await setDoc(doc(db, 'opponents', 'opp_2'), makeOpponentDoc({ fullName: 'خصم آخر', assignedLawyerIds: ['assoc_2'] }));

    await setDoc(doc(db, 'power_of_attorneys', 'poa_1'), makePoaDoc({ assignedLawyerIds: ['assoc_1'] }));
    await setDoc(doc(db, 'power_of_attorneys', 'poa_2'), makePoaDoc({ poaNumber: 'POA-2026-02', clientId: 'client_2', assignedLawyerIds: ['assoc_2'] }));

    await setDoc(doc(db, 'cases', 'case_1'), makeCaseDoc({ assignedLawyerId: 'assoc_1', confidentialityLevel: 'normal' }));
    await setDoc(doc(db, 'cases', 'case_2'), makeCaseDoc({ caseNumber: '125/2026', clientId: 'client_2', opponentIds: ['opp_2'], assignedLawyerId: 'assoc_2', confidentialityLevel: 'normal' }));
    await setDoc(doc(db, 'cases', 'case_owner_only'), makeCaseDoc({ caseNumber: '999/2026', assignedLawyerId: 'assoc_1', confidentialityLevel: 'owner_only' }));
  });
});

after(async () => {
  await testEnv.cleanup();
});

function authDb(uid: string, email: string) {
  return testEnv
    .authenticatedContext(uid, { email, email_verified: true })
    .firestore();
}

describe('Firestore Emulator LIVE Rules Enforcement (SEC-02)', () => {
  it('associate_lawyer can read ONLY assigned clients/opponents/POAs and CANNOT read another lawyer’s parties or unfiltered list', async () => {
    const db = authDb('assoc_1', 'assoc1@hamza-law.jo');

    // Allowed: own assigned client, opponent, POA (get + scoped list)
    await assertSucceeds(getDoc(doc(db, 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(db, 'opponents', 'opp_1')));
    await assertSucceeds(getDoc(doc(db, 'power_of_attorneys', 'poa_1')));
    const scopedClients = await assertSucceeds(
      getDocs(query(collection(db, 'clients'), where('assignedLawyerIds', 'array-contains', 'assoc_1')))
    );
    assert.equal(scopedClients.size, 1);
    assert.equal(scopedClients.docs[0].id, 'client_1');

    // Denied: direct get of another lawyer's client, opponent, POA
    await assertFails(getDoc(doc(db, 'clients', 'client_2')));
    await assertFails(getDoc(doc(db, 'opponents', 'opp_2')));
    await assertFails(getDoc(doc(db, 'power_of_attorneys', 'poa_2')));

    // Denied: unfiltered list of all clients/opponents/POAs
    await assertFails(getDocs(collection(db, 'clients')));
    await assertFails(getDocs(collection(db, 'opponents')));
    await assertFails(getDocs(collection(db, 'power_of_attorneys')));
  });

  it('associate_lawyer CANNOT bypass owner_only confidentiality even if assignedLawyerId matches', async () => {
    const assocDb = authDb('assoc_1', 'assoc1@hamza-law.jo');
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo');
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');

    await assertFails(getDoc(doc(assocDb, 'cases', 'case_owner_only')));
    await assertFails(getDoc(doc(seniorDb, 'cases', 'case_owner_only')));
    await assertSucceeds(getDoc(doc(ownerDb, 'cases', 'case_owner_only')));

    // Also cannot read another lawyer's normal case
    await assertFails(getDoc(doc(assocDb, 'cases', 'case_2')));
  });

  it('associate_lawyer CANNOT modify assignedLawyerIds on clients, opponents, or POAs', async () => {
    const db = authDb('assoc_1', 'assoc1@hamza-law.jo');

    await assertFails(
      updateDoc(doc(db, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'] })
    );
    await assertFails(
      updateDoc(doc(db, 'clients', 'client_2'), { assignedLawyerIds: ['assoc_2', 'assoc_1'] })
    );
    await assertFails(
      updateDoc(doc(db, 'opponents', 'opp_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'] })
    );
    await assertFails(
      updateDoc(doc(db, 'power_of_attorneys', 'poa_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'] })
    );
  });

  it('enforces the 20-lawyer bound on assignedLawyerIds directly in Firestore Rules', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const exactly20 = Array.from({ length: 20 }, (_, i) => `lawyer_${i + 1}`);
    const overflow21 = Array.from({ length: 21 }, (_, i) => `lawyer_${i + 1}`);

    await assertSucceeds(updateDoc(doc(ownerDb, 'clients', 'client_1'), { assignedLawyerIds: exactly20 }));
    await assertFails(updateDoc(doc(ownerDb, 'clients', 'client_1'), { assignedLawyerIds: overflow21 }));
    await assertFails(updateDoc(doc(ownerDb, 'opponents', 'opp_1'), { assignedLawyerIds: overflow21 }));
    await assertFails(updateDoc(doc(ownerDb, 'power_of_attorneys', 'poa_1'), { assignedLawyerIds: overflow21 }));
  });

  it('accountant can read clients for billing but CANNOT read opponents or POAs; secretary cannot soft-delete clients', async () => {
    const accDb = authDb('acc_uid', 'acc@hamza-law.jo');
    await assertSucceeds(getDoc(doc(accDb, 'clients', 'client_1')));
    await assertFails(getDoc(doc(accDb, 'opponents', 'opp_1')));
    await assertFails(getDoc(doc(accDb, 'power_of_attorneys', 'poa_1')));

    const secDb = authDb('sec_uid', 'sec@hamza-law.jo');
    await assertSucceeds(getDoc(doc(secDb, 'clients', 'client_1')));
    await assertSucceeds(updateDoc(doc(secDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'] }));
    await assertFails(updateDoc(doc(secDb, 'clients', 'client_1'), { isDeleted: true }));
  });

  it('REAL Firestore Emulator runTransaction prevents Lost Updates when two concurrent syncs add different lawyers to the same client', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');

    const emulatorStore: PartyAssignmentStore = {
      async runPartyTransaction(_party, updateFn) {
        return runTransaction(ownerDb, async (tx) => {
          return updateFn({
            async getAssignedLawyerIds(colName: PartyCollection, id: string) {
              const snap = await tx.get(doc(ownerDb, colName, id));
              if (!snap.exists()) return { exists: false, assignedLawyerIds: [] };
              const raw = snap.data()?.assignedLawyerIds;
              return {
                exists: true,
                assignedLawyerIds: Array.isArray(raw)
                  ? raw.filter((v): v is string => typeof v === 'string')
                  : [],
              };
            },
            async setAssignedLawyerIds(colName: PartyCollection, id: string, nextIds: string[]) {
              tx.update(doc(ownerDb, colName, id), {
                assignedLawyerIds: nextIds,
                updatedAt: serverTimestamp(),
              });
            },
          });
        });
      },
    };

    const caseA: CasePartySnapshot = {
      id: 'case_a',
      clientId: 'client_shared',
      assignedLawyerId: 'assoc_1',
      isDeleted: false,
    };
    const caseB: CasePartySnapshot = {
      id: 'case_b',
      clientId: 'client_shared',
      assignedLawyerId: 'assoc_2',
      isDeleted: false,
    };

    const [resA, resB] = await Promise.all([
      executePartyAssignmentSync(planCasePartyAssignmentDiffs(null, caseA, []), emulatorStore),
      executePartyAssignmentSync(planCasePartyAssignmentDiffs(null, caseB, []), emulatorStore),
    ]);

    assert.equal(resA.ok, true);
    assert.equal(resB.ok, true);

    const finalSnap = await getDoc(doc(ownerDb, 'clients', 'client_shared'));
    const finalLawyers = (finalSnap.data()?.assignedLawyerIds as string[]) ?? [];
    assert.equal(finalLawyers.includes('assoc_1'), true, 'assoc_1 must NOT be lost');
    assert.equal(finalLawyers.includes('assoc_2'), true, 'assoc_2 must NOT be lost');
    assert.equal(finalLawyers.length, 2);

    // Confirm BOTH associate lawyers can now actually read client_shared under live Firestore Rules!
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_shared')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_shared')));
  });

  it('enforces scope distinction (senior_lawyer all_office vs assigned_only) and denies inactive & unauthenticated users', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', 'senior_scoped'), {
        uid: 'senior_scoped',
        email: 'senior.scoped@hamza-law.jo',
        fullName: 'محامي أول محدود النطاق',
        role: 'senior_lawyer',
        scope: 'assigned_only',
        isActive: true,
      });
      await setDoc(doc(db, 'users', 'inactive_uid'), {
        uid: 'inactive_uid',
        email: 'inactive@hamza-law.jo',
        fullName: 'حساب معطّل',
        role: 'senior_lawyer',
        scope: 'all_office',
        isActive: false,
      });
    });

    // senior_lawyer with all_office can read all clients & opponents
    const seniorAllDb = authDb('senior_uid', 'senior@hamza-law.jo');
    await assertSucceeds(getDoc(doc(seniorAllDb, 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(seniorAllDb, 'clients', 'client_2')));
    await assertSucceeds(getDocs(collection(seniorAllDb, 'clients')));

    // senior_lawyer with assigned_only CANNOT read unassigned clients or unfiltered list
    const seniorScopedDb = authDb('senior_scoped', 'senior.scoped@hamza-law.jo');
    await assertFails(getDoc(doc(seniorScopedDb, 'clients', 'client_1')));
    await assertFails(getDocs(collection(seniorScopedDb, 'clients')));

    // inactive user and unauthenticated user are denied everything
    const inactiveDb = authDb('inactive_uid', 'inactive@hamza-law.jo');
    await assertFails(getDoc(doc(inactiveDb, 'clients', 'client_1')));
    await assertFails(getDocs(collection(inactiveDb, 'clients')));

    const unauthDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauthDb, 'clients', 'client_1')));
    await assertFails(getDocs(collection(unauthDb, 'clients')));
  });
});

