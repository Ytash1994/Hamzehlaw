import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { UserInvite, UserProfile } from '../src/types/legal';
import {
  formatUserRankDisplay,
  getUserRoleLabel,
  TEAM_ROLE_ORDER,
  USER_ROLE_LABELS,
  USER_ROLE_RANK_LEVEL,
} from '../src/lib/jordanCatalog';
import {
  canAccessModule,
  canAssignRoleAndPermissions,
  canCreateCase,
  canCreateClient,
  canEditClient,
  canFullEditTask,
  canHardDeleteOrRestore,
  canInviteTeamMembers,
  canManageBackups,
  canManageFinances,
  canManagePendingInvite,
  canManagePoas,
  canManageTeamMember,
  canManageUsers,
  canSoftDelete,
  canUseAiTask,
  canViewFinancials,
  getAssignableRolesForActor,
  getDefaultPermissionsForRole,
  getRoleRankLevel,
} from '../src/lib/permissions';

function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    uid: 'u_test',
    email: 'test@hamza-law.jo',
    fullName: 'الأستاذ طارق منصور',
    role: 'associate_lawyer',
    scope: 'assigned_only',
    isActive: true,
    canExport: false,
    canUseAi: true,
    canViewFinancials: false,
    ...overrides,
  };
}

describe('Unified 5-Rank Hierarchy & Senior-Lawyer Delegation System', () => {
  it('defines unified Arabic rank labels and strict hierarchy without «متدرب أول»', () => {
    assert.deepEqual(TEAM_ROLE_ORDER, [
      'senior_lawyer',
      'second_lawyer',
      'associate_lawyer',
      'secretary',
      'accountant',
    ]);

    assert.equal(USER_ROLE_LABELS.owner, 'مدير الصيانة والنظام (Admin)');
    assert.equal(USER_ROLE_LABELS.senior_lawyer, 'محامٍ أول');
    assert.equal(USER_ROLE_LABELS.second_lawyer, 'محامٍ ثانٍ');
    assert.equal(USER_ROLE_LABELS.associate_lawyer, 'محامٍ متدرب / مساعد');
    assert.equal(USER_ROLE_LABELS.secretary, 'سكرتير/ة');
    assert.equal(USER_ROLE_LABELS.accountant, 'محاسب مالي');

    // No separate senior_trainee rank in catalog
    assert.equal(Object.values(USER_ROLE_LABELS).includes('متدرب أول'), false);

    // Numeric ordering: owner (5) > senior_lawyer (4) > second_lawyer (3) > associate_lawyer (2) > secretary/accountant (1)
    assert.ok(USER_ROLE_RANK_LEVEL.owner > USER_ROLE_RANK_LEVEL.senior_lawyer);
    assert.ok(USER_ROLE_RANK_LEVEL.senior_lawyer > USER_ROLE_RANK_LEVEL.second_lawyer);
    assert.ok(USER_ROLE_RANK_LEVEL.second_lawyer > USER_ROLE_RANK_LEVEL.associate_lawyer);
    assert.ok(USER_ROLE_RANK_LEVEL.associate_lawyer > USER_ROLE_RANK_LEVEL.secretary);
    assert.ok(USER_ROLE_RANK_LEVEL.associate_lawyer > USER_ROLE_RANK_LEVEL.accountant);
    assert.equal(getRoleRankLevel('secretary'), getRoleRankLevel('accountant'));

    assert.equal(getUserRoleLabel('second_lawyer'), 'محامٍ ثانٍ');
    assert.equal(formatUserRankDisplay({ role: 'second_lawyer' }), 'محامٍ ثانٍ');
  });

  it('provides clean default permission presets per rank and supports invite-level permission overrides', () => {
    assert.deepEqual(getDefaultPermissionsForRole('owner'), {
      scope: 'all_office',
      canUseAi: true,
      canExport: true,
      canViewFinancials: true,
      canManageBackups: true,
    });
    assert.deepEqual(getDefaultPermissionsForRole('senior_lawyer'), {
      scope: 'all_office',
      canUseAi: true,
      canExport: true,
      canViewFinancials: true,
      canManageBackups: false,
    });
    assert.deepEqual(getDefaultPermissionsForRole('second_lawyer'), {
      scope: 'assigned_only',
      canUseAi: true,
      canExport: false,
      canViewFinancials: false,
      canManageBackups: false,
    });
    assert.deepEqual(getDefaultPermissionsForRole('associate_lawyer'), {
      scope: 'assigned_only',
      canUseAi: true,
      canExport: false,
      canViewFinancials: false,
      canManageBackups: false,
    });
    assert.deepEqual(getDefaultPermissionsForRole('secretary'), {
      scope: 'all_office',
      canUseAi: true,
      canExport: false,
      canViewFinancials: false,
      canManageBackups: false,
    });
    assert.deepEqual(getDefaultPermissionsForRole('accountant'), {
      scope: 'all_office',
      canUseAi: false,
      canExport: true,
      canViewFinancials: true,
      canManageBackups: false,
    });

    const invite: UserInvite = {
      id: 'second.lawyer@hamza-law.jo',
      email: 'second.lawyer@hamza-law.jo',
      fullName: 'الأستاذة ريم الخالدي',
      role: 'second_lawyer',
      scope: 'all_office',
      isActive: true,
      canUseAi: true,
      canExport: true,
      canViewFinancials: true,
      invitedBy: 'senior_uid',
    };
    assert.equal(invite.role, 'second_lawyer');
    assert.equal(invite.canExport, true);
    assert.equal(invite.canViewFinancials, true);
  });

  it('grants second_lawyer (all_office) operational legal capabilities while respecting financial & soft-delete boundaries', () => {
    const secondAllOffice = makeUser({
      uid: 'u_sec2_all',
      role: 'second_lawyer',
      scope: 'all_office',
      canExport: true,
      canUseAi: true,
      canViewFinancials: true,
    });
    const secondAllNoFin = makeUser({
      uid: 'u_sec2_nofin',
      role: 'second_lawyer',
      scope: 'all_office',
      canExport: false,
      canUseAi: true,
      canViewFinancials: false,
    });
    const secondScoped = makeUser({
      uid: 'u_sec2_scoped',
      role: 'second_lawyer',
      scope: 'assigned_only',
      canViewFinancials: true,
    });

    // all_office second_lawyer can create clients/cases/POAs and full-edit tasks
    assert.equal(canCreateClient(secondAllOffice), true);
    assert.equal(canEditClient(secondAllOffice), true);
    assert.equal(canCreateCase(secondAllOffice), true);
    assert.equal(canManagePoas(secondAllOffice), true);
    assert.equal(canFullEditTask(secondAllOffice), true);
    assert.equal(canAccessModule(secondAllOffice, 'finances'), true);
    assert.equal(canViewFinancials(secondAllOffice), true);

    // Without canViewFinancials, second_lawyer cannot view finances even if all_office
    assert.equal(canAccessModule(secondAllNoFin, 'finances'), false);
    assert.equal(canViewFinancials(secondAllNoFin), false);

    // Scoped second_lawyer cannot access office-wide creation or finances
    assert.equal(canCreateClient(secondScoped), false);
    assert.equal(canCreateCase(secondScoped), false);
    assert.equal(canAccessModule(secondScoped, 'finances'), false);
    assert.equal(canViewFinancials(secondScoped), false);

    // second_lawyer NEVER gains soft-delete, hard-delete, backup, user management, or audit logs
    for (const candidate of [secondAllOffice, secondAllNoFin, secondScoped]) {
      assert.equal(canSoftDelete(candidate), false);
      assert.equal(canHardDeleteOrRestore(candidate), false);
      assert.equal(canManageBackups(candidate), false);
      assert.equal(canManageUsers(candidate), false);
      assert.equal(canInviteTeamMembers(candidate), false);
      assert.equal(canAccessModule(candidate, 'users'), false);
      assert.equal(canAccessModule(candidate, 'audit_logs'), false);
      assert.equal(canAccessModule(candidate, 'settings'), false);
      assert.equal(canManageFinances(candidate), false);
      assert.equal(canUseAiTask(candidate, 'draft_memo'), true);
    }
  });

  it('enforces strict hierarchical delegation: Admin manages all tiers; all_office senior_lawyer manages ONLY lower tiers and NEVER self, peers, Admin, or backups', () => {
    const admin = makeUser({ uid: 'uid_admin', role: 'owner', scope: 'all_office', canManageBackups: true });
    const seniorAll = makeUser({ uid: 'uid_hamza', role: 'senior_lawyer', scope: 'all_office', canManageBackups: true });
    const peerSenior = makeUser({ uid: 'uid_ziyad', role: 'senior_lawyer', scope: 'all_office' });
    const scopedSenior = makeUser({ uid: 'uid_scoped_sr', role: 'senior_lawyer', scope: 'assigned_only' });
    const secondLawyer = makeUser({ uid: 'uid_second', role: 'second_lawyer', scope: 'all_office' });
    const associate = makeUser({ uid: 'uid_assoc', role: 'associate_lawyer', scope: 'assigned_only' });
    const secretary = makeUser({ uid: 'uid_sec', role: 'secretary', scope: 'all_office' });
    const accountant = makeUser({ uid: 'uid_acc', role: 'accountant', scope: 'all_office' });

    // Assignable roles
    assert.deepEqual(getAssignableRolesForActor(admin), [
      'senior_lawyer',
      'second_lawyer',
      'associate_lawyer',
      'secretary',
      'accountant',
    ]);
    assert.deepEqual(getAssignableRolesForActor(seniorAll), [
      'second_lawyer',
      'associate_lawyer',
      'secretary',
      'accountant',
    ]);
    assert.deepEqual(getAssignableRolesForActor(scopedSenior), []);
    assert.deepEqual(getAssignableRolesForActor(secondLawyer), []);

    // Invite capability
    assert.equal(canInviteTeamMembers(admin), true);
    assert.equal(canInviteTeamMembers(seniorAll), true);
    assert.equal(canInviteTeamMembers(scopedSenior), false);
    assert.equal(canInviteTeamMembers(secondLawyer), false);

    // Admin can manage everyone including senior_lawyer
    assert.equal(canManageTeamMember(admin, seniorAll), true);
    assert.equal(canManageTeamMember(admin, secondLawyer), true);
    assert.equal(canManageTeamMember(admin, associate), true);
    assert.equal(canManagePendingInvite(admin, 'senior_lawyer'), true);
    assert.equal(canAssignRoleAndPermissions(admin, 'senior_lawyer', 'all_office', true), true);
    assert.equal(canAssignRoleAndPermissions(admin, 'senior_lawyer', 'assigned_only', true), false);

    // senior_lawyer (all_office) can manage ONLY strictly lower tiers
    assert.equal(canManageTeamMember(seniorAll, secondLawyer), true);
    assert.equal(canManageTeamMember(seniorAll, associate), true);
    assert.equal(canManageTeamMember(seniorAll, secretary), true);
    assert.equal(canManageTeamMember(seniorAll, accountant), true);
    assert.equal(canManagePendingInvite(seniorAll, 'second_lawyer'), true);
    assert.equal(canManagePendingInvite(seniorAll, 'accountant'), true);

    // senior_lawyer (all_office) CANNOT manage Admin, self, peer senior_lawyer, or backups
    assert.equal(canManageTeamMember(seniorAll, admin), false);
    assert.equal(canManageTeamMember(seniorAll, seniorAll), false);
    assert.equal(canManageTeamMember(seniorAll, peerSenior), false);
    assert.equal(canManagePendingInvite(seniorAll, 'senior_lawyer'), false);
    assert.equal(canManagePendingInvite(seniorAll, 'owner'), false);

    assert.equal(canAssignRoleAndPermissions(seniorAll, 'second_lawyer', 'all_office', false), true);
    assert.equal(canAssignRoleAndPermissions(seniorAll, 'associate_lawyer', 'assigned_only', false), true);
    assert.equal(canAssignRoleAndPermissions(seniorAll, 'second_lawyer', 'all_office', true), false);
    assert.equal(canAssignRoleAndPermissions(seniorAll, 'senior_lawyer', 'all_office', false), false);
    assert.equal(canAssignRoleAndPermissions(seniorAll, 'owner', 'all_office', false), false);

    // Scoped senior_lawyer cannot manage anyone
    assert.equal(canManageTeamMember(scopedSenior, associate), false);
    assert.equal(canAssignRoleAndPermissions(scopedSenior, 'associate_lawyer', 'assigned_only', false), false);
  });

  it('wires the unified rank & permission hierarchy across UI, firestore.rules, blueprint, server, and firestoreService', () => {
    const read = (relPath: string) => fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

    const rulesText = read('firestore.rules');
    const blueprintText = read('firebase-blueprint.json');
    const usersViewText = read('src/modules/UsersView.tsx');
    const appShellText = read('src/components/AppShell.tsx');
    const casesViewText = read('src/modules/CasesView.tsx');
    const reportsViewText = read('src/modules/ReportsView.tsx');
    const serverText = read('server.ts');
    const fsServiceText = read('src/lib/firestoreService.ts');

    // Legacy separate PROFESSIONAL_RANK_* constants must not remain in main UI files
    for (const content of [usersViewText, appShellText, casesViewText, reportsViewText]) {
      assert.equal(content.includes('PROFESSIONAL_RANK_LABELS'), false);
    }

    // Unified 6-key USER_ROLE_LABELS
    assert.deepEqual(Object.keys(USER_ROLE_LABELS).sort(), [
      'accountant',
      'associate_lawyer',
      'owner',
      'second_lawyer',
      'secretary',
      'senior_lawyer',
    ]);

    // Blueprint & rules alignment
    assert.ok(blueprintText.includes('"second_lawyer"'));
    assert.ok(blueprintText.includes('"canExport"'));
    assert.ok(blueprintText.includes('"canUseAi"'));
    assert.ok(blueprintText.includes('"canViewFinancials"'));

    assert.ok(rulesText.includes('function isOfficeWideSenior()'));
    assert.ok(rulesText.includes('function isLowerRankRole(role)'));
    assert.ok(rulesText.includes('function invitePermissionsMatch(inc, inv)'));
    assert.ok(rulesText.includes("u.role in ['senior_lawyer', 'second_lawyer']"));
    assert.ok(rulesText.includes("isOfficeWideSenior() && data.resourceType in ['users', 'user_invites']"));

    // Server & firestoreService alignment
    assert.ok(serverText.includes("'second_lawyer'"));
    assert.ok(fsServiceText.includes('invite.canExport'));
    assert.ok(fsServiceText.includes('invite.canUseAi'));
    assert.ok(fsServiceText.includes('invite.canViewFinancials'));
    assert.ok(usersViewText.includes('canInviteTeamMembers'));
    assert.ok(usersViewText.includes('canManageTeamMember'));
  });
});
