import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { UserProfile } from '../src/types/legal';
import {
  assertOwnerBackupAuthority,
  BackupSecurityError,
  hasBackupAuthority,
} from '../src/lib/backupEngine';
import {
  canAccessModule,
  canDeleteTeamMember,
  canHardDeleteOrRestore,
  canManageBackups,
  canManageUsers,
  canSoftDelete,
} from '../src/lib/permissions';
import { USER_ROLE_LABELS } from '../src/lib/jordanCatalog';

const RULES_TEXT = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
const FS_SERVICE_TEXT = fs.readFileSync(
  path.resolve(process.cwd(), 'src/lib/firestoreService.ts'),
  'utf-8'
);
const USERS_VIEW_TEXT = fs.readFileSync(
  path.resolve(process.cwd(), 'src/modules/UsersView.tsx'),
  'utf-8'
);

function makeUser(overrides: Partial<UserProfile>): UserProfile {
  return {
    uid: 'u_test',
    email: 'user@hamza-law.jo',
    fullName: 'مستخدم اختباري',
    role: 'senior_lawyer',
    scope: 'all_office',
    isActive: true,
    canExport: true,
    canUseAi: true,
    canViewFinancials: true,
    ...overrides,
  };
}

describe('Admin (Xtashtoush@gmail.com), Hamza (Owner+Backup), and Ziyad (Senior Lawyer) RBAC Matrix', () => {
  const adminAccount = makeUser({
    uid: 'admin_xtashtoush',
    email: 'xtashtoush@gmail.com',
    fullName: 'مدير الصيانة والنظام (Admin)',
    role: 'owner',
    scope: 'all_office',
    canManageBackups: true,
  });

  const hamzaOfficeOwner = makeUser({
    uid: 'hamza_uid',
    email: 'hamza@hamza-law.jo',
    fullName: 'المحامي حمزه الشرعة',
    role: 'senior_lawyer',
    scope: 'all_office',
    canManageBackups: true,
  });

  const ziyadSeniorLawyer = makeUser({
    uid: 'ziyad_uid',
    email: 'ziyad@hamza-law.jo',
    fullName: 'المحامي زياد',
    role: 'senior_lawyer',
    scope: 'all_office',
  });

  const scopedSeniorWithStaleFlag = makeUser({
    uid: 'scoped_senior_uid',
    email: 'scoped@hamza-law.jo',
    role: 'senior_lawyer',
    scope: 'assigned_only',
    canManageBackups: true,
  });

  it('keeps Admin (owner) as full maintenance & system administrator', () => {
    assert.equal(USER_ROLE_LABELS.owner, 'مدير الصيانة والنظام (Admin)');
    assert.equal(canManageUsers(adminAccount), true);
    assert.equal(canHardDeleteOrRestore(adminAccount), true);
    assert.equal(canManageBackups(adminAccount), true);
    assert.equal(hasBackupAuthority(adminAccount), true);
    assert.equal(canAccessModule(adminAccount, 'users'), true);
    assert.equal(canAccessModule(adminAccount, 'audit_logs'), true);
    assert.equal(canAccessModule(adminAccount, 'settings'), true);
    assert.doesNotThrow(() => assertOwnerBackupAuthority(adminAccount, 'backup'));
    assert.doesNotThrow(() => assertOwnerBackupAuthority(adminAccount, 'restore'));
  });

  it('grants Hamza (all-office senior_lawyer + canManageBackups) full backup/restore access ONLY, without Admin maintenance privileges', () => {
    assert.equal(canManageBackups(hamzaOfficeOwner), true);
    assert.equal(hasBackupAuthority(hamzaOfficeOwner), true);
    assert.equal(canAccessModule(hamzaOfficeOwner, 'settings'), true);
    assert.doesNotThrow(() => assertOwnerBackupAuthority(hamzaOfficeOwner, 'backup'));
    assert.doesNotThrow(() => assertOwnerBackupAuthority(hamzaOfficeOwner, 'restore'));

    // Strictly blocked from Admin maintenance actions
    assert.equal(canManageUsers(hamzaOfficeOwner), false);
    assert.equal(canHardDeleteOrRestore(hamzaOfficeOwner), false);
    assert.equal(canAccessModule(hamzaOfficeOwner, 'audit_logs'), false);
    assert.equal(canSoftDelete(hamzaOfficeOwner), true);
  });

  it('keeps Ziyad (senior_lawyer without canManageBackups) denied from backup, settings, audit_logs, users editing, and hard delete', () => {
    assert.equal(canManageBackups(ziyadSeniorLawyer), false);
    assert.equal(hasBackupAuthority(ziyadSeniorLawyer), false);
    assert.equal(canAccessModule(ziyadSeniorLawyer, 'settings'), false);
    assert.equal(canAccessModule(ziyadSeniorLawyer, 'audit_logs'), false);
    assert.equal(canManageUsers(ziyadSeniorLawyer), false);
    assert.equal(canHardDeleteOrRestore(ziyadSeniorLawyer), false);
    assert.equal(canSoftDelete(ziyadSeniorLawyer), true);

    assert.throws(
      () => assertOwnerBackupAuthority(ziyadSeniorLawyer, 'backup'),
      (err) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
    );
    assert.throws(
      () => assertOwnerBackupAuthority(ziyadSeniorLawyer, 'restore'),
      (err) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
    );
  });

  it('denies backup authority if scope is assigned_only or user is inactive, even if canManageBackups is true', () => {
    assert.equal(canManageBackups(scopedSeniorWithStaleFlag), false);
    assert.equal(hasBackupAuthority(scopedSeniorWithStaleFlag), false);
    assert.equal(canAccessModule(scopedSeniorWithStaleFlag, 'settings'), false);

    const inactiveHamza: UserProfile = { ...hamzaOfficeOwner, isActive: false };
    assert.equal(canManageBackups(inactiveHamza), false);
    assert.equal(hasBackupAuthority(inactiveHamza), false);
    assert.equal(canAccessModule(inactiveHamza, 'settings'), false);
  });

  it('bootstraps xtashtoush@gmail.com case-insensitively as Admin Maintenance account in code & firestore.rules', () => {
    assert.ok(FS_SERVICE_TEXT.includes("const BOOTSTRAP_OWNER_EMAIL = 'xtashtoush@gmail.com';"));
    assert.ok(FS_SERVICE_TEXT.includes("fullName: 'مدير الصيانة والنظام (Admin)'"));
    assert.ok(RULES_TEXT.includes("request.auth.token.email.lower() == 'xtashtoush@gmail.com'"));
  });

  it('enforces canManageBackupsActor() and anti-self-escalation rules in firestore.rules', () => {
    assert.ok(RULES_TEXT.includes('function canManageBackupsActor()'));
    assert.ok(RULES_TEXT.includes('function inviteBackupMatches(inc, inv)'));
    assert.ok(RULES_TEXT.includes("affectedKeys().hasOnly(['fullName', 'phone', 'barNumber', 'updatedAt'])"));
    // Audit log read/list remains strictly Admin/owner-only
    assert.ok(RULES_TEXT.includes('match /audit_logs/{auditId} {\n      allow get: if isValidId(auditId) && isOwner();\n      allow list: if isOwner();'));
  });

  it('allows Admin (owner) to delete other team members (never self or bootstrap admin), denies senior_lawyer, and sets office cap to 10', () => {
    const secondOwner = makeUser({
      uid: 'second_admin_uid',
      email: 'second_admin@hamza-law.jo',
      role: 'owner',
    });

    assert.equal(canDeleteTeamMember(adminAccount, ziyadSeniorLawyer), true);
    assert.equal(canDeleteTeamMember(adminAccount, hamzaOfficeOwner), true);
    assert.equal(canDeleteTeamMember(adminAccount, adminAccount), false);
    assert.equal(canDeleteTeamMember(secondOwner, adminAccount), false);
    assert.equal(canDeleteTeamMember(hamzaOfficeOwner, ziyadSeniorLawyer), false);

    assert.ok(USERS_VIEW_TEXT.includes('const MAX_OFFICE_USERS = 10;'));
    assert.ok(RULES_TEXT.includes('allow delete: if isValidId(uid) &&\n        isOwner() &&\n        uid != request.auth.uid'));
  });
});
