import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  getDocs,
  collection,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import {
  BACKUP_FORMAT_V3,
  BackupSecurityError,
  formatAmmanDateKey,
  MIN_ALLOWED_PBKDF2_ITERATIONS,
  sha256BytesHex,
  verifyAndDecryptBackup,
} from '../../src/lib/backupEngine';
import {
  BackupRestorePartialError,
  exportCompleteBackupSourceFromDb,
  previewCompleteRestoreImpact,
  restoreCompleteBackup,
} from '../../src/lib/firestoreService';
import {
  acquireDailyBackupLock,
  commitVerifiedBackupPromotion,
  getAuthoritativeServerTime,
  runActivityTriggeredDailyBackup,
  shouldTriggerAutoDailyBackupForToday,
  type AuthoritativeServerTime,
} from '../../src/lib/autoDailyBackupManager';
import { createInMemoryBackupArchiveStore } from '../../src/lib/localBackupArchiveDb';
import {
  AttachmentsVaultPartialImportError,
  type LocalAttachmentVaultStore,
} from '../../src/lib/attachmentsVault';
import type { StoredLocalFile } from '../../src/lib/localAttachmentsDb';
import type { UserProfile } from '../../src/types/legal';

const PROJECT_ID = 'demo-hamzehlaw';
const TEST_PASSPHRASE = 'Emulator-Complete-Backup-2026!#';

let testEnv: RulesTestEnvironment;

const OWNER_PROFILE: UserProfile = {
  uid: 'owner_uid',
  email: 'xtashtoush@gmail.com',
  fullName: 'المحامي الرئيسي الاختباري',
  role: 'owner',
  scope: 'all_office',
  isActive: true,
  canExport: true,
  canUseAi: true,
  canViewFinancials: true,
};

const SENIOR_PROFILE: UserProfile = {
  uid: 'senior_1',
  email: 'senior@test.hamzehlaw.local',
  fullName: 'محامٍ أقدم اختباري',
  role: 'senior_lawyer',
  scope: 'all_office',
  isActive: true,
  canExport: true,
  canUseAi: true,
  canViewFinancials: true,
};

const ASSOC_PROFILE: UserProfile = {
  uid: 'assoc_1',
  email: 'assoc@test.hamzehlaw.local',
  fullName: 'محامٍ متدرب اختباري',
  role: 'associate_lawyer',
  scope: 'assigned_only',
  isActive: true,
  canExport: false,
  canUseAi: true,
  canViewFinancials: false,
};

const SECRETARY_PROFILE: UserProfile = {
  uid: 'sec_1',
  email: 'sec@test.hamzehlaw.local',
  fullName: 'سكرتيرة اختبارية',
  role: 'secretary',
  scope: 'all_office',
  isActive: true,
  canExport: false,
  canUseAi: true,
  canViewFinancials: false,
};

const ACCOUNTANT_PROFILE: UserProfile = {
  uid: 'acc_1',
  email: 'acc@test.hamzehlaw.local',
  fullName: 'محاسب اختباري',
  role: 'accountant',
  scope: 'all_office',
  isActive: true,
  canExport: true,
  canUseAi: false,
  canViewFinancials: true,
};

function createInMemoryAttachmentsStore(initial: StoredLocalFile[] = []): LocalAttachmentVaultStore {
  const map = new Map<string, StoredLocalFile>();
  for (const item of initial) {
    map.set(item.id, item);
  }
  return {
    async listAll() {
      return Array.from(map.values());
    },
    async getById(id: string) {
      return map.get(id) ?? null;
    },
    async put(record: StoredLocalFile) {
      map.set(record.id, record);
    },
  };
}

function makeSyntheticAttachments(): {
  store: LocalAttachmentVaultStore;
  rawBytesById: Map<string, Uint8Array>;
} {
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x31, 0x32, 0x33]);
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xde, 0xad, 0xbe, 0xef]);
  const txtBytes = new TextEncoder().encode('مرفق نصي اختباري — Hamzehlaw Complete Backup');

  const files: StoredLocalFile[] = [
    {
      id: 'att_pdf_01',
      name: 'مذكرة_دفاع_اختبارية.pdf',
      mimeType: 'application/pdf',
      sizeBytes: pdfBytes.byteLength,
      savedAt: '2026-06-10T08:00:00.000Z',
      blob: new Blob([pdfBytes], { type: 'application/pdf' }),
    },
    {
      id: 'att_png_02',
      name: 'صورة_وكالة_اختبارية.png',
      mimeType: 'image/png',
      sizeBytes: pngBytes.byteLength,
      savedAt: '2026-06-10T08:05:00.000Z',
      blob: new Blob([pngBytes], { type: 'image/png' }),
    },
    {
      id: 'att_txt_03',
      name: 'ملاحظات_جلسة.txt',
      mimeType: 'text/plain',
      sizeBytes: txtBytes.byteLength,
      savedAt: '2026-06-10T08:10:00.000Z',
      blob: new Blob([txtBytes], { type: 'text/plain' }),
    },
  ];

  const rawBytesById = new Map<string, Uint8Array>([
    ['att_pdf_01', pdfBytes],
    ['att_png_02', pngBytes],
    ['att_txt_03', txtBytes],
  ]);

  return { store: createInMemoryAttachmentsStore(files), rawBytesById };
}

function makeServerTime(iso: string): AuthoritativeServerTime {
  const ms = Date.parse(iso);
  return {
    serverEpochMs: ms,
    serverIso: new Date(ms).toISOString(),
    ammanDate: formatAmmanDateKey(ms),
    source: 'injected_test_clock',
  };
}

function ownerDb(): Firestore {
  return testEnv
    .authenticatedContext(OWNER_PROFILE.uid, { email: OWNER_PROFILE.email, email_verified: true })
    .firestore() as unknown as Firestore;
}

function userDb(profile: UserProfile): Firestore {
  return testEnv
    .authenticatedContext(profile.uid, { email: profile.email, email_verified: true })
    .firestore() as unknown as Firestore;
}

async function seedFullSyntheticOffice(rawBytesById: Map<string, Uint8Array>): Promise<void> {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    // Users & Invites
    for (const u of [OWNER_PROFILE, SENIOR_PROFILE, ASSOC_PROFILE, SECRETARY_PROFILE, ACCOUNTANT_PROFILE]) {
      await setDoc(doc(db, 'users', u.uid), {
        ...u,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await setDoc(doc(db, 'user_invites', 'newlawyer@test.hamzehlaw.local'), {
      email: 'newlawyer@test.hamzehlaw.local',
      fullName: 'محامٍ مدعو اختباري',
      role: 'associate_lawyer',
      scope: 'assigned_only',
      isActive: true,
      invitedBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
    });

    // Office Settings
    await setDoc(doc(db, 'office_settings', 'primary'), {
      officeName: 'مكتب المحامي حمزه الشرعة — اختباري',
      appDisplayName: 'مكتبي القانوني',
      currency: 'JOD',
      storageMode: 'spark_metadata_only',
      aiEnabled: true,
      aiRequirePiiRedaction: true,
      aiAllowLegislationWebSearch: true,
      aiCrossBorderNoticeAccepted: true,
      trashRetentionDays: 30,
      closedCaseArchiveYears: 10,
      auditLogRetentionYears: 7,
      updatedBy: OWNER_PROFILE.uid,
      updatedAt: serverTimestamp(),
    });

    // Core Parties + SEC-02 Ledgers
    await setDoc(doc(db, 'clients', 'client_1'), {
      clientCode: 'CL-001',
      clientType: 'individual',
      fullName: 'موكل اختباري أول',
      phone: '0791000001',
      status: 'active',
      assignedLawyerIds: ['assoc_1'],
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'opponents', 'opp_1'), {
      fullName: 'شركة خصم اختبارية',
      opponentType: 'company',
      assignedLawyerIds: ['assoc_1'],
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'power_of_attorneys', 'poa_1'), {
      poaNumber: 'POA-2026-100',
      poaType: 'special_case',
      clientId: 'client_1',
      clientNameSnapshot: 'موكل اختباري أول',
      notaryOffice: 'كاتب عدل عمّان',
      issueDate: '2026-01-15',
      status: 'active',
      assignedLawyerIds: ['assoc_1'],
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Cases (2 cases to also test mid-restore interruption)
    await setDoc(doc(db, 'cases', 'case_1'), {
      caseNumber: '100/2026',
      internalFileNumber: 'HS-2026-100',
      title: 'دعوى مطالبة مالية اختبارية',
      caseType: 'civil',
      courtLevel: 'first_instance',
      courtName: 'محكمة بداية حقوق عمّان',
      clientId: 'client_1',
      clientNameSnapshot: 'موكل اختباري أول',
      clientRole: 'plaintiff',
      opponentIds: ['opp_1'],
      opponentNamesSnapshot: ['شركة خصم اختبارية'],
      assignedLawyerId: 'assoc_1',
      assignedLawyerName: ASSOC_PROFILE.fullName,
      poaId: 'poa_1',
      registrationDate: '2026-02-01',
      status: 'active',
      confidentialityLevel: 'normal',
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'cases', 'case_2'), {
      caseNumber: '101/2026',
      internalFileNumber: 'HS-2026-101',
      title: 'دعوى تجارية اختبارية ثانية',
      caseType: 'commercial',
      courtLevel: 'first_instance',
      courtName: 'محكمة بداية حقوق عمّان',
      clientId: 'client_1',
      clientNameSnapshot: 'موكل اختباري أول',
      clientRole: 'plaintiff',
      opponentIds: ['opp_1'],
      opponentNamesSnapshot: ['شركة خصم اختبارية'],
      assignedLawyerId: 'assoc_1',
      assignedLawyerName: ASSOC_PROFILE.fullName,
      registrationDate: '2026-02-10',
      status: 'active',
      confidentialityLevel: 'normal',
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // SEC-02 Party Assignment Ledgers
    await setDoc(doc(db, 'party_assignment_ledgers', 'c__client_1'), {
      partyCollection: 'clients',
      partyId: 'client_1',
      version: 2,
      activeCaseLawyers: { case_1: 'assoc_1', case_2: 'assoc_1' },
      lastCaseId: 'case_2',
      ownerOnlyVerified: true,
      updatedBy: OWNER_PROFILE.uid,
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'party_assignment_ledgers', 'o__opp_1'), {
      partyCollection: 'opponents',
      partyId: 'opp_1',
      version: 2,
      activeCaseLawyers: { case_1: 'assoc_1', case_2: 'assoc_1' },
      lastCaseId: 'case_2',
      ownerOnlyVerified: true,
      updatedBy: OWNER_PROFILE.uid,
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'party_assignment_ledgers', 'p__poa_1'), {
      partyCollection: 'power_of_attorneys',
      partyId: 'poa_1',
      version: 1,
      activeCaseLawyers: { case_1: 'assoc_1' },
      lastCaseId: 'case_1',
      ownerOnlyVerified: true,
      updatedBy: OWNER_PROFILE.uid,
      updatedAt: serverTimestamp(),
    });

    // All Phase 3 Child Collections
    await setDoc(doc(db, 'hearings', 'hr_1'), {
      caseId: 'case_1',
      caseNumberSnapshot: '100/2026',
      caseTitleSnapshot: 'دعوى مطالبة مالية اختبارية',
      courtNameSnapshot: 'محكمة بداية حقوق عمّان',
      assignedLawyerId: 'assoc_1',
      hearingDate: '2026-06-20',
      hearingTime: '09:30',
      purpose: 'تقديم البينات الخطية ومناقشتها',
      status: 'scheduled',
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'procedures', 'proc_1'), {
      caseId: 'case_1',
      caseNumberSnapshot: '100/2026',
      assignedLawyerId: 'assoc_1',
      title: 'تقديم بينة خطية',
      procedureType: 'memorandum',
      dueDate: '2026-06-25',
      isStatutoryDeadline: true,
      status: 'pending',
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'documents', 'doc_1'), {
      caseId: 'case_1',
      clientId: 'client_1',
      assignedLawyerId: 'assoc_1',
      title: 'ملف المرفقات القانونية الاختباري',
      category: 'pleading',
      version: 1,
      confidentialityLevel: 'normal',
      storageMode: 'physical_archive_ref',
      attachmentsJson: JSON.stringify([
        {
          id: 'att_pdf_01',
          name: 'مذكرة_دفاع_اختبارية.pdf',
          mimeType: 'application/pdf',
          sizeBytes: rawBytesById.get('att_pdf_01')!.byteLength,
          storageKind: 'local_device',
          addedAt: '2026-06-10T08:00:00.000Z',
        },
        {
          id: 'att_png_02',
          name: 'صورة_وكالة_اختبارية.png',
          mimeType: 'image/png',
          sizeBytes: rawBytesById.get('att_png_02')!.byteLength,
          storageKind: 'local_device',
          addedAt: '2026-06-10T08:05:00.000Z',
        },
        {
          id: 'att_txt_03',
          name: 'ملاحظات_جلسة.txt',
          mimeType: 'text/plain',
          sizeBytes: rawBytesById.get('att_txt_03')!.byteLength,
          storageKind: 'local_device',
          addedAt: '2026-06-10T08:10:00.000Z',
        },
      ]),
      aiStatus: 'never_sent',
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'judgments', 'jud_1'), {
      caseId: 'case_1',
      assignedLawyerId: 'assoc_1',
      judgmentNumber: 'J-2026-55',
      issueDate: '2026-06-05',
      courtName: 'محكمة بداية حقوق عمّان',
      rulingType: 'final',
      outcome: 'favorable',
      rulingSummary: 'حكم اختباري لصالح المدعي.',
      isAppealable: true,
      appealDeadline: '2026-07-05',
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'case_notes', 'note_1'), {
      caseId: 'case_1',
      assignedLawyerId: 'assoc_1',
      content: 'ملاحظة قانونية اختبارية مهمة',
      visibility: 'lawyers_only',
      isPinned: true,
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdByName: OWNER_PROFILE.fullName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'case_timeline', 'tl_1'), {
      caseId: 'case_1',
      assignedLawyerId: 'assoc_1',
      eventType: 'case_created',
      entityId: 'case_1',
      summaryAr: 'فتح ملف القضية الاختبارية بواسطة المحامي المتدرب',
      actorId: ASSOC_PROFILE.uid,
      actorName: ASSOC_PROFILE.fullName,
      occurredAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'tasks', 'task_1'), {
      title: 'تجهيز حافظة المستندات',
      caseId: 'case_1',
      clientId: 'client_1',
      assignedToUserId: 'assoc_1',
      assignedToName: ASSOC_PROFILE.fullName,
      assignedByUserId: OWNER_PROFILE.uid,
      priority: 'medium',
      dueDate: '2026-06-22',
      status: 'todo',
      isDeleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'financial_entries', 'fin_1'), {
      entryType: 'fee_payment',
      caseId: 'case_1',
      caseNumberSnapshot: '100/2026',
      clientId: 'client_1',
      clientNameSnapshot: 'موكل اختباري أول',
      amountJod: 750,
      entryDate: '2026-06-01',
      paymentMethod: 'bank_transfer',
      receiptNumber: 'REC-2026-01',
      description: 'دفعة أتعاب اختبارية',
      isReimbursableByClient: false,
      isDeleted: false,
      createdBy: OWNER_PROFILE.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'ai_interactions', 'ai_1'), {
      userId: ASSOC_PROFILE.uid,
      userName: ASSOC_PROFILE.fullName,
      userRole: 'associate_lawyer',
      taskType: 'analyze_facts',
      caseId: 'case_1',
      piiRedacted: true,
      explicitConsentConfirmed: true,
      promptSummary: 'تحليل وقائع اختباري منقح',
      responseDraftMarkdown: 'مسودة تحليل قانوني غير معتمدة للاختبار.',
      isUnverifiedDraft: true,
      createdAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'audit_logs', 'aud_1'), {
      actorId: ASSOC_PROFILE.uid,
      actorEmail: ASSOC_PROFILE.email,
      actorName: ASSOC_PROFILE.fullName,
      actorRole: 'associate_lawyer',
      action: 'create',
      resourceType: 'cases',
      resourceId: 'case_1',
      summaryAr: 'حدث تدقيق اختباري محفوظ في النسخة',
      timestamp: serverTimestamp(),
    });
  });
}

async function resetToEmptyEnvironmentWithOwnerOnly(): Promise<void> {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', OWNER_PROFILE.uid), {
      ...OWNER_PROFILE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
}

describe('Hamzehlaw Complete Activity-Triggered Daily Backup & Unified Restore — 14 Acceptance Tests (Firestore Emulator)', () => {
  before(async () => {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules,
        host: '127.0.0.1',
        port: 8080,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  after(async () => {
    await testEnv.cleanup();
  });

  it('Tests 1, 2, 3, 4 & 5: Complete V3 backup of ALL Firestore collections + binary attachments, SHA-256/AES-GCM verification, full restore into empty environment, and byte-for-byte comparison', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    const archiveStore = createInMemoryBackupArchiveStore();

    // Test 2 (Negative completeness gate): Missing binary attachment MUST fail closed
    const incompleteAttachments = createInMemoryAttachmentsStore([
      (await sourceAttachments.getById('att_pdf_01'))!,
    ]);
    await assert.rejects(
      () =>
        runActivityTriggeredDailyBackup({
          actor: OWNER_PROFILE,
          passphrase: TEST_PASSPHRASE,
          mode: 'manual',
          dbInstance: db,
          attachmentsStore: incompleteAttachments,
          archiveStore,
          kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
          startServerTimeOverride: makeServerTime('2026-06-10T09:00:00.000Z'),
          completeServerTimeOverride: makeServerTime('2026-06-10T09:00:05.000Z'),
        }),
      (err: unknown) =>
        err instanceof BackupSecurityError &&
        err.code === 'INCOMPLETE_BACKUP_MISSING_BINARY_ATTACHMENTS'
    );

    // Test 1 & 2 (Positive): Create ONE complete V3 backup with ALL Firestore collections + ALL 3 binary attachments
    const runRes = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-10T10:00:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-10T10:00:10.000Z'),
    });

    assert.equal(runRes.status, 'verified_approved');
    assert.ok(runRes.artifact, 'Expected verified complete backup artifact');
    const artifact = runRes.artifact;
    assert.equal(artifact.format, BACKUP_FORMAT_V3);
    assert.equal(artifact.includesFirestoreData, true);
    assert.equal(artifact.includesBinaryAttachments, true);
    assert.equal(artifact.attachmentsCount, 3);
    assert.equal(artifact.extraCollectionCounts.users, 5);
    assert.equal(artifact.extraCollectionCounts.invites, 1);
    assert.equal(artifact.extraCollectionCounts.ai_interactions, 1);
    assert.ok(artifact.extraCollectionCounts.audit_logs >= 1);
    assert.equal(artifact.extraCollectionCounts.party_assignment_ledgers, 3);

    // Test 3: Encryption, SHA-256 & zero leakage of plaintext or passphrase
    assert.equal(artifact.content.includes(TEST_PASSPHRASE), false);
    assert.equal(artifact.content.includes('موكل اختباري أول'), false);
    assert.equal(artifact.content.includes('مذكرة_دفاع_اختبارية.pdf'), false);
    assert.match(artifact.payloadSha256, /^[a-f0-9]{64}$/);
    assert.match(artifact.envelopeSha256, /^[a-f0-9]{64}$/);

    // Verify authoritative Firestore server time works against live `office_backup_status/clock_probe`
    const liveServerTime = await getAuthoritativeServerTime(OWNER_PROFILE, db);
    assert.equal(liveServerTime.source, 'firestore_server_timestamp');
    assert.match(liveServerTime.ammanDate, /^\d{4}-\d{2}-\d{2}$/);

    // Test 4: Restore complete backup into an EMPTY Firestore + EMPTY IndexedDB attachment store
    await resetToEmptyEnvironmentWithOwnerOnly();
    const emptyTargetAttachments = createInMemoryAttachmentsStore([]);

    const verified = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);
    const preview = await previewCompleteRestoreImpact(OWNER_PROFILE, verified, {
      dbInstance: db,
      attachmentsStore: emptyTargetAttachments,
    });
    assert.equal(preview.valid, true);
    assert.equal(preview.attachments.includesBinaryAttachments, true);
    assert.equal(preview.attachments.newCount, 3);
    assert.equal(preview.extraCollections.usersInBackup, 5);
    assert.equal(preview.extraCollections.invitesInBackup, 1);
    assert.equal(preview.extraCollections.aiInteractionsInBackup, 1);
    assert.equal(preview.extraCollections.partyLedgersInBackup, 3);

    const restoreRes = await restoreCompleteBackup(OWNER_PROFILE, verified, {
      mode: 'skip_existing',
      dbInstance: db,
      attachmentsStore: emptyTargetAttachments,
    });

    assert.equal(restoreRes.createdCount, 13); // 1 client + 1 opp + 1 poa + 2 cases + 8 child docs
    assert.equal(restoreRes.usersRestored, 4); // 5 in backup minus active owner
    assert.equal(restoreRes.invitesRestored, 1);
    assert.equal(restoreRes.aiInteractionsRestored, 1);
    assert.ok(restoreRes.auditLogsRestored >= 1);
    assert.equal(restoreRes.attachmentsReport.importedCount, 3);
    assert.equal(restoreRes.attachmentsReport.conflictingCount, 0);

    // Test 5: Compare ALL restored Firestore collections + SEC-02 ledgers + byte-for-byte binary attachments
    const restoredSource = await exportCompleteBackupSourceFromDb(OWNER_PROFILE, db);
    assert.equal(restoredSource.clients.length, 1);
    assert.equal(restoredSource.opponents.length, 1);
    assert.equal(restoredSource.poas.length, 1);
    assert.equal(restoredSource.cases.length, 2);
    assert.equal(restoredSource.hearings.length, 1);
    assert.equal(restoredSource.procedures.length, 1);
    assert.equal(restoredSource.documents.length, 1);
    assert.equal(restoredSource.judgments.length, 1);
    assert.equal(restoredSource.caseNotes.length, 1);
    assert.equal(restoredSource.timeline.length, 1);
    assert.equal(restoredSource.tasks.length, 1);
    assert.equal(restoredSource.financialEntries.length, 1);
    assert.equal(restoredSource.users?.length, 5);
    assert.equal(restoredSource.invites?.length, 1);
    assert.equal(restoredSource.aiInteractions?.length, 1);
    assert.equal(restoredSource.partyAssignmentLedgers?.length, 3);
    assert.equal(
      (restoredSource.settings as Record<string, unknown>)?.officeName,
      'مكتب المحامي حمزه الشرعة — اختباري'
    );

    // Verify historical authorship preserved transparently on timeline, AI interaction, and audit log
    const tlSnap = await getDoc(doc(db, 'case_timeline', 'tl_1'));
    assert.equal(tlSnap.data()?.actorId, ASSOC_PROFILE.uid);
    assert.equal(tlSnap.data()?.restoredByActorId, OWNER_PROFILE.uid);

    const aiSnap = await getDoc(doc(db, 'ai_interactions', 'ai_1'));
    assert.equal(aiSnap.data()?.userId, ASSOC_PROFILE.uid);
    assert.equal(aiSnap.data()?.restoredByActorId, OWNER_PROFILE.uid);

    // Verify byte-for-byte SHA-256 identity of ALL 3 restored binary attachments
    for (const [attId, expectedBytes] of rawBytesById.entries()) {
      const restoredFile = await emptyTargetAttachments.getById(attId);
      assert.ok(restoredFile, `Missing restored binary attachment ${attId}`);
      const restoredBytes = new Uint8Array(await restoredFile.blob.arrayBuffer());
      assert.equal(restoredBytes.byteLength, expectedBytes.byteLength);
      assert.equal(await sha256BytesHex(restoredBytes), await sha256BytesHex(expectedBytes));
    }
  });

  it('Test 6: Rejects corrupted V3 backup file and wrong passphrase without modifying environment', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    const runRes = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'manual',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore: createInMemoryBackupArchiveStore(),
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-10T10:00:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-10T10:00:05.000Z'),
    });

    const rawContent = runRes.artifact!.content;

    // Wrong passphrase
    await assert.rejects(
      () => verifyAndDecryptBackup(rawContent, 'Totally-Wrong-Passphrase-2026!'),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'DECRYPTION_FAILED'
    );

    // Corrupted ciphertext
    const parsed = JSON.parse(rawContent);
    parsed.ciphertext = 'AAAA' + parsed.ciphertext.slice(4);
    await assert.rejects(
      () => verifyAndDecryptBackup(JSON.stringify(parsed), TEST_PASSPHRASE),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'ENVELOPE_TAMPERED'
    );

    // Malformed JSON
    await assert.rejects(
      () => verifyAndDecryptBackup('{broken-json', TEST_PASSPHRASE),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'INVALID_JSON'
    );
  });

  it('Test 7: Mid-process interruption during Firestore restore AND binary attachment restore recovers safely on retry with zero duplicates or orphans', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    const runRes = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'manual',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore: createInMemoryBackupArchiveStore(),
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-10T10:00:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-10T10:00:05.000Z'),
    });

    const verified = await verifyAndDecryptBackup(runRes.artifact!.content, TEST_PASSPHRASE);
    await resetToEmptyEnvironmentWithOwnerOnly();
    const targetAttachments = createInMemoryAttachmentsStore([]);

    // Interruption A: Fail on 2nd case -> ZERO Phase 3 children written (no orphans!)
    await assert.rejects(
      () =>
        restoreCompleteBackup(OWNER_PROFILE, verified, {
          mode: 'skip_existing',
          dbInstance: db,
          attachmentsStore: targetAttachments,
          onBeforeCaseRestore: (_caseId, idx) => {
            if (idx === 1) throw new Error('انقطاع اتصال مقصود أثناء استعادة القضايا');
          },
        }),
      (err: unknown) => err instanceof BackupRestorePartialError
    );
    const hearingsAfterCrash = await getDocs(collection(db, 'hearings'));
    assert.equal(hearingsAfterCrash.size, 0, 'No Phase 3 child documents may be written when Phase 2 interrupts');

    // Interruption B: Resume Firestore cleanly, then interrupt mid-binary-attachment write on attachment #2
    await assert.rejects(
      () =>
        restoreCompleteBackup(OWNER_PROFILE, verified, {
          mode: 'skip_existing',
          dbInstance: db,
          attachmentsStore: targetAttachments,
          onBeforeAttachmentWrite: (_attId, idx) => {
            if (idx === 1) throw new Error('انقطاع مقصود أثناء استعادة المرفق الثاني');
          },
        }),
      (err: unknown) =>
        err instanceof AttachmentsVaultPartialImportError &&
        err.partialReport.importedCount === 1 &&
        err.partialReport.remainingIds.length === 2
    );

    // Final Resume: Completes remaining 2 attachments with zero duplicates!
    const resumed = await restoreCompleteBackup(OWNER_PROFILE, verified, {
      mode: 'skip_existing',
      dbInstance: db,
      attachmentsStore: targetAttachments,
    });
    assert.equal(resumed.createdCount, 0);
    assert.equal(resumed.attachmentsReport.identicalSkippedCount, 1);
    assert.equal(resumed.attachmentsReport.importedCount, 2);
    assert.equal((await targetAttachments.listAll()).length, 3);
  });

  it('Test 8: Admin login from 2 devices simultaneously — atomic lock ensures only 1 backup runs and 2nd gets LOCK_CONTENTION without conflicts', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    const now = makeServerTime('2026-06-11T08:00:00.000Z');

    const [lockA, lockB] = await Promise.all([
      acquireDailyBackupLock({
        actor: OWNER_PROFILE,
        ammanDate: now.ammanDate,
        mode: 'daily_auto_activity',
        backupId: 'bkp_20260611_devA',
        deviceId: 'dev_aaaaaaaaaaaaaaaa',
        serverNowMs: now.serverEpochMs,
        serverNowIso: now.serverIso,
        dbInstance: db,
      }),
      acquireDailyBackupLock({
        actor: OWNER_PROFILE,
        ammanDate: now.ammanDate,
        mode: 'daily_auto_activity',
        backupId: 'bkp_20260611_devB',
        deviceId: 'dev_bbbbbbbbbbbbbbbb',
        serverNowMs: now.serverEpochMs,
        serverNowIso: now.serverIso,
        dbInstance: db,
      }),
    ]);

    const acquiredCount = [lockA, lockB].filter((r) => r.acquired).length;
    const contentionCount = [lockA, lockB].filter((r) => r.reason === 'LOCK_CONTENTION').length;
    assert.equal(acquiredCount, 1, 'Exactly one device must acquire the daily backup lock');
    assert.equal(contentionCount, 1, 'The second simultaneous device must be cleanly blocked by LOCK_CONTENTION');

    // End-to-end second device call while lock is active returns skipped_lock_contention
    const secondRun = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore: createInMemoryBackupArchiveStore(),
      deviceId: 'dev_cccccccccccccccc',
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-11T08:01:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-11T08:01:10.000Z'),
    });
    assert.equal(secondRun.status, 'skipped_lock_contention');
  });

  it('Test 9: Promotes latest valid completed backup and marks late-finishing older process as verified_superseded without overwriting newer approved backup', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    const archiveStore = createInMemoryBackupArchiveStore();

    // Newer backup completes at 10:05:00Z and gets promoted
    const newerRun = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'manual',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore,
      deviceId: 'dev_newer_11111111',
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-11T10:04:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-11T10:05:00.000Z'),
    });
    assert.equal(newerRun.status, 'verified_approved');

    // Older backup (with earlier completion timestamp 10:02:00Z) tries to commit late
    const olderPromotion = await commitVerifiedBackupPromotion({
      actor: OWNER_PROFILE,
      artifact: {
        ...newerRun.artifact!,
        backupId: 'bkp_20260611_late_older',
      },
      mode: 'manual',
      lockId: 'lock_bkp_20260611_late_older',
      deviceId: 'dev_older_22222222',
      startedAtIso: '2026-06-11T10:00:00.000Z',
      startedAtMs: Date.parse('2026-06-11T10:00:00.000Z'),
      completedAtIso: '2026-06-11T10:02:00.000Z',
      completedAtMs: Date.parse('2026-06-11T10:02:00.000Z'),
      dbInstance: db,
    });

    assert.equal(olderPromotion.promoted, false);
    assert.equal(olderPromotion.finalStatus, 'verified_superseded');
    assert.equal(olderPromotion.approvedBackupId, newerRun.backupId);

    const primarySnap = await getDoc(doc(db, 'office_backup_status', 'primary'));
    assert.equal(primarySnap.data()?.approvedBackupId, newerRun.backupId);
    const lateRunSnap = await getDoc(doc(db, 'backup_runs', 'bkp_20260611_late_older'));
    assert.equal(lateRunSnap.data()?.status, 'verified_superseded');
  });

  it('Test 10: Failure of a newer backup preserves the previous valid approved backup untouched in Firestore and local archive', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    const archiveStore = createInMemoryBackupArchiveStore();

    // Day 1: Valid approved backup
    const day1 = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-10T09:00:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-10T09:00:10.000Z'),
    });
    assert.equal(day1.status, 'verified_approved');

    // Day 2: Newer backup FAILS mid-way (simulated failure before promotion)
    await assert.rejects(
      () =>
        runActivityTriggeredDailyBackup({
          actor: OWNER_PROFILE,
          passphrase: TEST_PASSPHRASE,
          mode: 'daily_auto_activity',
          dbInstance: db,
          attachmentsStore: sourceAttachments,
          archiveStore,
          kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
          startServerTimeOverride: makeServerTime('2026-06-11T09:00:00.000Z'),
          completeServerTimeOverride: makeServerTime('2026-06-11T09:00:05.000Z'),
          onBeforePromote: () => {
            throw new Error('انقطاع شبكة متعمّد أثناء رفع بيانات الاعتماد');
          },
        }),
      /انقطاع شبكة متعمّد/
    );

    // Verify Day 1 approved backup is STILL 100% preserved in Firestore & local archive!
    const primarySnap = await getDoc(doc(db, 'office_backup_status', 'primary'));
    assert.equal(primarySnap.data()?.approvedBackupId, day1.backupId);
    assert.equal(primarySnap.data()?.approvedBackupDateAmman, '2026-06-10');
    assert.equal(primarySnap.data()?.approvedChecksum, day1.artifact!.payloadSha256);
    assert.equal(primarySnap.data()?.lastAttemptStatus, 'failed');

    const latestLocal = await archiveStore.getLatestApproved();
    assert.equal(latestLocal?.backupId, day1.backupId);
    assert.equal((await archiveStore.listAll()).length, 1, 'Failed pending artifact cleaned up; Day 1 approved preserved');
  });

  it('Tests 11 & 12: Prevents duplicate daily backups on same Asia/Amman day, creates zero backups on inactive days, and triggers cleanly on next active Jordan day', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    const archiveStore = createInMemoryBackupArchiveStore();

    // Day 1 (2026-06-10 Jordan): Before 3:00 PM Amman (09:00 AM == 06:00 UTC) -> MUST WAIT (BEFORE_SCHEDULED_TIME)
    const day1Morning = makeServerTime('2026-06-10T06:00:00.000Z'); // 09:00 Amman
    const checkBefore3pm = await shouldTriggerAutoDailyBackupForToday({
      actor: OWNER_PROFILE,
      dbInstance: db,
      serverTimeOverride: day1Morning,
    });
    assert.equal(checkBefore3pm.needed, false);
    assert.equal(checkBefore3pm.reason, 'BEFORE_SCHEDULED_TIME');
    assert.equal(checkBefore3pm.ammanDate, '2026-06-10');
    assert.equal(checkBefore3pm.msUntilScheduledTime, 6 * 3600 * 1000); // 6 hours until 15:00 Amman

    // 1 minute before 3:00 PM Amman (14:59:00 Amman == 11:59:00 UTC) -> still waits 60s
    const day1JustBefore3pm = makeServerTime('2026-06-10T11:59:00.000Z');
    const checkJustBefore = await shouldTriggerAutoDailyBackupForToday({
      actor: OWNER_PROFILE,
      dbInstance: db,
      serverTimeOverride: day1JustBefore3pm,
    });
    assert.equal(checkJustBefore.needed, false);
    assert.equal(checkJustBefore.reason, 'BEFORE_SCHEDULED_TIME');
    assert.equal(checkJustBefore.msUntilScheduledTime, 60 * 1000);

    // At exactly 3:00 PM Amman (15:00:00 Amman == 12:00:00 UTC) -> triggers auto backup ONCE!
    const day1At3pm = makeServerTime('2026-06-10T12:00:00.000Z'); // 15:00 Amman
    const check1 = await shouldTriggerAutoDailyBackupForToday({
      actor: OWNER_PROFILE,
      dbInstance: db,
      serverTimeOverride: day1At3pm,
    });
    assert.equal(check1.needed, true);
    assert.equal(check1.ammanDate, '2026-06-10');

    const run1 = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: day1At3pm,
      completeServerTimeOverride: makeServerTime('2026-06-10T12:00:15.000Z'),
    });
    assert.equal(run1.status, 'verified_approved');

    // Test 11: Second & third login on SAME Asia/Amman day (even 23:55 Amman == 20:55 UTC) -> NO duplicate!
    const day1LateNight = makeServerTime('2026-06-10T20:55:00.000Z'); // 23:55 Amman -> STILL 2026-06-10
    const checkSameDay = await shouldTriggerAutoDailyBackupForToday({
      actor: OWNER_PROFILE,
      dbInstance: db,
      serverTimeOverride: day1LateNight,
    });
    assert.equal(checkSameDay.needed, false);
    assert.equal(checkSameDay.reason, 'ALREADY_BACKED_UP_TODAY');

    const dupAttempt = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: day1LateNight,
      completeServerTimeOverride: makeServerTime('2026-06-10T20:55:10.000Z'),
    });
    assert.equal(dupAttempt.status, 'skipped_already_done');

    // Test 12: Site NOT opened on 2026-06-11 and 2026-06-12; next day 2026-06-13 at 00:05 Amman waits until 3:00 PM, then triggers at 15:00 Amman!
    const day4MidnightAmman = makeServerTime('2026-06-12T21:05:00.000Z'); // 2026-06-13 00:05 Asia/Amman!
    const checkDay4Early = await shouldTriggerAutoDailyBackupForToday({
      actor: OWNER_PROFILE,
      dbInstance: db,
      serverTimeOverride: day4MidnightAmman,
    });
    assert.equal(checkDay4Early.needed, false);
    assert.equal(checkDay4Early.reason, 'BEFORE_SCHEDULED_TIME');
    assert.equal(checkDay4Early.ammanDate, '2026-06-13');

    const day4At3pmAmman = makeServerTime('2026-06-13T12:00:00.000Z'); // 2026-06-13 15:00 Asia/Amman!
    const checkDay4 = await shouldTriggerAutoDailyBackupForToday({
      actor: OWNER_PROFILE,
      dbInstance: db,
      serverTimeOverride: day4At3pmAmman,
    });
    assert.equal(checkDay4.needed, true);
    assert.equal(checkDay4.ammanDate, '2026-06-13');

    const runDay4 = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: day4At3pmAmman,
      completeServerTimeOverride: makeServerTime('2026-06-13T12:00:10.000Z'),
    });
    assert.equal(runDay4.status, 'verified_approved');

    // Verify ZERO backup_runs exist for inactive days 2026-06-11 and 2026-06-12
    const runsSnap = await getDocs(collection(db, 'backup_runs'));
    const dates = runsSnap.docs.map((d) => d.data().ammanDate).sort();
    assert.deepEqual(dates, ['2026-06-10', '2026-06-13']);
  });

  it('Test 13: Strictly enforces Owner-only authority and blocks all non-owner roles in both Firestore Rules and backup/restore engine', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    // Owner creates initial backup so documents exist to test read denials too
    const ownerRes = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: ownerDb(),
      attachmentsStore: sourceAttachments,
      archiveStore: createInMemoryBackupArchiveStore(),
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-10T09:00:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-10T09:00:05.000Z'),
    });
    const verified = await verifyAndDecryptBackup(ownerRes.artifact!.content, TEST_PASSPHRASE);

    for (const nonOwner of [SENIOR_PROFILE, ASSOC_PROFILE, SECRETARY_PROFILE, ACCOUNTANT_PROFILE]) {
      const nDb = userDb(nonOwner);

      // Firestore Rules MUST deny read/write on office_backup_status/* and backup_runs/*
      await assertFails(getDoc(doc(nDb, 'office_backup_status', 'primary')));
      await assertFails(getDoc(doc(nDb, 'office_backup_status', 'daily_lock')));
      await assertFails(getDocs(collection(nDb, 'backup_runs')));
      await assertFails(
        setDoc(doc(nDb, 'office_backup_status', 'clock_probe'), {
          updatedAt: serverTimestamp(),
          updatedBy: nonOwner.uid,
        })
      );
      await assertFails(
        setDoc(doc(nDb, 'backup_runs', 'forged_run_1'), {
          backupId: 'forged_run_1',
          ammanDate: '2026-06-10',
          mode: 'manual',
          status: 'verified_approved',
          startedAtIso: '2026-06-10T09:00:00.000Z',
          startedAtMs: 1000,
          createdBy: nonOwner.uid,
          updatedBy: nonOwner.uid,
        })
      );

      // Eligibility check MUST return NOT_OWNER without touching DB
      const check = await shouldTriggerAutoDailyBackupForToday({ actor: nonOwner, dbInstance: nDb });
      assert.equal(check.needed, false);
      assert.equal(check.reason, 'NOT_OWNER');

      // Engine functions MUST throw UNAUTHORIZED_BACKUP_ACTOR
      await assert.rejects(
        () =>
          runActivityTriggeredDailyBackup({
            actor: nonOwner,
            passphrase: TEST_PASSPHRASE,
            dbInstance: nDb,
            attachmentsStore: sourceAttachments,
            archiveStore: createInMemoryBackupArchiveStore(),
            kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
          }),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
      );

      await assert.rejects(
        () =>
          restoreCompleteBackup(nonOwner, verified, {
            dbInstance: nDb,
            attachmentsStore: createInMemoryAttachmentsStore([]),
          }),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
      );
    }
  });

  it('Test 14: Non-blocking execution — concurrent case editing and note creation succeed cleanly while backup lock is held and backup is running', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    const db = ownerDb();
    let concurrentWriteSucceeded = false;

    const runRes = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      dbInstance: db,
      attachmentsStore: sourceAttachments,
      archiveStore: createInMemoryBackupArchiveStore(),
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-10T12:00:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-10T12:00:10.000Z'),
      onAfterLockAcquired: async () => {
        // While daily backup lock is active & backup is executing, user edits a case and adds a note!
        await assertSucceeds(
          updateDoc(doc(db, 'cases', 'case_1'), {
            title: 'دعوى مطالبة مالية — تعديل متزامن أثناء النسخ الاحتياطي',
            updatedAt: serverTimestamp(),
          })
        );
        await assertSucceeds(
          setDoc(doc(db, 'case_notes', 'note_concurrent_1'), {
            caseId: 'case_1',
            assignedLawyerId: 'assoc_1',
            content: 'ملاحظة مضافة أثناء تشغيل النسخ التلقائي في الخلفية',
            visibility: 'lawyers_only',
            isPinned: false,
            isDeleted: false,
            createdBy: OWNER_PROFILE.uid,
            createdByName: OWNER_PROFILE.fullName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        concurrentWriteSucceeded = true;
      },
    });

    assert.equal(concurrentWriteSucceeded, true);
    assert.equal(runRes.status, 'verified_approved');

    // Verify concurrent edits persisted cleanly and were included in the fresh export
    const updatedCase = await getDoc(doc(db, 'cases', 'case_1'));
    assert.equal(
      updatedCase.data()?.title,
      'دعوى مطالبة مالية — تعديل متزامن أثناء النسخ الاحتياطي'
    );
    const addedNote = await getDoc(doc(db, 'case_notes', 'note_concurrent_1'));
    assert.equal(addedNote.exists(), true);
  });

  it('Test 15: Any Admin user/device can run backups, manual backup is ALWAYS available even during active daily_lock, and concurrency promotes the latest valid completion', async () => {
    const { store: sourceAttachments, rawBytesById } = makeSyntheticAttachments();
    await seedFullSyntheticOffice(rawBytesById);

    // Seed a SECOND distinct Admin account (`owner_2`) to verify ZERO person/device restriction
    const SECOND_ADMIN_PROFILE: UserProfile = {
      uid: 'owner_2',
      email: 'admin2@test.hamzehlaw.local',
      fullName: 'أدمن ثانٍ اختباري',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
    };
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', SECOND_ADMIN_PROFILE.uid), {
        ...SECOND_ADMIN_PROFILE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    const dbAdmin1 = ownerDb();
    const dbAdmin2 = userDb(SECOND_ADMIN_PROFILE);
    const archiveDevice1 = createInMemoryBackupArchiveStore();
    const archiveDevice2 = createInMemoryBackupArchiveStore();

    let manualResultWhileAutoLocked: Awaited<ReturnType<typeof runActivityTriggeredDailyBackup>> | null =
      null;

    // Admin 1 starts automatic daily backup (holds daily_lock), finishes LATER at 12:00:30Z
    const autoResult = await runActivityTriggeredDailyBackup({
      actor: OWNER_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      deviceId: 'dev_admin1_chrome01',
      dbInstance: dbAdmin1,
      attachmentsStore: sourceAttachments,
      archiveStore: archiveDevice1,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-15T12:00:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-15T12:00:30.000Z'),
      onAfterLockAcquired: async () => {
        // While Admin 1 holds daily_lock, Admin 2 on a DIFFERENT device clicks Manual Backup!
        // Manual backup MUST NOT be blocked by daily_lock, and finishes earlier at 12:00:15Z.
        manualResultWhileAutoLocked = await runActivityTriggeredDailyBackup({
          actor: SECOND_ADMIN_PROFILE,
          passphrase: TEST_PASSPHRASE,
          mode: 'manual',
          deviceId: 'dev_admin2_laptop02',
          dbInstance: dbAdmin2,
          attachmentsStore: sourceAttachments,
          archiveStore: archiveDevice2,
          kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
          startServerTimeOverride: makeServerTime('2026-06-15T12:00:05.000Z'),
          completeServerTimeOverride: makeServerTime('2026-06-15T12:00:15.000Z'),
        });

        // Verify Admin 2's manual backup succeeded AND did NOT prematurely release Admin 1's active daily_lock
        assert.equal(manualResultWhileAutoLocked.status, 'verified_approved');
        const lockMid = await getDoc(doc(dbAdmin1, 'office_backup_status', 'daily_lock'));
        assert.equal(lockMid.data()?.status, 'in_progress');
        assert.equal(lockMid.data()?.holderUid, OWNER_PROFILE.uid);
      },
    });

    assert.ok(manualResultWhileAutoLocked);
    // Admin 1 completed LATER (12:00:30Z > 12:00:15Z), so Admin 1 becomes the latest approved backup!
    assert.equal(autoResult.status, 'verified_approved');
    const primarySnap = await getDoc(doc(dbAdmin1, 'office_backup_status', 'primary'));
    assert.equal(primarySnap.data()?.approvedBackupId, autoResult.backupId);

    // And Admin 2 can STILL trigger another manual backup on the SAME day after auto already succeeded!
    const manualAfterDaily = await runActivityTriggeredDailyBackup({
      actor: SECOND_ADMIN_PROFILE,
      passphrase: TEST_PASSPHRASE,
      mode: 'manual',
      deviceId: 'dev_admin2_laptop02',
      dbInstance: dbAdmin2,
      attachmentsStore: sourceAttachments,
      archiveStore: archiveDevice2,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
      startServerTimeOverride: makeServerTime('2026-06-15T12:05:00.000Z'),
      completeServerTimeOverride: makeServerTime('2026-06-15T12:05:10.000Z'),
    });
    assert.equal(manualAfterDaily.status, 'verified_approved');
    const primarySnapAfter = await getDoc(doc(dbAdmin2, 'office_backup_status', 'primary'));
    assert.equal(primarySnapAfter.data()?.approvedBackupId, manualAfterDaily.backupId);
  });
});
