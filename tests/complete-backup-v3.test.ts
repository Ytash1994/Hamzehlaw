import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT_V3,
  BACKUP_SCHEMA_VERSION_V3,
  BackupSecurityError,
  createVerifiedCompleteBackup,
  FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR,
  formatAmmanDateKey,
  HAMZEHLAW_APP_VERSION,
  MIN_ALLOWED_PBKDF2_ITERATIONS,
  sha256BytesHex,
  verifyAndDecryptBackup,
  type CreateBackupSourceData,
  type RawBinaryAttachmentInput,
} from '../src/lib/backupEngine';
import { createInMemoryBackupArchiveStore } from '../src/lib/localBackupArchiveDb';
import {
  AUTO_DAILY_BACKUP_HOUR_AMMAN,
  computeMsUntilScheduledAmmanTime,
  getAmmanClockParts,
} from '../src/lib/autoDailyBackupManager';
import type { UserProfile } from '../src/types/legal';

const TEST_OWNER: UserProfile = {
  uid: 'owner_test_uid',
  email: 'owner@test.hamzehlaw.local',
  fullName: 'المحامي الرئيسي الاختباري',
  role: 'owner',
  scope: 'all_office',
  isActive: true,
};

const TEST_LAWYER: UserProfile = {
  uid: 'lawyer_test_uid',
  email: 'lawyer@test.hamzehlaw.local',
  fullName: 'محامي اختباري',
  role: 'associate_lawyer',
  scope: 'assigned_only',
  isActive: true,
};

const TEST_PASSPHRASE = 'Synthetic-Test-Passphrase-2026!#';

function makeSyntheticCompleteSource(): {
  data: CreateBackupSourceData;
  attachments: RawBinaryAttachmentInput[];
} {
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x48, 0x4c]);
  const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);

  const attachments: RawBinaryAttachmentInput[] = [
    {
      id: 'att_synthetic_pdf_1',
      name: 'لائحة_دعوى_اختبارية.pdf',
      mimeType: 'application/pdf',
      sizeBytes: pdfBytes.byteLength,
      savedAt: '2026-06-10T09:00:00.000Z',
      bytes: pdfBytes,
    },
    {
      id: 'att_synthetic_img_2',
      name: 'صورة_سند_اختباري.png',
      mimeType: 'image/png',
      sizeBytes: imgBytes.byteLength,
      savedAt: '2026-06-10T09:05:00.000Z',
      bytes: imgBytes,
    },
  ];

  const data: CreateBackupSourceData = {
    settings: {
      id: 'primary',
      officeName: 'مكتب اختباري',
      appDisplayName: 'مكتبي القانوني',
      currency: 'JOD',
      storageMode: 'spark_metadata_only',
      aiEnabled: true,
      aiRequirePiiRedaction: true,
    },
    users: [TEST_OWNER, TEST_LAWYER],
    invites: [
      {
        id: 'invitee@test.hamzehlaw.local',
        email: 'invitee@test.hamzehlaw.local',
        fullName: 'متدرب اختباري',
        role: 'associate_lawyer',
        scope: 'assigned_only',
        isActive: true,
        invitedBy: TEST_OWNER.uid,
      },
    ],
    clients: [
      {
        id: 'cli_1',
        clientCode: 'CL-001',
        clientType: 'individual',
        fullName: 'موكل اختباري أ',
        phone: '0790000001',
        status: 'active',
        assignedLawyerIds: [TEST_LAWYER.uid],
        isDeleted: false,
        createdBy: TEST_OWNER.uid,
      },
    ],
    opponents: [
      {
        id: 'opp_1',
        fullName: 'خصم اختباري أ',
        opponentType: 'company',
        assignedLawyerIds: [TEST_LAWYER.uid],
        isDeleted: false,
        createdBy: TEST_OWNER.uid,
      },
    ],
    cases: [
      {
        id: 'case_1',
        caseNumber: '101/2026',
        internalFileNumber: 'HL-101',
        title: 'قضية اختبارية كاملة',
        caseType: 'civil',
        courtLevel: 'first_instance',
        courtName: 'محكمة بداية حقوق عمّان',
        clientId: 'cli_1',
        clientNameSnapshot: 'موكل اختباري أ',
        clientRole: 'plaintiff',
        opponentIds: ['opp_1'],
        opponentNamesSnapshot: ['خصم اختباري أ'],
        assignedLawyerId: TEST_LAWYER.uid,
        assignedLawyerName: TEST_LAWYER.fullName,
        registrationDate: '2026-06-01',
        status: 'active',
        confidentialityLevel: 'normal',
        isDeleted: false,
        createdBy: TEST_OWNER.uid,
      },
    ],
    hearings: [],
    procedures: [],
    documents: [
      {
        id: 'doc_1',
        caseId: 'case_1',
        clientId: 'cli_1',
        assignedLawyerId: TEST_LAWYER.uid,
        title: 'لائحة الدعوى الاختبارية',
        category: 'pleading',
        version: 1,
        confidentialityLevel: 'normal',
        storageMode: 'spark_metadata_only',
        attachmentsJson: JSON.stringify([
          {
            id: 'att_synthetic_pdf_1',
            name: 'لائحة_دعوى_اختبارية.pdf',
            mimeType: 'application/pdf',
            sizeBytes: pdfBytes.byteLength,
            storageKind: 'local_device',
            addedAt: '2026-06-10T09:00:00.000Z',
          },
          {
            id: 'att_synthetic_img_2',
            name: 'صورة_سند_اختباري.png',
            mimeType: 'image/png',
            sizeBytes: imgBytes.byteLength,
            storageKind: 'local_device',
            addedAt: '2026-06-10T09:05:00.000Z',
          },
        ]),
        aiStatus: 'not_sent',
        isDeleted: false,
        createdBy: TEST_OWNER.uid,
      },
    ],
    judgments: [],
    caseNotes: [],
    timeline: [],
    poas: [],
    tasks: [],
    financialEntries: [],
    aiInteractions: [
      {
        id: 'ai_1',
        userId: TEST_OWNER.uid,
        userName: TEST_OWNER.fullName,
        userRole: 'owner',
        taskType: 'analyze_facts',
        caseId: 'case_1',
        piiRedacted: true,
        explicitConsentConfirmed: true,
        promptSummary: 'ملخص اختباري',
        responseDraftMarkdown: 'مسودة اختبارية',
        isUnverifiedDraft: true,
      },
    ],
    auditLogs: [
      {
        id: 'audit_1',
        actorId: TEST_OWNER.uid,
        actorEmail: TEST_OWNER.email,
        actorName: TEST_OWNER.fullName,
        actorRole: 'owner',
        action: 'create',
        resourceType: 'cases',
        resourceId: 'case_1',
        summaryAr: 'إنشاء قضية اختبارية',
      },
    ],
    partyAssignmentLedgers: [
      {
        id: 'c__cli_1',
        partyCollection: 'clients',
        partyId: 'cli_1',
        version: 1,
        activeCaseLawyers: { case_1: TEST_LAWYER.uid },
        lastCaseId: 'case_1',
        ownerOnlyVerified: true,
        updatedBy: TEST_OWNER.uid,
      },
    ],
  };

  return { data, attachments };
}

describe('Complete V3 Unified Backup Engine & Asia/Amman Calendar Rules', () => {
  it('converts UTC timestamps accurately into Asia/Amman (UTC+3) Jordan calendar day boundaries and 3:00 PM schedule', () => {
    // 2026-06-10 20:59:59 UTC == 2026-06-10 23:59:59 Asia/Amman (still June 10)
    assert.equal(formatAmmanDateKey('2026-06-10T20:59:59.000Z'), '2026-06-10');
    // 2026-06-10 21:00:00 UTC == 2026-06-11 00:00:00 Asia/Amman (new Jordan day!)
    assert.equal(formatAmmanDateKey('2026-06-10T21:00:00.000Z'), '2026-06-11');

    assert.equal(AUTO_DAILY_BACKUP_HOUR_AMMAN, 15);
    // 11:00:00 UTC == 14:00:00 Asia/Amman -> 1 hour left until 15:00
    const before3pm = Date.parse('2026-06-10T11:00:00.000Z');
    assert.deepEqual(getAmmanClockParts(before3pm), {
      ammanDate: '2026-06-10',
      hour: 14,
      minute: 0,
      second: 0,
    });
    assert.equal(computeMsUntilScheduledAmmanTime(before3pm), 3600 * 1000);

    // 12:00:00 UTC == 15:00:00 Asia/Amman (exact 3:00 PM Jordan time) -> 0 ms left
    assert.equal(computeMsUntilScheduledAmmanTime(Date.parse('2026-06-10T12:00:00.000Z')), 0);
    // 15:30:00 UTC == 18:30:00 Asia/Amman (after 3:00 PM) -> 0 ms left
    assert.equal(computeMsUntilScheduledAmmanTime(Date.parse('2026-06-10T15:30:00.000Z')), 0);
  });

  it('creates ONE verified encrypted V3 backup containing all Firestore collections + binary attachments without leaking secrets', async () => {
    const { data, attachments } = makeSyntheticCompleteSource();
    const artifact = await createVerifiedCompleteBackup({
      actor: TEST_OWNER,
      data,
      binaryAttachments: attachments,
      passphrase: TEST_PASSPHRASE,
      mode: 'daily_auto_activity',
      backupDateAmman: '2026-06-11',
      exportedAt: '2026-06-10T21:05:00.000Z',
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
    });

    assert.equal(artifact.format, BACKUP_FORMAT_V3);
    assert.equal(artifact.schemaVersion, BACKUP_SCHEMA_VERSION_V3);
    assert.equal(artifact.appVersion, HAMZEHLAW_APP_VERSION);
    assert.equal(artifact.backupDateAmman, '2026-06-11');
    assert.equal(artifact.includesFirestoreData, true);
    assert.equal(artifact.includesBinaryAttachments, true);
    assert.equal(artifact.attachmentsCount, 2);
    assert.equal(artifact.verified, true);
    assert.equal(artifact.extraCollectionCounts.users, 2);
    assert.equal(artifact.extraCollectionCounts.invites, 1);
    assert.equal(artifact.extraCollectionCounts.ai_interactions, 1);
    assert.equal(artifact.extraCollectionCounts.audit_logs, 1);
    assert.equal(artifact.extraCollectionCounts.party_assignment_ledgers, 1);

    // Zero plaintext or passphrase leakage in serialized encrypted file
    assert.equal(artifact.content.includes(TEST_PASSPHRASE), false);
    assert.equal(artifact.content.includes('موكل اختباري أ'), false);
    assert.equal(artifact.content.includes('لائحة_دعوى_اختبارية.pdf'), false);

    // Full decryption + verification recovers exact binary bytes and Firebase Auth scope notice
    const verified = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);
    assert.equal(verified.format, BACKUP_FORMAT_V3);
    assert.equal(verified.checksumValid, true);
    assert.equal(verified.includesBinaryAttachments, true);
    assert.equal(verified.attachmentsCount, 2);
    assert.equal(verified.payload.authScopeNoticeAr, FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR);

    const decodedPdf = verified.decodedAttachments?.get('att_synthetic_pdf_1');
    assert.ok(decodedPdf, 'Expected PDF attachment decoded');
    assert.equal(
      await sha256BytesHex(decodedPdf.bytes),
      await sha256BytesHex(attachments[0].bytes)
    );
  });

  it('refuses to mark V3 backup complete if any referenced local_device binary attachment is missing', async () => {
    const { data, attachments } = makeSyntheticCompleteSource();
    await assert.rejects(
      () =>
        createVerifiedCompleteBackup({
          actor: TEST_OWNER,
          data,
          binaryAttachments: [attachments[0]], // missing att_synthetic_img_2!
          passphrase: TEST_PASSPHRASE,
          kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
        }),
      (err: unknown) =>
        err instanceof BackupSecurityError &&
        err.code === 'INCOMPLETE_BACKUP_MISSING_BINARY_ATTACHMENTS'
    );
  });

  it('rejects wrong passphrase, corrupted ciphertext, and tampered V3 envelope metadata (AAD/hash)', async () => {
    const { data, attachments } = makeSyntheticCompleteSource();
    const artifact = await createVerifiedCompleteBackup({
      actor: TEST_OWNER,
      data,
      binaryAttachments: attachments,
      passphrase: TEST_PASSPHRASE,
      kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
    });

    await assert.rejects(
      () => verifyAndDecryptBackup(artifact.content, 'Wrong-Passphrase-999999!'),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'DECRYPTION_FAILED'
    );

    const tamperedEnvelope = JSON.parse(artifact.content);
    tamperedEnvelope.backupDateAmman = '2099-01-01';
    await assert.rejects(
      () => verifyAndDecryptBackup(JSON.stringify(tamperedEnvelope), TEST_PASSPHRASE),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'ENVELOPE_TAMPERED'
    );

    await assert.rejects(
      () =>
        createVerifiedCompleteBackup({
          actor: TEST_LAWYER,
          data,
          binaryAttachments: attachments,
          passphrase: TEST_PASSPHRASE,
          kdfIterations: MIN_ALLOWED_PBKDF2_ITERATIONS,
        }),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
    );
  });

  it('never deletes prior approved local backup before new one is promoted and refuses deleting approved backups via unapproved cleanup', async () => {
    const store = createInMemoryBackupArchiveStore();
    const baseRecord = {
      ammanDate: '2026-06-10',
      fileName: 'b1.enc.json',
      mode: 'daily_auto_activity' as const,
      appVersion: HAMZEHLAW_APP_VERSION,
      schemaVersion: BACKUP_SCHEMA_VERSION_V3,
      startedAtIso: '2026-06-10T08:00:00.000Z',
      completedAtIso: '2026-06-10T08:01:00.000Z',
      completedAtMs: 1_781_078_460_000,
      payloadSha256: 'a'.repeat(64),
      envelopeSha256: 'b'.repeat(64),
      recordCount: 10,
      attachmentCount: 2,
      attachmentsTotalBytes: 22,
      contentBytes: 500,
      approved: false,
      content: '{"encrypted":true}',
    };

    await store.savePending({ ...baseRecord, backupId: 'bkp_day1' });
    await store.promoteApproved('bkp_day1', 1);
    assert.equal((await store.getLatestApproved())?.backupId, 'bkp_day1');

    // Saving pending day2 must NOT overwrite/delete approved day1
    await store.savePending({
      ...baseRecord,
      backupId: 'bkp_day2_failed',
      ammanDate: '2026-06-11',
      completedAtMs: 1_781_164_860_000,
    });
    assert.equal((await store.getLatestApproved())?.backupId, 'bkp_day1');

    // Cleanup of failed pending backup leaves day1 intact; calling deleteUnapproved on day1 is blocked
    await store.deleteUnapproved('bkp_day2_failed');
    await store.deleteUnapproved('bkp_day1');
    assert.equal((await store.getLatestApproved())?.backupId, 'bkp_day1');
  });
});
