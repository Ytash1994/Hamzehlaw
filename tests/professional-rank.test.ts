import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AiTaskType, ModuleId, ProfessionalRank, UserInvite, UserProfile } from '../src/types/legal';
import {
  compareProfessionalRanks,
  formatUserRankDisplay,
  getProfessionalRankLabel,
  isProfessionalRankHigher,
  PROFESSIONAL_RANK_LABELS,
  PROFESSIONAL_RANK_OPTIONS,
  PROFESSIONAL_RANK_ORDER,
  USER_ROLE_LABELS,
} from '../src/lib/jordanCatalog';
import {
  canAccessModule,
  canAddCourtExpense,
  canCreateCase,
  canCreateClient,
  canEditClient,
  canHardDeleteOrRestore,
  canManageFinances,
  canManageUsers,
  canSoftDelete,
  canUseAiTask,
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

describe('Professional Rank «محامٍ ثانٍ» (second_lawyer) — Ordering, Display & Security Separation', () => {
  it('defines exact Arabic labels and strict professional hierarchy: متدرب أول > محامٍ ثانٍ > محامٍ متدرب / مساعد', () => {
    assert.deepEqual(PROFESSIONAL_RANK_OPTIONS, ['senior_trainee', 'second_lawyer', 'associate_trainee']);

    assert.equal(PROFESSIONAL_RANK_LABELS.senior_trainee, 'متدرب أول');
    assert.equal(PROFESSIONAL_RANK_LABELS.second_lawyer, 'محامٍ ثانٍ');
    assert.equal(PROFESSIONAL_RANK_LABELS.associate_trainee, 'محامٍ متدرب / مساعد');

    // Numeric ordering
    assert.ok(PROFESSIONAL_RANK_ORDER.senior_trainee > PROFESSIONAL_RANK_ORDER.second_lawyer);
    assert.ok(PROFESSIONAL_RANK_ORDER.second_lawyer > PROFESSIONAL_RANK_ORDER.associate_trainee);

    // Pairwise helpers
    assert.equal(isProfessionalRankHigher('senior_trainee', 'second_lawyer'), true);
    assert.equal(isProfessionalRankHigher('second_lawyer', 'associate_trainee'), true);
    assert.equal(isProfessionalRankHigher('senior_trainee', 'associate_trainee'), true);
    assert.equal(isProfessionalRankHigher('second_lawyer', 'senior_trainee'), false);
    assert.equal(isProfessionalRankHigher('associate_trainee', 'second_lawyer'), false);
    assert.equal(isProfessionalRankHigher('second_lawyer', 'second_lawyer'), false);

    assert.ok(compareProfessionalRanks('senior_trainee', 'second_lawyer') > 0);
    assert.ok(compareProfessionalRanks('second_lawyer', 'associate_trainee') > 0);
    assert.ok(compareProfessionalRanks('associate_trainee', 'second_lawyer') < 0);
    assert.equal(compareProfessionalRanks('second_lawyer', 'second_lawyer'), 0);

    // Sorting shuffled ranks descending yields exact hierarchy
    const shuffled: ProfessionalRank[] = ['associate_trainee', 'senior_trainee', 'second_lawyer'];
    const sortedDesc = [...shuffled].sort((a, b) => compareProfessionalRanks(b, a));
    assert.deepEqual(sortedDesc, ['senior_trainee', 'second_lawyer', 'associate_trainee']);
  });

  it('supports creating, editing, clearing, and displaying user profiles/invites with rank «محامٍ ثانٍ»', () => {
    const invite: UserInvite = {
      id: 'second.lawyer@hamza-law.jo',
      email: 'second.lawyer@hamza-law.jo',
      fullName: 'الأستاذة ريم الخالدي',
      role: 'associate_lawyer',
      professionalRank: 'second_lawyer',
      scope: 'assigned_only',
      isActive: true,
      invitedBy: 'owner_uid',
    };
    assert.equal(invite.professionalRank, 'second_lawyer');

    // Create user from invite
    const createdUser: UserProfile = makeUser({
      uid: 'u_second',
      email: invite.email,
      fullName: invite.fullName,
      role: invite.role,
      professionalRank: invite.professionalRank,
      scope: invite.scope,
    });
    assert.equal(getProfessionalRankLabel(createdUser.professionalRank), 'محامٍ ثانٍ');
    assert.equal(
      formatUserRankDisplay(createdUser),
      `${USER_ROLE_LABELS.associate_lawyer} — محامٍ ثانٍ`
    );

    // Edit user rank across hierarchy and unset (backward-compatible)
    const promotedToSeniorTrainee: UserProfile = { ...createdUser, professionalRank: 'senior_trainee' };
    assert.equal(getProfessionalRankLabel(promotedToSeniorTrainee.professionalRank), 'متدرب أول');

    const demotedToAssociate: UserProfile = { ...createdUser, professionalRank: 'associate_trainee' };
    assert.equal(getProfessionalRankLabel(demotedToAssociate.professionalRank), 'محامٍ متدرب / مساعد');

    const legacyUnranked: UserProfile = makeUser({ uid: 'u_legacy' });
    assert.equal(legacyUnranked.professionalRank, undefined);
    assert.equal(getProfessionalRankLabel(legacyUnranked.professionalRank), '—');
    assert.equal(formatUserRankDisplay(legacyUnranked), USER_ROLE_LABELS.associate_lawyer);
  });

  it('enforces strict separation: rank «محامٍ ثانٍ» (and even «متدرب أول») NEVER escalates security permissions beyond UserRole', () => {
    const baselineAssoc = makeUser({ role: 'associate_lawyer', scope: 'assigned_only' });
    const associateTrainee = makeUser({
      role: 'associate_lawyer',
      scope: 'assigned_only',
      professionalRank: 'associate_trainee',
    });
    const secondLawyer = makeUser({
      role: 'associate_lawyer',
      scope: 'assigned_only',
      professionalRank: 'second_lawyer',
    });
    const seniorTrainee = makeUser({
      role: 'associate_lawyer',
      scope: 'assigned_only',
      professionalRank: 'senior_trainee',
    });
    const seniorLawyerRole = makeUser({
      role: 'senior_lawyer',
      scope: 'all_office',
    });
    const ownerRole = makeUser({
      role: 'owner',
      scope: 'all_office',
    });

    const allModules: ModuleId[] = [
      'dashboard',
      'clients',
      'cases',
      'hearings',
      'procedures',
      'documents',
      'poa',
      'tasks',
      'finances',
      'reports',
      'users',
      'ai_assistant',
      'audit_logs',
      'settings',
    ];
    const allAiTasks: AiTaskType[] = [
      'summarize_pdf',
      'extract_info',
      'analyze_facts',
      'draft_memo',
      'summarize_judgment',
      'office_search',
      'jordan_legislation',
      'admin_report',
    ];

    // All associate_lawyer users MUST have identical permissions regardless of professionalRank
    for (const candidate of [associateTrainee, secondLawyer, seniorTrainee]) {
      for (const mod of allModules) {
        assert.equal(
          canAccessModule(candidate, mod),
          canAccessModule(baselineAssoc, mod),
          `Module ${mod} access must not change for rank ${candidate.professionalRank}`
        );
      }
      for (const task of allAiTasks) {
        assert.equal(
          canUseAiTask(candidate, task),
          canUseAiTask(baselineAssoc, task),
          `AI task ${task} must not change for rank ${candidate.professionalRank}`
        );
      }
      assert.equal(canCreateClient(candidate), false);
      assert.equal(canEditClient(candidate), false);
      assert.equal(canCreateCase(candidate), false);
      assert.equal(canManageFinances(candidate), false);
      assert.equal(canAddCourtExpense(candidate), false);
      assert.equal(canSoftDelete(candidate), false);
      assert.equal(canHardDeleteOrRestore(candidate), false);
      assert.equal(canManageUsers(candidate), false);
    }

    // Confirm second_lawyer with associate_lawyer role does NOT gain senior_lawyer or owner privileges
    assert.equal(canAccessModule(secondLawyer, 'finances'), false);
    assert.equal(canAccessModule(seniorLawyerRole, 'finances'), true);

    assert.equal(canAccessModule(secondLawyer, 'users'), false);
    assert.equal(canAccessModule(seniorLawyerRole, 'users'), true);

    assert.equal(canSoftDelete(secondLawyer), false);
    assert.equal(canSoftDelete(seniorLawyerRole), true);

    assert.equal(canAccessModule(secondLawyer, 'audit_logs'), false);
    assert.equal(canAccessModule(secondLawyer, 'settings'), false);
    assert.equal(canHardDeleteOrRestore(secondLawyer), false);
    assert.equal(canManageUsers(secondLawyer), false);
    assert.equal(canManageUsers(ownerRole), true);
  });

  it('wires professional rank labels cleanly into UsersView, AppShell, CasesView, and ReportsView without altering the 5 security roles', () => {
    const uiFiles = [
      'src/modules/UsersView.tsx',
      'src/components/AppShell.tsx',
      'src/modules/CasesView.tsx',
      'src/modules/ReportsView.tsx',
    ];
    for (const relPath of uiFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
      assert.ok(
        content.includes('PROFESSIONAL_RANK_LABELS'),
        `${relPath} must reference PROFESSIONAL_RANK_LABELS to render professional ranks`
      );
    }

    // Verify all 5 security roles remain completely unchanged
    assert.deepEqual(Object.keys(USER_ROLE_LABELS).sort(), [
      'accountant',
      'associate_lawyer',
      'owner',
      'secretary',
      'senior_lawyer',
    ]);
  });
});
