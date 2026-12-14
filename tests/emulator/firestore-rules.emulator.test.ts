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
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type Firestore,
  type Query,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  caseReferencesParty,
  executeCoordinatedCasePartyMutation,
  executePartyAssignmentSync,
  makePartyLedgerId,
  PARTY_ASSIGNMENT_LEDGERS_COLLECTION,
  planCasePartyAssignmentDiffs,
  type CasePartySnapshot,
  type CoordinatedCaseWrite,
  type CoordinatedPartyStore,
  type PartyAssignmentStore,
  type PartyCollection,
  type PartyRef,
} from '../../src/lib/partyAssignmentSync';
import { fetchAuthorizedPartiesFromFirestore, type VerifiedUser } from '../../server';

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

  it('SEC-02 LIVE Emulator: enforces party_assignment_ledgers rules (office-wide only, no list/delete, strict version == existing + 1)', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const assocDb = authDb('assoc_1', 'assoc1@hamza-law.jo');
    const accDb = authDb('acc_uid', 'acc@hamza-law.jo');
    const ledgerRefOwner = doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1');

    // Non-office-wide / unauthorized roles cannot create or read ledgers
    await assertFails(
      setDoc(doc(assocDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        updatedBy: 'assoc_1',
      })
    );
    await assertFails(
      setDoc(doc(accDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        updatedBy: 'acc_uid',
      })
    );

    // Owner cannot create with wrong initial version (must be 1)
    await assertFails(
      setDoc(ledgerRefOwner, {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 2,
        activeCaseLawyers: { case_1: 'assoc_1' },
        updatedBy: 'owner_uid',
      })
    );

    // Valid create (version: 1) succeeds
    await assertSucceeds(
      setDoc(ledgerRefOwner, {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        updatedBy: 'owner_uid',
        updatedAt: serverTimestamp(),
      })
    );

    // Non-monotonic update (version stays 1 or jumps to 3) MUST fail
    await assertFails(updateDoc(ledgerRefOwner, { version: 1, updatedBy: 'owner_uid' }));
    await assertFails(updateDoc(ledgerRefOwner, { version: 3, updatedBy: 'owner_uid' }));

    // Valid monotonic update (version: 2) succeeds
    await assertSucceeds(
      updateDoc(ledgerRefOwner, {
        version: 2,
        activeCaseLawyers: { case_1: 'assoc_2' },
        updatedBy: 'owner_uid',
        updatedAt: serverTimestamp(),
      })
    );

    // Listing or deleting ledgers is ALWAYS denied (even for owner)
    await assertFails(getDocs(collection(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION)));
    await assertFails(deleteDoc(ledgerRefOwner));
    await assertFails(getDoc(doc(assocDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1')));
  });

  it('SEC-02 LIVE Emulator: atomic coordinated transaction prevents race between concurrent case creation and lawyer revocation', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo');

    const buildEmulatorCoordinatedStore = (
      db: Firestore,
      actorRole: 'owner' | 'senior_lawyer'
    ): CoordinatedPartyStore => ({
      async getPartyLedgerVersion(party: PartyRef) {
        const snap = await getDoc(doc(db, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, makePartyLedgerId(party)));
        return snap.exists() && typeof snap.data()?.version === 'number' ? snap.data()!.version : 0;
      },
      async findOtherActiveCaseIdsForLawyer({ lawyerId, party, excludedCaseId }) {
        const constraints: QueryConstraint[] = [where('assignedLawyerId', '==', lawyerId)];
        if (actorRole !== 'owner') {
          constraints.push(where('confidentialityLevel', 'in', ['normal', 'restricted']));
        }
        const matched: string[] = [];
        let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
        for (let page = 0; page < 20; page += 1) {
          const q: Query<DocumentData> = query(
            collection(db, 'cases'),
            ...constraints,
            orderBy(documentId()),
            ...(lastDoc ? [startAfter(lastDoc)] : []),
            limit(500)
          );
          const snap: QuerySnapshot<DocumentData> = await getDocs(q);
          for (const d of snap.docs) {
            const data = d.data();
            const cSnap: CasePartySnapshot = {
              id: d.id,
              clientId: data.clientId,
              opponentIds: Array.isArray(data.opponentIds) ? data.opponentIds : [],
              poaId: data.poaId,
              assignedLawyerId: data.assignedLawyerId,
              isDeleted: Boolean(data.isDeleted),
            };
            if (!cSnap.isDeleted && cSnap.id !== excludedCaseId && caseReferencesParty(cSnap, party)) {
              matched.push(cSnap.id);
            }
          }
          if (snap.docs.length < 500) break;
          lastDoc = snap.docs[snap.docs.length - 1];
        }
        return matched;
      },
      async runCoordinatedTransaction(updateFn) {
        return runTransaction(db, async (tx) =>
          updateFn({
            async getCase(caseId: string) {
              const snap = await tx.get(doc(db, 'cases', caseId));
              if (!snap.exists()) return { exists: false, caseSnapshot: null };
              const data = snap.data();
              return {
                exists: true,
                caseSnapshot: {
                  id: snap.id,
                  clientId: data.clientId,
                  opponentIds: Array.isArray(data.opponentIds) ? data.opponentIds : [],
                  poaId: data.poaId,
                  assignedLawyerId: data.assignedLawyerId,
                  isDeleted: Boolean(data.isDeleted),
                },
              };
            },
            async getPartyAssignedLawyerIds(colName: PartyCollection, id: string) {
              const snap = await tx.get(doc(db, colName, id));
              if (!snap.exists()) return { exists: false, assignedLawyerIds: [] };
              const raw = snap.data()?.assignedLawyerIds;
              return {
                exists: true,
                assignedLawyerIds: Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [],
              };
            },
            async getPartyLedger(party: PartyRef) {
              const snap = await tx.get(doc(db, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, makePartyLedgerId(party)));
              if (!snap.exists()) {
                return {
                  exists: false,
                  partyCollection: party.collection,
                  partyId: party.id,
                  version: 0,
                  activeCaseLawyers: {},
                };
              }
              const data = snap.data();
              return {
                exists: true,
                partyCollection: party.collection,
                partyId: party.id,
                version: typeof data?.version === 'number' ? data.version : 0,
                activeCaseLawyers: (data?.activeCaseLawyers ?? {}) as Record<string, string>,
              };
            },
            async writeCase(mutation: CoordinatedCaseWrite) {
              const ref = doc(db, 'cases', mutation.caseId);
              if (mutation.kind === 'create') tx.set(ref, mutation.payload);
              else if (mutation.kind === 'update') tx.update(ref, mutation.payload);
              else tx.delete(ref);
            },
            async setPartyAssignedLawyerIds(colName: PartyCollection, id: string, nextIds: string[]) {
              tx.update(doc(db, colName, id), { assignedLawyerIds: nextIds, updatedAt: serverTimestamp() });
            },
            async setPartyLedger(party: PartyRef, nextLedger) {
              const ref = doc(db, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, makePartyLedgerId(party));
              if (nextLedger.exists) {
                tx.update(ref, {
                  partyCollection: nextLedger.partyCollection,
                  partyId: nextLedger.partyId,
                  version: increment(1),
                  activeCaseLawyers: nextLedger.activeCaseLawyers,
                  updatedBy: nextLedger.updatedBy,
                  updatedAt: serverTimestamp(),
                });
              } else {
                tx.set(ref, {
                  partyCollection: nextLedger.partyCollection,
                  partyId: nextLedger.partyId,
                  version: 1,
                  activeCaseLawyers: nextLedger.activeCaseLawyers,
                  updatedBy: nextLedger.updatedBy,
                  updatedAt: serverTimestamp(),
                });
              }
            },
          })
        );
      },
    });

    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');
    const seniorStore = buildEmulatorCoordinatedStore(seniorDb as unknown as Firestore, 'senior_lawyer');

    // Seed clean case_1 linked only to client_1 + opp_1 for assoc_1
    const case1Payload = makeCaseDoc({
      clientId: 'client_1',
      opponentIds: ['opp_1'],
      assignedLawyerId: 'assoc_1',
      confidentialityLevel: 'normal',
    });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'cases', 'case_1'), case1Payload);
      await setDoc(doc(ctx.firestore(), 'cases', 'case_owner_only'), makeCaseDoc({
        caseNumber: '999/2026',
        clientId: 'client_2',
        opponentIds: ['opp_2'],
        assignedLawyerId: 'assoc_2',
        confidentialityLevel: 'owner_only',
      }));
    });

    const newCase2Payload = makeCaseDoc({
      caseNumber: '555/2026',
      internalFileNumber: 'HS-2026-0555',
      clientId: 'client_1',
      opponentIds: ['opp_1'],
      assignedLawyerId: 'assoc_1',
      confidentialityLevel: 'normal',
      createdBy: 'senior_uid',
    });

    // Run CONCURRENTLY on real Firestore Emulator:
    // (1) Owner reassigns case_1 from assoc_1 -> assoc_2 (attempts to revoke assoc_1 from client_1 & opp_1)
    // (2) Senior creates case_new_2 assigned to assoc_1 on the SAME client_1 & opp_1
    const [revokeRes, createRes] = await Promise.all([
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_1',
          actorUid: 'owner_uid',
          previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
          nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
          caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() } },
        },
        ownerStore
      ),
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_new_2',
          actorUid: 'senior_uid',
          previousCaseHint: null,
          nextCase: { id: 'case_new_2', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
          caseWrite: { kind: 'create', caseId: 'case_new_2', payload: { ...newCase2Payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() } },
        },
        seniorStore
      ),
    ]);

    assert.equal(revokeRes.ok, true, `Revoke failed: ${JSON.stringify(revokeRes.failures)}`);
    assert.equal(createRes.ok, true, `Create failed: ${JSON.stringify(createRes.failures)}`);

    const clientSnap = await getDoc(doc(ownerDb, 'clients', 'client_1'));
    const clientLawyers = (clientSnap.data()?.assignedLawyerIds as string[]) ?? [];
    assert.deepEqual(new Set(clientLawyers), new Set(['assoc_1', 'assoc_2']));

    // BOTH assoc_1 (via case_new_2) AND assoc_2 (via case_1) can actually read client_1 under live rules!
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_1')));

    // Security invariant check: senior_uid STILL cannot read owner_only cases
    await assertFails(getDoc(doc(seniorDb, 'cases', 'case_owner_only')));

    // Now test CONCURRENT soft-delete of case_new_2 + edit-reassignment of case_1 (assoc_2 -> assoc_1? No: seed case_3 for assoc_1 and race delete(case_new_2) + reassign(case_3 -> assoc_2))
    const case3Payload = makeCaseDoc({
      caseNumber: '556/2026',
      internalFileNumber: 'HS-2026-0556',
      clientId: 'client_1',
      opponentIds: ['opp_1'],
      assignedLawyerId: 'assoc_1',
      confidentialityLevel: 'normal',
      createdBy: 'owner_uid',
    });
    const createCase3Res = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_new_3',
        actorUid: 'owner_uid',
        previousCaseHint: null,
        nextCase: { id: 'case_new_3', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        caseWrite: { kind: 'create', caseId: 'case_new_3', payload: { ...case3Payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(createCase3Res.ok, true, `Create case_new_3 failed: ${JSON.stringify(createCase3Res.failures)}`);

    // Race concurrently on real Emulator:
    // (1) Owner soft-deletes case_new_2 (leaving case_new_3 active if it finishes first, or 0 active if both finish)
    // (2) Senior reassigns case_new_3 from assoc_1 -> assoc_2
    // After BOTH complete, assoc_1 has ZERO active cases on client_1 -> MUST be revoked!
    const [deleteRes, reassignCase3Res] = await Promise.all([
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_new_2',
          actorUid: 'owner_uid',
          previousCaseHint: { id: 'case_new_2', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
          nextCase: { id: 'case_new_2', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: true },
          caseWrite: { kind: 'update', caseId: 'case_new_2', payload: { isDeleted: true, updatedAt: serverTimestamp() } },
        },
        ownerStore
      ),
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_new_3',
          actorUid: 'senior_uid',
          previousCaseHint: { id: 'case_new_3', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
          nextCase: { id: 'case_new_3', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
          caseWrite: { kind: 'update', caseId: 'case_new_3', payload: { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() } },
        },
        seniorStore
      ),
    ]);
    assert.equal(deleteRes.ok, true, `Delete failed: ${JSON.stringify(deleteRes.failures)}`);
    assert.equal(reassignCase3Res.ok, true, `Reassign case_new_3 failed: ${JSON.stringify(reassignCase3Res.failures)}`);

    const clientAfterDelete = await getDoc(doc(ownerDb, 'clients', 'client_1'));
    assert.deepEqual(clientAfterDelete.data()?.assignedLawyerIds, ['assoc_2']);

    // Live rules verification: assoc_1 is NOW DENIED reading client_1, while assoc_2 STILL SUCCEEDS!
    await assertFails(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_1')));
  });

  it('SEC-03 LIVE Emulator: fetchAuthorizedPartiesFromFirestore executes real REST runQuery against live firestore.rules and includes createdBy + assignedLawyerIds + POAs without leaking unauthorized records', async () => {
    // Helper generating a standard unsigned Firebase Emulator JWT recognized by Firestore Emulator REST API
    const makeEmulatorJwt = (uid: string, email: string): string => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      const payload = Buffer.from(
        JSON.stringify({
          iss: `https://securetoken.google.com/${PROJECT_ID}`,
          aud: PROJECT_ID,
          auth_time: now,
          user_id: uid,
          sub: uid,
          iat: now,
          exp: now + 3600,
          email,
          email_verified: true,
          firebase: { sign_in_provider: 'google.com' },
        })
      ).toString('base64url');
      return `${header}.${payload}.`;
    };

    // Seed createdBy-only client, opponent, and POA for assoc_1 (NOT in assignedLawyerIds!)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'clients', 'client_created_by_assoc1'),
        makeClientDoc({
          clientCode: 'CL-9001',
          fullName: 'رامي حسن الطراونة',
          createdBy: 'assoc_1',
          assignedLawyerIds: [],
        })
      );
      await setDoc(
        doc(db, 'opponents', 'opp_created_by_assoc1'),
        makeOpponentDoc({
          fullName: 'شركة الرواد للإنشاءات',
          createdBy: 'assoc_1',
          assignedLawyerIds: [],
        })
      );
      await setDoc(
        doc(db, 'power_of_attorneys', 'poa_created_by_assoc1'),
        makePoaDoc({
          poaNumber: 'POA-9001',
          poaType: 'special_case',
          notaryOffice: 'كاتب عدل عمّان',
          clientNameSnapshot: 'عمر وليد الكركي',
          createdBy: 'assoc_1',
          assignedLawyerIds: [],
        })
      );
      // Overlap record matching BOTH createdBy AND assignedLawyerIds -> must NOT duplicate
      await setDoc(
        doc(db, 'clients', 'client_overlap_assoc1'),
        makeClientDoc({
          clientCode: 'CL-9002',
          fullName: 'سارة مازن الدباس',
          createdBy: 'assoc_1',
          assignedLawyerIds: ['assoc_1'],
        })
      );
    });

    const emulatorConfig = {
      projectId: PROJECT_ID,
      apiKey: 'demo-key',
      firestoreDatabaseId: '(default)',
    };
    const emulatorOpts = { firestoreApiBaseUrl: 'http://127.0.0.1:8080/v1' };

    // 1. associate_lawyer -> gets assigned + createdBy clients/opponents/POAs, NO other lawyer's data, NO owner_only case!
    const assocUser: VerifiedUser = {
      uid: 'assoc_1',
      email: 'assoc1@hamza-law.jo',
      emailVerified: true,
      idToken: makeEmulatorJwt('assoc_1', 'assoc1@hamza-law.jo'),
      role: 'associate_lawyer',
      scope: 'assigned_only',
      isActive: true,
      canUseAi: true,
      officeAiEnabled: true,
      officeRequirePiiRedaction: true,
    };
    const assocParties = await fetchAuthorizedPartiesFromFirestore(
      emulatorConfig,
      assocUser,
      emulatorOpts
    );
    const assocClientNames = assocParties.clients.map((c) => c.fullName);
    const assocOpponentNames = assocParties.opponents.map((o) => o.fullName);

    assert.ok(assocClientNames.includes('رامي حسن الطراونة'), 'createdBy client must be returned from live Emulator');
    assert.ok(assocClientNames.includes('أحمد محمود الشرعة'), 'assigned client must be returned from live Emulator');
    assert.ok(assocClientNames.includes('عمر وليد الكركي'), 'createdBy POA snapshot must be returned from live Emulator');
    assert.ok(assocOpponentNames.includes('شركة الرواد للإنشاءات'), 'createdBy opponent must be returned from live Emulator');
    assert.ok(assocOpponentNames.includes('شركة البنيان للتجارة'), 'assigned opponent must be returned from live Emulator');
    assert.equal(
      assocClientNames.filter((n) => n === 'سارة مازن الدباس').length,
      1,
      'Overlap client must be deduplicated'
    );
    assert.equal(assocClientNames.includes('عميل آخر'), false, 'assoc_2 client MUST NOT leak to assoc_1');
    assert.equal(assocOpponentNames.includes('خصم آخر'), false, 'assoc_2 opponent MUST NOT leak to assoc_1');

    // 2. accountant (all_office) -> succeeds against live rules (clients + cases only, zero opponents/POAs)
    const accUser: VerifiedUser = {
      uid: 'acc_uid',
      email: 'acc@hamza-law.jo',
      emailVerified: true,
      idToken: makeEmulatorJwt('acc_uid', 'acc@hamza-law.jo'),
      role: 'accountant',
      scope: 'all_office',
      isActive: true,
      canUseAi: false,
      officeAiEnabled: true,
      officeRequirePiiRedaction: true,
    };
    const accParties = await fetchAuthorizedPartiesFromFirestore(emulatorConfig, accUser, emulatorOpts);
    assert.ok(accParties.clients.some((c) => c.fullName === 'عميل آخر'));

    // 3. owner -> succeeds against live rules (sees all records)
    const ownerUser: VerifiedUser = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      emailVerified: true,
      idToken: makeEmulatorJwt('owner_uid', 'owner@hamza-law.jo'),
      role: 'owner',
      scope: 'all_office',
      isActive: true,
      canUseAi: true,
      officeAiEnabled: true,
      officeRequirePiiRedaction: true,
    };
    const ownerParties = await fetchAuthorizedPartiesFromFirestore(emulatorConfig, ownerUser, emulatorOpts);
    assert.ok(ownerParties.clients.some((c) => c.fullName === 'رامي حسن الطراونة'));
    assert.ok(ownerParties.clients.some((c) => c.fullName === 'عميل آخر'));
  });
});


