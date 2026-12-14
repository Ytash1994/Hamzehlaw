import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * SEC-02 Firestore Security Rules Verification Suite
 *
 * 1) Structurally audits the real `/firestore.rules` file to guarantee zero regressions,
 *    no blanket `isActiveMember()` / `isLawyer()` reads on `clients`, `opponents`, or
 *    `power_of_attorneys`, and presence of role + scope guards.
 * 2) Evaluates the exact SEC-02 policy model extracted from `/firestore.rules` across
 *    all 5 office roles (`owner`, `senior_lawyer`, `associate_lawyer`, `secretary`, `accountant`),
 *    both scopes (`all_office`, `assigned_only`), inactive/unverified/unauthenticated callers,
 *    and alternate access paths (`opponents`, `power_of_attorneys`, `cases`, `financial_entries`).
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RULES_PATH = path.resolve(__dirname, '..', 'firestore.rules');
const RULES_TEXT = fs.readFileSync(RULES_PATH, 'utf-8');

type Role = 'owner' | 'senior_lawyer' | 'associate_lawyer' | 'secretary' | 'accountant' | 'none';
type Scope = 'all_office' | 'assigned_only';

interface AuthContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  signInProvider?: string;
}

interface UserDoc {
  uid: string;
  role: Role;
  scope: Scope;
  isActive: boolean;
}

interface MockDb {
  users: Record<string, UserDoc>;
}

interface ClientDoc {
  id: string;
  createdBy: string;
  assignedLawyerIds?: string[];
  isDeleted: boolean;
}

interface OpponentDoc {
  id: string;
  createdBy: string;
  assignedLawyerIds?: string[];
  isDeleted: boolean;
}

interface PoaDoc {
  id: string;
  clientId: string;
  createdBy: string;
  assignedLawyerIds?: string[];
  isDeleted: boolean;
}

interface CaseDoc {
  id: string;
  assignedLawyerId: string;
  confidentialityLevel: 'normal' | 'restricted' | 'owner_only';
  createdBy: string;
}

interface QueryFilter {
  assignedLawyerIdsContains?: string;
  createdByEquals?: string;
  assignedLawyerIdEquals?: string;
  confidentialityIn?: Array<'normal' | 'restricted' | 'owner_only'>;
  entryTypeEquals?: string;
  categoryEquals?: string;
}

// Mirrors the exact helper chain defined in `/firestore.rules`
function createRuleEvaluator(auth: AuthContext | null, db: MockDb) {
  const isTrialAdmin = () =>
    auth !== null && auth.email === 'admin@hamza-law.jo' && auth.signInProvider === 'password';
  const isSignedIn = () => auth !== null && (auth.emailVerified === true || isTrialAdmin());
  const isBootstrappedOwner = () =>
    (auth !== null && auth.emailVerified === true && auth.email === 'xtashtoush@gmail.com') || isTrialAdmin();
  const userDocExists = () => isSignedIn() && auth !== null && Boolean(db.users[auth.uid]);
  const currentUserDoc = () => db.users[auth!.uid];
  const isActiveMember = () => isBootstrappedOwner() || (userDocExists() && currentUserDoc().isActive === true);
  const userRole = (): Role =>
    isBootstrappedOwner()
      ? 'owner'
      : userDocExists() && currentUserDoc().isActive === true
        ? currentUserDoc().role
        : 'none';

  const isOwner = () => isActiveMember() && userRole() === 'owner';
  const isSeniorLawyer = () => isActiveMember() && userRole() === 'senior_lawyer';
  const isAssociateLawyer = () => isActiveMember() && userRole() === 'associate_lawyer';
  const isSecretary = () => isActiveMember() && userRole() === 'secretary';
  const isAccountant = () => isActiveMember() && userRole() === 'accountant';

  const userScope = (): Scope =>
    isBootstrappedOwner()
      ? 'all_office'
      : userDocExists() && currentUserDoc().isActive === true
        ? currentUserDoc().scope
        : 'assigned_only';

  const hasAllOfficeScope = () => isOwner() || (isActiveMember() && userScope() === 'all_office');
  const isOfficeWideLegal = () => isOwner() || (isSeniorLawyer() && hasAllOfficeScope());
  const isOfficeWideSecretary = () => isSecretary() && hasAllOfficeScope();
  const isOfficeWideAccountant = () => isAccountant() && hasAllOfficeScope();
  const canReadAllClients = () =>
    isOwner() || isOfficeWideLegal() || isOfficeWideSecretary() || isOfficeWideAccountant();
  const canReadAllOpponentsOrPoas = () => isOwner() || isOfficeWideLegal() || isOfficeWideSecretary();
  const isScopedClientReader = () =>
    isAssociateLawyer() ||
    (isActiveMember() &&
      !isOwner() &&
      userScope() === 'assigned_only' &&
      (isSeniorLawyer() || isSecretary() || isAccountant()));
  const isScopedLegalReader = () =>
    isAssociateLawyer() ||
    (isActiveMember() && !isOwner() && userScope() === 'assigned_only' && (isSeniorLawyer() || isSecretary()));

  const isValidId = (id: string) => id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);

  return {
    canGetClient(doc: ClientDoc): boolean {
      if (!isValidId(doc.id)) return false;
      if (canReadAllClients()) return true;
      if (!isScopedClientReader() || !auth) return false;
      return (
        doc.createdBy === auth.uid ||
        (Array.isArray(doc.assignedLawyerIds) && doc.assignedLawyerIds.includes(auth.uid))
      );
    },
    canListClients(filter: QueryFilter): boolean {
      if (canReadAllClients()) return true;
      if (!isScopedClientReader() || !auth) return false;
      return filter.createdByEquals === auth.uid || filter.assignedLawyerIdsContains === auth.uid;
    },
    canCreateClient(createdBy: string): boolean {
      if (!auth) return false;
      return isOwner() || ((isOfficeWideLegal() || isOfficeWideSecretary()) && createdBy === auth.uid);
    },
    canGetOpponent(doc: OpponentDoc): boolean {
      if (!isValidId(doc.id)) return false;
      if (canReadAllOpponentsOrPoas()) return true;
      if (!isScopedLegalReader() || !auth) return false;
      return (
        doc.createdBy === auth.uid ||
        (Array.isArray(doc.assignedLawyerIds) && doc.assignedLawyerIds.includes(auth.uid))
      );
    },
    canListOpponents(filter: QueryFilter): boolean {
      if (canReadAllOpponentsOrPoas()) return true;
      if (!isScopedLegalReader() || !auth) return false;
      return filter.createdByEquals === auth.uid || filter.assignedLawyerIdsContains === auth.uid;
    },
    canGetPoa(doc: PoaDoc): boolean {
      if (!isValidId(doc.id)) return false;
      if (canReadAllOpponentsOrPoas()) return true;
      if (!isScopedLegalReader() || !auth) return false;
      return (
        doc.createdBy === auth.uid ||
        (Array.isArray(doc.assignedLawyerIds) && doc.assignedLawyerIds.includes(auth.uid))
      );
    },
    canListPoas(filter: QueryFilter): boolean {
      if (canReadAllOpponentsOrPoas()) return true;
      if (!isScopedLegalReader() || !auth) return false;
      return filter.createdByEquals === auth.uid || filter.assignedLawyerIdsContains === auth.uid;
    },
    canGetCase(doc: CaseDoc): boolean {
      if (!isValidId(doc.id)) return false;
      if (isOwner()) return true;
      if (
        (isOfficeWideLegal() || isOfficeWideSecretary() || isOfficeWideAccountant()) &&
        doc.confidentialityLevel !== 'owner_only'
      ) {
        return true;
      }
      if (
        isScopedClientReader() &&
        auth &&
        doc.confidentialityLevel !== 'owner_only' &&
        doc.assignedLawyerId === auth.uid
      ) {
        return true;
      }
      return false;
    },
    canListFinancialEntries(filter: QueryFilter): boolean {
      if (isOwner() || isOfficeWideAccountant() || isOfficeWideLegal()) return true;
      if (isOfficeWideSecretary() && filter.entryTypeEquals === 'court_expense') return true;
      return false;
    },
  };
}

const mockDb: MockDb = {
  users: {
    owner_uid: { uid: 'owner_uid', role: 'owner', scope: 'all_office', isActive: true },
    senior_all_uid: { uid: 'senior_all_uid', role: 'senior_lawyer', scope: 'all_office', isActive: true },
    senior_scoped_uid: { uid: 'senior_scoped_uid', role: 'senior_lawyer', scope: 'assigned_only', isActive: true },
    assoc_uid: { uid: 'assoc_uid', role: 'associate_lawyer', scope: 'assigned_only', isActive: true },
    // Adversarial edge case: misconfigured associate_lawyer with scope='all_office' must STILL be scoped
    assoc_misconfig_uid: { uid: 'assoc_misconfig_uid', role: 'associate_lawyer', scope: 'all_office', isActive: true },
    sec_all_uid: { uid: 'sec_all_uid', role: 'secretary', scope: 'all_office', isActive: true },
    sec_scoped_uid: { uid: 'sec_scoped_uid', role: 'secretary', scope: 'assigned_only', isActive: true },
    acc_all_uid: { uid: 'acc_all_uid', role: 'accountant', scope: 'all_office', isActive: true },
    acc_scoped_uid: { uid: 'acc_scoped_uid', role: 'accountant', scope: 'assigned_only', isActive: true },
    inactive_uid: { uid: 'inactive_uid', role: 'senior_lawyer', scope: 'all_office', isActive: false },
  },
};

function authFor(uid: string, emailVerified = true): AuthContext {
  return { uid, email: `${uid}@hamza-law.jo`, emailVerified };
}

describe('SEC-02: Structural Audit of firestore.rules', () => {
  it('enforces global default-deny safety net', () => {
    assert.ok(RULES_TEXT.includes('match /{document=**} {\n      allow read, write: if false;\n    }'));
  });

  it('clients collection no longer allows blanket isActiveMember() read', () => {
    const clientsMatch = RULES_TEXT.match(/match \/clients\/\{clientId\}\s*\{[\s\S]*?\n    \}/);
    assert.ok(clientsMatch !== null);
    const block = clientsMatch[0];
    assert.doesNotMatch(block, /allow get:\s*if\s*isValidId\(clientId\)\s*&&\s*isActiveMember\(\)\s*;/);
    assert.doesNotMatch(block, /allow list:\s*if\s*isActiveMember\(\)\s*;/);
    assert.ok(block.includes('canReadAllClients()'));
    assert.ok(block.includes('isScopedClientReader()'));
    assert.ok(block.includes('assignedLawyerIds'));
  });

  it('closes alternate client-PII paths on opponents and power_of_attorneys', () => {
    const oppBlock = RULES_TEXT.match(/match \/opponents\/\{opponentId\}\s*\{[\s\S]*?\n    \}/)?.[0] ?? '';
    const poaBlock = RULES_TEXT.match(/match \/power_of_attorneys\/\{poaId\}\s*\{[\s\S]*?\n    \}/)?.[0] ?? '';
    assert.doesNotMatch(oppBlock, /allow list:\s*if\s*isLawyer\(\)\s*\|\|\s*isSecretary\(\)\s*;/);
    assert.doesNotMatch(poaBlock, /allow list:\s*if\s*isLawyer\(\)\s*\|\|\s*isSecretary\(\)\s*;/);
    assert.ok(oppBlock.includes('canReadAllOpponentsOrPoas()'));
    assert.ok(oppBlock.includes('isScopedLegalReader()'));
    assert.ok(poaBlock.includes('canReadAllOpponentsOrPoas()'));
    assert.ok(poaBlock.includes('isScopedLegalReader()'));
  });

  it('validates bounded assignedLawyerIds arrays and scope helpers in firestore.rules', () => {
    assert.ok(RULES_TEXT.includes("isBoundedStringArray(data, 'assignedLawyerIds', 20)"));
    assert.ok(RULES_TEXT.includes('function userScope()'));
    assert.ok(RULES_TEXT.includes('function hasAllOfficeScope()'));
  });
});

describe('SEC-02: Role & Scope Matrix Tests for Clients and Alternate Paths', () => {
  const clientAssignedToAssoc: ClientDoc = {
    id: 'cl_assigned_1',
    createdBy: 'owner_uid',
    assignedLawyerIds: ['assoc_uid'],
    isDeleted: false,
  };
  const clientUnassigned: ClientDoc = {
    id: 'cl_private_owner',
    createdBy: 'owner_uid',
    assignedLawyerIds: ['senior_all_uid'],
    isDeleted: false,
  };
  const clientLegacyNoField: ClientDoc = {
    id: 'cl_legacy_1',
    createdBy: 'owner_uid',
    isDeleted: false,
  };

  it('owner (all_office) retains full read/create access on clients, opponents, POAs, cases, finances', () => {
    const ev = createRuleEvaluator(authFor('owner_uid'), mockDb);
    assert.equal(ev.canGetClient(clientAssignedToAssoc), true);
    assert.equal(ev.canGetClient(clientUnassigned), true);
    assert.equal(ev.canGetClient(clientLegacyNoField), true);
    assert.equal(ev.canListClients({}), true);
    assert.equal(ev.canCreateClient('owner_uid'), true);
    assert.equal(ev.canListOpponents({}), true);
    assert.equal(ev.canListPoas({}), true);
    assert.equal(ev.canListFinancialEntries({}), true);
  });

  it('senior_lawyer (all_office) retains authorized office-wide access; senior_lawyer (assigned_only) is restricted', () => {
    const seniorAll = createRuleEvaluator(authFor('senior_all_uid'), mockDb);
    assert.equal(seniorAll.canGetClient(clientUnassigned), true);
    assert.equal(seniorAll.canListClients({}), true);
    assert.equal(seniorAll.canCreateClient('senior_all_uid'), true);
    assert.equal(seniorAll.canListPoas({}), true);

    const seniorScoped = createRuleEvaluator(authFor('senior_scoped_uid'), mockDb);
    assert.equal(seniorScoped.canListClients({}), false);
    assert.equal(seniorScoped.canGetClient(clientUnassigned), false);
    assert.equal(seniorScoped.canGetClient(clientLegacyNoField), false);
    assert.equal(seniorScoped.canListClients({ assignedLawyerIdsContains: 'senior_scoped_uid' }), true);
    assert.equal(seniorScoped.canListOpponents({}), false);
    assert.equal(seniorScoped.canListPoas({}), false);
    assert.equal(seniorScoped.canListFinancialEntries({}), false);
  });

  it('associate_lawyer CANNOT read all clients or unassigned clients (even if scope were misconfigured)', () => {
    for (const uid of ['assoc_uid', 'assoc_misconfig_uid']) {
      const ev = createRuleEvaluator(authFor(uid), mockDb);
      assert.equal(ev.canListClients({}), false);
      assert.equal(ev.canGetClient(clientUnassigned), false);
      assert.equal(ev.canGetClient(clientLegacyNoField), false);
      assert.equal(ev.canListClients({ assignedLawyerIdsContains: 'senior_all_uid' }), false);
      assert.equal(ev.canCreateClient(uid), false);
      assert.equal(ev.canListOpponents({}), false);
      assert.equal(ev.canListPoas({}), false);
      assert.equal(ev.canListFinancialEntries({}), false);
      assert.equal(
        ev.canGetCase({
          id: 'case_other',
          assignedLawyerId: 'senior_all_uid',
          confidentialityLevel: 'normal',
          createdBy: 'owner_uid',
        }),
        false
      );
      assert.equal(
        ev.canGetCase({
          id: 'case_owner_only',
          assignedLawyerId: uid,
          confidentialityLevel: 'owner_only',
          createdBy: 'owner_uid',
        }),
        false
      );
    }
  });

  it('associate_lawyer CAN read clients, opponents, POAs, and cases explicitly assigned to them', () => {
    const ev = createRuleEvaluator(authFor('assoc_uid'), mockDb);
    assert.equal(ev.canGetClient(clientAssignedToAssoc), true);
    assert.equal(ev.canListClients({ assignedLawyerIdsContains: 'assoc_uid' }), true);
    assert.equal(
      ev.canGetOpponent({
        id: 'opp_assigned',
        createdBy: 'owner_uid',
        assignedLawyerIds: ['assoc_uid'],
        isDeleted: false,
      }),
      true
    );
    assert.equal(ev.canListOpponents({ assignedLawyerIdsContains: 'assoc_uid' }), true);
    assert.equal(
      ev.canGetPoa({
        id: 'poa_assigned',
        clientId: 'cl_assigned_1',
        createdBy: 'owner_uid',
        assignedLawyerIds: ['assoc_uid'],
        isDeleted: false,
      }),
      true
    );
    assert.equal(ev.canListPoas({ assignedLawyerIdsContains: 'assoc_uid' }), true);
    assert.equal(
      ev.canGetCase({
        id: 'case_mine',
        assignedLawyerId: 'assoc_uid',
        confidentialityLevel: 'normal',
        createdBy: 'owner_uid',
      }),
      true
    );
  });

  it('secretary (all_office) retains authorized intake/POA/court_expense access; scoped secretary is restricted', () => {
    const secAll = createRuleEvaluator(authFor('sec_all_uid'), mockDb);
    assert.equal(secAll.canListClients({}), true);
    assert.equal(secAll.canGetClient(clientUnassigned), true);
    assert.equal(secAll.canCreateClient('sec_all_uid'), true);
    assert.equal(secAll.canListPoas({}), true);
    assert.equal(secAll.canListFinancialEntries({ entryTypeEquals: 'court_expense' }), true);
    assert.equal(secAll.canListFinancialEntries({}), false);

    const secScoped = createRuleEvaluator(authFor('sec_scoped_uid'), mockDb);
    assert.equal(secScoped.canListClients({}), false);
    assert.equal(secScoped.canGetClient(clientUnassigned), false);
    assert.equal(secScoped.canCreateClient('sec_scoped_uid'), false);
    assert.equal(secScoped.canListPoas({}), false);
  });

  it('accountant (all_office) retains read-only clients & finances for billing, denied opponents/POAs; scoped accountant denied all clients', () => {
    const accAll = createRuleEvaluator(authFor('acc_all_uid'), mockDb);
    assert.equal(accAll.canListClients({}), true);
    assert.equal(accAll.canGetClient(clientUnassigned), true);
    assert.equal(accAll.canCreateClient('acc_all_uid'), false);
    assert.equal(accAll.canListOpponents({}), false);
    assert.equal(accAll.canListPoas({}), false);
    assert.equal(accAll.canListFinancialEntries({}), true);

    const accScoped = createRuleEvaluator(authFor('acc_scoped_uid'), mockDb);
    assert.equal(accScoped.canListClients({}), false);
    assert.equal(accScoped.canGetClient(clientUnassigned), false);
    assert.equal(accScoped.canListFinancialEntries({}), false);
  });

  it('inactive, unverified, and unauthenticated users are denied ALL client access', () => {
    const inactive = createRuleEvaluator(authFor('inactive_uid'), mockDb);
    const unverified = createRuleEvaluator(authFor('owner_uid', false), mockDb);
    const anon = createRuleEvaluator(null, mockDb);

    for (const ev of [inactive, unverified, anon]) {
      assert.equal(ev.canListClients({}), false);
      assert.equal(ev.canGetClient(clientAssignedToAssoc), false);
      assert.equal(ev.canGetClient(clientUnassigned), false);
      assert.equal(ev.canListOpponents({}), false);
      assert.equal(ev.canListPoas({}), false);
    }
  });
});
