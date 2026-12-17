import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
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
} from '../src/types/legal';
import {
  buildUserOffboardingArchivePayload,
  collectUserOffboardingInventory,
  computeTransferredCaseUpdate,
} from '../src/lib/userOffboarding';

const departingTrainee: UserProfile = {
  uid: 'trainee_old',
  email: 'old.trainee@hamza-law.jo',
  fullName: 'المتدرب طارق',
  role: 'associate_lawyer',
  scope: 'assigned_only',
  isActive: true,
};

const incomingTrainee: UserProfile = {
  uid: 'trainee_new',
  email: 'new.trainee@hamza-law.jo',
  fullName: 'المتدربة سارة',
  role: 'associate_lawyer',
  scope: 'assigned_only',
  isActive: true,
};

const adminActor: UserProfile = {
  uid: 'admin_uid',
  email: 'xtashtoush@gmail.com',
  fullName: 'مدير الصيانة والنظام (Admin)',
  role: 'owner',
  scope: 'all_office',
  isActive: true,
};

describe('User Offboarding Inventory, Transfer Planning, and Pre-Delete Backup Archive', () => {
  const exclusiveClient: Client = {
    id: 'cli_exclusive',
    clientCode: 'C-101',
    clientType: 'individual',
    fullName: 'موكل خاص بالمتدرب',
    phone: '0790000001',
    status: 'active',
    assignedLawyerIds: ['trainee_old'],
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const sharedClient: Client = {
    id: 'cli_shared',
    clientCode: 'C-102',
    clientType: 'company',
    fullName: 'شركة مشتركة مع المحامي حمزه',
    phone: '0790000002',
    status: 'active',
    assignedLawyerIds: ['trainee_old', 'hamza_uid'],
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const exclusivePoa: PowerOfAttorney = {
    id: 'poa_exclusive',
    poaNumber: 'POA-1',
    poaType: 'special_case',
    clientId: 'cli_exclusive',
    clientNameSnapshot: exclusiveClient.fullName,
    notaryOffice: 'كاتب عدل عمّان',
    issueDate: '2026-01-01',
    status: 'active',
    assignedLawyerIds: ['trainee_old'],
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const sharedOpponent: Opponent = {
    id: 'opp_shared',
    fullName: 'خصم مشترك',
    opponentType: 'individual',
    assignedLawyerIds: ['trainee_old', 'hamza_uid'],
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const traineeOwnedCase: LegalCase = {
    id: 'case_trainee',
    caseNumber: '123/2026',
    internalFileNumber: 'INT-123',
    title: 'دعوى حقوقية',
    caseType: 'civil',
    courtLevel: 'first_instance',
    courtName: 'بداية عمّان',
    clientId: 'cli_exclusive',
    clientNameSnapshot: exclusiveClient.fullName,
    clientRole: 'plaintiff',
    opponentIds: ['opp_shared'],
    assignedLawyerId: 'trainee_old',
    assignedLawyerName: 'المتدرب طارق',
    collaboratorUserIds: ['hamza_uid'],
    poaId: 'poa_exclusive',
    registrationDate: '2026-02-01',
    status: 'active',
    confidentialityLevel: 'normal',
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const hamzaCaseCreatedByTrainee: LegalCase = {
    id: 'case_hamza',
    caseNumber: '456/2026',
    internalFileNumber: 'INT-456',
    title: 'دعوى تجارية',
    caseType: 'commercial',
    courtLevel: 'first_instance',
    courtName: 'بداية عمّان',
    clientId: 'cli_shared',
    clientNameSnapshot: sharedClient.fullName,
    clientRole: 'plaintiff',
    opponentIds: ['opp_shared'],
    assignedLawyerId: 'hamza_uid',
    assignedLawyerName: 'حمزه الشرعة',
    collaboratorUserIds: ['trainee_old', 'trainee_new'],
    registrationDate: '2026-03-01',
    status: 'active',
    confidentialityLevel: 'normal',
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const traineeDoc: LegalDocument = {
    id: 'doc_1',
    caseId: 'case_trainee',
    assignedLawyerId: 'trainee_old',
    title: 'لائحة دعوى',
    category: 'pleading',
    version: 1,
    confidentialityLevel: 'normal',
    storageMode: 'external_link',
    aiStatus: 'never_sent',
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const traineeHearing: Hearing = {
    id: 'hear_1',
    caseId: 'case_trainee',
    assignedLawyerId: 'trainee_old',
    hearingDate: '2026-05-10',
    hearingTime: '09:00',
    purpose: 'تبادل لوائح',
    status: 'scheduled',
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const traineeProcedure: LegalProcedure = {
    id: 'proc_1',
    caseId: 'case_trainee',
    assignedLawyerId: 'trainee_old',
    procedureType: 'filing',
    title: 'تقديم بينات',
    dueDate: '2026-05-15',
    isStatutoryDeadline: true,
    status: 'pending',
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const traineeJudgment: Judgment = {
    id: 'judg_1',
    caseId: 'case_trainee',
    assignedLawyerId: 'trainee_old',
    judgmentNumber: 'J-10',
    issueDate: '2026-06-01',
    courtName: 'بداية عمّان',
    rulingType: 'preliminary',
    outcome: 'favorable',
    rulingSummary: 'قرار تمهيدي',
    isAppealable: false,
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const traineeNote: CaseNote = {
    id: 'note_1',
    caseId: 'case_trainee',
    assignedLawyerId: 'trainee_old',
    content: 'ملاحظة متابعة',
    visibility: 'case_team',
    isPinned: false,
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const traineeTask: OfficeTask = {
    id: 'task_1',
    title: 'مراجعة قلم المحكمة',
    caseId: 'case_trainee',
    assignedToUserId: 'trainee_old',
    assignedToName: 'المتدرب طارق',
    assignedByUserId: 'admin_uid',
    priority: 'high',
    dueDate: '2026-05-12',
    status: 'todo',
    isDeleted: false,
  };

  const traineeFinance: FinancialEntry = {
    id: 'fin_1',
    entryType: 'court_expense',
    caseId: 'case_trainee',
    amountJod: 35,
    entryDate: '2026-04-01',
    paymentMethod: 'cash',
    description: 'رسم تبليغ',
    isReimbursableByClient: true,
    isDeleted: false,
    createdBy: 'trainee_old',
  };

  const inventory = collectUserOffboardingInventory('trainee_old', {
    cases: [traineeOwnedCase, hamzaCaseCreatedByTrainee],
    clients: [exclusiveClient, sharedClient],
    opponents: [sharedOpponent],
    poas: [exclusivePoa],
    documents: [traineeDoc],
    hearings: [traineeHearing],
    procedures: [traineeProcedure],
    judgments: [traineeJudgment],
    caseNotes: [traineeNote],
    tasks: [traineeTask],
    financialEntries: [traineeFinance],
    aiInteractions: [],
  });

  it('accurately inventories all user records and separates shared office entities from exclusive ones', () => {
    assert.equal(inventory.counts.cases, 2);
    assert.equal(inventory.counts.casesOwned, 1);
    assert.equal(inventory.counts.casesCreatedOnly, 1);
    assert.equal(inventory.exclusiveClients.map((c) => c.id).join(','), 'cli_exclusive');
    assert.equal(inventory.sharedClients.map((c) => c.id).join(','), 'cli_shared');
    assert.equal(inventory.sharedOpponents.map((o) => o.id).join(','), 'opp_shared');
    assert.equal(inventory.exclusivePoas.map((p) => p.id).join(','), 'poa_exclusive');
    assert.equal(inventory.counts.documents, 1);
    assert.equal(inventory.counts.hearings, 1);
    assert.equal(inventory.counts.procedures, 1);
    assert.equal(inventory.counts.judgments, 1);
    assert.equal(inventory.counts.caseNotes, 1);
    assert.equal(inventory.counts.tasks, 1);
    assert.equal(inventory.counts.financialEntries, 1);
    assert.equal(inventory.counts.sharedClientsPreserved, 1);
    assert.equal(inventory.counts.sharedOpponentsPreserved, 1);
  });

  it('computes clean case ownership transfer payloads and deduplicates collaborator IDs', () => {
    const ownedTransfer = computeTransferredCaseUpdate(traineeOwnedCase, 'trainee_old', incomingTrainee);
    assert.equal(ownedTransfer.changed, true);
    assert.equal(ownedTransfer.casePayload.assignedLawyerId, 'trainee_new');
    assert.equal(ownedTransfer.casePayload.assignedLawyerName, 'المتدربة سارة');
    assert.equal(ownedTransfer.casePayload.createdBy, 'trainee_new');
    assert.equal(ownedTransfer.nextCaseSnapshot.assignedLawyerId, 'trainee_new');

    const collabTransfer = computeTransferredCaseUpdate(
      hamzaCaseCreatedByTrainee,
      'trainee_old',
      incomingTrainee
    );
    assert.equal(collabTransfer.changed, true);
    assert.equal(collabTransfer.casePayload.assignedLawyerId, undefined);
    assert.equal(collabTransfer.casePayload.createdBy, 'trainee_new');
    assert.deepEqual(collabTransfer.casePayload.collaboratorUserIds, ['trainee_new']);
  });

  it('builds a complete JSON archive payload before deletion/transfer', () => {
    const archive = buildUserOffboardingArchivePayload({
      actor: adminActor,
      departingUser: departingTrainee,
      inventory,
      localAttachments: [
        {
          attachmentId: 'att_1',
          documentId: 'doc_1',
          name: 'pleading.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 12,
          base64Data: 'JVBERi0xLjQ=',
        },
      ],
      exportedAt: '2026-12-16T12:00:00.000Z',
    });

    assert.equal(archive.schemaVersion, 'user-offboarding-archive-v1');
    assert.equal(archive.departingUser.uid, 'trainee_old');
    assert.equal(archive.records.cases.length, 2);
    assert.equal(archive.records.documents.length, 1);
    assert.equal(archive.records.poas.length, 1);
    assert.equal(archive.localAttachments.length, 1);
  });
});
