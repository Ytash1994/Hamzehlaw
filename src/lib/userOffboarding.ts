import type {
  AiInteraction,
  CaseNote,
  Client,
  FinancialEntry,
  Hearing,
  Judgment,
  LegalCase,
  LegalDocument,
  LegalProcedure,
  OfficeTask,
  Opponent,
  PowerOfAttorney,
  UserProfile,
} from '../types/legal';
import type { CasePartySnapshot } from './partyAssignmentSync';

export type OffboardingMode = 'transfer' | 'delete_data';

export interface TransferScopes {
  cases: boolean;
  documents: boolean;
  parties: boolean; // clients, opponents, poas
  caseRecords: boolean; // hearings, procedures, judgments, caseNotes
  tasksAndFinances: boolean; // tasks, financialEntries
}

export const DEFAULT_TRANSFER_SCOPES: TransferScopes = {
  cases: true,
  documents: true,
  parties: true,
  caseRecords: true,
  tasksAndFinances: true,
};

export interface OffboardingSourceSnapshot {
  cases: LegalCase[];
  clients: Client[];
  opponents: Opponent[];
  poas: PowerOfAttorney[];
  documents: LegalDocument[];
  hearings: Hearing[];
  procedures: LegalProcedure[];
  judgments: Judgment[];
  caseNotes: CaseNote[];
  tasks: OfficeTask[];
  financialEntries: FinancialEntry[];
  aiInteractions: AiInteraction[];
}

export interface UserOffboardingCounts {
  cases: number;
  casesOwned: number;
  casesCreatedOnly: number;
  clients: number;
  opponents: number;
  poas: number;
  documents: number;
  hearings: number;
  procedures: number;
  judgments: number;
  caseNotes: number;
  tasks: number;
  financialEntries: number;
  aiInteractions: number;
  sharedClientsPreserved: number;
  sharedOpponentsPreserved: number;
  sharedPoasPreserved: number;
}

export interface UserOffboardingInventory {
  targetUid: string;
  /** All cases where target is assignedLawyerId, createdBy, or collaborator */
  casesToTransfer: LegalCase[];
  /** Cases directly assigned to target (eligible for purge in delete_data mode) */
  casesOwnedByTarget: LegalCase[];
  /** Cases created by target but assigned to another lawyer (preserved in delete_data mode) */
  casesCreatedOnlyByTarget: LegalCase[];
  clients: Client[];
  exclusiveClients: Client[];
  sharedClients: Client[];
  opponents: Opponent[];
  exclusiveOpponents: Opponent[];
  sharedOpponents: Opponent[];
  poas: PowerOfAttorney[];
  exclusivePoas: PowerOfAttorney[];
  sharedPoas: PowerOfAttorney[];
  documents: LegalDocument[];
  hearings: Hearing[];
  procedures: LegalProcedure[];
  judgments: Judgment[];
  caseNotes: CaseNote[];
  tasks: OfficeTask[];
  financialEntries: FinancialEntry[];
  aiInteractions: AiInteraction[];
  counts: UserOffboardingCounts;
  totalRecords: number;
}

export interface ExportedAttachmentBlob {
  attachmentId: string;
  documentId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  base64Data: string;
}

export interface UserOffboardingArchivePayload {
  schemaVersion: 'user-offboarding-archive-v1';
  exportedAt: string;
  exportedBy: {
    uid: string;
    email: string;
    fullName: string;
  };
  departingUser: UserProfile;
  counts: UserOffboardingCounts;
  records: {
    cases: LegalCase[];
    clients: Client[];
    opponents: Opponent[];
    poas: PowerOfAttorney[];
    documents: LegalDocument[];
    hearings: Hearing[];
    procedures: LegalProcedure[];
    judgments: Judgment[];
    caseNotes: CaseNote[];
    tasks: OfficeTask[];
    financialEntries: FinancialEntry[];
    aiInteractions: AiInteraction[];
  };
  localAttachments: ExportedAttachmentBlob[];
}

export function collectUserOffboardingInventory(
  targetUid: string,
  source: OffboardingSourceSnapshot
): UserOffboardingInventory {
  const casesToTransfer = source.cases.filter(
    (c) =>
      c.assignedLawyerId === targetUid ||
      c.createdBy === targetUid ||
      (c.collaboratorUserIds ?? []).includes(targetUid)
  );
  const casesOwnedByTarget = source.cases.filter((c) => c.assignedLawyerId === targetUid);
  const casesCreatedOnlyByTarget = source.cases.filter(
    (c) => c.createdBy === targetUid && c.assignedLawyerId !== targetUid
  );

  // All cases NOT owned by target (including restorable trashed cases) — ensures shared clients/opponents/POAs are never purged
  const ownedCaseIds = new Set(casesOwnedByTarget.map((c) => c.id));
  const remainingOfficeCases = source.cases.filter((c) => !ownedCaseIds.has(c.id));

  const sharedClientIds = new Set<string>();
  const sharedOpponentIds = new Set<string>();
  const sharedPoaIds = new Set<string>();
  for (const c of remainingOfficeCases) {
    if (c.clientId) sharedClientIds.add(c.clientId);
    for (const oppId of c.opponentIds ?? []) {
      if (oppId) sharedOpponentIds.add(oppId);
    }
    if (c.poaId) sharedPoaIds.add(c.poaId);
  }

  const clients = source.clients.filter(
    (cl) => cl.createdBy === targetUid || (cl.assignedLawyerIds ?? []).includes(targetUid)
  );
  const clientsCreatedByTarget = source.clients.filter((cl) => cl.createdBy === targetUid);
  const sharedClients = clientsCreatedByTarget.filter((cl) => sharedClientIds.has(cl.id));
  const exclusiveClients = clientsCreatedByTarget.filter((cl) => !sharedClientIds.has(cl.id));

  const opponents = source.opponents.filter(
    (op) => op.createdBy === targetUid || (op.assignedLawyerIds ?? []).includes(targetUid)
  );
  const opponentsCreatedByTarget = source.opponents.filter((op) => op.createdBy === targetUid);
  const sharedOpponents = opponentsCreatedByTarget.filter((op) => sharedOpponentIds.has(op.id));
  const exclusiveOpponents = opponentsCreatedByTarget.filter((op) => !sharedOpponentIds.has(op.id));

  const poas = source.poas.filter(
    (p) => p.createdBy === targetUid || (p.assignedLawyerIds ?? []).includes(targetUid)
  );
  const poasCreatedByTarget = source.poas.filter((p) => p.createdBy === targetUid);
  const sharedPoas = poasCreatedByTarget.filter((p) => sharedPoaIds.has(p.id));
  const exclusivePoas = poasCreatedByTarget.filter((p) => !sharedPoaIds.has(p.id));

  const documents = source.documents.filter(
    (d) => d.assignedLawyerId === targetUid || d.createdBy === targetUid
  );
  const hearings = source.hearings.filter(
    (h) => h.assignedLawyerId === targetUid || h.createdBy === targetUid
  );
  const procedures = source.procedures.filter(
    (p) => p.assignedLawyerId === targetUid || p.createdBy === targetUid
  );
  const judgments = source.judgments.filter(
    (j) => j.assignedLawyerId === targetUid || j.createdBy === targetUid
  );
  const caseNotes = source.caseNotes.filter(
    (n) => n.assignedLawyerId === targetUid || n.createdBy === targetUid
  );
  const tasks = source.tasks.filter(
    (t) => t.assignedToUserId === targetUid || t.assignedByUserId === targetUid
  );
  const financialEntries = source.financialEntries.filter((f) => f.createdBy === targetUid);
  const aiInteractions = source.aiInteractions.filter((a) => a.userId === targetUid);

  const counts: UserOffboardingCounts = {
    cases: casesToTransfer.length,
    casesOwned: casesOwnedByTarget.length,
    casesCreatedOnly: casesCreatedOnlyByTarget.length,
    clients: clients.length,
    opponents: opponents.length,
    poas: poas.length,
    documents: documents.length,
    hearings: hearings.length,
    procedures: procedures.length,
    judgments: judgments.length,
    caseNotes: caseNotes.length,
    tasks: tasks.length,
    financialEntries: financialEntries.length,
    aiInteractions: aiInteractions.length,
    sharedClientsPreserved: sharedClients.length,
    sharedOpponentsPreserved: sharedOpponents.length,
    sharedPoasPreserved: sharedPoas.length,
  };

  const totalRecords =
    counts.cases +
    counts.clients +
    counts.opponents +
    counts.poas +
    counts.documents +
    counts.hearings +
    counts.procedures +
    counts.judgments +
    counts.caseNotes +
    counts.tasks +
    counts.financialEntries +
    counts.aiInteractions;

  return {
    targetUid,
    casesToTransfer,
    casesOwnedByTarget,
    casesCreatedOnlyByTarget,
    clients,
    exclusiveClients,
    sharedClients,
    opponents,
    exclusiveOpponents,
    sharedOpponents,
    poas,
    exclusivePoas,
    sharedPoas,
    documents,
    hearings,
    procedures,
    judgments,
    caseNotes,
    tasks,
    financialEntries,
    aiInteractions,
    counts,
    totalRecords,
  };
}

export function computeTransferredCaseUpdate(
  c: LegalCase,
  targetUid: string,
  recipient: Pick<UserProfile, 'uid' | 'fullName'>
): {
  changed: boolean;
  casePayload: Record<string, unknown>;
  nextCaseSnapshot: CasePartySnapshot;
} {
  const isAssignedToTarget = c.assignedLawyerId === targetUid;
  const isCreatedByTarget = c.createdBy === targetUid;
  const hasCollaboratorTarget = (c.collaboratorUserIds ?? []).includes(targetUid);

  const nextAssignedLawyerId = isAssignedToTarget ? recipient.uid : c.assignedLawyerId;
  const nextAssignedLawyerName = isAssignedToTarget ? recipient.fullName : c.assignedLawyerName;
  const nextCreatedBy = isCreatedByTarget ? recipient.uid : c.createdBy;
  const nextCollaborators = hasCollaboratorTarget
    ? Array.from(
        new Set(
          (c.collaboratorUserIds ?? [])
            .map((id) => (id === targetUid ? recipient.uid : id))
            .filter((id) => id && id !== nextAssignedLawyerId)
        )
      ).slice(0, 5)
    : c.collaboratorUserIds;

  const casePayload: Record<string, unknown> = {};
  if (isAssignedToTarget) {
    casePayload.assignedLawyerId = nextAssignedLawyerId;
    casePayload.assignedLawyerName = nextAssignedLawyerName;
  }
  if (isCreatedByTarget) {
    casePayload.createdBy = nextCreatedBy;
  }
  if (hasCollaboratorTarget) {
    casePayload.collaboratorUserIds = nextCollaborators ?? [];
  }

  const nextCaseSnapshot: CasePartySnapshot = {
    id: c.id,
    clientId: c.clientId,
    opponentIds: c.opponentIds,
    poaId: c.poaId,
    assignedLawyerId: nextAssignedLawyerId,
    status: c.status,
    isDeleted: c.isDeleted,
  };

  return {
    changed: Object.keys(casePayload).length > 0,
    casePayload,
    nextCaseSnapshot,
  };
}

export function buildUserOffboardingArchivePayload(params: {
  actor: Pick<UserProfile, 'uid' | 'email' | 'fullName'>;
  departingUser: UserProfile;
  inventory: UserOffboardingInventory;
  localAttachments?: ExportedAttachmentBlob[];
  exportedAt?: string;
}): UserOffboardingArchivePayload {
  const { actor, departingUser, inventory, localAttachments = [], exportedAt = new Date().toISOString() } = params;
  return {
    schemaVersion: 'user-offboarding-archive-v1',
    exportedAt,
    exportedBy: {
      uid: actor.uid,
      email: actor.email,
      fullName: actor.fullName,
    },
    departingUser,
    counts: inventory.counts,
    records: {
      cases: inventory.casesToTransfer,
      clients: inventory.clients,
      opponents: inventory.opponents,
      poas: inventory.poas,
      documents: inventory.documents,
      hearings: inventory.hearings,
      procedures: inventory.procedures,
      judgments: inventory.judgments,
      caseNotes: inventory.caseNotes,
      tasks: inventory.tasks,
      financialEntries: inventory.financialEntries,
      aiInteractions: inventory.aiInteractions,
    },
    localAttachments,
  };
}
