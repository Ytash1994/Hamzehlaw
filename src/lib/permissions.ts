import type { AiTaskType, ModuleId, UserProfile } from '../types/legal';

function isOfficeWide(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && (user.role === 'owner' || user.scope === 'all_office'));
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
      return role !== 'accountant';
    case 'documents':
      return role !== 'accountant' || isOfficeWide(user); // Office-wide accountant sees receipt docs
    case 'finances':
      return isOfficeWide(user) && (role === 'senior_lawyer' || role === 'accountant' || role === 'secretary');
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
      (user.role === 'owner' || (['senior_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office'))
  );
}

export function canEditClient(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' || (['senior_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office'))
  );
}

export function canCreateCase(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' || (['senior_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office'))
  );
}

export function canManagePoas(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === 'owner' || (['senior_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office'))
  );
}

export function canViewFinancials(user: UserProfile | null): boolean {
  if (!user || !user.isActive) return false;
  if (user.role === 'owner') return true;
  return (
    user.scope === 'all_office' &&
    ['senior_lawyer', 'accountant'].includes(user.role) &&
    user.canViewFinancials !== false
  );
}

export function canManageFinances(user: UserProfile | null): boolean {
  return Boolean(
    user?.isActive && (user.role === 'owner' || (user.role === 'accountant' && user.scope === 'all_office'))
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
      (user.role === 'owner' || (['senior_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office'))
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
