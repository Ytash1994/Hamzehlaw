import type { AiTaskType, ModuleId, UserProfile } from '../types/legal';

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
      return true; // Accountant sees only receipt docs
    case 'finances':
      return role === 'senior_lawyer' || role === 'accountant' || role === 'secretary';
    case 'users':
      return role === 'senior_lawyer';
    case 'ai_assistant':
      return role !== 'accountant' && user.canUseAi !== false;
    case 'audit_logs':
    case 'settings':
      return false;
    default:
      return false;
  }
}

export function canCreateClient(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && ['owner', 'senior_lawyer', 'secretary'].includes(user.role));
}

export function canEditClient(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && ['owner', 'senior_lawyer', 'secretary'].includes(user.role));
}

export function canCreateCase(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && ['owner', 'senior_lawyer', 'secretary'].includes(user.role));
}

export function canManageFinances(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && ['owner', 'accountant'].includes(user.role));
}

export function canAddCourtExpense(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && ['owner', 'accountant', 'secretary'].includes(user.role));
}

export function canSoftDelete(user: UserProfile | null): boolean {
  return Boolean(user?.isActive && ['owner', 'senior_lawyer'].includes(user.role));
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
