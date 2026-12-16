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
  deleteField,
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
  makePartyLedgerId,
  PARTY_ASSIGNMENT_LEDGERS_COLLECTION,
  type CasePartySnapshot,
  type CoordinatedCaseWrite,
  type CoordinatedPartyStore,
  type PartyCollection,
  type PartyRef,
} from '../../src/lib/partyAssignmentSync';
import { fetchAuthorizedPartiesFromFirestore, type VerifiedUser } from '../../server';
import os from 'node:os';
import { Timestamp } from 'firebase/firestore';
import {
  BackupRestorePartialError,
  buildBackupFile,
  exportFreshBackupSourceFromDb,
  parseAndVerifyBackup,
  previewRestoreImpact,
  restoreBackupPayload,
} from '../../src/lib/firestoreService';
import { BackupSecurityError, findForbiddenSecretsInPayload } from '../../src/lib/backupEngine';
import { exportFirestoreViaRest, runDailyBackupCli } from '../../scripts/daily-backup';
import { listBackupFilesSortedNewestFirst } from '../../src/lib/backupRotation';
import type { UserProfile } from '../../src/types/legal';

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

function buildEmulatorCoordinatedStore(
  db: Firestore,
  actorRole: 'owner' | 'senior_lawyer' | 'secretary'
): CoordinatedPartyStore {
  return {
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
    ...(actorRole === 'owner'
      ? {
          async findActiveOwnerOnlyCaseIdsForParty({
            party,
            excludedCaseId,
          }: {
            party: PartyRef;
            excludedCaseId: string;
          }) {
            const matched: string[] = [];
            let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
            for (let page = 0; page < 20; page += 1) {
              const q: Query<DocumentData> = query(
                collection(db, 'cases'),
                where('confidentialityLevel', '==', 'owner_only'),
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
        }
      : {}),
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
                ownerOnlyVerified: false,
              };
            }
            const data = snap.data();
            return {
              exists: true,
              partyCollection: party.collection,
              partyId: party.id,
              version: typeof data?.version === 'number' ? data.version : 0,
              activeCaseLawyers: (data?.activeCaseLawyers ?? {}) as Record<string, string>,
              lastCaseId: typeof data?.lastCaseId === 'string' ? data.lastCaseId : undefined,
              ownerOnlyVerified: Boolean(data?.ownerOnlyVerified),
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
              const hasEntry = Object.prototype.hasOwnProperty.call(
                nextLedger.activeCaseLawyers,
                nextLedger.lastCaseId
              );
              tx.update(ref, {
                partyCollection: nextLedger.partyCollection,
                partyId: nextLedger.partyId,
                version: increment(1),
                [`activeCaseLawyers.${nextLedger.lastCaseId}`]: hasEntry
                  ? nextLedger.activeCaseLawyers[nextLedger.lastCaseId]
                  : deleteField(),
                lastCaseId: nextLedger.lastCaseId,
                ownerOnlyVerified: nextLedger.ownerOnlyVerified,
                updatedBy: nextLedger.updatedBy,
                updatedAt: serverTimestamp(),
              });
            } else {
              tx.set(ref, {
                partyCollection: nextLedger.partyCollection,
                partyId: nextLedger.partyId,
                version: 1,
                activeCaseLawyers: nextLedger.activeCaseLawyers,
                lastCaseId: nextLedger.lastCaseId,
                ownerOnlyVerified: nextLedger.ownerOnlyVerified,
                updatedBy: nextLedger.updatedBy,
                updatedAt: serverTimestamp(),
              });
            }
          },
        })
      );
    },
  };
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
    const secDb = authDb('sec_uid', 'sec@hamza-law.jo');
    const accDb = authDb('acc_uid', 'acc@hamza-law.jo');
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');

    await assertFails(getDoc(doc(assocDb, 'cases', 'case_owner_only')));
    await assertFails(getDoc(doc(seniorDb, 'cases', 'case_owner_only')));
    await assertFails(getDoc(doc(secDb, 'cases', 'case_owner_only')));
    await assertFails(getDoc(doc(accDb, 'cases', 'case_owner_only')));
    await assertFails(
      getDocs(query(collection(seniorDb, 'cases'), where('confidentialityLevel', '==', 'owner_only')))
    );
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

  it('enforces the 20-lawyer bound on assignedLawyerIds directly in Firestore Rules via coordinated transaction', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const existing19 = Array.from({ length: 19 }, (_, i) => `lawyer_${i + 1}`);
    const ledger19: Record<string, string> = {};
    existing19.forEach((lid, idx) => {
      ledger19[`seed_case_${idx + 1}`] = lid;
    });

    // Seed client_1 with 19 lawyers and matching ledger
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'clients', 'client_1'), makeClientDoc({ assignedLawyerIds: existing19 }));
      await setDoc(doc(db, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: ledger19,
        lastCaseId: 'seed_case_19',
        ownerOnlyVerified: true,
        updatedBy: 'owner_uid',
      });
    });

    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');

    // Adding the 20th lawyer via coordinated case creation MUST succeed!
    const case20Payload = makeCaseDoc({
      caseNumber: '20/2026',
      internalFileNumber: 'HS-2026-0020',
      clientId: 'client_1',
      opponentIds: [],
      opponentNamesSnapshot: [],
      assignedLawyerId: 'lawyer_20',
      confidentialityLevel: 'normal',
    });
    const res20 = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_20',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: null,
        nextCase: { id: 'case_20', clientId: 'client_1', opponentIds: [], assignedLawyerId: 'lawyer_20', isDeleted: false },
        caseWrite: { kind: 'create', caseId: 'case_20', payload: { ...case20Payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(res20.ok, true, `20th lawyer should succeed: ${JSON.stringify(res20.failures)}`);

    // Attempting a 21st lawyer via raw Firestore Rules transaction MUST fail with PERMISSION_DENIED!
    const overflow21 = Array.from({ length: 21 }, (_, i) => `lawyer_${i + 1}`);
    await assertFails(
      runTransaction(ownerDb, async (tx) => {
        const ledgerRef = doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1');
        const snap = await tx.get(ledgerRef);
        const curMap = (snap.data()?.activeCaseLawyers ?? {}) as Record<string, string>;
        tx.set(doc(ownerDb, 'cases', 'case_21'), makeCaseDoc({
          caseNumber: '21/2026',
          internalFileNumber: 'HS-2026-0021',
          clientId: 'client_1',
          opponentIds: [],
          opponentNamesSnapshot: [],
          assignedLawyerId: 'lawyer_21',
        }));
        tx.update(ledgerRef, {
          version: increment(1),
          activeCaseLawyers: { ...curMap, case_21: 'lawyer_21' },
          lastCaseId: 'case_21',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(ownerDb, 'clients', 'client_1'), {
          assignedLawyerIds: overflow21,
          updatedAt: serverTimestamp(),
        });
      })
    );

    // Standalone arbitrary assignedLawyerIds overwrite on opponents/POAs MUST also fail!
    await assertFails(updateDoc(doc(ownerDb, 'opponents', 'opp_1'), { assignedLawyerIds: overflow21 }));
    await assertFails(updateDoc(doc(ownerDb, 'power_of_attorneys', 'poa_1'), { assignedLawyerIds: overflow21 }));
  });

  it('accountant can read clients for billing but CANNOT read opponents or POAs; secretary can edit client profile and create coordinated cases but CANNOT soft-delete clients or forge assignedLawyerIds', async () => {
    const accDb = authDb('acc_uid', 'acc@hamza-law.jo');
    await assertSucceeds(getDoc(doc(accDb, 'clients', 'client_1')));
    await assertFails(getDoc(doc(accDb, 'opponents', 'opp_1')));
    await assertFails(getDoc(doc(accDb, 'power_of_attorneys', 'poa_1')));

    const secDb = authDb('sec_uid', 'sec@hamza-law.jo');
    await assertSucceeds(getDoc(doc(secDb, 'clients', 'client_1')));
    // Secretary CAN update regular client fields without touching assignedLawyerIds
    await assertSucceeds(updateDoc(doc(secDb, 'clients', 'client_1'), { phone: '0799999999', updatedAt: serverTimestamp() }));
    // Secretary CANNOT arbitrarily edit assignedLawyerIds standalone without a matching ledger/case
    await assertFails(updateDoc(doc(secDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'] }));
    // Secretary CANNOT soft-delete clients
    await assertFails(updateDoc(doc(secDb, 'clients', 'client_1'), { isDeleted: true }));

    // Secretary CAN create a new normal case atomically with ledgers & party updates!
    const secStore = buildEmulatorCoordinatedStore(secDb as unknown as Firestore, 'secretary');
    const secCasePayload = makeCaseDoc({
      caseNumber: '310/2026',
      internalFileNumber: 'HS-2026-0310',
      clientId: 'client_shared',
      opponentIds: ['opp_1'],
      assignedLawyerId: 'assoc_2',
      confidentialityLevel: 'normal',
      createdBy: 'sec_uid',
    });
    const secCreateRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_sec_created',
        actorUid: 'sec_uid',
        actorIsOwner: false,
        previousCaseHint: null,
        nextCase: { id: 'case_sec_created', clientId: 'client_shared', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
        caseWrite: { kind: 'create', caseId: 'case_sec_created', payload: { ...secCasePayload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() } },
      },
      secStore
    );
    assert.equal(secCreateRes.ok, true, `Secretary coordinated create failed: ${JSON.stringify(secCreateRes.failures)}`);
  });

  it('REAL Firestore Emulator coordinated runTransaction prevents Lost Updates when two concurrent case creations add different lawyers to the same client', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');

    const caseAPayload = makeCaseDoc({
      caseNumber: '401/2026',
      internalFileNumber: 'HS-2026-0401',
      clientId: 'client_shared',
      opponentIds: [],
      opponentNamesSnapshot: [],
      assignedLawyerId: 'assoc_1',
      confidentialityLevel: 'normal',
    });
    const caseBPayload = makeCaseDoc({
      caseNumber: '402/2026',
      internalFileNumber: 'HS-2026-0402',
      clientId: 'client_shared',
      opponentIds: [],
      opponentNamesSnapshot: [],
      assignedLawyerId: 'assoc_2',
      confidentialityLevel: 'normal',
    });

    const [resA, resB] = await Promise.all([
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_a',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: null,
          nextCase: { id: 'case_a', clientId: 'client_shared', opponentIds: [], assignedLawyerId: 'assoc_1', isDeleted: false },
          caseWrite: { kind: 'create', caseId: 'case_a', payload: { ...caseAPayload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() } },
        },
        ownerStore
      ),
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_b',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: null,
          nextCase: { id: 'case_b', clientId: 'client_shared', opponentIds: [], assignedLawyerId: 'assoc_2', isDeleted: false },
          caseWrite: { kind: 'create', caseId: 'case_b', payload: { ...caseBPayload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() } },
        },
        ownerStore
      ),
    ]);

    assert.equal(resA.ok, true, `case_a failed: ${JSON.stringify(resA.failures)}`);
    assert.equal(resB.ok, true, `case_b failed: ${JSON.stringify(resB.failures)}`);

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

  it('SEC-02 LIVE Emulator (getAfter): BLOCKS direct uncoordinated case create/edit/delete, standalone ledger forgery, and standalone assignedLawyerIds tampering', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo');
    const assocDb = authDb('assoc_1', 'assoc1@hamza-law.jo');
    const accDb = authDb('acc_uid', 'acc@hamza-law.jo');

    // 1. Direct case creation WITHOUT matching ledger & party update MUST FAIL (even for owner!)
    await assertFails(
      setDoc(
        doc(ownerDb, 'cases', 'case_direct_bypass'),
        makeCaseDoc({
          caseNumber: '701/2026',
          internalFileNumber: 'HS-2026-0701',
          clientId: 'client_shared',
          opponentIds: ['opp_1'],
          poaId: 'poa_1',
          assignedLawyerId: 'assoc_2',
        })
      )
    );

    // 2. Direct change of assignedLawyerId, clientId, opponentIds, poaId, or isDeleted WITHOUT ledger update MUST FAIL!
    await assertFails(updateDoc(doc(ownerDb, 'cases', 'case_1'), { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(seniorDb, 'cases', 'case_1'), { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb, 'cases', 'case_1'), { clientId: 'client_2', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb, 'cases', 'case_1'), { opponentIds: ['opp_2'], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb, 'cases', 'case_1'), { poaId: 'poa_1', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb, 'cases', 'case_1'), { isDeleted: true, updatedAt: serverTimestamp() }));

    // 3. Non-assignment case edit (e.g., nextHearingDate or title) STILL SUCCEEDS without touching ledgers!
    await assertSucceeds(updateDoc(doc(ownerDb, 'cases', 'case_1'), { nextHearingDate: '2026-06-01', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(assocDb, 'cases', 'case_1'), { nextHearingDate: '2026-06-15', updatedAt: serverTimestamp() }));

    // 4. Standalone ledger forgery MUST FAIL:
    const ledgerRefOwner = doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1');
    // 4a. Unauthorized roles (associate, accountant) denied
    await assertFails(
      setDoc(doc(assocDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        lastCaseId: 'case_1',
        ownerOnlyVerified: false,
        updatedBy: 'assoc_1',
      })
    );
    await assertFails(
      setDoc(doc(accDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        lastCaseId: 'case_1',
        ownerOnlyVerified: false,
        updatedBy: 'acc_uid',
      })
    );
    // 4b. Forging a non-existent case in a brand-new ledger MUST FAIL
    await assertFails(
      setDoc(ledgerRefOwner, {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { fake_case_999: 'assoc_1' },
        lastCaseId: 'fake_case_999',
        ownerOnlyVerified: false,
        updatedBy: 'owner_uid',
      })
    );
    // 4c. Forging an empty ledger pointing to a non-existent case MUST FAIL
    await assertFails(
      setDoc(ledgerRefOwner, {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: {},
        lastCaseId: 'fake_case_999',
        ownerOnlyVerified: false,
        updatedBy: 'owner_uid',
      })
    );
    // 4d. Forging wrong lawyer for real case_1 MUST FAIL
    await assertFails(
      setDoc(ledgerRefOwner, {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_2' },
        lastCaseId: 'case_1',
        ownerOnlyVerified: false,
        updatedBy: 'owner_uid',
      })
    );
    // 4e. Wrong initial version (2 instead of 1) MUST FAIL
    await assertFails(
      setDoc(ledgerRefOwner, {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 2,
        activeCaseLawyers: { case_1: 'assoc_1' },
        lastCaseId: 'case_1',
        ownerOnlyVerified: false,
        updatedBy: 'owner_uid',
      })
    );
    // 4f. Non-owner attempting to create ledger with ownerOnlyVerified: true MUST FAIL
    await assertFails(
      setDoc(doc(seniorDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        lastCaseId: 'case_1',
        ownerOnlyVerified: true,
        updatedBy: 'senior_uid',
      })
    );

    // Seed valid ledger for client_1 via real coordinated creation of case_legit
    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');
    const legitCreate = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_legit_1',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: null,
        nextCase: { id: 'case_legit_1', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1', assignedLawyerId: 'assoc_1', isDeleted: false },
        caseWrite: {
          kind: 'create',
          caseId: 'case_legit_1',
          payload: {
            ...makeCaseDoc({ caseNumber: '702/2026', internalFileNumber: 'HS-2026-0702', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1', assignedLawyerId: 'assoc_1' }),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        },
      },
      ownerStore
    );
    assert.equal(legitCreate.ok, true, `Legit coordinated create failed: ${JSON.stringify(legitCreate.failures)}`);

    // 4g. Standalone erasing of real active case_legit_1 from ledger WITHOUT modifying case_legit_1 MUST FAIL!
    await assertFails(
      updateDoc(ledgerRefOwner, {
        version: 2,
        activeCaseLawyers: {},
        lastCaseId: 'case_legit_1',
        updatedBy: 'owner_uid',
      })
    );
    // 4h. Standalone no-op version bump MUST FAIL!
    await assertFails(
      updateDoc(ledgerRefOwner, {
        version: 2,
        activeCaseLawyers: { case_legit_1: 'assoc_1' },
        lastCaseId: 'case_legit_1',
        updatedBy: 'owner_uid',
      })
    );
    // 4i. Non-owner trying to flip ownerOnlyVerified from false -> true MUST FAIL!
    await assertFails(
      updateDoc(doc(seniorDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        version: 2,
        ownerOnlyVerified: true,
        lastCaseId: 'case_legit_1',
        updatedBy: 'senior_uid',
      })
    );
    // 4j. Standalone arbitrary assignedLawyerIds edit (granting assoc_2 or revoking active assoc_1) MUST FAIL!
    await assertFails(updateDoc(doc(ownerDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'] }));
    await assertFails(updateDoc(doc(ownerDb, 'clients', 'client_1'), { assignedLawyerIds: [] }));
    await assertFails(updateDoc(doc(ownerDb, 'opponents', 'opp_1'), { assignedLawyerIds: [] }));
    await assertFails(updateDoc(doc(ownerDb, 'power_of_attorneys', 'poa_1'), { assignedLawyerIds: [] }));

    // 4k. Listing or deleting ledgers is ALWAYS denied (even for owner)
    await assertFails(getDocs(collection(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION)));
    await assertFails(deleteDoc(ledgerRefOwner));
    await assertFails(getDoc(doc(assocDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1')));
  });

  it('SEC-02 LIVE Emulator (getAfter): soft-delete, restore, and permanent purge succeed via coordinated TX and FAIL when attempted directly', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');

    const cSnap: CasePartySnapshot = {
      id: 'case_lifecycle',
      clientId: 'client_shared',
      opponentIds: ['opp_1'],
      poaId: 'poa_1',
      assignedLawyerId: 'assoc_2',
      isDeleted: false,
    };

    // 1. Coordinated create -> succeeds and grants assoc_2 access to client_shared, opp_1, poa_1
    const createRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: cSnap.id,
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: null,
        nextCase: cSnap,
        caseWrite: {
          kind: 'create',
          caseId: cSnap.id,
          payload: {
            ...makeCaseDoc({
              caseNumber: '810/2026',
              internalFileNumber: 'HS-2026-0810',
              clientId: 'client_shared',
              opponentIds: ['opp_1'],
              poaId: 'poa_1',
              assignedLawyerId: 'assoc_2',
            }),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        },
      },
      ownerStore
    );
    assert.equal(createRes.ok, true, `Lifecycle create failed: ${JSON.stringify(createRes.failures)}`);
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_shared')));

    // Direct soft-delete without ledger update MUST FAIL
    await assertFails(updateDoc(doc(ownerDb, 'cases', cSnap.id), { isDeleted: true, updatedAt: serverTimestamp() }));

    // 2. Coordinated soft-delete -> succeeds and revokes assoc_2 from client_shared
    const softDelRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: cSnap.id,
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: cSnap,
        nextCase: { ...cSnap, isDeleted: true },
        caseWrite: {
          kind: 'update',
          caseId: cSnap.id,
          payload: { isDeleted: true, deletedAt: '2026-05-01T00:00:00Z', deletedBy: 'owner_uid', updatedAt: serverTimestamp() },
        },
      },
      ownerStore
    );
    assert.equal(softDelRes.ok, true, `Lifecycle soft-delete failed: ${JSON.stringify(softDelRes.failures)}`);
    await assertFails(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_shared')));

    // Direct restore without ledger update MUST FAIL
    await assertFails(updateDoc(doc(ownerDb, 'cases', cSnap.id), { isDeleted: false, updatedAt: serverTimestamp() }));

    // 3. Coordinated restore -> succeeds and re-grants assoc_2 access
    const restoreRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: cSnap.id,
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: { ...cSnap, isDeleted: true },
        nextCase: cSnap,
        caseWrite: {
          kind: 'update',
          caseId: cSnap.id,
          payload: { isDeleted: false, deletedAt: '', deletedBy: '', updatedAt: serverTimestamp() },
        },
      },
      ownerStore
    );
    assert.equal(restoreRes.ok, true, `Lifecycle restore failed: ${JSON.stringify(restoreRes.failures)}`);
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_shared')));

    // 4. Soft-delete again, then test direct deleteDoc (MUST FAIL) vs coordinated permanent purge (MUST SUCCEED)
    const softDelAgain = await executeCoordinatedCasePartyMutation(
      {
        caseId: cSnap.id,
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: cSnap,
        nextCase: { ...cSnap, isDeleted: true },
        caseWrite: { kind: 'update', caseId: cSnap.id, payload: { isDeleted: true, updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(softDelAgain.ok, true);

    // Direct purge of case_1 (not soft-deleted) AND direct purge of case_lifecycle (soft-deleted, no ledger update in TX) MUST BOTH FAIL!
    await assertFails(deleteDoc(doc(ownerDb, 'cases', 'case_1')));
    await assertFails(deleteDoc(doc(ownerDb, 'cases', cSnap.id)));

    // Coordinated permanent purge -> succeeds!
    const purgeRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: cSnap.id,
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: { ...cSnap, isDeleted: true },
        nextCase: null,
        caseWrite: { kind: 'delete', caseId: cSnap.id },
      },
      ownerStore
    );
    assert.equal(purgeRes.ok, true, `Lifecycle purge failed: ${JSON.stringify(purgeRes.failures)}`);
    const purgedSnap = await getDoc(doc(ownerDb, 'cases', cSnap.id));
    assert.equal(purgedSnap.exists(), false);
  });

  it('SEC-02 LIVE Emulator: atomic coordinated transaction prevents race between concurrent case creation/revocation and concurrent soft-delete/reassignment', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo');

    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');
    const seniorStore = buildEmulatorCoordinatedStore(seniorDb as unknown as Firestore, 'senior_lawyer');

    // Seed clean case_1 linked only to client_1 + opp_1 for assoc_1, and move case_owner_only to client_2
    // so client_1 has zero legacy owner_only cases and owner can seal it cleanly.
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
          actorIsOwner: true,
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
          actorIsOwner: false,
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

    // Owner creates case_new_3 for assoc_1 (which also seals ownerOnlyVerified: true on client_1 & opp_1 since zero owner_only cases reference them)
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
        actorIsOwner: true,
        previousCaseHint: null,
        nextCase: { id: 'case_new_3', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        caseWrite: { kind: 'create', caseId: 'case_new_3', payload: { ...case3Payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(createCase3Res.ok, true, `Create case_new_3 failed: ${JSON.stringify(createCase3Res.failures)}`);

    // Race concurrently on real Emulator:
    // (1) Owner soft-deletes case_new_2
    // (2) Senior reassigns case_new_3 from assoc_1 -> assoc_2
    // After BOTH complete, assoc_1 has ZERO active cases on client_1 -> MUST be revoked!
    const [deleteRes, reassignCase3Res] = await Promise.all([
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_new_2',
          actorUid: 'owner_uid',
          actorIsOwner: true,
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
          actorIsOwner: false,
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

  it('SEC-02 LIVE Emulator (Legacy owner_only Blind Spot): BLOCKS non-owner revocation both in app AND in firestore.rules, preserves confidential access on owner edit, and safely unlocks after owner seal', async () => {
    // In beforeEach:
    // - case_1 (normal): client_1, opp_1, assignedLawyerId='assoc_1'
    // - case_owner_only (legacy un-ledgered owner_only!): client_1, opp_1, assignedLawyerId='assoc_1'
    // - No party_assignment_ledgers exist yet (ownerOnlyVerified == false)
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo');
    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');
    const seniorStore = buildEmulatorCoordinatedStore(seniorDb as unknown as Firestore, 'senior_lawyer');

    // 1. App-level fail-closed check: senior_lawyer attempts to reassign case_1 (assoc_1 -> assoc_2)
    //    senior_lawyer cannot see case_owner_only -> MUST refuse with OWNER_ONLY_VERIFICATION_REQUIRED!
    const seniorAppAttempt = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() } },
      },
      seniorStore
    );
    assert.equal(seniorAppAttempt.ok, false);
    assert.equal(seniorAppAttempt.failures[0]?.reasonCode, 'OWNER_ONLY_VERIFICATION_REQUIRED');
    assert.ok(
      seniorAppAttempt.errorMessageAr && !seniorAppAttempt.errorMessageAr.includes('case_owner_only'),
      'Error message must NOT reveal confidential case existence or ID'
    );

    // 2. Direct Rules-level enforcement check: EVEN IF a malicious client bypasses the app
    //    and runs a raw Firestore runTransaction as senior_lawyer to reassign case_1 AND revoke assoc_1
    //    from client_1 while setting ownerOnlyVerified: false -> firestore.rules MUST REJECT with assertFails!
    await assertFails(
      runTransaction(seniorDb, async (tx) => {
        tx.update(doc(seniorDb, 'cases', 'case_1'), { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() });
        tx.set(doc(seniorDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
          partyCollection: 'clients',
          partyId: 'client_1',
          version: 1,
          activeCaseLawyers: { case_1: 'assoc_2' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: false,
          updatedBy: 'senior_uid',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(seniorDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'o__opp_1'), {
          partyCollection: 'opponents',
          partyId: 'opp_1',
          version: 1,
          activeCaseLawyers: { case_1: 'assoc_2' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: false,
          updatedBy: 'senior_uid',
          updatedAt: serverTimestamp(),
        });
        // Attempting to remove assoc_1 on an unverified ledger!
        tx.update(doc(seniorDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_2'], updatedAt: serverTimestamp() });
        tx.update(doc(seniorDb, 'opponents', 'opp_1'), { assignedLawyerIds: ['assoc_2'], updatedAt: serverTimestamp() });
      })
    );
    // Verify assoc_1 STILL has read access to client_1!
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));

    // 3. Owner executes reassignment of case_1 (assoc_1 -> assoc_2):
    //    Owner sees legacy case_owner_only -> KEEPS assoc_1 assigned, grants assoc_2, AND leaves ownerOnlyVerified: false!
    const ownerReassign = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(ownerReassign.ok, true, `Owner reassign failed: ${JSON.stringify(ownerReassign.failures)}`);
    const c1AfterOwner = await getDoc(doc(ownerDb, 'clients', 'client_1'));
    assert.deepEqual(new Set(c1AfterOwner.data()?.assignedLawyerIds as string[]), new Set(['assoc_1', 'assoc_2']));
    const l1AfterOwner = await getDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'));
    assert.equal(l1AfterOwner.data()?.ownerOnlyVerified, false, 'Un-ledgered legacy owner_only still exists -> must remain false');

    // 4. Owner soft-deletes legacy case_owner_only -> revokes assoc_1 AND seals ownerOnlyVerified: true!
    const ownerSoftDelSecret = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_owner_only',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: { id: 'case_owner_only', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        nextCase: { id: 'case_owner_only', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: true },
        caseWrite: { kind: 'update', caseId: 'case_owner_only', payload: { isDeleted: true, updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(ownerSoftDelSecret.ok, true, `Owner soft-delete owner_only failed: ${JSON.stringify(ownerSoftDelSecret.failures)}`);
    const l1AfterSeal = await getDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'));
    assert.equal(l1AfterSeal.data()?.ownerOnlyVerified, true);
    await assertFails(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));

    // 5. Now that client_1 & opp_1 are sealed, senior_lawyer CAN safely reassign case_1 (assoc_2 -> assoc_1) and revoke assoc_2!
    const seniorAfterSeal = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
        nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_1', updatedAt: serverTimestamp() } },
      },
      seniorStore
    );
    assert.equal(seniorAfterSeal.ok, true, `Senior reassign after seal failed: ${JSON.stringify(seniorAfterSeal.failures)}`);
    await assertFails(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));

    // 6. Now owner creates a NEW owner_only case assigned to assoc_1 (enforced into ledger by getAfter!).
    //    When senior_lawyer later reassigns normal case_1 from assoc_1 -> assoc_2, BOTH app AND firestore.rules
    //    KEEP assoc_1 on client_1 without leaking case_new_owner_only to senior_lawyer!
    const ownerCreateNewSecret = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_new_owner_only',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: null,
        nextCase: { id: 'case_new_owner_only', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        caseWrite: {
          kind: 'create',
          caseId: 'case_new_owner_only',
          payload: {
            ...makeCaseDoc({ caseNumber: '998/2026', internalFileNumber: 'HS-2026-0998', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', confidentialityLevel: 'owner_only' }),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        },
      },
      ownerStore
    );
    assert.equal(ownerCreateNewSecret.ok, true, `Owner create new owner_only failed: ${JSON.stringify(ownerCreateNewSecret.failures)}`);
    await assertFails(getDoc(doc(seniorDb, 'cases', 'case_new_owner_only')));

    const seniorReassignWithLedgerSecret = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() } },
      },
      seniorStore
    );
    assert.equal(seniorReassignWithLedgerSecret.ok, true, `Senior reassign with ledgered owner_only failed: ${JSON.stringify(seniorReassignWithLedgerSecret.failures)}`);

    // assoc_1 MUST STILL have access to client_1 because case_new_owner_only is active in the ledger!
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));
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

  it('SEC-02-A LIVE Emulator: protects ownerOnlyVerified from standalone/uncoordinated forgery (even by owner), blocks non-owners, blocks downgrades, and preserves confidential owner_only access', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo');
    const ownerStore = buildEmulatorCoordinatedStore(ownerDb as unknown as Firestore, 'owner');

    // Seed an existing unverified ledger for client_1 (mirroring active case_1 -> assoc_1)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        partyCollection: 'clients',
        partyId: 'client_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        lastCaseId: 'case_1',
        ownerOnlyVerified: false,
        updatedBy: 'owner_uid',
      });
    });

    // (1) Owner attempting to flip ownerOnlyVerified alone on existing ledger MUST FAIL!
    await assertFails(
      updateDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
        version: 2,
        ownerOnlyVerified: true,
        lastCaseId: 'case_1',
        updatedBy: 'owner_uid',
        updatedAt: serverTimestamp(),
      })
    );

    // (1b) Owner attempting to create a brand-new ledger with ownerOnlyVerified: true referencing an untouched case MUST FAIL!
    await assertFails(
      setDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'o__opp_1'), {
        partyCollection: 'opponents',
        partyId: 'opp_1',
        version: 1,
        activeCaseLawyers: { case_1: 'assoc_1' },
        lastCaseId: 'case_1',
        ownerOnlyVerified: true,
        updatedBy: 'owner_uid',
        updatedAt: serverTimestamp(),
      })
    );

    // (2) Non-owner (senior_lawyer) attempting to set ownerOnlyVerified: true even inside a fully coordinated tx MUST FAIL!
    await assertFails(
      runTransaction(seniorDb, async (tx) => {
        tx.update(doc(seniorDb, 'cases', 'case_1'), { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() });
        tx.update(doc(seniorDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
          version: 2,
          activeCaseLawyers: { case_1: 'assoc_2' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'senior_uid',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(seniorDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'o__opp_1'), {
          partyCollection: 'opponents',
          partyId: 'opp_1',
          version: 1,
          activeCaseLawyers: { case_1: 'assoc_2' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'senior_uid',
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(seniorDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_2'], updatedAt: serverTimestamp() });
        tx.update(doc(seniorDb, 'opponents', 'opp_1'), { assignedLawyerIds: ['assoc_2'], updatedAt: serverTimestamp() });
      })
    );

    // (3a) Owner updating case + ledger (ownerOnlyVerified: true) WITHOUT updating linked party doc MUST FAIL!
    await assertFails(
      runTransaction(ownerDb, async (tx) => {
        tx.update(doc(ownerDb, 'cases', 'case_1'), { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() });
        tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
          version: 2,
          activeCaseLawyers: { case_1: 'assoc_2' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'o__opp_1'), {
          partyCollection: 'opponents',
          partyId: 'opp_1',
          version: 1,
          activeCaseLawyers: { case_1: 'assoc_2' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: false,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        // Intentionally omitting clients/client_1 update -> MUST fail!
        tx.update(doc(ownerDb, 'opponents', 'opp_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'], updatedAt: serverTimestamp() });
      })
    );

    // (3b) Owner touching only a non-structural case field (title) + party (updatedAt) + flipping ownerOnlyVerified MUST FAIL!
    await assertFails(
      runTransaction(ownerDb, async (tx) => {
        tx.update(doc(ownerDb, 'cases', 'case_1'), { title: 'عنوان معدّل فقط', updatedAt: serverTimestamp() });
        tx.update(doc(ownerDb, 'clients', 'client_1'), { updatedAt: serverTimestamp() });
        tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
          version: 2,
          activeCaseLawyers: { case_1: 'assoc_1' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
      })
    );

    // (4 & 5) While legacy un-ledgered case_owner_only exists on client_1 for assoc_1,
    //         owner's coordinated edit keeps ownerOnlyVerified: false AND preserves assoc_1's access!
    const ownerEditWithLegacySecret = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_2', isDeleted: false },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(ownerEditWithLegacySecret.ok, true, `Owner edit failed: ${JSON.stringify(ownerEditWithLegacySecret.failures)}`);
    const ledgerBeforeSecretHandled = await getDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'));
    assert.equal(ledgerBeforeSecretHandled.data()?.ownerOnlyVerified, false, 'Must stay Fail-Closed while un-ledgered owner_only case remains');
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));

    // Now owner handles legacy case_owner_only via coordinated mutation -> seals ownerOnlyVerified: true atomically!
    const ownerSealViaSecretCase = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_owner_only',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: { id: 'case_owner_only', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: false },
        nextCase: { id: 'case_owner_only', clientId: 'client_1', opponentIds: ['opp_1'], assignedLawyerId: 'assoc_1', isDeleted: true },
        caseWrite: { kind: 'update', caseId: 'case_owner_only', payload: { isDeleted: true, updatedAt: serverTimestamp() } },
      },
      ownerStore
    );
    assert.equal(ownerSealViaSecretCase.ok, true, `Owner coordinated seal failed: ${JSON.stringify(ownerSealViaSecretCase.failures)}`);
    const ledgerSealed = await getDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'));
    assert.equal(ledgerSealed.data()?.ownerOnlyVerified, true);

    // (6) Downgrading ownerOnlyVerified from true -> false (even by owner inside a coordinated tx) MUST FAIL!
    const currentVersion = ledgerSealed.data()?.version as number;
    await assertFails(
      runTransaction(ownerDb, async (tx) => {
        tx.update(doc(ownerDb, 'cases', 'case_1'), { assignedLawyerId: 'assoc_1', updatedAt: serverTimestamp() });
        tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
          version: currentVersion + 1,
          activeCaseLawyers: { case_1: 'assoc_1' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: false,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'o__opp_1'), {
          version: currentVersion + 1,
          activeCaseLawyers: { case_1: 'assoc_1' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(ownerDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_1'], updatedAt: serverTimestamp() });
        tx.update(doc(ownerDb, 'opponents', 'opp_1'), { assignedLawyerIds: ['assoc_1'], updatedAt: serverTimestamp() });
      })
    );
  });

  it('SEC-02-B LIVE Emulator: enforces EXACT set match between assignedLawyerIds and ledger.activeCaseLawyers when ownerOnlyVerified == true across clients, opponents, and POAs', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo');
    const seniorStore = buildEmulatorCoordinatedStore(seniorDb as unknown as Firestore, 'senior_lawyer');

    // Seed clean state: case_1 references client_1, opp_1, poa_1 for assoc_1; all 3 ledgers are sealed (ownerOnlyVerified: true).
    // Move case_owner_only to client_2/opp_2/assoc_2 so we can also confirm owner_only isolation is untouched.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'cases', 'case_1'), makeCaseDoc({
        clientId: 'client_1',
        opponentIds: ['opp_1'],
        poaId: 'poa_1',
        assignedLawyerId: 'assoc_1',
        confidentialityLevel: 'normal',
      }));
      await setDoc(doc(db, 'cases', 'case_owner_only'), makeCaseDoc({
        caseNumber: '999/2026',
        clientId: 'client_2',
        opponentIds: ['opp_2'],
        assignedLawyerId: 'assoc_2',
        confidentialityLevel: 'owner_only',
      }));
      await setDoc(doc(db, 'clients', 'client_1'), makeClientDoc({ assignedLawyerIds: ['assoc_1'] }));
      await setDoc(doc(db, 'opponents', 'opp_1'), makeOpponentDoc({ assignedLawyerIds: ['assoc_1'] }));
      await setDoc(doc(db, 'power_of_attorneys', 'poa_1'), makePoaDoc({ assignedLawyerIds: ['assoc_1'] }));

      for (const [lid, col, pid] of [
        ['c__client_1', 'clients', 'client_1'],
        ['o__opp_1', 'opponents', 'opp_1'],
        ['p__poa_1', 'power_of_attorneys', 'poa_1'],
      ] as const) {
        await setDoc(doc(db, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, lid), {
          partyCollection: col,
          partyId: pid,
          version: 1,
          activeCaseLawyers: { case_1: 'assoc_1' },
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
        });
      }
    });

    // (1) Keeping stale/revoked assoc_1 after reassigning case_1 -> assoc_2 MUST FAIL on clients, opponents, AND POAs!
    for (const staleTarget of ['clients', 'opponents', 'power_of_attorneys'] as const) {
      await assertFails(
        runTransaction(ownerDb, async (tx) => {
          tx.update(doc(ownerDb, 'cases', 'case_1'), { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() });
          tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
            version: 2,
            activeCaseLawyers: { case_1: 'assoc_2' },
            lastCaseId: 'case_1',
            ownerOnlyVerified: true,
            updatedBy: 'owner_uid',
            updatedAt: serverTimestamp(),
          });
          tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'o__opp_1'), {
            version: 2,
            activeCaseLawyers: { case_1: 'assoc_2' },
            lastCaseId: 'case_1',
            ownerOnlyVerified: true,
            updatedBy: 'owner_uid',
            updatedAt: serverTimestamp(),
          });
          tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'p__poa_1'), {
            version: 2,
            activeCaseLawyers: { case_1: 'assoc_2' },
            lastCaseId: 'case_1',
            ownerOnlyVerified: true,
            updatedBy: 'owner_uid',
            updatedAt: serverTimestamp(),
          });
          tx.update(doc(ownerDb, 'clients', 'client_1'), {
            assignedLawyerIds: staleTarget === 'clients' ? ['assoc_1', 'assoc_2'] : ['assoc_2'],
            updatedAt: serverTimestamp(),
          });
          tx.update(doc(ownerDb, 'opponents', 'opp_1'), {
            assignedLawyerIds: staleTarget === 'opponents' ? ['assoc_1', 'assoc_2'] : ['assoc_2'],
            updatedAt: serverTimestamp(),
          });
          tx.update(doc(ownerDb, 'power_of_attorneys', 'poa_1'), {
            assignedLawyerIds: staleTarget === 'power_of_attorneys' ? ['assoc_1', 'assoc_2'] : ['assoc_2'],
            updatedAt: serverTimestamp(),
          });
        })
      );
    }

    // (1b) Soft-deleting case_1 and updating ledgers to empty WITHOUT revoking assoc_1 from party MUST FAIL!
    await assertFails(
      runTransaction(ownerDb, async (tx) => {
        tx.update(doc(ownerDb, 'cases', 'case_1'), { isDeleted: true, updatedAt: serverTimestamp() });
        tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_1'), {
          version: 2,
          activeCaseLawyers: {},
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'o__opp_1'), {
          version: 2,
          activeCaseLawyers: {},
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'p__poa_1'), {
          version: 2,
          activeCaseLawyers: {},
          lastCaseId: 'case_1',
          ownerOnlyVerified: true,
          updatedBy: 'owner_uid',
          updatedAt: serverTimestamp(),
        });
        // Leaving clients/client_1 untouched with stale ['assoc_1'] -> MUST fail!
        tx.update(doc(ownerDb, 'opponents', 'opp_1'), { assignedLawyerIds: [], updatedAt: serverTimestamp() });
        tx.update(doc(ownerDb, 'power_of_attorneys', 'poa_1'), { assignedLawyerIds: [], updatedAt: serverTimestamp() });
      })
    );

    // (2) Adding an unauthorized lawyer (assoc_2 not in ledger) on clients, opponents, or POAs MUST FAIL!
    await assertFails(updateDoc(doc(ownerDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb, 'opponents', 'opp_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb, 'power_of_attorneys', 'poa_1'), { assignedLawyerIds: ['assoc_1', 'assoc_2'], updatedAt: serverTimestamp() }));

    // (3) Clean coordinated transfer of sole case_1 from assoc_1 -> assoc_2 MUST SUCCEED across all 3 collections!
    const cleanTransfer = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1', assignedLawyerId: 'assoc_1', isDeleted: false },
        nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1', assignedLawyerId: 'assoc_2', isDeleted: false },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2', updatedAt: serverTimestamp() } },
      },
      seniorStore
    );
    assert.equal(cleanTransfer.ok, true, `Clean coordinated transfer failed: ${JSON.stringify(cleanTransfer.failures)}`);

    // assoc_1 is now revoked from all 3 parties; assoc_2 now has access to all 3; owner_only remains strictly protected!
    await assertFails(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));
    await assertFails(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'opponents', 'opp_1')));
    await assertFails(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'power_of_attorneys', 'poa_1')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'opponents', 'opp_1')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'power_of_attorneys', 'poa_1')));
    await assertFails(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'cases', 'case_owner_only')));
    await assertFails(getDoc(doc(seniorDb, 'cases', 'case_owner_only')));

    // (4) Preserving a lawyer who has ANOTHER active case on the same party MUST SUCCEED!
    // Create case_extra assigned to assoc_2 on client_1/opp_1/poa_1, then transfer case_1 back to assoc_1 -> BOTH assoc_1 & assoc_2 must remain!
    const createExtra = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_extra',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: null,
        nextCase: { id: 'case_extra', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1', assignedLawyerId: 'assoc_2', isDeleted: false },
        caseWrite: {
          kind: 'create',
          caseId: 'case_extra',
          payload: {
            ...makeCaseDoc({
              caseNumber: '905/2026',
              internalFileNumber: 'HS-2026-0905',
              clientId: 'client_1',
              opponentIds: ['opp_1'],
              poaId: 'poa_1',
              assignedLawyerId: 'assoc_2',
              createdBy: 'senior_uid',
            }),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        },
      },
      seniorStore
    );
    assert.equal(createExtra.ok, true, `Create case_extra failed: ${JSON.stringify(createExtra.failures)}`);

    const transferBack = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1', assignedLawyerId: 'assoc_2', isDeleted: false },
        nextCase: { id: 'case_1', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1', assignedLawyerId: 'assoc_1', isDeleted: false },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_1', updatedAt: serverTimestamp() } },
      },
      seniorStore
    );
    assert.equal(transferBack.ok, true, `Transfer with second active case failed: ${JSON.stringify(transferBack.failures)}`);

    const cSnap = await getDoc(doc(ownerDb, 'clients', 'client_1'));
    assert.deepEqual(new Set(cSnap.data()?.assignedLawyerIds as string[]), new Set(['assoc_1', 'assoc_2']));
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_1')));
  });

  it('Professional Rank LIVE Emulator: validates professionalRank enum/invite integrity, blocks self-escalation, and confirms second_lawyer does NOT bypass associate_lawyer security boundaries', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo');

    // 1. Owner creates invite with professionalRank: 'second_lawyer' -> succeeds; invalid rank -> fails
    await assertSucceeds(
      setDoc(doc(ownerDb, 'user_invites', 'second@hamza-law.jo'), {
        email: 'second@hamza-law.jo',
        fullName: 'محامٍ ثانٍ تجريبي',
        role: 'associate_lawyer',
        professionalRank: 'second_lawyer',
        scope: 'assigned_only',
        isActive: true,
        invitedBy: 'owner_uid',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(ownerDb, 'user_invites', 'invalid@hamza-law.jo'), {
        email: 'invalid@hamza-law.jo',
        fullName: 'رتبة غير صالحة',
        role: 'associate_lawyer',
        professionalRank: 'managing_partner',
        scope: 'assigned_only',
        isActive: true,
        invitedBy: 'owner_uid',
      })
    );

    // 2. Invited user CANNOT forge a higher professionalRank during first-time account activation
    const secondUserDb = authDb('second_uid', 'second@hamza-law.jo');
    await assertFails(
      setDoc(doc(secondUserDb, 'users', 'second_uid'), {
        uid: 'second_uid',
        email: 'second@hamza-law.jo',
        fullName: 'محامٍ ثانٍ تجريبي',
        role: 'associate_lawyer',
        professionalRank: 'senior_trainee',
        scope: 'assigned_only',
        isActive: true,
      })
    );

    // Invited user activating with matching invited rank 'second_lawyer' MUST succeed
    await assertSucceeds(
      setDoc(doc(secondUserDb, 'users', 'second_uid'), {
        uid: 'second_uid',
        email: 'second@hamza-law.jo',
        fullName: 'محامٍ ثانٍ تجريبي',
        role: 'associate_lawyer',
        professionalRank: 'second_lawyer',
        scope: 'assigned_only',
        isActive: true,
      })
    );

    // 3. User CANNOT self-update their own professionalRank; ONLY owner can edit or clear it
    await assertFails(updateDoc(doc(secondUserDb, 'users', 'second_uid'), { professionalRank: 'senior_trainee' }));
    await assertSucceeds(updateDoc(doc(ownerDb, 'users', 'second_uid'), { professionalRank: 'senior_trainee', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(ownerDb, 'users', 'second_uid'), { professionalRank: 'second_lawyer', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb, 'users', 'second_uid'), { professionalRank: 'invalid_rank' }));

    // 4. Security boundaries: associate_lawyer with professionalRank: 'second_lawyer' (and even 'senior_trainee')
    //    MUST NOT read unassigned clients/opponents/POAs/cases, owner_only cases, audit_logs, financial_entries,
    //    or gain senior_lawyer/owner write capabilities!
    for (const rankToTest of ['second_lawyer', 'senior_trainee'] as const) {
      await assertSucceeds(updateDoc(doc(ownerDb, 'users', 'second_uid'), { professionalRank: rankToTest, updatedAt: serverTimestamp() }));

      await assertFails(getDoc(doc(secondUserDb, 'clients', 'client_1')));
      await assertFails(getDoc(doc(secondUserDb, 'opponents', 'opp_1')));
      await assertFails(getDoc(doc(secondUserDb, 'power_of_attorneys', 'poa_1')));
      await assertFails(getDoc(doc(secondUserDb, 'cases', 'case_1')));
      await assertFails(getDoc(doc(secondUserDb, 'cases', 'case_owner_only')));
      await assertFails(getDocs(collection(secondUserDb, 'clients')));
      await assertFails(getDocs(collection(secondUserDb, 'audit_logs')));
      await assertFails(getDocs(collection(secondUserDb, 'financial_entries')));
      await assertFails(updateDoc(doc(secondUserDb, 'clients', 'client_1'), { assignedLawyerIds: ['assoc_1', 'second_uid'] }));
      await assertFails(
        setDoc(doc(secondUserDb, 'user_invites', 'unauth@hamza-law.jo'), {
          email: 'unauth@hamza-law.jo',
          fullName: 'غير مخول',
          role: 'associate_lawyer',
          scope: 'assigned_only',
          isActive: true,
          invitedBy: 'second_uid',
        })
      );
    }

    // 5. Owner clearing professionalRank via deleteField() succeeds (backward-compatible)
    await assertSucceeds(updateDoc(doc(ownerDb, 'users', 'second_uid'), { professionalRank: deleteField(), updatedAt: serverTimestamp() }));
  });

  it('BACKUP & RESTORE LIVE Emulator: full encrypted backup, clean-DB restore with coordinated ledgers, skip_existing live-data protection, and daily REST CLI rotation', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const ownerProfile: UserProfile = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };
    const passphrase = 'HamzehLaw#Emulator2026!Key';

    // Seed complete schema-valid office dataset across collections + Timestamps
    const fixedTs = new Timestamp(1740000000, 123000000);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'office_settings', 'primary'), {
        officeName: 'مكتب المحامي حمزه الشرعة — اختبار',
        appDisplayName: 'مكتبي القانوني',
        currency: 'JOD',
        storageMode: 'spark_metadata_only',
        aiEnabled: true,
        aiRequirePiiRedaction: true,
        updatedBy: 'owner_uid',
      });
      await setDoc(doc(db, 'clients', 'client_1'), {
        ...makeClientDoc({ assignedLawyerIds: ['assoc_1'], createdAt: fixedTs }),
      });
      await setDoc(doc(db, 'opponents', 'opp_1'), {
        ...makeOpponentDoc({ assignedLawyerIds: ['assoc_1'], createdAt: fixedTs }),
      });
      await setDoc(doc(db, 'power_of_attorneys', 'poa_1'), {
        poaNumber: 'POA-2026-01',
        poaType: 'special_case',
        clientId: 'client_1',
        clientNameSnapshot: 'أحمد محمود الشرعة',
        notaryOffice: 'كاتب عدل عمّان',
        issueDate: '2026-01-10',
        status: 'active',
        assignedLawyerIds: ['assoc_1'],
        isDeleted: false,
        createdBy: 'owner_uid',
        createdAt: fixedTs,
      });
      await setDoc(doc(db, 'power_of_attorneys', 'poa_2'), {
        poaNumber: 'POA-2026-02',
        poaType: 'general',
        clientId: 'client_2',
        clientNameSnapshot: 'عميل آخر',
        notaryOffice: 'كاتب عدل عمّان',
        issueDate: '2026-01-11',
        status: 'active',
        assignedLawyerIds: ['assoc_2'],
        isDeleted: false,
        createdBy: 'owner_uid',
        createdAt: fixedTs,
      });
      await setDoc(doc(db, 'cases', 'case_1'), {
        ...makeCaseDoc({
          poaId: 'poa_1',
          assignedLawyerId: 'assoc_1',
          confidentialityLevel: 'normal',
          createdAt: fixedTs,
        }),
      });
      await setDoc(doc(db, 'cases', 'case_owner_only'), {
        ...makeCaseDoc({
          caseNumber: '999/2026',
          internalFileNumber: 'HS-2026-0999',
          clientId: 'client_2',
          clientNameSnapshot: 'عميل آخر',
          opponentIds: ['opp_2'],
          opponentNamesSnapshot: ['خصم آخر'],
          assignedLawyerId: 'owner_uid',
          assignedLawyerName: 'المحامي حمزه الشرعة',
          confidentialityLevel: 'owner_only',
          createdAt: fixedTs,
        }),
      });
      await setDoc(doc(db, 'hearings', 'hr_1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        hearingDate: '2026-05-15',
        hearingTime: '10:30',
        purpose: 'جلسة مرافعة',
        status: 'scheduled',
        isDeleted: false,
        createdBy: 'owner_uid',
        createdAt: fixedTs,
      });
      await setDoc(doc(db, 'procedures', 'proc_1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        procedureType: 'memorandum',
        title: 'تقديم مذكرة دفاع',
        dueDate: '2026-05-10',
        isStatutoryDeadline: true,
        status: 'pending',
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'documents', 'doc_1'), {
        caseId: 'case_1',
        clientId: 'client_1',
        assignedLawyerId: 'assoc_1',
        title: 'لائحة الدعوى',
        category: 'pleading',
        version: 1,
        confidentialityLevel: 'normal',
        storageMode: 'physical_archive_ref',
        aiStatus: 'never_sent',
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'judgments', 'jdg_1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        judgmentNumber: 'JDG-101/2026',
        issueDate: '2026-06-01',
        courtName: 'محكمة بداية حقوق عمّان',
        rulingType: 'final',
        outcome: 'favorable',
        rulingSummary: 'الحكم لصالح المدعي',
        isAppealable: true,
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'case_notes', 'note_1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        content: 'ملاحظة قانونية داخلية',
        visibility: 'lawyers_only',
        isPinned: false,
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'case_timeline', 'tl_1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        eventType: 'case_created',
        summaryAr: 'إنشاء القضية 124/2026',
        actorId: 'owner_uid',
        actorName: 'المحامي حمزه الشرعة',
        occurredAt: fixedTs,
      });
      await setDoc(doc(db, 'tasks', 'tsk_1'), {
        title: 'متابعة التبليغ',
        caseId: 'case_1',
        assignedToUserId: 'assoc_1',
        assignedByUserId: 'owner_uid',
        priority: 'high',
        dueDate: '2026-05-05',
        status: 'todo',
        isDeleted: false,
      });
      await setDoc(doc(db, 'financial_entries', 'fin_1'), {
        entryType: 'fee_agreement',
        caseId: 'case_1',
        clientId: 'client_1',
        amountJod: 2000,
        entryDate: '2026-01-20',
        paymentMethod: 'bank_transfer',
        description: 'اتفاقية أتعاب',
        isReimbursableByClient: false,
        isDeleted: false,
        createdBy: 'owner_uid',
      });
    });

    // 1. Export fresh data directly from live Emulator & create verified encrypted backup
    const freshSource = await exportFreshBackupSourceFromDb(ownerProfile, ownerDb);
    const artifact = await buildBackupFile(ownerProfile, freshSource, passphrase, {
      dbInstance: ownerDb,
      mode: 'manual',
    });
    assert.equal(artifact.verified, true);
    assert.ok(artifact.totalRecords >= 14);

    // Check Owner-only `office_backup_status/primary` updated under live rules & `office_settings/primary` has no error leak
    const backupStatusAfterManual = await getDoc(doc(ownerDb, 'office_backup_status', 'primary'));
    assert.equal(backupStatusAfterManual.data()?.lastBackupStatus, 'success');
    assert.equal(backupStatusAfterManual.data()?.lastBackupFileName, artifact.fileName);
    const settingsAfterBackup = await getDoc(doc(ownerDb, 'office_settings', 'primary'));
    assert.ok(settingsAfterBackup.data()?.lastBackupAt);
    assert.equal(settingsAfterBackup.data()?.lastBackupError, undefined);

    // Verify encrypted artifact & zero secrets
    const verified = await parseAndVerifyBackup(artifact.content, passphrase);
    assert.equal(verified.checksumValid, true);
    assert.deepEqual(findForbiddenSecretsInPayload(verified.payload), []);

    // 2. Also test Daily CLI REST export & disk rotation against live Firestore Emulator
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
        })
      ).toString('base64url');
      return `${header}.${payload}.`;
    };
    const tmpDailyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hamzehlaw-emu-daily-'));
    try {
      const dailyRes = await runDailyBackupCli({
        HAMZEHLAW_FIREBASE_PROJECT_ID: PROJECT_ID,
        HAMZEHLAW_FIRESTORE_DATABASE_ID: '(default)',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        HAMZEHLAW_BACKUP_DIR: tmpDailyDir,
        HAMZEHLAW_BACKUP_PASSPHRASE: passphrase,
        HAMZEHLAW_BACKUP_RETENTION: '7',
        HAMZEHLAW_BACKUP_ID_TOKEN: makeEmulatorJwt('owner_uid', 'owner@hamza-law.jo'),
      });
      assert.equal(dailyRes.ok, true, `Daily CLI failed on Emulator: ${dailyRes.errorMessage}`);
      assert.equal(listBackupFilesSortedNewestFirst(tmpDailyDir).length, 1);
      const statusAfterDaily = await getDoc(doc(ownerDb, 'office_backup_status', 'primary'));
      assert.equal(statusAfterDaily.data()?.dailyBackupRetainedCount, 1);
      assert.equal(statusAfterDaily.data()?.storageTargetKind, 'local_persistent');
      assert.ok(statusAfterDaily.data()?.lastDailyBackupAt);
      const settingsAfterDaily = await getDoc(doc(ownerDb, 'office_settings', 'primary'));
      assert.equal(settingsAfterDaily.data()?.lastBackupError, undefined);
    } finally {
      fs.rmSync(tmpDailyDir, { recursive: true, force: true });
    }

    // 3. Wipe Firestore completely (simulate clean test recovery DB) and re-seed ONLY auth user profiles
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', 'owner_uid'), {
        uid: 'owner_uid',
        email: 'owner@hamza-law.jo',
        fullName: 'المحامي حمزه الشرعة',
        role: 'owner',
        scope: 'all_office',
        isActive: true,
      });
      await setDoc(doc(db, 'users', 'assoc_1'), {
        uid: 'assoc_1',
        email: 'assoc1@hamza-law.jo',
        fullName: 'المحامي المتدرب 1',
        role: 'associate_lawyer',
        scope: 'assigned_only',
        isActive: true,
      });
    });

    // 4. Preview restore impact on clean DB -> all records are new and schema-valid
    const previewBefore = await previewRestoreImpact(ownerProfile, verified.payload, ownerDb);
    assert.equal(previewBefore.valid, true, `Preview errors: ${previewBefore.validationErrors.join(', ')}`);
    assert.equal(previewBefore.existingDocumentsCount, 0);
    assert.equal(previewBefore.newDocumentsCount, verified.totalRecords);

    // 5. Execute restore under LIVE firestore.rules -> all 12 collections + ledgers + office_settings restored!
    const report1 = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    assert.equal(report1.createdCount, verified.totalRecords);
    assert.equal(report1.skippedExistingCount, 0);
    assert.equal(report1.officeSettingsRestored, true);

    // Verify exact doc IDs, revived Firestore Timestamp, owner_only case, and reconstructed party access
    const restoredClient = await getDoc(doc(ownerDb, 'clients', 'client_1'));
    assert.equal(restoredClient.exists(), true);
    assert.equal(restoredClient.data()?.fullName, 'أحمد محمود الشرعة');
    assert.equal((restoredClient.data()?.createdAt as Timestamp)?.seconds, fixedTs.seconds);
    assert.deepEqual(restoredClient.data()?.assignedLawyerIds, ['assoc_1']);

    const restoredCase = await getDoc(doc(ownerDb, 'cases', 'case_1'));
    assert.equal(restoredCase.data()?.caseNumber, '124/2026');
    const restoredSecretCase = await getDoc(doc(ownerDb, 'cases', 'case_owner_only'));
    assert.equal(restoredSecretCase.data()?.confidentialityLevel, 'owner_only');
    const restoredTimeline = await getDoc(doc(ownerDb, 'case_timeline', 'tl_1'));
    assert.equal(restoredTimeline.exists(), true);
    const restoredTask = await getDoc(doc(ownerDb, 'tasks', 'tsk_1'));
    assert.equal(restoredTask.exists(), true);

    // Reconstructed SEC-02 access: assoc_1 CAN read client_1/opp_1/poa_1/case_1, CANNOT read case_owner_only!
    const assoc1Db = authDb('assoc_1', 'assoc1@hamza-law.jo');
    await assertSucceeds(getDoc(doc(assoc1Db, 'clients', 'client_1')));
    await assertSucceeds(getDoc(doc(assoc1Db, 'opponents', 'opp_1')));
    await assertSucceeds(getDoc(doc(assoc1Db, 'power_of_attorneys', 'poa_1')));
    await assertFails(getDoc(doc(assoc1Db, 'cases', 'case_owner_only')));

    // 6. Protect live data from accidental overwrite: edit live client_1 then re-run default `skip_existing` restore
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'clients', 'client_1'), {
        fullName: 'بيانات حية محدثة محمية',
        updatedAt: serverTimestamp(),
      })
    );
    const previewExisting = await previewRestoreImpact(ownerProfile, verified.payload, ownerDb);
    assert.equal(previewExisting.existingDocumentsCount, verified.totalRecords);
    assert.equal(previewExisting.newDocumentsCount, 0);

    const report2 = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    assert.equal(report2.createdCount, 0);
    assert.equal(report2.mergedCount, 0);
    assert.equal(report2.skippedExistingCount, verified.totalRecords);

    // Live edit MUST remain untouched!
    const protectedClient = await getDoc(doc(ownerDb, 'clients', 'client_1'));
    assert.equal(protectedClient.data()?.fullName, 'بيانات حية محدثة محمية');
  });

  it('BACKUP & RESTORE LIVE Emulator: rejects unauthorized users and blocks confidential/unauthorized data leakage under live firestore.rules', async () => {
    const nonOwnerProfiles: Array<{ profile: UserProfile; db: Firestore }> = [
      {
        profile: {
          uid: 'senior_uid',
          email: 'senior@hamza-law.jo',
          fullName: 'محامٍ أول',
          role: 'senior_lawyer',
          scope: 'all_office',
          isActive: true,
        },
        db: authDb('senior_uid', 'senior@hamza-law.jo') as unknown as Firestore,
      },
      {
        profile: {
          uid: 'assoc_1',
          email: 'assoc1@hamza-law.jo',
          fullName: 'محامٍ متدرب 1',
          role: 'associate_lawyer',
          scope: 'assigned_only',
          isActive: true,
        },
        db: authDb('assoc_1', 'assoc1@hamza-law.jo') as unknown as Firestore,
      },
      {
        profile: {
          uid: 'sec_uid',
          email: 'sec@hamza-law.jo',
          fullName: 'سكرتارية',
          role: 'secretary',
          scope: 'all_office',
          isActive: true,
        },
        db: authDb('sec_uid', 'sec@hamza-law.jo') as unknown as Firestore,
      },
      {
        profile: {
          uid: 'acc_uid',
          email: 'acc@hamza-law.jo',
          fullName: 'محاسب',
          role: 'accountant',
          scope: 'all_office',
          isActive: true,
        },
        db: authDb('acc_uid', 'acc@hamza-law.jo') as unknown as Firestore,
      },
    ];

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
        })
      ).toString('base64url');
      return `${header}.${payload}.`;
    };

    for (const { profile, db: actorDb } of nonOwnerProfiles) {
      // App-level backup & restore services reject non-owners immediately
      await assert.rejects(
        () => exportFreshBackupSourceFromDb(profile, actorDb),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
      );
      await assert.rejects(
        () =>
          previewRestoreImpact(
            profile,
            {
              schemaVersion: '2.0',
              officeName: 'test',
              exportedAt: new Date().toISOString(),
              exportedBy: 'owner@hamza-law.jo',
              collections: {
                clients: [],
                opponents: [],
                cases: [],
                hearings: [],
                procedures: [],
                documents: [],
                judgments: [],
                case_notes: [],
                case_timeline: [],
                power_of_attorneys: [],
                tasks: [],
                financial_entries: [],
              },
            },
            actorDb
          ),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
      );

      // REST daily backup exporter rejects non-owner tokens against live Firestore Emulator
      await assert.rejects(
        () =>
          exportFirestoreViaRest({
            projectId: PROJECT_ID,
            databaseId: '(default)',
            idToken: makeEmulatorJwt(profile.uid, profile.email),
            emulatorHost: '127.0.0.1:8080',
          }),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
      );

      // Live Firestore Rules themselves prevent non-owners from mutating office_settings backup telemetry
      await assertFails(
        setDoc(doc(actorDb, 'office_settings', 'primary'), {
          officeName: 'محاولة تلاعب',
          appDisplayName: 'مكتبي',
          currency: 'JOD',
          storageMode: 'spark_metadata_only',
          aiEnabled: true,
          aiRequirePiiRedaction: true,
          lastBackupStatus: 'success',
        })
      );

      // Live Firestore Rules prevent ALL non-owners from reading or writing Owner-only `office_backup_status`
      await assertFails(getDoc(doc(actorDb, 'office_backup_status', 'primary')));
      await assertFails(getDocs(collection(actorDb, 'office_backup_status')));
      await assertFails(
        setDoc(doc(actorDb, 'office_backup_status', 'primary'), {
          lastBackupStatus: 'success',
          updatedBy: profile.uid,
        })
      );

      // Live Firestore Rules prevent ALL non-owners from reading confidential owner_only cases
      await assertFails(getDoc(doc(actorDb, 'cases', 'case_owner_only')));
    }

    // Associate lawyer cannot read another lawyer's unassigned client/opponent even directly via Firestore SDK
    const assoc1Db = authDb('assoc_1', 'assoc1@hamza-law.jo');
    await assertFails(getDoc(doc(assoc1Db, 'clients', 'client_2')));
    await assertFails(getDoc(doc(assoc1Db, 'opponents', 'opp_2')));
  });

  it('BACKUP RESTORE RECOVERY LIVE Emulator: mid-restore interruption at case N/2 leaves ZERO orphan children, writes protected audit_logs, resumes cleanly via skip_existing, and preserves historical case_timeline actorId', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const ownerProfile: UserProfile = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };
    const passphrase = 'HamzehLaw#MidRestore2026!Key';
    const fixedTs = new Timestamp(1741000000, 0);

    // Seed schema-valid 2-case dataset + parties + POAs + children + historical timeline event authored by `assoc_1`
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await deleteDoc(doc(db, 'cases', 'case_owner_only'));
      await setDoc(doc(db, 'office_settings', 'primary'), {
        officeName: 'مكتب المحامي حمزه الشرعة',
        appDisplayName: 'مكتبي القانوني',
        currency: 'JOD',
        storageMode: 'spark_metadata_only',
        aiEnabled: true,
        aiRequirePiiRedaction: true,
        updatedBy: 'owner_uid',
      });
      await setDoc(doc(db, 'clients', 'client_1'), makeClientDoc({ assignedLawyerIds: ['assoc_1'] }));
      await setDoc(doc(db, 'clients', 'client_2'), makeClientDoc({ clientCode: 'CL-0002', fullName: 'عميل ثانٍ', assignedLawyerIds: ['assoc_2'] }));
      await setDoc(doc(db, 'opponents', 'opp_1'), makeOpponentDoc({ assignedLawyerIds: ['assoc_1'] }));
      await setDoc(doc(db, 'opponents', 'opp_2'), makeOpponentDoc({ fullName: 'خصم ثانٍ', assignedLawyerIds: ['assoc_2'] }));
      await setDoc(doc(db, 'power_of_attorneys', 'poa_1'), {
        poaNumber: 'POA-2026-01',
        poaType: 'special_case',
        clientId: 'client_1',
        clientNameSnapshot: 'أحمد محمود الشرعة',
        notaryOffice: 'كاتب عدل عمّان',
        issueDate: '2026-01-10',
        status: 'active',
        assignedLawyerIds: ['assoc_1'],
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'power_of_attorneys', 'poa_2'), {
        poaNumber: 'POA-2026-02',
        poaType: 'general',
        clientId: 'client_2',
        clientNameSnapshot: 'عميل ثانٍ',
        notaryOffice: 'كاتب عدل عمّان',
        issueDate: '2026-01-11',
        status: 'active',
        assignedLawyerIds: ['assoc_2'],
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'cases', 'case_1'), makeCaseDoc({ assignedLawyerId: 'assoc_1', clientId: 'client_1', opponentIds: ['opp_1'], poaId: 'poa_1' }));
      await setDoc(
        doc(db, 'cases', 'case_2'),
        makeCaseDoc({
          caseNumber: '202/2026',
          internalFileNumber: 'HS-2026-0202',
          title: 'قضية ثانية لاختبار الانقطاع',
          clientId: 'client_2',
          clientNameSnapshot: 'عميل ثانٍ',
          opponentIds: ['opp_2'],
          opponentNamesSnapshot: ['خصم ثانٍ'],
          assignedLawyerId: 'assoc_2',
          assignedLawyerName: 'المحامي المتدرب 2',
        })
      );
      await setDoc(doc(db, 'hearings', 'hr_case1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        hearingDate: '2026-06-10',
        hearingTime: '09:30',
        purpose: 'جلسة القضية الأولى',
        status: 'scheduled',
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'hearings', 'hr_case2'), {
        caseId: 'case_2',
        assignedLawyerId: 'assoc_2',
        hearingDate: '2026-06-12',
        hearingTime: '11:00',
        purpose: 'جلسة القضية الثانية',
        status: 'scheduled',
        isDeleted: false,
        createdBy: 'owner_uid',
      });
      await setDoc(doc(db, 'case_timeline', 'tl_hist_assoc1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        eventType: 'hearing_added',
        summaryAr: 'إضافة جلسة بواسطة المحامي المتدرب',
        actorId: 'assoc_1', // Historical non-owner author!
        actorName: 'المحامي المتدرب 1',
        occurredAt: fixedTs,
      });
      await setDoc(doc(db, 'case_timeline', 'tl_hist_owner'), {
        caseId: 'case_2',
        assignedLawyerId: 'assoc_2',
        eventType: 'case_created',
        summaryAr: 'إنشاء القضية الثانية',
        actorId: 'owner_uid',
        actorName: 'المحامي حمزه الشرعة',
        occurredAt: fixedTs,
      });
    });

    const freshSource = await exportFreshBackupSourceFromDb(ownerProfile, ownerDb);
    const artifact = await buildBackupFile(ownerProfile, freshSource, passphrase, {
      dbInstance: ownerDb,
      mode: 'manual',
    });
    const verified = await parseAndVerifyBackup(artifact.content, passphrase);

    // Wipe DB and re-seed ONLY user profiles
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', 'owner_uid'), {
        uid: 'owner_uid',
        email: 'owner@hamza-law.jo',
        fullName: 'المحامي حمزه الشرعة',
        role: 'owner',
        scope: 'all_office',
        isActive: true,
      });
      await setDoc(doc(db, 'users', 'assoc_1'), {
        uid: 'assoc_1',
        email: 'assoc1@hamza-law.jo',
        fullName: 'المحامي المتدرب 1',
        role: 'associate_lawyer',
        scope: 'assigned_only',
        isActive: true,
      });
      await setDoc(doc(db, 'users', 'assoc_2'), {
        uid: 'assoc_2',
        email: 'assoc2@hamza-law.jo',
        fullName: 'المحامي المتدرب 2',
        role: 'associate_lawyer',
        scope: 'assigned_only',
        isActive: true,
      });
    });

    // 1. Inject mid-restore failure on case #2 (index 1)
    let caughtPartial: BackupRestorePartialError | null = null;
    try {
      await restoreBackupPayload(ownerProfile, verified.payload, {
        mode: 'skip_existing',
        dbInstance: ownerDb,
        onBeforeCaseRestore: (_caseId, caseIndex) => {
          if (caseIndex === 1) {
            throw new Error('انقطع الاتصال أثناء استعادة القضية الثانية');
          }
        },
      });
    } catch (err) {
      if (err instanceof BackupRestorePartialError) {
        caughtPartial = err;
      } else {
        throw err;
      }
    }

    assert.ok(caughtPartial, 'Mid-restore interruption MUST throw BackupRestorePartialError');
    assert.equal(caughtPartial.partialReport.phaseFailed, 'cases');
    assert.equal(caughtPartial.partialReport.failedCollection, 'cases');
    assert.equal(caughtPartial.partialReport.resumableWithSkipExisting, true);

    // Verify ZERO orphan child documents were written before Phase 2 completed!
    const hearingsMid = await getDocs(collection(ownerDb, 'hearings'));
    const timelineMid = await getDocs(collection(ownerDb, 'case_timeline'));
    assert.equal(hearingsMid.size, 0, 'ZERO hearings may be written if cases phase interrupts');
    assert.equal(timelineMid.size, 0, 'ZERO timeline events may be written if cases phase interrupts');

    // Verify case #1 + its ledger/parties remain consistent and a protected audit_logs record was written
    const casesMid = await getDocs(collection(ownerDb, 'cases'));
    assert.equal(casesMid.size, 1);
    const auditMid = await getDocs(collection(ownerDb, 'audit_logs'));
    assert.ok(
      auditMid.docs.some((d) => d.data().action === 'restore' && d.data().resourceType === 'backup_restore'),
      'Protected audit_logs record must document the partial restore interruption'
    );

    // 2. Resume cleanly with `skip_existing` without fault -> full consistency restored!
    const resumedReport = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    assert.ok(resumedReport.createdCount > 0);
    assert.ok(resumedReport.skippedExistingCount > 0);

    // Both cases, both ledgers, both hearings, and both timeline events exist and are consistent
    const casesFinal = await getDocs(collection(ownerDb, 'cases'));
    const hearingsFinal = await getDocs(collection(ownerDb, 'hearings'));
    assert.equal(casesFinal.size, 2);
    assert.equal(hearingsFinal.size, 2);

    // Verify party ledgers & RBAC access for BOTH assoc_1 and assoc_2
    const c1After = await getDoc(doc(ownerDb, 'clients', 'client_1'));
    const c2After = await getDoc(doc(ownerDb, 'clients', 'client_2'));
    assert.deepEqual(c1After.data()?.assignedLawyerIds, ['assoc_1']);
    assert.deepEqual(c2After.data()?.assignedLawyerIds, ['assoc_2']);
    await assertSucceeds(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_1')));
    await assertFails(getDoc(doc(authDb('assoc_1', 'assoc1@hamza-law.jo'), 'clients', 'client_2')));
    await assertSucceeds(getDoc(doc(authDb('assoc_2', 'assoc2@hamza-law.jo'), 'clients', 'client_2')));

    // Verify historical `case_timeline` preserved original `actorId: 'assoc_1'` transparently!
    const restoredAssocTimeline = await getDoc(doc(ownerDb, 'case_timeline', 'tl_hist_assoc1'));
    assert.equal(restoredAssocTimeline.exists(), true);
    assert.equal(restoredAssocTimeline.data()?.actorId, 'assoc_1');
    assert.equal(restoredAssocTimeline.data()?.originalActorId, 'assoc_1');
    assert.equal(restoredAssocTimeline.data()?.restoredByActorId, 'owner_uid');

    const restoredOwnerTimeline = await getDoc(doc(ownerDb, 'case_timeline', 'tl_hist_owner'));
    assert.equal(restoredOwnerTimeline.data()?.actorId, 'owner_uid');
  });

  it('BACKUP RESTORE GUARDS LIVE Emulator: blocks pre-flight invalid schema with ZERO writes, blocks orphan child docs, and blocks non-owner case_timeline attribution forgery', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const assoc1Db = authDb('assoc_1', 'assoc1@hamza-law.jo') as unknown as Firestore;
    const seniorDb = authDb('senior_uid', 'senior@hamza-law.jo') as unknown as Firestore;
    const ownerProfile: UserProfile = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };

    // 1. Non-owner CANNOT forge historical actorId or set restoredByActorId on `case_timeline`!
    await assertFails(
      setDoc(doc(assoc1Db, 'case_timeline', 'tl_forged_1'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        eventType: 'note_added',
        summaryAr: 'محاولة تزوير مؤلف',
        actorId: 'owner_uid',
        originalActorId: 'owner_uid',
        restoredByActorId: 'assoc_1',
        actorName: 'محامٍ متدرب',
      })
    );
    await assertFails(
      setDoc(doc(seniorDb, 'case_timeline', 'tl_forged_2'), {
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        eventType: 'note_added',
        summaryAr: 'محاولة تزوير من محامٍ أول',
        actorId: 'assoc_1',
        restoredByActorId: 'senior_uid',
        actorName: 'محامٍ أول',
      })
    );

    // Clear data collections (keep users) to prove ZERO writes happen on pre-flight failure
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'owner_uid'), {
        uid: 'owner_uid',
        email: 'owner@hamza-law.jo',
        fullName: 'المحامي حمزه الشرعة',
        role: 'owner',
        scope: 'all_office',
        isActive: true,
      });
    });

    // 2. Payload with a valid client + an invalid POA (missing notaryOffice) -> rejected BEFORE writing client!
    await assert.rejects(
      () =>
        restoreBackupPayload(
          ownerProfile,
          {
            schemaVersion: '2.0',
            officeName: 'مكتب اختبار',
            exportedAt: new Date().toISOString(),
            exportedBy: 'owner@hamza-law.jo',
            collections: {
              clients: [makeClientDoc({ id: 'client_should_not_write', assignedLawyerIds: [] })],
              opponents: [],
              cases: [],
              hearings: [],
              procedures: [],
              documents: [],
              judgments: [],
              case_notes: [],
              case_timeline: [],
              power_of_attorneys: [
                {
                  id: 'poa_invalid',
                  poaNumber: 'POA-BAD',
                  poaType: 'special_case',
                  clientId: 'client_should_not_write',
                  clientNameSnapshot: 'عميل',
                  // notaryOffice intentionally missing!
                  issueDate: '2026-01-01',
                  status: 'active',
                  isDeleted: false,
                  createdBy: 'owner_uid',
                },
              ],
              tasks: [],
              financial_entries: [],
            },
          },
          { mode: 'skip_existing', dbInstance: ownerDb }
        ),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'RESTORE_PREFLIGHT_FAILED'
    );
    assert.equal((await getDocs(collection(ownerDb, 'clients'))).size, 0, 'ZERO clients written when preflight fails');

    // 3. Payload with a hearing pointing to a non-existent caseId -> blocked as orphan (ZERO hearings written)!
    await assert.rejects(
      () =>
        restoreBackupPayload(
          ownerProfile,
          {
            schemaVersion: '2.0',
            officeName: 'مكتب اختبار',
            exportedAt: new Date().toISOString(),
            exportedBy: 'owner@hamza-law.jo',
            collections: {
              clients: [],
              opponents: [],
              cases: [],
              hearings: [
                {
                  id: 'hr_orphan_1',
                  caseId: 'case_does_not_exist',
                  assignedLawyerId: 'owner_uid',
                  hearingDate: '2026-07-01',
                  hearingTime: '10:00',
                  purpose: 'جلسة يتيمة',
                  status: 'scheduled',
                  isDeleted: false,
                  createdBy: 'owner_uid',
                },
              ],
              procedures: [],
              documents: [],
              judgments: [],
              case_notes: [],
              case_timeline: [],
              power_of_attorneys: [],
              tasks: [],
              financial_entries: [],
            },
          },
          { mode: 'skip_existing', dbInstance: ownerDb }
        ),
      (err: unknown) =>
        err instanceof BackupRestorePartialError &&
        err.partialReport.phaseFailed === 'case_children' &&
        err.partialReport.orphanedBlocked.length === 1
    );
    assert.equal((await getDocs(collection(ownerDb, 'hearings'))).size, 0, 'ZERO orphan hearings may be written');
  });

  it('FAIL 2.3 LIVE Emulator: skip_existing atomically reconciles assignedLawyerIds for single, multiple, multi-lawyer, soft-deleted, and repeated restores without weakening SEC-02', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const assoc1Db = authDb('assoc_1', 'assoc1@hamza-law.jo') as unknown as Firestore;
    const assoc2Db = authDb('assoc_2', 'assoc2@hamza-law.jo') as unknown as Firestore;
    const assoc3Db = authDb('assoc_3', 'assoc3@hamza-law.jo') as unknown as Firestore;
    const ownerProfile: UserProfile = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };

    // Add assoc_3 (unassigned) for negative RBAC verification
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'assoc_3'), {
        uid: 'assoc_3',
        email: 'assoc3@hamza-law.jo',
        fullName: 'محامي غير مسند',
        role: 'associate_lawyer',
        scope: 'assigned_only',
        isActive: true,
      });
    });

    // Seed full office data with isolated IDs (distinct from beforeEach fixtures):
    // 2 active cases (assoc_1 & assoc_2 sharing client_rec_1, opp_rec_1, poa_rec_1)
    // PLUS 1 soft-deleted case (case_rec_soft assigned to assoc_1 referencing client_rec_soft)
    const initialBackup = await buildBackupFile(
      ownerProfile,
      {
        settings: null,
        users: [],
        invites: [],
        clients: [
          { ...makeClientDoc({ assignedLawyerIds: ['assoc_1', 'assoc_2'] }), id: 'client_rec_1' },
          { ...makeClientDoc({ fullName: 'عميل قضية محذوفة', assignedLawyerIds: [] }), id: 'client_rec_soft' },
        ],
        opponents: [{ ...makeOpponentDoc({ assignedLawyerIds: ['assoc_1', 'assoc_2'] }), id: 'opp_rec_1' }],
        poas: [
          {
            ...makePoaDoc({
              clientId: 'client_rec_1',
              poaType: 'special_case',
              notaryOffice: 'كاتب عدل عمّان',
              assignedLawyerIds: ['assoc_1', 'assoc_2'],
            }),
            id: 'poa_rec_1',
          },
        ],
        cases: [
          {
            ...makeCaseDoc({
              clientId: 'client_rec_1',
              opponentIds: ['opp_rec_1'],
              poaId: 'poa_rec_1',
              assignedLawyerId: 'assoc_1',
              isDeleted: false,
            }),
            id: 'case_rec_1',
          },
          {
            ...makeCaseDoc({
              caseNumber: '225/2026',
              internalFileNumber: 'HS-2026-0002',
              title: 'قضية مشتركة ثانية',
              clientId: 'client_rec_1',
              opponentIds: ['opp_rec_1'],
              poaId: 'poa_rec_1',
              assignedLawyerId: 'assoc_2',
              assignedLawyerName: 'المحامي المتدرب 2',
              isDeleted: false,
            }),
            id: 'case_rec_2',
          },
          {
            ...makeCaseDoc({
              caseNumber: '330/2026',
              internalFileNumber: 'HS-2026-0003',
              title: 'قضية محذوفة ناعماً',
              clientId: 'client_rec_soft',
              opponentIds: [],
              opponentNamesSnapshot: [],
              assignedLawyerId: 'assoc_1',
              isDeleted: true,
            }),
            id: 'case_rec_soft',
          },
        ],
        hearings: [],
        procedures: [],
        documents: [],
        judgments: [],
        caseNotes: [],
        timeline: [],
        tasks: [],
        financialEntries: [],
      },
      'Sec02Reconcile#2026!',
      { dbInstance: ownerDb }
    );
    const verified = await parseAndVerifyBackup(initialBackup.content, 'Sec02Reconcile#2026!');

    // Initial full restore to create all parties, cases, and SEC-02 ledgers
    await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });

    // Capture ownerOnlyVerified before party deletion
    const ledgerBefore = await getDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_rec_1'));
    assert.equal(ledgerBefore.exists(), true);
    const ownerOnlyVerifiedBefore = ledgerBefore.data()?.ownerOnlyVerified;

    // Scenario A: Delete ONLY clients/client_rec_1 while keeping case_rec_1, case_rec_2, and ledgers intact
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'clients', 'client_rec_1'));
    });

    const repSingle = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    assert.equal(repSingle.reconciledPartyCount, 1);
    const c1AfterSingle = await getDoc(doc(ownerDb, 'clients', 'client_rec_1'));
    assert.deepEqual([...(c1AfterSingle.data()?.assignedLawyerIds ?? [])].sort(), ['assoc_1', 'assoc_2']);
    await assertSucceeds(getDoc(doc(assoc1Db, 'clients', 'client_rec_1')));
    await assertSucceeds(getDoc(doc(assoc2Db, 'clients', 'client_rec_1')));
    await assertFails(getDoc(doc(assoc3Db, 'clients', 'client_rec_1')));
    const ledgerAfterSingle = await getDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_rec_1'));
    assert.equal(ledgerAfterSingle.data()?.ownerOnlyVerified, ownerOnlyVerifiedBefore);

    // Scenario B: Delete ALL 3 active parties + soft-deleted party while keeping cases & ledgers
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await deleteDoc(doc(adminDb, 'clients', 'client_rec_1'));
      await deleteDoc(doc(adminDb, 'opponents', 'opp_rec_1'));
      await deleteDoc(doc(adminDb, 'power_of_attorneys', 'poa_rec_1'));
      await deleteDoc(doc(adminDb, 'clients', 'client_rec_soft'));
    });

    const repMulti = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    assert.equal(repMulti.reconciledPartyCount, 3, 'All 3 active-case parties must reconcile; soft-deleted stays []');

    for (const [col, id] of [
      ['clients', 'client_rec_1'],
      ['opponents', 'opp_rec_1'],
      ['power_of_attorneys', 'poa_rec_1'],
    ] as const) {
      const snap = await getDoc(doc(ownerDb, col, id));
      assert.deepEqual([...(snap.data()?.assignedLawyerIds ?? [])].sort(), ['assoc_1', 'assoc_2']);
      await assertSucceeds(getDoc(doc(assoc1Db, col, id)));
      await assertSucceeds(getDoc(doc(assoc2Db, col, id)));
      await assertFails(getDoc(doc(assoc3Db, col, id)));
    }

    // Soft-deleted case MUST NOT grant access to client_rec_soft!
    const softClientSnap = await getDoc(doc(ownerDb, 'clients', 'client_rec_soft'));
    assert.deepEqual(softClientSnap.data()?.assignedLawyerIds, []);
    await assertFails(getDoc(doc(assoc1Db, 'clients', 'client_rec_soft')));

    // Scenario C: Re-running skip_existing restore multiple times is 100% idempotent (zero drift)
    const repIdem1 = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    const repIdem2 = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    assert.equal(repIdem1.createdCount, 0);
    assert.equal(repIdem2.createdCount, 0);
    assert.equal(repIdem1.reconciledPartyCount, 0);
    assert.equal(repIdem2.reconciledPartyCount, 0);
    const ledgerFinal = await getDoc(doc(ownerDb, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, 'c__client_rec_1'));
    assert.equal(ledgerFinal.data()?.ownerOnlyVerified, ownerOnlyVerifiedBefore);
  });

  it('FAIL 2.4 LIVE Emulator: detects content divergence across clients, cases, POAs, and hearings without overwriting under skip_existing and without leaking sensitive values to audit_logs', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const ownerProfile: UserProfile = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };

    const backupArtifact = await buildBackupFile(
      ownerProfile,
      {
        settings: null,
        users: [],
        invites: [],
        clients: [{ ...makeClientDoc({ assignedLawyerIds: ['assoc_1'] }), id: 'client_1' }],
        opponents: [{ ...makeOpponentDoc({ assignedLawyerIds: ['assoc_1'] }), id: 'opp_1' }],
        poas: [
          {
            ...makePoaDoc({
              poaType: 'special_case',
              notaryOffice: 'كاتب عدل عمّان القديم',
              assignedLawyerIds: ['assoc_1'],
            }),
            id: 'poa_1',
          },
        ],
        cases: [
          {
            ...makeCaseDoc({ poaId: 'poa_1', title: 'عنوان القضية الأصلي' }),
            id: 'case_1',
          },
        ],
        hearings: [
          {
            id: 'hr_1',
            caseId: 'case_1',
            assignedLawyerId: 'assoc_1',
            hearingDate: '2026-08-01',
            hearingTime: '09:30',
            purpose: 'تقديم اللوائح الأصلية',
            status: 'scheduled',
            isDeleted: false,
            createdBy: 'owner_uid',
          },
        ],
        procedures: [],
        documents: [],
        judgments: [],
        caseNotes: [],
        timeline: [],
        tasks: [
          {
            id: 'tsk_missing_1',
            title: 'مهمة ناقصة سيتم استعادتها',
            caseId: 'case_1',
            assignedToUserId: 'assoc_1',
            assignedByUserId: 'owner_uid',
            priority: 'medium',
            dueDate: '2026-08-10',
            status: 'todo',
            isDeleted: false,
          },
        ],
        financialEntries: [],
      },
      'DiffCheck#2026!',
      { dbInstance: ownerDb }
    );
    const verified = await parseAndVerifyBackup(backupArtifact.content, 'DiffCheck#2026!');

    // Restore initial baseline
    await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });

    // Mutate 4 existing docs in live Firestore (keeping opp_1 identical) and delete tsk_missing_1
    const SENSITIVE_MARKER = 'CONFIDENTIAL_LIVE_NOTE_998877';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await updateDoc(doc(adminDb, 'clients', 'client_1'), {
        fullName: 'اسم حي محدث',
        notes: SENSITIVE_MARKER,
      });
      await updateDoc(doc(adminDb, 'cases', 'case_1'), {
        title: 'عنوان قضية حي محدث',
      });
      await updateDoc(doc(adminDb, 'power_of_attorneys', 'poa_1'), {
        notaryOffice: 'كاتب عدل إربد المحدث',
      });
      await updateDoc(doc(adminDb, 'hearings', 'hr_1'), {
        purpose: 'مرافعة نهائية محدثة',
      });
      await deleteDoc(doc(adminDb, 'tasks', 'tsk_missing_1'));
    });

    // 1. Preview MUST distinguish missing (1), identical (1: opp_1), and divergent (4: client, case, poa, hearing)
    const preview = await previewRestoreImpact(ownerProfile, verified.payload, ownerDb);
    assert.equal(preview.missingCount, 1);
    assert.equal(preview.identicalExistingCount, 1);
    assert.equal(preview.divergentExistingCount, 4);
    assert.deepEqual([...preview.conflictingDocumentIds].sort(), [
      'cases/case_1',
      'clients/client_1',
      'hearings/hr_1',
      'power_of_attorneys/poa_1',
    ]);
    for (const expectedField of ['fullName', 'notes', 'title', 'notaryOffice', 'purpose']) {
      assert.ok(preview.differingFieldNames.includes(expectedField), `Expected differing field: ${expectedField}`);
    }
    assert.equal(JSON.stringify(preview).includes(SENSITIVE_MARKER), false, 'Preview must NEVER expose raw sensitive values');

    // 2. Restore with skip_existing MUST restore missing task, NOT overwrite live changes, and report divergence accurately
    const report = await restoreBackupPayload(ownerProfile, verified.payload, {
      mode: 'skip_existing',
      dbInstance: ownerDb,
    });
    assert.equal(report.createdCount, 1);
    assert.equal(report.identicalExistingCount, 1);
    assert.equal(report.divergentExistingCount, 4);
    assert.deepEqual([...report.conflictingDocumentIds].sort(), [
      'cases/case_1',
      'clients/client_1',
      'hearings/hr_1',
      'power_of_attorneys/poa_1',
    ]);
    assert.equal((await getDoc(doc(ownerDb, 'clients', 'client_1'))).data()?.fullName, 'اسم حي محدث');
    assert.equal((await getDoc(doc(ownerDb, 'cases', 'case_1'))).data()?.title, 'عنوان قضية حي محدث');
    assert.equal((await getDoc(doc(ownerDb, 'tasks', 'tsk_missing_1'))).exists(), true);

    // 3. Verify audit_logs contains ZERO raw sensitive field values
    const auditSnaps = await getDocs(collection(ownerDb, 'audit_logs'));
    const allAuditJson = JSON.stringify(auditSnaps.docs.map((d) => d.data()));
    assert.equal(allAuditJson.includes(SENSITIVE_MARKER), false, 'audit_logs MUST NEVER contain raw sensitive field values');
  });

  it('PARTIAL 2.5 LIVE Emulator: Phase 3 pre-flight blocks ALL Phase 3 writes (even valid hearings) when ANY orphan caseId or clientId exists', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const ownerProfile: UserProfile = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };

    await assert.rejects(
      () =>
        restoreBackupPayload(
          ownerProfile,
          {
            schemaVersion: '2.0',
            officeName: 'مكتب اختبار',
            exportedAt: new Date().toISOString(),
            exportedBy: 'owner@hamza-law.jo',
            collections: {
              clients: [{ ...makeClientDoc({ assignedLawyerIds: [] }), id: 'client_1' }],
              opponents: [{ ...makeOpponentDoc({ assignedLawyerIds: [] }), id: 'opp_1' }],
              cases: [{ ...makeCaseDoc(), id: 'case_1' }],
              hearings: [
                {
                  id: 'hr_valid_before_orphan',
                  caseId: 'case_1',
                  assignedLawyerId: 'assoc_1',
                  hearingDate: '2026-07-01',
                  hearingTime: '10:00',
                  purpose: 'جلسة صالحة تسبق اليتيم',
                  status: 'scheduled',
                  isDeleted: false,
                  createdBy: 'owner_uid',
                },
                {
                  id: 'hr_orphan_2',
                  caseId: 'case_missing_999',
                  assignedLawyerId: 'assoc_1',
                  hearingDate: '2026-07-02',
                  hearingTime: '11:00',
                  purpose: 'جلسة يتيمة',
                  status: 'scheduled',
                  isDeleted: false,
                  createdBy: 'owner_uid',
                },
              ],
              procedures: [],
              documents: [],
              judgments: [],
              case_notes: [],
              case_timeline: [],
              power_of_attorneys: [],
              tasks: [],
              financial_entries: [],
            },
          },
          { mode: 'skip_existing', dbInstance: ownerDb }
        ),
      (err: unknown) =>
        err instanceof BackupRestorePartialError &&
        err.partialReport.phaseFailed === 'case_children' &&
        err.partialReport.orphanedBlocked.length === 1
    );

    // ZERO hearings (not even hr_valid_before_orphan!) may have been written in Phase 3!
    assert.equal(
      (await getDocs(collection(ownerDb, 'hearings'))).size,
      0,
      'Phase 3 pre-flight MUST block ALL Phase 3 writes before committing any valid child batch'
    );

    // PARTIAL 2.6 LIVE Emulator: Multi-doc batch failure where doc #1 fails Firestore Rules
    // MUST report ALL batch IDs in `failedBatchDocIds` and MUST NOT falsely blame only the last doc in `failedDocId`.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'clients', 'client_batch_fail_1'), {
        ...makeClientDoc({ assignedLawyerIds: [] }),
        rogueLegacyServerKey: 'forces_hasOnly_reject_on_merge',
      });
    });

    await assert.rejects(
      () =>
        restoreBackupPayload(
          ownerProfile,
          {
            schemaVersion: '2.0',
            officeName: 'مكتب اختبار',
            exportedAt: new Date().toISOString(),
            exportedBy: 'owner@hamza-law.jo',
            collections: {
              clients: [
                { ...makeClientDoc({ assignedLawyerIds: [] }), id: 'client_batch_fail_1' },
                { ...makeClientDoc({ clientCode: 'CL-9999', fullName: 'عميل سليم ثانٍ', assignedLawyerIds: [] }), id: 'client_batch_valid_2' },
              ],
              opponents: [],
              cases: [],
              hearings: [],
              procedures: [],
              documents: [],
              judgments: [],
              case_notes: [],
              case_timeline: [],
              power_of_attorneys: [],
              tasks: [],
              financial_entries: [],
            },
          },
          { mode: 'merge_existing', dbInstance: ownerDb }
        ),
      (err: unknown) => {
        if (!(err instanceof BackupRestorePartialError)) return false;
        const rep = err.partialReport;
        return (
          rep.phaseFailed === 'core_parties' &&
          rep.failedCollection === 'clients' &&
          rep.failedDocId === undefined &&
          Array.isArray(rep.failedBatchDocIds) &&
          rep.failedBatchDocIds.includes('client_batch_fail_1') &&
          rep.failedBatchDocIds.includes('client_batch_valid_2')
        );
      }
    );
  });

  it('FAIL 4.2 LIVE Emulator: firestore.rules rejects legacy sensitive backup fields on office_settings/primary and Phase 4 strips them cleanly on legacy restore', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const ownerProfile: UserProfile = {
      uid: 'owner_uid',
      email: 'owner@hamza-law.jo',
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };

    const baseSettings = {
      officeName: 'مكتب المحامي حمزه الشرعة',
      appDisplayName: 'مكتبي القانوني',
      currency: 'JOD',
      storageMode: 'spark_metadata_only',
      aiEnabled: true,
      aiRequirePiiRedaction: true,
      updatedBy: 'owner_uid',
    };

    // Writing clean office_settings with ONLY non-sensitive `lastBackupAt` SUCCEEDS
    await assertSucceeds(
      setDoc(doc(ownerDb, 'office_settings', 'primary'), {
        ...baseSettings,
        lastBackupAt: '2026-12-01T10:00:00.000Z',
      })
    );

    // Writing ANY legacy sensitive backup operational field to office_settings/primary MUST FAIL!
    const forbiddenLegacyFields: Array<Record<string, unknown>> = [
      { lastBackupError: 'leaked error detail' },
      { lastBackupFileName: 'hamzehlaw-backup.enc.json' },
      { lastBackupChecksum: 'a'.repeat(64) },
      { lastBackupStatus: 'failed' },
      { lastBackupMode: 'daily_scheduled' },
      { lastBackupRecordCount: 42 },
      { lastDailyBackupAt: '2026-12-01T10:00:00.000Z' },
      { dailyBackupRetainedCount: 7 },
    ];
    for (const patch of forbiddenLegacyFields) {
      await assertFails(
        setDoc(doc(ownerDb, 'office_settings', 'primary'), {
          ...baseSettings,
          ...patch,
        })
      );
    }

    // Restoring an older backup whose officeSettings includes legacy sensitive keys MUST strip them and SUCCEED
    const report = await restoreBackupPayload(
      ownerProfile,
      {
        schemaVersion: '2.0',
        officeName: 'مكتب المحامي حمزه الشرعة',
        exportedAt: new Date().toISOString(),
        exportedBy: 'owner@hamza-law.jo',
        officeSettings: {
          ...baseSettings,
          lastBackupAt: '2026-12-05T10:00:00.000Z',
          lastBackupError: 'old error that must be stripped',
          lastBackupFileName: 'old-file.enc.json',
          lastBackupChecksum: 'b'.repeat(64),
          lastBackupStatus: 'failed',
          lastBackupMode: 'manual',
          lastBackupRecordCount: 10,
          lastDailyBackupAt: '2026-12-05T10:00:00.000Z',
          dailyBackupRetainedCount: 7,
        },
        collections: {
          clients: [],
          opponents: [],
          cases: [],
          hearings: [],
          procedures: [],
          documents: [],
          judgments: [],
          case_notes: [],
          case_timeline: [],
          power_of_attorneys: [],
          tasks: [],
          financial_entries: [],
        },
      },
      { mode: 'merge_existing', dbInstance: ownerDb }
    );
    assert.equal(report.officeSettingsRestored, true);
    const savedSettings = (await getDoc(doc(ownerDb, 'office_settings', 'primary'))).data() ?? {};
    assert.equal(savedSettings.lastBackupAt, '2026-12-05T10:00:00.000Z');
    assert.equal('lastBackupError' in savedSettings, false);
    assert.equal('lastBackupFileName' in savedSettings, false);
    assert.equal('lastBackupChecksum' in savedSettings, false);
    assert.equal('lastBackupStatus' in savedSettings, false);
    assert.equal('dailyBackupRetainedCount' in savedSettings, false);
  });

  it('FAIL 4.3 LIVE Emulator: blocks ALL 4 non-owner roles from injecting sensitive backup/restore/purge/permission audit_logs while preserving Owner writes and normal staff audit logs', async () => {
    const ownerDb = authDb('owner_uid', 'owner@hamza-law.jo') as unknown as Firestore;
    const nonOwners = [
      { uid: 'senior_uid', email: 'senior@hamza-law.jo', role: 'senior_lawyer' },
      { uid: 'assoc_1', email: 'assoc1@hamza-law.jo', role: 'associate_lawyer' },
      { uid: 'sec_uid', email: 'sec@hamza-law.jo', role: 'secretary' },
      { uid: 'acc_uid', email: 'acc@hamza-law.jo', role: 'accountant' },
    ] as const;

    const sensitiveActions = ['backup', 'restore', 'permanent_purge', 'permission_change'] as const;
    const sensitiveResources = [
      'backup_system',
      'backup_restore',
      'attachments_vault',
      'office_backup_status',
    ] as const;

    for (const staff of nonOwners) {
      const staffDb = authDb(staff.uid, staff.email) as unknown as Firestore;

      // 1. ALL sensitive actions MUST be DENIED for every non-owner role
      for (const action of sensitiveActions) {
        await assertFails(
          setDoc(doc(staffDb, 'audit_logs', `forged_act_${staff.uid}_${action}`), {
            actorId: staff.uid,
            actorEmail: staff.email,
            actorName: 'موظف',
            actorRole: staff.role,
            action,
            resourceType: 'cases',
            resourceId: 'case_1',
            summaryAr: 'محاولة حقن سجل تدقيق حساس',
          })
        );
      }

      // 2. ALL sensitive resourceTypes MUST be DENIED even with a benign action (`create`/`update`)
      for (const resourceType of sensitiveResources) {
        await assertFails(
          setDoc(doc(staffDb, 'audit_logs', `forged_res_${staff.uid}_${resourceType}`), {
            actorId: staff.uid,
            actorEmail: staff.email,
            actorName: 'موظف',
            actorRole: staff.role,
            action: 'update',
            resourceType,
            resourceId: 'primary',
            summaryAr: 'محاولة تزوير سجل نظام النسخ الاحتياطي',
          })
        );
      }

      // 3. Forging another actorId MUST stay DENIED
      await assertFails(
        setDoc(doc(staffDb, 'audit_logs', `forged_actor_${staff.uid}`), {
          actorId: 'owner_uid',
          actorEmail: 'owner@hamza-law.jo',
          actorName: 'المالك',
          actorRole: 'owner',
          action: 'update',
          resourceType: 'cases',
          resourceId: 'case_1',
          summaryAr: 'محاولة انتحال المالك',
        })
      );

      // 4. Legitimate non-sensitive staff audit log STILL SUCCEEDS
      await assertSucceeds(
        setDoc(doc(staffDb, 'audit_logs', `legit_${staff.uid}`), {
          actorId: staff.uid,
          actorEmail: staff.email,
          actorName: 'موظف',
          actorRole: staff.role,
          action: 'update',
          resourceType: 'cases',
          resourceId: 'case_1',
          summaryAr: 'تحديث بيانات قضية مسموح به',
        })
      );
    }

    // 5. Owner legitimate sensitive audit logs STILL SUCCEED, while update/delete remain DENIED
    await assertSucceeds(
      setDoc(doc(ownerDb, 'audit_logs', 'owner_legit_backup'), {
        actorId: 'owner_uid',
        actorEmail: 'owner@hamza-law.jo',
        actorName: 'حمزه الشرعة',
        actorRole: 'owner',
        action: 'backup',
        resourceType: 'office_backup_status',
        resourceId: 'primary',
        summaryAr: 'نسخ احتياطي رسمي بصلاحية المالك',
      })
    );
    await assertFails(
      updateDoc(doc(ownerDb, 'audit_logs', 'owner_legit_backup'), { summaryAr: 'تعديل مرفوض' })
    );
    await assertFails(deleteDoc(doc(ownerDb, 'audit_logs', 'owner_legit_backup')));
  });
});





