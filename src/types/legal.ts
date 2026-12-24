export type UserRole =
  | 'owner'
  | 'senior_lawyer'
  | 'second_lawyer'
  | 'associate_lawyer'
  | 'secretary'
  | 'accountant';
/** @deprecated Legacy organizational rank kept optional only for old backup payload compatibility */
export type ProfessionalRank = 'senior_trainee' | 'second_lawyer' | 'associate_trainee';
export type AccessScope = 'all_office' | 'assigned_only';

export type ModuleId =
  | 'dashboard'
  | 'clients'
  | 'cases'
  | 'hearings'
  | 'procedures'
  | 'documents'
  | 'poa'
  | 'moj_studio'
  | 'tasks'
  | 'finances'
  | 'reports'
  | 'users'
  | 'ai_assistant'
  | 'audit_logs'
  | 'settings';

export type ClientType = 'individual' | 'company' | 'government';
export type ClientStatus = 'active' | 'inactive' | 'archived';

export type CaseType =
  | 'civil'
  | 'commercial'
  | 'criminal'
  | 'labor'
  | 'execution'
  | 'administrative'
  | 'sharia'
  | 'rent'
  | 'tax_customs'
  | 'arbitration'
  | 'consultation';

export type CourtLevel =
  | 'magistrate'
  | 'first_instance'
  | 'appeal'
  | 'cassation'
  | 'administrative'
  | 'high_admin'
  | 'execution'
  | 'major_felonies'
  | 'sharia'
  | 'arbitration';

export type ClientRoleInCase =
  | 'plaintiff'
  | 'defendant'
  | 'appellant'
  | 'appellee'
  | 'creditor'
  | 'debtor'
  | 'complainant'
  | 'accused';

export type CaseStatus =
  | 'preparing'
  | 'active'
  | 'postponed'
  | 'reserved_for_judgment'
  | 'judgment_issued'
  | 'under_appeal'
  | 'in_execution'
  | 'closed'
  | 'archived';

export type ConfidentialityLevel = 'normal' | 'restricted' | 'owner_only';
export type HearingStatus = 'scheduled' | 'attended' | 'postponed' | 'cancelled';
export type ProcedureType =
  | 'filing'
  | 'notification'
  | 'memorandum'
  | 'evidence'
  | 'appeal_deadline'
  | 'execution_action'
  | 'police_prosecution'
  | 'other';
export type ProcedureStatus = 'pending' | 'in_progress' | 'completed' | 'overdue' | 'cancelled';
export type DocumentCategory =
  | 'pleading'
  | 'evidence'
  | 'contract'
  | 'poa'
  | 'judgment'
  | 'notification'
  | 'correspondence'
  | 'id_document'
  | 'receipt'
  | 'ai_draft'
  | 'other';
export type StorageMode = 'external_link' | 'physical_archive_ref' | 'firebase_storage';
export type DocumentAiStatus = 'never_sent' | 'analyzed_redacted' | 'analyzed_with_consent';
export type RulingType = 'final' | 'preliminary' | 'in_absentia' | 'contested' | 'settlement';
export type RulingOutcome = 'favorable' | 'partially_favorable' | 'unfavorable' | 'dismissed' | 'settled';
export type NoteVisibility = 'case_team' | 'lawyers_only' | 'owner_only';
export type TimelineEventType =
  | 'case_created'
  | 'status_changed'
  | 'hearing_added'
  | 'hearing_completed'
  | 'procedure_added'
  | 'procedure_completed'
  | 'document_added'
  | 'judgment_issued'
  | 'financial_entry'
  | 'poa_linked'
  | 'note_added';
export type PoaType = 'general' | 'special_case' | 'private_transaction';
export type PoaStatus = 'active' | 'expired' | 'revoked';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'done' | 'cancelled';
export type FinancialEntryType = 'fee_agreement' | 'fee_payment' | 'court_expense' | 'office_expense' | 'refund';
export type PaymentMethod = 'cash' | 'bank_transfer' | 'cheque' | 'cliq' | 'other';
export type AiTaskType =
  | 'summarize_pdf'
  | 'extract_info'
  | 'analyze_facts'
  | 'draft_memo'
  | 'summarize_judgment'
  | 'office_search'
  | 'jordan_legislation'
  | 'admin_report';
export type AuditAction =
  | 'create'
  | 'update'
  | 'soft_delete'
  | 'restore'
  | 'permanent_purge'
  | 'export'
  | 'backup'
  | 'ai_send'
  | 'permission_change'
  | 'login'
  | 'conflict_check';

export interface OfficeSettings {
  id: string;
  officeName: string;
  appDisplayName: string;
  barAssociationNumber?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  taxNumber?: string;
  currency: 'JOD';
  trashRetentionDays?: number;
  closedCaseArchiveYears?: number;
  auditLogRetentionYears?: number;
  aiEnabled: boolean;
  aiRequirePiiRedaction: boolean;
  aiAllowLegislationWebSearch?: boolean;
  aiCrossBorderNoticeAccepted?: boolean;
  storageMode: 'spark_metadata_only' | 'firebase_storage';
  lastBackupAt?: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

export type BackupStorageTargetKind =
  | 'local_persistent'
  | 'local_with_secondary_mirror'
  | 'ephemeral_runner'
  | 'browser_local_encrypted';

export type BackupRunMode = 'manual' | 'daily_scheduled' | 'daily_auto_activity';

export type BackupRunStatus =
  | 'running'
  | 'verified_approved'
  | 'verified_superseded'
  | 'failed'
  | 'aborted_conflict';

export interface BackupOperationalStatus {
  id: string;
  lastBackupAt?: string;
  lastBackupStatus?: 'success' | 'partial_success' | 'failed';
  lastBackupMode?: BackupRunMode;
  lastBackupFileName?: string;
  lastBackupChecksum?: string;
  lastBackupRecordCount?: number;
  lastBackupError?: string;
  lastDailyBackupAt?: string;
  dailyBackupRetainedCount?: number;
  storageTargetKind?: BackupStorageTargetKind;
  storageLocationHint?: string;
  secondaryMirrorStatus?: 'not_configured' | 'success' | 'failed';
  secondaryMirrorLastSuccessAt?: string;
  secondaryMirrorError?: string;
  // Authoritative latest verified & approved backup metadata (never overwritten by failed or stale runs)
  approvedBackupId?: string;
  approvedBackupDateAmman?: string;
  approvedCompletedAtMs?: number;
  approvedCompletedAtIso?: string;
  approvedChecksum?: string;
  approvedEnvelopeSha256?: string;
  approvedFileName?: string;
  approvedRecordCount?: number;
  approvedAttachmentCount?: number;
  approvedTotalBytes?: number;
  approvedAppVersion?: string;
  approvedSchemaVersion?: string;
  approvedMode?: BackupRunMode;
  // Last attempt tracking (separate from approved backup so failure never hides/replaces valid backup)
  lastAttemptBackupId?: string;
  lastAttemptDateAmman?: string;
  lastAttemptStartedAt?: string;
  lastAttemptFinishedAt?: string;
  lastAttemptStatus?: BackupRunStatus;
  lastAttemptMode?: BackupRunMode;
  updatedAt?: unknown;
  updatedBy?: string;
}

export interface BackupDailyLockRecord {
  id: string;
  lockId: string;
  backupId: string;
  ammanDate: string;
  holderUid: string;
  holderDeviceId: string;
  status: 'in_progress' | 'released';
  startedAt?: unknown;
  startedAtMs: number;
  expiresAtMs: number;
  releasedAtMs?: number;
  updatedAt?: unknown;
  updatedBy: string;
}

export interface BackupRunRecord {
  id: string;
  backupId: string;
  ammanDate: string;
  mode: BackupRunMode;
  status: BackupRunStatus;
  deviceId?: string;
  startedAt?: unknown;
  startedAtIso: string;
  startedAtMs: number;
  completedAtIso?: string;
  completedAtMs?: number;
  recordCount?: number;
  attachmentCount?: number;
  totalBytes?: number;
  payloadSha256?: string;
  envelopeSha256?: string;
  fileName?: string;
  appVersion?: string;
  schemaVersion?: string;
  errorMessage?: string;
  updatedAt?: unknown;
  createdBy: string;
  updatedBy: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  /** @deprecated Legacy organizational rank — unified directly into UserRole */
  professionalRank?: ProfessionalRank;
  scope: AccessScope;
  isActive: boolean;
  barNumber?: string;
  phone?: string;
  canExport?: boolean;
  canUseAi?: boolean;
  canViewFinancials?: boolean;
  canManageBackups?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserInvite {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  /** @deprecated Legacy organizational rank — unified directly into UserRole */
  professionalRank?: ProfessionalRank;
  scope: AccessScope;
  isActive: boolean;
  canExport?: boolean;
  canUseAi?: boolean;
  canViewFinancials?: boolean;
  canManageBackups?: boolean;
  invitedBy: string;
  createdAt?: unknown;
}

export interface Client {
  id: string;
  clientCode: string;
  clientType: ClientType;
  fullName: string;
  nationalOrCommercialId?: string;
  phone?: string;
  secondaryPhone?: string;
  email?: string;
  address?: string;
  city?: string;
  representativeName?: string;
  notes?: string;
  status: ClientStatus;
  assignedLawyerIds?: string[];
  isDeleted: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface Opponent {
  id: string;
  fullName: string;
  opponentType: ClientType;
  nationalOrCommercialId?: string;
  phone?: string;
  address?: string;
  opposingLawyerName?: string;
  opposingLawyerPhone?: string;
  assignedLawyerIds?: string[];
  isDeleted: boolean;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface LegalCase {
  id: string;
  caseNumber: string;
  internalFileNumber: string;
  title: string;
  caseType: CaseType;
  courtLevel: CourtLevel;
  courtName: string;
  chamberName?: string;
  clientId: string;
  clientNameSnapshot: string;
  clientRole: ClientRoleInCase;
  additionalClientIds?: string[];
  additionalClientNamesSnapshot?: string[];
  opponentIds?: string[];
  opponentNamesSnapshot?: string[];
  assignedLawyerId: string;
  assignedLawyerName: string;
  collaboratorUserIds?: string[];
  poaId?: string;
  registrationDate: string;
  status: CaseStatus;
  confidentialityLevel: ConfidentialityLevel;
  claimAmountJod?: number;
  agreedFeesJod?: number;
  factsSummary?: string;
  nextHearingDate?: string;
  isDeleted: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface Hearing {
  id: string;
  caseId: string;
  caseNumberSnapshot?: string;
  caseTitleSnapshot?: string;
  clientNameSnapshot?: string;
  courtNameSnapshot?: string;
  caseConfidentialityLevel?: ConfidentialityLevel;
  assignedLawyerId: string;
  hearingDate: string;
  hearingTime: string;
  hallOrJudge?: string;
  purpose: string;
  status: HearingStatus;
  minutesSummary?: string;
  nextHearingDate?: string;
  isDeleted: boolean;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface LegalProcedure {
  id: string;
  caseId: string;
  caseNumberSnapshot?: string;
  caseConfidentialityLevel?: ConfidentialityLevel;
  assignedLawyerId: string;
  procedureType: ProcedureType;
  title: string;
  description?: string;
  dueDate: string;
  isStatutoryDeadline: boolean;
  status: ProcedureStatus;
  completedAt?: string;
  isDeleted: boolean;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface DocumentAttachmentMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageKind: 'local_device' | 'external_link';
  externalUrl?: string;
}

export interface LegalDocument {
  id: string;
  caseId?: string;
  caseNumberSnapshot?: string;
  clientId?: string;
  assignedLawyerId?: string;
  title: string;
  category: DocumentCategory;
  version: number;
  confidentialityLevel: ConfidentialityLevel;
  storageMode: StorageMode;
  storagePathOrUrl?: string;
  fileName?: string;
  mimeType?: string;
  attachmentsJson?: string;
  extractedTextSummary?: string;
  aiStatus: DocumentAiStatus;
  retentionUntil?: string;
  isDeleted: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface Judgment {
  id: string;
  caseId: string;
  caseConfidentialityLevel?: ConfidentialityLevel;
  assignedLawyerId: string;
  judgmentNumber: string;
  issueDate: string;
  courtName: string;
  rulingType: RulingType;
  outcome: RulingOutcome;
  rulingSummary: string;
  isAppealable: boolean;
  appealDeadline?: string;
  isDeleted: boolean;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface CaseNote {
  id: string;
  caseId: string;
  caseConfidentialityLevel?: ConfidentialityLevel;
  assignedLawyerId: string;
  content: string;
  visibility: NoteVisibility;
  isPinned: boolean;
  isDeleted: boolean;
  createdAt?: unknown;
  createdBy: string;
  createdByName?: string;
  updatedAt?: unknown;
}

export interface CaseTimelineEvent {
  id: string;
  caseId: string;
  caseConfidentialityLevel?: ConfidentialityLevel;
  assignedLawyerId: string;
  eventType: TimelineEventType;
  entityId?: string;
  summaryAr: string;
  actorId: string;
  actorName: string;
  originalActorId?: string;
  restoredByActorId?: string;
  occurredAt?: unknown;
}

export interface PowerOfAttorney {
  id: string;
  poaNumber: string;
  poaType: PoaType;
  clientId: string;
  clientNameSnapshot: string;
  notaryOffice: string;
  issueDate: string;
  expiryDate?: string;
  status: PoaStatus;
  scopeSummary?: string;
  linkedCaseIds?: string[];
  assignedLawyerIds?: string[];
  isDeleted: boolean;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface OfficeTask {
  id: string;
  title: string;
  description?: string;
  caseId?: string;
  caseNumberSnapshot?: string;
  caseConfidentialityLevel?: ConfidentialityLevel;
  clientId?: string;
  assignedToUserId: string;
  assignedToName?: string;
  assignedByUserId: string;
  priority: TaskPriority;
  dueDate: string;
  status: TaskStatus;
  isDeleted: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FinancialEntry {
  id: string;
  entryType: FinancialEntryType;
  caseId?: string;
  caseNumberSnapshot?: string;
  clientId?: string;
  clientNameSnapshot?: string;
  amountJod: number;
  entryDate: string;
  paymentMethod: PaymentMethod;
  receiptNumber?: string;
  description: string;
  isReimbursableByClient: boolean;
  isDeleted: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt?: unknown;
  createdBy: string;
  updatedAt?: unknown;
}

export interface AiInteraction {
  id: string;
  userId: string;
  userName?: string;
  userRole: string;
  taskType: AiTaskType;
  caseId?: string;
  piiRedacted: boolean;
  explicitConsentConfirmed: boolean;
  promptSummary: string;
  responseDraftMarkdown: string;
  isUnverifiedDraft: boolean;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorEmail: string;
  actorName?: string;
  actorRole: string;
  action: AuditAction;
  resourceType: string;
  resourceId: string;
  summaryAr: string;
  timestamp?: unknown;
}

export interface OfficeDataBundle {
  settings: OfficeSettings | null;
  backupStatus?: BackupOperationalStatus | null;
  users: UserProfile[];
  invites: UserInvite[];
  clients: Client[];
  opponents: Opponent[];
  cases: LegalCase[];
  hearings: Hearing[];
  procedures: LegalProcedure[];
  documents: LegalDocument[];
  judgments: Judgment[];
  caseNotes: CaseNote[];
  timeline: CaseTimelineEvent[];
  poas: PowerOfAttorney[];
  tasks: OfficeTask[];
  financialEntries: FinancialEntry[];
  aiInteractions: AiInteraction[];
  auditLogs: AuditLog[];
}

export interface ModuleNavigationOptions {
  settingsTab?: 'general' | 'trash' | 'backup';
  casesStatus?: 'all' | 'active' | 'postponed' | 'reserved_for_judgment' | 'closed' | 'archived';
  clientsTab?: 'clients' | 'opponents' | 'conflict';
  hearingsView?: 'list' | 'calendar';
  proceduresFilter?: 'all' | 'open' | 'statutory' | 'completed';
  documentsCategory?: 'all' | DocumentCategory;
  financesType?: 'all' | FinancialEntryType;
  poasStatus?: 'all' | PoaStatus;
  openCreate?: boolean;
  openCalculator?: boolean;
  submenuKey?: string;
  mojTab?: 'overview' | 'studio' | 'contracts' | 'parser' | 'manuals';
  mojPreloadCaseId?: string;
  mojTrack?: import('../law2/types').MojServiceTrack;
}

