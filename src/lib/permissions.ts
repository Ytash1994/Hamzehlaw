import type { AccessScope, AiTaskType, ModuleId, UserProfile, UserRole } from '../types/legal';
import { TEAM_ROLE_ORDER, USER_ROLE_RANK_LEVEL } from './jordanCatalog';

function isOfficeWide(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && (user.role === 'owner' || user.scope === 'all_office'));
}

export function getRoleRankLevel(role: UserRole): number {
  return USER_ROLE_RANK_LEVEL[role] ?? 0;
}

export function getDefaultPermissionsForRole(role: UserRole): {
  scope: AccessScope;
  canUseAi: boolean;
  canExport: boolean;
  canViewFinancials: boolean;
  canManageBackups: boolean;
} {
  switch (role) {
    case 'owner':
      return {
        scope: 'all_office',
        canUseAi: true,
        canExport: true,
        canViewFinancials: true,
        canManageBackups: true,
      };
    case 'senior_lawyer':
      return {
        scope: 'all_office',
        canUseAi: true,
        canExport: true,
        canViewFinancials: true,
        canManageBackups: false,
      };
    case 'second_lawyer':
      return {
        scope: 'assigned_only',
        canUseAi: true,
        canExport: false,
        canViewFinancials: false,
        canManageBackups: false,
      };
    case 'associate_lawyer':
      return {
        scope: 'assigned_only',
        canUseAi: true,
        canExport: false,
        canViewFinancials: false,
        canManageBackups: false,
      };
    case 'secretary':
      return {
        scope: 'all_office',
        canUseAi: true,
        canExport: false,
        canViewFinancials: false,
        canManageBackups: false,
      };
    case 'accountant':
      return {
        scope: 'all_office',
        canUseAi: false,
        canExport: true,
        canViewFinancials: true,
        canManageBackups: false,
      };
  }
}

export function canInviteTeamMembers(user: UserProfile | null | undefined): boolean {
  if (!user || !user.isActive) return false;
  return user.role === 'owner' || (user.role === 'senior_lawyer' && user.scope === 'all_office');
}

export function getAssignableRolesForActor(actor: UserProfile | null | undefined): UserRole[] {
  if (!actor || !actor.isActive) return [];
  if (actor.role === 'owner') {
    return [...TEAM_ROLE_ORDER];
  }
  if (actor.role === 'senior_lawyer' && actor.scope === 'all_office') {
    return TEAM_ROLE_ORDER.filter((r) => getRoleRankLevel(r) < getRoleRankLevel('senior_lawyer'));
  }
  return [];
}

export function canManageTeamMember(
  actor: UserProfile | null | undefined,
  target: Pick<UserProfile, 'uid' | 'role'> | null | undefined
): boolean {
  if (!actor || !actor.isActive || !target) return false;
  if (actor.role === 'owner') return true;
  if (actor.role === 'senior_lawyer' && actor.scope === 'all_office') {
    return (
      target.uid !== actor.uid &&
      getRoleRankLevel(target.role) < getRoleRankLevel('senior_lawyer')
    );
  }
  return false;
}

export function canDeleteTeamMember(
  actor: UserProfile | null | undefined,
  target: Pick<UserProfile, 'uid' | 'email' | 'role'> | null | undefined
): boolean {
  if (!actor || !actor.isActive || !target) return false;
  if (actor.role !== 'owner') return false;
  if (target.uid === actor.uid) return false;
  if (target.email.trim().toLowerCase() === 'xtashtoush@gmail.com') return false;
  return true;
}

export function canManagePendingInvite(
  actor: UserProfile | null | undefined,
  inviteRole: UserRole
): boolean {
  if (!actor || !actor.isActive) return false;
  if (actor.role === 'owner') return true;
  if (actor.role === 'senior_lawyer' && actor.scope === 'all_office') {
    return getRoleRankLevel(inviteRole) < getRoleRankLevel('senior_lawyer');
  }
  return false;
}

export function canAssignRoleAndPermissions(
  actor: UserProfile | null | undefined,
  targetRole: UserRole,
  targetScope: AccessScope,
  wantBackupAuthority: boolean
): boolean {
  if (!actor || !actor.isActive) return false;
  if (actor.role === 'owner') {
    if (!wantBackupAuthority) return true;
    return targetRole === 'owner' || (targetRole === 'senior_lawyer' && targetScope === 'all_office');
  }
  if (actor.role === 'senior_lawyer' && actor.scope === 'all_office') {
    return (
      getRoleRankLevel(targetRole) < getRoleRankLevel('senior_lawyer') &&
      !wantBackupAuthority
    );
  }
  return false;
}

export function canManageBackups(user: UserProfile | null | undefined): user is UserProfile {
  if (!user || !user.isActive) return false;
  if (user.role === 'owner') return true;
  return (
    user.role === 'senior_lawyer' &&
    user.scope === 'all_office' &&
    user.canManageBackups === true
  );
}

export function canAccessModule(user: UserProfile | null, moduleId: ModuleId): boolean {
  if (!user || !user.isActive) return false;
  const role = user.role;
  if (role === 'owner') return true;

  switch (moduleId) {
    case 'dashboard':
    case 'clients':
    case 'cases':
    case 'tasks':
    case 'reports':
      return true;
    case 'hearings':
    case 'procedures':
    case 'poa':
    case 'moj_studio':
      return role !== 'accountant';
    case 'documents':
      return role !== 'accountant' || isOfficeWide(user); // Office-wide accountant sees receipt docs
    case 'finances':
      if (!isOfficeWide(user)) return false;
      if (role === 'secretary') return true;
      if (role === 'senior_lawyer' || role === 'accountant') {
        return user.canViewFinancials !== false;
      }
      if (role === 'second_lawyer') {
        return user.canViewFinancials === true;
      }
      return false;
    case 'users':
      return role === 'senior_lawyer' && isOfficeWide(user);
    case 'ai_assistant':
      return role !== 'accountant' && user.canUseAi !== false;
    case 'audit_logs':
      return false;
    case 'settings':
      return canManageBackups(user);
    default:
      return false;
  }
}

export function canCreateClient(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' ||
        (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) &&
          user.scope === 'all_office'))
  );
}

export function canEditClient(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' ||
        (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) &&
          user.scope === 'all_office'))
  );
}

export function canCreateCase(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' ||
        (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) &&
          user.scope === 'all_office'))
  );
}

export function canManagePoas(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' ||
        (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) &&
          user.scope === 'all_office'))
  );
}

export function canViewFinancials(user: UserProfile | null): boolean {
  if (!user || !user.isActive) return false;
  if (user.role === 'owner') return true;
  if (user.scope !== 'all_office') return false;
  if (['senior_lawyer', 'accountant'].includes(user.role)) {
    return user.canViewFinancials !== false;
  }
  if (user.role === 'second_lawyer') {
    return user.canViewFinancials === true;
  }
  return false;
}

export function canManageFinances(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' ||
        (user.role === 'accountant' && user.scope === 'all_office' && user.canViewFinancials !== false))
  );
}

export function canAddCourtExpense(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' || (['accountant', 'secretary'].includes(user.role) && user.scope === 'all_office'))
  );
}

export function canFullEditTask(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' ||
        (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) &&
          user.scope === 'all_office'))
  );
}

export function canSoftDelete(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive && (user.role === 'owner' || (user.role === 'senior_lawyer' && user.scope === 'all_office'))
  );
}

export function canHardDeleteOrRestore(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && user.role === 'owner');
}

export function canManageUsers(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && user.role === 'owner');
}

export function canUseAiTask(user: UserProfile | null, taskType: AiTaskType): boolean {
  if (!user || !user.isActive || user.canUseAi === false) return false;
  if (user.role === 'accountant') return false;
  if (user.role === 'secretary') return taskType === 'admin_report';
  return true;
}
