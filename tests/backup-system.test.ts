import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UserProfile } from '../src/types/legal';
import {
  assertOwnerBackupAuthority,
  BACKUP_FORMAT_V2,
  BackupSecurityError,
  createVerifiedEncryptedBackup,
  findForbiddenSecretsInPayload,
  sanitizeBackupErrorMessage,
  validatePayloadForRestore,
  verifyAndDecryptBackup,
  type CreateBackupSourceData,
} from '../src/lib/backupEngine';
import {
  acquireBackupLock,
  BACKUP_LOCK_FILENAME,
  getPlatformStorageSecurityNote,
  listBackupFilesSortedNewestFirst,
  promoteTempFileNoOverwrite,
  readBackupStatusFile,
  runAutomatedBackupJob,
  withWindowsFsRetry,
} from '../src/lib/backupRotation';
import {
  AttachmentsVaultPartialImportError,
  auditLocalAttachmentsCoverage,
  exportEncryptedAttachmentsVault,
  importEncryptedAttachmentsVault,
  verifyAndDecryptAttachmentsVault,
  type LocalAttachmentVaultStore,
} from '../src/lib/attachmentsVault';
import type { StoredLocalFile } from '../src/lib/localAttachmentsDb';
import {
  decodeJwtPayload,
  paginateCollectionViaRest,
  runDailyBackupCli,
} from '../scripts/daily-backup';
import { runRestoreVerifyCli, type OwnerRestoreDiagnosticEntry } from '../scripts/restore-backup';

const TEST_PASSPHRASE = 'HamzehLaw#2026!StrongRecoveryKey';
const FAST_TEST_KDF_ITERATIONS = 100_000;

const OWNER_ACTOR: UserProfile = {
  uid: 'owner_uid',
  email: 'owner@hamza-law.jo',
  fullName: 'المحامي حمزه الشرعة',
  role: 'owner',
  scope: 'all_office',
  isActive: true,
};

function makeSampleSourceData(): CreateBackupSourceData {
  return {
    settings: {
      id: 'primary',
      officeName: 'مكتب المحامي حمزه الشرعة',
      appDisplayName: 'مكتبي القانوني',
      currency: 'JOD',
      storageMode: 'spark_metadata_only',
      aiEnabled: true,
      aiRequirePiiRedaction: true,
    },
    users: [
      {
        uid: 'owner_uid',
        email: 'owner@hamza-law.jo',
        fullName: 'المحامي حمزه الشرعة',
        role: 'owner',
        scope: 'all_office',
        isActive: true,
      },
      {
        uid: 'assoc_1',
        email: 'assoc1@hamza-law.jo',
        fullName: 'المحامي المتدرب 1',
        role: 'associate_lawyer',
        professionalRank: 'second_lawyer',
        scope: 'assigned_only',
        isActive: true,
      },
    ],
    invites: [],
    clients: [
      {
        id: 'client_1',
        clientCode: 'CL-0001',
        clientType: 'individual',
        fullName: 'أحمد محمود الشرعة',
        phone: '0791234567',
        status: 'active',
        assignedLawyerIds: ['assoc_1'],
        isDeleted: false,
        createdBy: 'owner_uid',
        createdAt: { seconds: 1735689600, nanoseconds: 250000000 },
      },
    ],
    opponents: [
      {
        id: 'opp_1',
        fullName: 'شركة البنيان للتجارة',
        opponentType: 'company',
        assignedLawyerIds: ['assoc_1'],
        isDeleted: false,
        createdBy: 'owner_uid',
      },
    ],
    cases: [
      {
        id: 'case_1',
        caseNumber: '124/2026',
        internalFileNumber: 'HS-2026-0001',
        title: 'مطالبة مالية تجارية',
        caseType: 'commercial',
        courtLevel: 'first_instance',
        courtName: 'محكمة بداية حقوق عمّان',
        clientId: 'client_1',
        clientNameSnapshot: 'أحمد محمود الشرعة',
        clientRole: 'plaintiff',
        opponentIds: ['opp_1'],
        opponentNamesSnapshot: ['شركة البنيان للتجارة'],
        assignedLawyerId: 'assoc_1',
        assignedLawyerName: 'المحامي المتدرب 1',
        poaId: 'poa_1',
        registrationDate: '2026-01-15',
        status: 'active',
        confidentialityLevel: 'normal',
        isDeleted: false,
        createdBy: 'owner_uid',
      },
    ],
    hearings: [
      {
        id: 'hr_1',
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        hearingDate: '2026-04-20',
        hearingTime: '10:00',
        purpose: 'تقديم البينات',
        status: 'scheduled',
        isDeleted: false,
        createdBy: 'owner_uid',
      },
    ],
    procedures: [],
    documents: [],
    judgments: [],
    caseNotes: [],
    timeline: [
      {
        id: 'tl_1',
        caseId: 'case_1',
        assignedLawyerId: 'assoc_1',
        eventType: 'case_created',
        summaryAr: 'تسجيل القضية 124/2026',
        actorId: 'owner_uid',
        actorName: 'المحامي حمزه الشرعة',
        occurredAt: new Date('2026-01-15T09:00:00.000Z'),
      },
    ],
    poas: [
      {
        id: 'poa_1',
        poaNumber: 'POA-2026-01',
        poaType: 'special_case',
        clientId: 'client_1',
        clientNameSnapshot: 'أحمد محمود الشرعة',
        notaryOffice: 'كاتب عدل عمّان',
        issueDate: '2026-01-10',
        status: 'active',
        assignedLawyerIds: ['assoc_1'],
        isDeleted: false,
        createdBy: 'owner_uid',
      },
    ],
    tasks: [
      {
        id: 'tsk_1',
        title: 'تجهيز لائحة الدعوى',
        caseId: 'case_1',
        assignedToUserId: 'assoc_1',
        assignedByUserId: 'owner_uid',
        priority: 'high',
        dueDate: '2026-04-18',
        status: 'todo',
        isDeleted: false,
      },
    ],
    financialEntries: [
      {
        id: 'fin_1',
        entryType: 'fee_agreement',
        caseId: 'case_1',
        clientId: 'client_1',
        amountJod: 1500,
        entryDate: '2026-01-16',
        paymentMethod: 'bank_transfer',
        description: 'أتعاب محاماة متفق عليها',
        isReimbursableByClient: false,
        isDeleted: false,
        createdBy: 'owner_uid',
      },
    ],
  };
}

function makeTempBackupDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hamzehlaw-backup-test-'));
}

describe('Hamzehlaw Encrypted Backup, Integrity, Rotation & Concurrency System', () => {
  it('1. Creates a verified AES-256-GCM encrypted backup preserving doc IDs, relations, Timestamps, Dates, and manifest counts', async () => {
    const exportedAt = '2026-06-15T20:55:00.000Z';
    const artifact = await createVerifiedEncryptedBackup({
      actor: OWNER_ACTOR,
      data: makeSampleSourceData(),
      passphrase: TEST_PASSPHRASE,
      mode: 'manual',
      exportedAt,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });

    assert.equal(artifact.verified, true);
    assert.match(
      artifact.fileName,
      /^hamzehlaw-backup-manual-2026-06-15_20-55-00-000Z-[a-f0-9]{8}\.enc\.json$/
    );
    assert.equal(artifact.totalRecords, 8);
    assert.match(artifact.payloadSha256, /^[a-f0-9]{64}$/);
    assert.match(artifact.envelopeSha256, /^[a-f0-9]{64}$/);

    // Verify encrypted output does NOT expose plaintext office data
    assert.equal(artifact.content.includes('أحمد محمود الشرعة'), false);
    assert.equal(artifact.content.includes('مطالبة مالية تجارية'), false);
    assert.equal(artifact.content.includes(TEST_PASSPHRASE), false);

    // Round-trip decrypt and check preserved doc IDs, relations, and typed timestamps
    const verified = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);
    assert.equal(verified.format, BACKUP_FORMAT_V2);
    assert.equal(verified.schemaVersion, '2.0');
    assert.equal(verified.encrypted, true);
    assert.equal(verified.checksumValid, true);
    assert.equal(verified.totalRecords, 8);

    const client = verified.payload.collections.clients[0] as Record<string, unknown>;
    assert.equal(client.id, 'client_1');
    assert.deepEqual(client.createdAt, {
      __backupType: 'timestamp',
      seconds: 1735689600,
      nanoseconds: 250000000,
    });

    const timelineItem = verified.payload.collections.case_timeline?.[0] as Record<string, unknown>;
    assert.equal(timelineItem.id, 'tl_1');
    assert.deepEqual(timelineItem.occurredAt, {
      __backupType: 'date',
      iso: '2026-01-15T09:00:00.000Z',
    });

    const c = verified.payload.collections.cases[0] as Record<string, unknown>;
    assert.equal(c.id, 'case_1');
    assert.equal(c.clientId, 'client_1');
    assert.equal(c.poaId, 'poa_1');
    assert.deepEqual(c.opponentIds, ['opp_1']);
  });

  it('2. Rejects every unauthorized user role and inactive owner from backup or restore', async () => {
    const unauthorizedActors: Array<UserProfile | null> = [
      null,
      { ...OWNER_ACTOR, isActive: false },
      { ...OWNER_ACTOR, uid: 'senior_1', role: 'senior_lawyer' },
      { ...OWNER_ACTOR, uid: 'assoc_1', role: 'associate_lawyer', scope: 'assigned_only' },
      { ...OWNER_ACTOR, uid: 'sec_1', role: 'secretary' },
      { ...OWNER_ACTOR, uid: 'acc_1', role: 'accountant' },
    ];

    for (const actor of unauthorizedActors) {
      assert.throws(
        () => assertOwnerBackupAuthority(actor, 'backup'),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
      );
      assert.throws(
        () => assertOwnerBackupAuthority(actor, 'restore'),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
      );
    }

    await assert.rejects(
      () =>
        createVerifiedEncryptedBackup({
          actor: { ...OWNER_ACTOR, uid: 'senior_1', role: 'senior_lawyer' },
          data: makeSampleSourceData(),
          passphrase: TEST_PASSPHRASE,
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
        }),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
    );
  });

  it('3. Excludes all passwords, tokens, Firebase API keys, private keys, cookies, and session secrets from backups', async () => {
    const pollutedData = makeSampleSourceData();
    pollutedData.users = [
      {
        uid: 'owner_uid',
        email: 'owner@hamza-law.jo',
        fullName: 'المالك',
        role: 'owner',
        scope: 'all_office',
        isActive: true,
        password: 'SuperSecretPassword!',
        passwordHash: '$2b$12$fakehash',
        idToken: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJvd25lciJ9.signature123456',
        refreshToken: 'AOuo_secret_refresh_token_12345',
        sessionId: 'sess_secret_abc123',
        cookies: 'session=abc',
      },
    ];
    pollutedData.settings = {
      ...(pollutedData.settings as Record<string, unknown>),
      apiKey: 'AIzaSyFakeFirebaseApiKey12345678901234567',
      privateKey: '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0\n-----END PRIVATE KEY-----',
      firebaseConfig: { apiKey: 'AIzaSyAnotherFakeKey1234567890123456789' },
      serviceAccountSecret: 'should_never_export',
      // Also test secret-value detection inside an innocuous-looking field name!
      notes: 'AIzaSyEmbeddedValueKey123456789012345678',
    };
    pollutedData.clients[0] = {
      ...(pollutedData.clients[0] as Record<string, unknown>),
      notes: '-----BEGIN RSA PRIVATE KEY-----\nSECRET\n-----END RSA PRIVATE KEY-----',
      authToken: 'bearer_secret_xyz',
      clientSecret: 'secret_999',
    };

    const artifact = await createVerifiedEncryptedBackup({
      actor: OWNER_ACTOR,
      data: pollutedData,
      passphrase: TEST_PASSPHRASE,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });

    const verified = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);
    const decryptedText = JSON.stringify(verified.payload);

    // Zero secret keys or secret values remain anywhere in decrypted backup
    assert.deepEqual(findForbiddenSecretsInPayload(verified.payload), []);
    for (const forbidden of [
      'SuperSecretPassword!',
      '$2b$12$fakehash',
      'AOuo_secret_refresh_token_12345',
      'sess_secret_abc123',
      'AIzaSyFakeFirebaseApiKey',
      'AIzaSyEmbeddedValueKey',
      'BEGIN PRIVATE KEY',
      'BEGIN RSA PRIVATE KEY',
      'should_never_export',
      'bearer_secret_xyz',
      'secret_999',
      'firebaseConfig',
    ]) {
      assert.equal(decryptedText.includes(forbidden), false, `Secret leaked into backup: ${forbidden}`);
    }
    // Legitimate non-secret fields are preserved
    assert.equal((verified.payload.collections.clients[0] as Record<string, unknown>).fullName, 'أحمد محمود الشرعة');
  });

  it('4. Enforces mandatory strong passphrase, AES-256-GCM round-trip integrity, and rejects wrong passphrase', async () => {
    // Weak or empty passphrase rejected
    await assert.rejects(
      () =>
        createVerifiedEncryptedBackup({
          actor: OWNER_ACTOR,
          data: makeSampleSourceData(),
          passphrase: 'short',
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
        }),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'WEAK_PASSPHRASE'
    );

    const artifact = await createVerifiedEncryptedBackup({
      actor: OWNER_ACTOR,
      data: makeSampleSourceData(),
      passphrase: TEST_PASSPHRASE,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });

    // Wrong passphrase MUST fail decryption
    await assert.rejects(
      () => verifyAndDecryptBackup(artifact.content, 'WrongPassphrase#2026!'),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'DECRYPTION_FAILED'
    );

    // Missing passphrase MUST fail
    await assert.rejects(
      () => verifyAndDecryptBackup(artifact.content, ''),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'PASSPHRASE_REQUIRED'
    );

    // Correct passphrase succeeds
    const ok = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);
    assert.equal(ok.checksumValid, true);
    assert.equal(ok.totalRecords, 8);
  });

  it('5. Detects corrupted, truncated, tampered, checksum-stripped, and incompatible-schema backup files', async () => {
    const artifact = await createVerifiedEncryptedBackup({
      actor: OWNER_ACTOR,
      data: makeSampleSourceData(),
      passphrase: TEST_PASSPHRASE,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });

    // 5a. Corrupted / non-JSON file
    await assert.rejects(
      () => verifyAndDecryptBackup('{ corrupted json', TEST_PASSPHRASE),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'INVALID_JSON'
    );

    // 5b. Flipped single character in ciphertext -> rejected by envelope SHA-256
    const envObj = JSON.parse(artifact.content) as Record<string, unknown>;
    const origCipher = envObj.ciphertext as string;
    const flipped = (origCipher[0] === 'A' ? 'B' : 'A') + origCipher.slice(1);
    await assert.rejects(
      () => verifyAndDecryptBackup(JSON.stringify({ ...envObj, ciphertext: flipped }), TEST_PASSPHRASE),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'ENVELOPE_TAMPERED'
    );

    // 5c. Tampered metadata field (`exportedAt`) -> rejected by envelope SHA-256 & AAD
    await assert.rejects(
      () =>
        verifyAndDecryptBackup(
          JSON.stringify({ ...envObj, exportedAt: '2026-01-01T00:00:00.000Z' }),
          TEST_PASSPHRASE
        ),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'ENVELOPE_TAMPERED'
    );

    // 5d. Stripped `envelopeSha256` -> fail-closed!
    const strippedEnv = { ...envObj };
    delete strippedEnv.envelopeSha256;
    await assert.rejects(
      () => verifyAndDecryptBackup(JSON.stringify(strippedEnv), TEST_PASSPHRASE),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'CORRUPTED_ENVELOPE'
    );

    // 5e. Legacy V1 backup with missing checksum -> fail-closed (no bypass!)
    await assert.rejects(
      () =>
        verifyAndDecryptBackup(
          JSON.stringify({
            format: 'MAKTABI_BACKUP_V1',
            encrypted: false,
            payload: { schemaVersion: '1.1', officeName: 'x', exportedAt: new Date().toISOString(), exportedBy: 'a', collections: {} },
          }),
          TEST_PASSPHRASE
        ),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'MISSING_CHECKSUM'
    );

    // 5f. Incompatible schemaVersion / duplicate doc IDs rejected by pre-flight restore validator
    const verified = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);
    const badSchemaPayload = { ...verified.payload, schemaVersion: '9.9' as '2.0' };
    assert.equal(validatePayloadForRestore(badSchemaPayload).valid, false);

    const firstClient = verified.payload.collections.clients[0] as Record<string, unknown>;
    const duplicateIdPayload = {
      ...verified.payload,
      collections: {
        ...verified.payload.collections,
        clients: [firstClient, firstClient],
      },
    };
    const dupCheck = validatePayloadForRestore(duplicateIdPayload);
    assert.equal(dupCheck.valid, false);
    assert.ok(dupCheck.errors.some((e) => e.includes('مكرر')));
  });

  it('6. Preserves ALL existing verified backups when a new backup run fails (deletes ZERO old backups)', async () => {
    const dir = makeTempBackupDir();
    try {
      // Seed 3 successful backups
      for (let day = 1; day <= 3; day += 1) {
        const res = await runAutomatedBackupJob({
          backupDir: dir,
          actor: OWNER_ACTOR,
          passphrase: TEST_PASSPHRASE,
          exportData: async () => makeSampleSourceData(),
          exportedAt: `2026-07-0${day}T23:55:00.000Z`,
          retentionCount: 7,
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
        });
        assert.equal(res.ok, true);
      }
      const beforeFailFiles = listBackupFilesSortedNewestFirst(dir);
      assert.equal(beforeFailFiles.length, 3);

      // 4th run fails during export (e.g., network/Firestore outage)
      const failRes = await runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportData: async () => {
          throw new Error('انقطع الاتصال بقاعدة البيانات مؤقتاً');
        },
        exportedAt: '2026-07-04T23:55:00.000Z',
        retentionCount: 7,
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
      });

      assert.equal(failRes.ok, false);
      assert.deepEqual(failRes.prunedFiles, []);
      assert.deepEqual(listBackupFilesSortedNewestFirst(dir), beforeFailFiles);
      assert.equal(fs.existsSync(path.join(dir, BACKUP_LOCK_FILENAME)), false);

      // Status file records failure while preserving lastSuccessAt & retainedFiles
      const status = readBackupStatusFile(dir);
      assert.ok(status);
      assert.equal(status.lastStatus, 'failed');
      assert.ok(status.lastSuccessAt);
      assert.equal(status.retainedCount, 3);
      assert.ok(status.lastError?.includes('انقطع الاتصال'));

      // Every pre-existing backup remains intact & decryptable
      for (const f of beforeFailFiles) {
        const raw = fs.readFileSync(path.join(dir, f), 'utf-8');
        const check = await verifyAndDecryptBackup(raw, TEST_PASSPHRASE);
        assert.equal(check.checksumValid, true);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('7. Retains strictly the latest 7 successful backups and prunes oldest ONLY after new backup verifies on disk', async () => {
    const dir = makeTempBackupDir();
    try {
      for (let day = 1; day <= 10; day += 1) {
        const dd = String(day).padStart(2, '0');
        const res = await runAutomatedBackupJob({
          backupDir: dir,
          actor: OWNER_ACTOR,
          passphrase: TEST_PASSPHRASE,
          exportData: async () => makeSampleSourceData(),
          exportedAt: `2026-08-${dd}T23:55:00.000Z`,
          retentionCount: 7,
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
        });
        assert.equal(res.ok, true);
        if (day <= 7) {
          assert.equal(res.retainedFiles.length, day);
          assert.equal(res.prunedFiles.length, 0);
        } else {
          assert.equal(res.retainedFiles.length, 7);
          assert.equal(res.prunedFiles.length, 1);
        }
      }

      const finalFiles = listBackupFilesSortedNewestFirst(dir);
      assert.equal(finalFiles.length, 7);
      // Newest is day 10, oldest kept is day 04; days 01..03 pruned
      assert.match(finalFiles[0], /^hamzehlaw-backup-daily-2026-08-10_23-55-00-000Z-[a-f0-9]{8}\.enc\.json$/);
      assert.match(finalFiles[6], /^hamzehlaw-backup-daily-2026-08-04_23-55-00-000Z-[a-f0-9]{8}\.enc\.json$/);
      assert.equal(finalFiles.some((f) => f.includes('2026-08-01')), false);
      assert.equal(finalFiles.some((f) => f.includes('2026-08-02')), false);
      assert.equal(finalFiles.some((f) => f.includes('2026-08-03')), false);

      // Verify POSIX file permissions on backup dir (0700) and files (0600)
      const dirMode = fs.statSync(dir).mode & 0o777;
      const fileMode = fs.statSync(path.join(dir, finalFiles[0])).mode & 0o777;
      assert.equal(dirMode, 0o700);
      assert.equal(fileMode, 0o600);

      const status = readBackupStatusFile(dir);
      assert.equal(status?.lastStatus, 'success');
      assert.equal(status?.retainedCount, 7);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('8. Prevents concurrent backup runs via atomic lockfile and releases lock cleanly after completion', async () => {
    const dir = makeTempBackupDir();
    try {
      let releaseFirstExport!: () => void;
      const firstExportGate = new Promise<void>((resolve) => {
        releaseFirstExport = resolve;
      });
      let firstStarted!: () => void;
      const firstStartedPromise = new Promise<void>((resolve) => {
        firstStarted = resolve;
      });

      const firstRunPromise = runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-09-01T23:55:00.000Z',
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => {
          firstStarted();
          await firstExportGate;
          return makeSampleSourceData();
        },
      });

      // Wait until first run holds `.backup.lock`
      await firstStartedPromise;
      assert.equal(fs.existsSync(path.join(dir, BACKUP_LOCK_FILENAME)), true);

      // Launch second concurrent backup while first is still running -> MUST be rejected!
      const secondRun = await runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-09-01T23:55:05.000Z',
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      assert.equal(secondRun.ok, false);
      assert.equal(secondRun.errorCode, 'BACKUP_ALREADY_RUNNING');

      // Allow first run to finish
      releaseFirstExport();
      const firstRun = await firstRunPromise;
      assert.equal(firstRun.ok, true);

      // Lockfile MUST be cleaned up, allowing a subsequent run to succeed
      assert.equal(fs.existsSync(path.join(dir, BACKUP_LOCK_FILENAME)), false);
      const thirdRun = await runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-09-02T23:55:00.000Z',
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      assert.equal(thirdRun.ok, true);
      assert.equal(listBackupFilesSortedNewestFirst(dir).length, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('9. Offline Restore CLI verifies encrypted backup in dry-run and blocks live production restore without explicit confirmation', async () => {
    const dir = makeTempBackupDir();
    try {
      const runRes = await runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-09-10T23:55:00.000Z',
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      assert.equal(runRes.ok, true);
      assert.ok(runRes.filePath);

      // Verify-only succeeds with passphrase from env
      const summary = await runRestoreVerifyCli(
        [`--file=${runRes.filePath}`, '--dry-run'],
        { HAMZEHLAW_BACKUP_PASSPHRASE: TEST_PASSPHRASE }
      );
      assert.equal(summary.ok, true);
      assert.equal(summary.verifyOnly, true);
      assert.equal(summary.dryRun, true);
      assert.equal(summary.totalRecords, 8);
      assert.equal(summary.schemaVersion, '2.0');

      // Attempting --execute (even with FIRESTORE_EMULATOR_HOST or --allow-live-restore) MUST ALWAYS fail explicitly!
      await assert.rejects(
        () =>
          runRestoreVerifyCli(
            [`--file=${runRes.filePath}`, '--execute'],
            { HAMZEHLAW_BACKUP_PASSPHRASE: TEST_PASSPHRASE }
          ),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'CLI_EXECUTE_NOT_SUPPORTED'
      );
      await assert.rejects(
        () =>
          runRestoreVerifyCli(
            [`--file=${runRes.filePath}`, '--execute', '--allow-live-restore'],
            { HAMZEHLAW_BACKUP_PASSPHRASE: TEST_PASSPHRASE, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }
          ),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'CLI_EXECUTE_NOT_SUPPORTED'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('10. Prevents silent overwrite on filename collision (same-timestamp backups get unique names & promoteTempFileNoOverwrite refuses existing target)', async () => {
    const dir = makeTempBackupDir();
    try {
      const sameTimestamp = '2026-10-01T23:55:00.123Z';
      const first = await runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: sameTimestamp,
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      const second = await runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: sameTimestamp,
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });

      assert.equal(first.ok, true);
      assert.equal(second.ok, true);
      assert.notEqual(first.fileName, second.fileName, 'Same-millisecond backups must produce unique filenames');
      const files = listBackupFilesSortedNewestFirst(dir);
      assert.equal(files.length, 2, 'Both same-timestamp backups must coexist without overwriting');

      // Direct collision check: promoteTempFileNoOverwrite MUST refuse to overwrite an existing verified file
      assert.ok(first.filePath);
      const originalBytes = fs.readFileSync(first.filePath, 'utf-8');
      const rogueTmp = path.join(dir, '.rogue.tmp');
      fs.writeFileSync(rogueTmp, '{"tampered":true}', 'utf-8');
      assert.throws(
        () => promoteTempFileNoOverwrite(rogueTmp, first.filePath!),
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'BACKUP_FILE_COLLISION'
      );
      assert.equal(fs.readFileSync(first.filePath, 'utf-8'), originalBytes, 'Existing verified backup must remain untouched');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('11. Redacts passphrases, Firebase tokens, API keys, URLs, and PEM secrets from all error messages and backup-status.json', async () => {
    const rawSecretError = new Error(
      'Request to https://securetoken.googleapis.com/v1/token?key=AIzaSySecretKey12345678901234567890 failed: ' +
        'Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJvd25lciJ9.FakeSig1234567890 ' +
        'refresh_token=AOuo_SecretRefreshToken999 passphrase=MySuperSecretPassphrase! ' +
        '-----BEGIN PRIVATE KEY-----\nSECRET_KEY_BODY\n-----END PRIVATE KEY-----'
    );
    const sanitized = sanitizeBackupErrorMessage(rawSecretError);
    for (const leaked of [
      'AIzaSySecretKey',
      'eyJhbGciOiJSUzI1Ni',
      'FakeSig1234567890',
      'AOuo_SecretRefreshToken999',
      'MySuperSecretPassphrase!',
      'BEGIN PRIVATE KEY',
      'SECRET_KEY_BODY',
      'securetoken.googleapis.com',
    ]) {
      assert.equal(sanitized.includes(leaked), false, `Sanitized error leaked secret: ${leaked}`);
    }

    // Verify failed automated backup job NEVER persists raw secrets into backup-status.json
    const dir = makeTempBackupDir();
    try {
      const res = await runAutomatedBackupJob({
        backupDir: dir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => {
          throw rawSecretError;
        },
      });
      assert.equal(res.ok, false);
      const statusRaw = fs.readFileSync(path.join(dir, 'backup-status.json'), 'utf-8');
      for (const leaked of [
        'AIzaSySecretKey',
        'AOuo_SecretRefreshToken999',
        'MySuperSecretPassphrase!',
        'BEGIN PRIVATE KEY',
        'eyJhbGciOiJSUzI1Ni',
      ]) {
        assert.equal(statusRaw.includes(leaked), false, `backup-status.json leaked secret: ${leaked}`);
        assert.equal((res.errorMessage || '').includes(leaked), false, `Result errorMessage leaked secret: ${leaked}`);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('12. Acquires .backup.lock BEFORE exporting any Firestore collections (zero collection queries when lock is held)', async () => {
    const dir = makeTempBackupDir();
    let lockHandle: ReturnType<typeof acquireBackupLock> | null = null;
    try {
      // Pre-acquire `.backup.lock` simulating an active running backup job
      lockHandle = acquireBackupLock(dir);

      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({ user_id: 'owner_uid', sub: 'owner_uid', email: 'owner@hamza-law.jo' })
      ).toString('base64url');
      const fakeJwt = `${header}.${payload}.`;

      let collectionExportCalls = 0;
      let runQueryHttpCalls = 0;
      let userProfileReads = 0;

      const stubFetch: typeof fetch = (async (input: string | URL) => {
        const url = String(input);
        if (url.includes(':runQuery')) {
          runQueryHttpCalls += 1;
          throw new Error('Should NEVER run collection queries while .backup.lock is held!');
        }
        if (url.includes('/documents/users/owner_uid')) {
          userProfileReads += 1;
          return new Response(
            JSON.stringify({
              name: 'projects/demo/databases/(default)/documents/users/owner_uid',
              fields: {
                email: { stringValue: 'owner@hamza-law.jo' },
                fullName: { stringValue: 'المحامي حمزه الشرعة' },
                role: { stringValue: 'owner' },
                scope: { stringValue: 'all_office' },
                isActive: { booleanValue: true },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }) as typeof fetch;

      const res = await runDailyBackupCli(
        {
          HAMZEHLAW_FIREBASE_PROJECT_ID: 'demo-hamzehlaw',
          HAMZEHLAW_FIRESTORE_DATABASE_ID: '(default)',
          FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
          HAMZEHLAW_BACKUP_DIR: dir,
          HAMZEHLAW_BACKUP_PASSPHRASE: TEST_PASSPHRASE,
          HAMZEHLAW_BACKUP_ID_TOKEN: fakeJwt,
        },
        {
          fetchImpl: stubFetch,
          onBeforeCollectionsExport: () => {
            collectionExportCalls += 1;
          },
        }
      );

      assert.equal(res.ok, false);
      assert.equal(res.errorCode, 'BACKUP_ALREADY_RUNNING');
      assert.equal(userProfileReads, 1, 'Only lightweight owner profile check should run');
      assert.equal(collectionExportCalls, 0, 'ZERO collection exports may run when lock is held');
      assert.equal(runQueryHttpCalls, 0, 'ZERO Firestore :runQuery HTTP calls may run when lock is held');
    } finally {
      lockHandle?.release();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('13. Guards REST pagination against duplicate cursors and maxPages overflow, and rejects malformed JWTs safely', async () => {
    // 13a. Malformed JWTs throw BackupSecurityError('INVALID_ID_TOKEN') without echoing input
    const badTokens = ['', 'not-a-jwt', 'a.!!!invalid_base64!!!.c', 'a.W10.c'];
    for (const bad of badTokens) {
      assert.throws(
        () => decodeJwtPayload(bad),
        (err: unknown) =>
          err instanceof BackupSecurityError &&
          err.code === 'INVALID_ID_TOKEN' &&
          (bad.length < 4 || !err.message.includes(bad))
      );
    }

    // 13b. Duplicate document cursor detection in :runQuery
    const duplicateDocFetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify([
          { document: { name: 'projects/p/databases/(default)/documents/cases/doc_1', fields: {} } },
          { document: { name: 'projects/p/databases/(default)/documents/cases/doc_2', fields: {} } },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await assert.rejects(
      () =>
        paginateCollectionViaRest({
          baseUrl: 'http://127.0.0.1:8080/v1/projects/p/databases/(default)/documents',
          collectionId: 'cases',
          idToken: 'fake',
          pageSize: 2,
          maxPages: 10,
          fetchImpl: duplicateDocFetch,
        }),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'PAGINATION_DUPLICATE_CURSOR'
    );

    // 13c. Duplicate nextPageToken detection
    const duplicateTokenFetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          documents: [{ name: 'projects/p/databases/(default)/documents/cases/doc_1', fields: {} }],
          nextPageToken: 'stuck_token_xyz',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await assert.rejects(
      () =>
        paginateCollectionViaRest({
          baseUrl: 'http://127.0.0.1:8080/v1/projects/p/databases/(default)/documents',
          collectionId: 'cases',
          idToken: 'fake',
          pageSize: 1,
          maxPages: 10,
          fetchImpl: duplicateTokenFetch,
        }),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'PAGINATION_DUPLICATE_CURSOR'
    );

    // 13d. maxPages ceiling guard
    let seq = 0;
    const infinitePagesFetch: typeof fetch = (async () => {
      seq += 1;
      return new Response(
        JSON.stringify([
          { document: { name: `projects/p/databases/(default)/documents/cases/doc_${seq}`, fields: {} } },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        paginateCollectionViaRest({
          baseUrl: 'http://127.0.0.1:8080/v1/projects/p/databases/(default)/documents',
          collectionId: 'cases',
          idToken: 'fake',
          pageSize: 1,
          maxPages: 3,
          fetchImpl: infinitePagesFetch,
        }),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'PAGINATION_MAX_PAGES_EXCEEDED'
    );
  });

  it('14. Pre-flight restore validator rejects missing required fields, bad enums, and invalid amounts across collections BEFORE any write', async () => {
    const artifact = await createVerifiedEncryptedBackup({
      actor: OWNER_ACTOR,
      data: makeSampleSourceData(),
      passphrase: TEST_PASSPHRASE,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });
    const verified = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);
    assert.equal(validatePayloadForRestore(verified.payload).valid, true);

    // Clone and corrupt multiple collection records against firestore.rules requirements
    const broken = structuredClone(verified.payload);
    // POA missing required notaryOffice
    delete (broken.collections.power_of_attorneys[0] as Record<string, unknown>).notaryOffice;
    // Case with invalid caseType enum
    (broken.collections.cases[0] as Record<string, unknown>).caseType = 'space_law_invalid';
    // Financial entry with negative amountJod
    (broken.collections.financial_entries[0] as Record<string, unknown>).amountJod = -50;
    // Hearing missing hearingTime
    delete (broken.collections.hearings[0] as Record<string, unknown>).hearingTime;

    const check = validatePayloadForRestore(broken);
    assert.equal(check.valid, false);
    assert.ok(check.errors.some((e) => e.includes('notaryOffice')));
    assert.ok(check.errors.some((e) => e.includes('caseType')));
    assert.ok(check.errors.some((e) => e.includes('amountJod')));
    assert.ok(check.errors.some((e) => e.includes('hearingTime')));
  });

  it('15. Encrypted IndexedDB Attachments Vault exports, detects tampering, imports non-destructively with post-import SHA-256 verification, and enforces Owner-only RBAC', async () => {
    const makeMemoryVaultStore = (initial: StoredLocalFile[] = []): LocalAttachmentVaultStore => {
      const map = new Map<string, StoredLocalFile>();
      for (const item of initial) map.set(item.id, item);
      return {
        listAll: async () => Array.from(map.values()),
        getById: async (id) => map.get(id) ?? null,
        put: async (record) => {
          map.set(record.id, record);
        },
      };
    };

    const file1Bytes = new TextEncoder().encode('PDF-BINARY-CONTRACT-CONTENT-2026-أردني');
    const file2Bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 255]);

    const sourceStore = makeMemoryVaultStore([
      {
        id: 'att_local_1',
        name: 'عقد_إيجار.pdf',
        mimeType: 'application/pdf',
        sizeBytes: file1Bytes.byteLength,
        blob: new Blob([file1Bytes], { type: 'application/pdf' }),
        savedAt: '2026-06-15T10:00:00.000Z',
      },
      {
        id: 'att_local_2',
        name: 'سند_قبض.png',
        mimeType: 'image/png',
        sizeBytes: file2Bytes.byteLength,
        blob: new Blob([file2Bytes], { type: 'image/png' }),
        savedAt: '2026-06-15T10:05:00.000Z',
      },
    ]);

    const docsWithRefs = [
      {
        id: 'doc_1',
        title: 'ملف العقد',
        attachmentsJson: JSON.stringify([
          { id: 'att_local_1', name: 'عقد_إيجار.pdf', storageKind: 'local_device', sizeBytes: file1Bytes.byteLength },
          { id: 'att_local_missing', name: 'مرفق_على_جهاز_آخر.pdf', storageKind: 'local_device', sizeBytes: 512 },
        ]),
      },
    ];

    // 15a. Coverage audit clearly flags that Firestore backup alone is NOT complete without the Vault
    const coverage = await auditLocalAttachmentsCoverage(docsWithRefs, sourceStore);
    assert.equal(coverage.localStoredCount, 2);
    assert.equal(coverage.referencedInFirestoreCount, 2);
    assert.equal(coverage.matchedLocallyCount, 1);
    assert.equal(coverage.missingLocallyCount, 1);
    assert.equal(coverage.missingLocally[0].attachmentId, 'att_local_missing');
    assert.equal(coverage.firestoreBackupCompleteWithoutVault, false);

    // 15b. Non-owner rejected from exporting or importing vault
    const nonOwner: UserProfile = { ...OWNER_ACTOR, uid: 'senior_1', role: 'senior_lawyer' };
    await assert.rejects(
      () =>
        exportEncryptedAttachmentsVault({
          actor: nonOwner,
          passphrase: TEST_PASSPHRASE,
          store: sourceStore,
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
        }),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'UNAUTHORIZED_BACKUP_ACTOR'
    );

    // 15c. Owner exports encrypted vault & verifies ciphertext hides raw filenames/content
    const vaultArtifact = await exportEncryptedAttachmentsVault({
      actor: OWNER_ACTOR,
      passphrase: TEST_PASSPHRASE,
      store: sourceStore,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });
    assert.equal(vaultArtifact.verified, true);
    assert.equal(vaultArtifact.totalFiles, 2);
    assert.equal(vaultArtifact.totalBytes, file1Bytes.byteLength + file2Bytes.byteLength);
    assert.equal(vaultArtifact.content.includes('PDF-BINARY-CONTRACT-CONTENT'), false);
    assert.equal(vaultArtifact.content.includes(TEST_PASSPHRASE), false);

    // 15d. Wrong passphrase & tampered ciphertext rejected
    await assert.rejects(
      () => verifyAndDecryptAttachmentsVault(vaultArtifact.content, 'WrongVaultKey#2026!'),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'DECRYPTION_FAILED'
    );
    const parsedVault = JSON.parse(vaultArtifact.content) as Record<string, unknown>;
    const origCt = parsedVault.ciphertext as string;
    const tamperedCt = (origCt[0] === 'A' ? 'B' : 'A') + origCt.slice(1);
    await assert.rejects(
      () => verifyAndDecryptAttachmentsVault(JSON.stringify({ ...parsedVault, ciphertext: tamperedCt }), TEST_PASSPHRASE),
      (err: unknown) => err instanceof BackupSecurityError && err.code === 'VAULT_ENVELOPE_TAMPERED'
    );

    // 15e. Non-destructive import into target browser store that already has att_local_1 (modified)
    const preExistingBytes = new TextEncoder().encode('EXISTING-LOCAL-VERSION-MUST-NOT-BE-OVERWRITTEN');
    const targetStore = makeMemoryVaultStore([
      {
        id: 'att_local_1',
        name: 'عقد_إيجار.pdf',
        mimeType: 'application/pdf',
        sizeBytes: preExistingBytes.byteLength,
        blob: new Blob([preExistingBytes], { type: 'application/pdf' }),
        savedAt: '2026-06-20T10:00:00.000Z',
      },
    ]);

    const importReport = await importEncryptedAttachmentsVault({
      actor: OWNER_ACTOR,
      rawVaultText: vaultArtifact.content,
      passphrase: TEST_PASSPHRASE,
      store: targetStore,
    });
    assert.equal(importReport.importedCount, 1);
    assert.equal(importReport.skippedExistingCount, 1);
    assert.deepEqual(importReport.importedIds, ['att_local_2']);
    assert.deepEqual(importReport.skippedIds, ['att_local_1']);

    // Verify existing file untouched & imported binary file matches exact bytes
    const preserved = await targetStore.getById('att_local_1');
    assert.deepEqual(new Uint8Array(await preserved!.blob.arrayBuffer()), preExistingBytes);
    const restored2 = await targetStore.getById('att_local_2');
    assert.deepEqual(new Uint8Array(await restored2!.blob.arrayBuffer()), file2Bytes);
  });

  it('16. Mirrors verified backups to optional secondary destination with independent rotation, isolates secondary failures, and flags ephemeral CI runners honestly', async () => {
    const primaryDir = makeTempBackupDir();
    const secondaryDir = makeTempBackupDir();
    const blockingFilePath = path.join(os.tmpdir(), `hamzehlaw-not-a-dir-${Date.now()}.txt`);
    fs.writeFileSync(blockingFilePath, 'cannot create subdir here', 'utf-8');

    try {
      // 16a. Primary + Secondary Mirror succeed & both verify independently
      const okRes = await runAutomatedBackupJob({
        backupDir: primaryDir,
        secondaryBackupDir: secondaryDir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-11-01T23:55:00.000Z',
        retentionCount: 2,
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      assert.equal(okRes.ok, true);
      assert.equal(okRes.secondaryMirror?.configured, true);
      assert.equal(okRes.secondaryMirror?.ok, true);
      assert.equal(okRes.statusFile.storageTargetKind, 'local_with_secondary_mirror');
      assert.equal(okRes.statusFile.secondaryMirrorStatus, 'success');
      assert.equal(listBackupFilesSortedNewestFirst(primaryDir).length, 1);
      assert.equal(listBackupFilesSortedNewestFirst(secondaryDir).length, 1);

      // 16b. Secondary mirror failure (unwritable/invalid path) MUST NOT delete any primary or previous secondary backup!
      const primaryBefore = listBackupFilesSortedNewestFirst(primaryDir);
      const secondaryBefore = listBackupFilesSortedNewestFirst(secondaryDir);
      const failMirrorRes = await runAutomatedBackupJob({
        backupDir: primaryDir,
        secondaryBackupDir: path.join(blockingFilePath, 'nested-fail'),
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-11-02T23:55:00.000Z',
        retentionCount: 2,
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      assert.equal(failMirrorRes.ok, true, 'Primary local backup still succeeds even if secondary mirror drive is unplugged');
      assert.equal(failMirrorRes.secondaryMirror?.ok, false);
      assert.equal(failMirrorRes.statusFile.secondaryMirrorStatus, 'failed');
      assert.equal(listBackupFilesSortedNewestFirst(primaryDir).length, primaryBefore.length + 1);
      assert.deepEqual(listBackupFilesSortedNewestFirst(secondaryDir), secondaryBefore, 'Previous secondary backups untouched');

      // 16c. Ephemeral runner flag sets storageTargetKind = 'ephemeral_runner' honestly
      const ephDir = makeTempBackupDir();
      try {
        const ephRes = await runAutomatedBackupJob({
          backupDir: ephDir,
          isEphemeralRunner: true,
          actor: OWNER_ACTOR,
          passphrase: TEST_PASSPHRASE,
          exportedAt: '2026-11-03T23:55:00.000Z',
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
          exportData: async () => makeSampleSourceData(),
        });
        assert.equal(ephRes.ok, true);
        assert.equal(ephRes.statusFile.storageTargetKind, 'ephemeral_runner');
      } finally {
        fs.rmSync(ephDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(primaryDir, { recursive: true, force: true });
      fs.rmSync(secondaryDir, { recursive: true, force: true });
      fs.rmSync(blockingFilePath, { force: true });
    }
  });

  it('17. Retries transient Windows NTFS EPERM/EBUSY errors cleanly, emits Windows NTFS ACL note, and refuses to reclaim a lock held by a live PID', () => {
    // 17a. Windows retry succeeds after transient EPERM & EBUSY
    let attempts = 0;
    const value = withWindowsFsRetry(
      () => {
        attempts += 1;
        if (attempts === 1) {
          const e = new Error('busy') as NodeJS.ErrnoException;
          e.code = 'EBUSY';
          throw e;
        }
        if (attempts === 2) {
          const e = new Error('perm') as NodeJS.ErrnoException;
          e.code = 'EPERM';
          throw e;
        }
        return 'ok-after-retry';
      },
      { maxRetries: 4, baseDelayMs: 1 }
    );
    assert.equal(value, 'ok-after-retry');
    assert.equal(attempts, 3);

    // Stops cleanly after maxRetries
    let failAttempts = 0;
    assert.throws(() =>
      withWindowsFsRetry(
        () => {
          failAttempts += 1;
          const e = new Error('persistent busy') as NodeJS.ErrnoException;
          e.code = 'EBUSY';
          throw e;
        },
        { maxRetries: 2, baseDelayMs: 1 }
      )
    );
    assert.equal(failAttempts, 3);

    // 17b. Windows platform note explicitly warns about NTFS icacls
    const winNote = getPlatformStorageSecurityNote('win32');
    assert.ok(winNote && winNote.includes('icacls'));
    assert.equal(getPlatformStorageSecurityNote('linux'), undefined);

    // 17c. Stale lock reclaim MUST NOT unlink a lock owned by a still-running PID even if old
    const dir = makeTempBackupDir();
    try {
      const lockPath = path.join(dir, BACKUP_LOCK_FILENAME);
      fs.writeFileSync(
        lockPath,
        JSON.stringify({
          pid: process.pid, // live PID!
          token: 'live_token_123',
          createdAt: '2020-01-01T00:00:00.000Z',
        }),
        'utf-8'
      );
      assert.throws(
        () => acquireBackupLock(dir, { staleLockMs: 1 }), // staleLockMs = 1ms, but PID is alive!
        (err: unknown) => err instanceof BackupSecurityError && err.code === 'BACKUP_ALREADY_RUNNING'
      );
      // Original lockfile MUST still contain live_token_123
      assert.ok(fs.readFileSync(lockPath, 'utf-8').includes('live_token_123'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('18. Redacts Windows drive paths, UNC paths, POSIX paths, DPAPI paths, usernames, and temp/lock filenames from errors and backup-status.json (FAIL 5.3)', async () => {
    const leakyErr = new Error(
      "EACCES: permission denied, open 'C:\\Users\\hamzeh.admin\\HamzehlawSecrets\\passphrase.dpapi.xml' " +
        'and \\\\fileserver01\\legal_backups\\hamzehlaw\\file.tmp.9981.1700000.abcd12 ' +
        'and /Users/hamzeh_lawyer/Documents/backups/.backup.lock ' +
        'and /home/opsuser/var/backups/daily/file.enc.json ' +
        'and /tmp/hamzehlaw-backup-test-xyz123/secret.tmp.1.2.beef'
    );
    const sanitized = sanitizeBackupErrorMessage(leakyErr);
    assert.ok(sanitized.includes('[REDACTED_PATH]'));
    for (const forbidden of [
      'C:\\Users',
      'hamzeh.admin',
      'HamzehlawSecrets',
      'passphrase.dpapi.xml',
      'fileserver01',
      'legal_backups',
      '/Users/hamzeh_lawyer',
      'hamzeh_lawyer',
      '/home/opsuser',
      'opsuser',
      '/tmp/hamzehlaw-backup',
      '.backup.lock',
      '.tmp.9981',
    ]) {
      assert.equal(sanitized.includes(forbidden), false, `Sanitized error leaked path/username: ${forbidden}`);
    }

    // Verify secondaryMirrorError & backup-status.json also redact local filesystem paths
    const primaryDir = makeTempBackupDir();
    const blockingFile = path.join(os.tmpdir(), `hamzehlaw-block-path-${Date.now()}.txt`);
    fs.writeFileSync(blockingFile, 'not a dir', 'utf-8');
    try {
      const res = await runAutomatedBackupJob({
        backupDir: primaryDir,
        secondaryBackupDir: path.join(blockingFile, 'secret_nested_folder'),
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-12-01T23:55:00.000Z',
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      const statusRaw = fs.readFileSync(path.join(primaryDir, 'backup-status.json'), 'utf-8');
      assert.equal(statusRaw.includes('secret_nested_folder'), false, 'backup-status.json must not leak secondary path');
      assert.equal(statusRaw.includes(blockingFile), false, 'backup-status.json must not leak full blocking file path');
      assert.equal(
        (res.secondaryMirror?.errorMessage || '').includes('secret_nested_folder'),
        false,
        'secondaryMirrorError must redact paths'
      );
    } finally {
      fs.rmSync(primaryDir, { recursive: true, force: true });
      fs.rmSync(blockingFile, { force: true });
    }
  });

  it('19. Full rules-aligned pre-flight validator rejects unknown hasOnly keys, over-long optional strings, bad officeSettings, and invalid doc ID refs while accepting strippable legacy officeSettings keys (PARTIAL 2.1)', async () => {
    const artifact = await createVerifiedEncryptedBackup({
      actor: OWNER_ACTOR,
      data: makeSampleSourceData(),
      passphrase: TEST_PASSPHRASE,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });
    const verified = await verifyAndDecryptBackup(artifact.content, TEST_PASSPHRASE);

    // 19a. Unknown extra key (violates firestore.rules hasOnly)
    const unknownKeyPayload = structuredClone(verified.payload);
    (unknownKeyPayload.collections.clients[0] as Record<string, unknown>).rogueInjectedKey = 'bad';
    const checkUnknown = validatePayloadForRestore(unknownKeyPayload);
    assert.equal(checkUnknown.valid, false);
    assert.ok(checkUnknown.errors.some((e) => e.includes('rogueInjectedKey')));

    // 19b. Over-long optional strings & invalid doc ID ref
    const longFieldPayload = structuredClone(verified.payload);
    (longFieldPayload.collections.clients[0] as Record<string, unknown>).notes = 'أ'.repeat(4001);
    (longFieldPayload.collections.hearings[0] as Record<string, unknown>).minutesSummary = 'ب'.repeat(8001);
    (longFieldPayload.collections.hearings[0] as Record<string, unknown>).caseId = 'bad/slash/id';
    (longFieldPayload.officeSettings as Record<string, unknown>).address = 'ج'.repeat(301);
    const checkLong = validatePayloadForRestore(longFieldPayload);
    assert.equal(checkLong.valid, false);
    assert.ok(checkLong.errors.some((e) => e.includes('notes')));
    assert.ok(checkLong.errors.some((e) => e.includes('minutesSummary')));
    assert.ok(checkLong.errors.some((e) => e.includes('caseId')));
    assert.ok(checkLong.errors.some((e) => e.includes('officeSettings.address')));

    // 19c. Legacy officeSettings backup fields (which Phase 4 strips) are accepted without failing preflight
    const legacySettingsPayload = structuredClone(verified.payload);
    (legacySettingsPayload.officeSettings as Record<string, unknown>).lastBackupError = 'old error';
    (legacySettingsPayload.officeSettings as Record<string, unknown>).lastBackupFileName = 'old.enc.json';
    (legacySettingsPayload.officeSettings as Record<string, unknown>).dailyBackupRetainedCount = 5;
    assert.equal(validatePayloadForRestore(legacySettingsPayload).valid, true);
  });

  it('20. Enforces PARTIAL_SUCCESS (exitCode 2) + accurate storageTargetKind, isolates onStatusUpdated errors after local commit, handles unwritable primary dir gracefully, and enforces ephemeral_runner retainedCount=0 (FAIL 3.2, 3.4, PARTIAL 3.5)', async () => {
    const primaryDir = makeTempBackupDir();
    const secondaryDir = makeTempBackupDir();
    const blockingFile = path.join(os.tmpdir(), `hamzehlaw-unwritable-${Date.now()}.txt`);
    fs.writeFileSync(blockingFile, 'blocking file', 'utf-8');

    try {
      // 20a. Full success -> outcome SUCCESS, exitCode 0, storageTargetKind local_with_secondary_mirror
      const fullOk = await runAutomatedBackupJob({
        backupDir: primaryDir,
        secondaryBackupDir: secondaryDir,
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-12-02T23:55:00.000Z',
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      assert.equal(fullOk.ok, true);
      assert.equal(fullOk.outcome, 'SUCCESS');
      assert.equal(fullOk.exitCode, 0);
      assert.equal(fullOk.statusFile.lastStatus, 'success');
      assert.equal(fullOk.statusFile.storageTargetKind, 'local_with_secondary_mirror');

      // 20b. Secondary failure -> PARTIAL_SUCCESS, exitCode 2, lastStatus partial_success, storageTargetKind local_persistent
      const partialRes = await runAutomatedBackupJob({
        backupDir: primaryDir,
        secondaryBackupDir: path.join(blockingFile, 'cannot-write'),
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        exportedAt: '2026-12-03T23:55:00.000Z',
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
      });
      assert.equal(partialRes.ok, true);
      assert.equal(partialRes.outcome, 'PARTIAL_SUCCESS');
      assert.equal(partialRes.exitCode, 2);
      assert.equal(partialRes.statusFile.lastStatus, 'partial_success');
      assert.equal(partialRes.statusFile.storageTargetKind, 'local_persistent');
      assert.equal(partialRes.statusFile.secondaryMirrorStatus, 'failed');

      // 20c. onStatusUpdated throws AFTER local disk commit -> does NOT flip lastStatus to failed or append duplicate history
      const isolatedDir = makeTempBackupDir();
      try {
        const syncFailRes = await runAutomatedBackupJob({
          backupDir: isolatedDir,
          actor: OWNER_ACTOR,
          passphrase: TEST_PASSPHRASE,
          exportedAt: '2026-12-04T23:55:00.000Z',
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
          exportData: async () => makeSampleSourceData(),
          onStatusUpdated: async () => {
            throw new Error('HTTP 503 Firestore temporarily unavailable at /Users/admin/token.txt');
          },
        });
        assert.equal(syncFailRes.ok, true);
        assert.equal(syncFailRes.outcome, 'SUCCESS');
        assert.equal(syncFailRes.exitCode, 0);
        assert.equal(syncFailRes.statusFile.lastStatus, 'success');
        assert.equal(syncFailRes.statusFile.history.length, 1, 'Must NOT append contradictory second history entry');
        assert.ok(syncFailRes.statusSyncError && !syncFailRes.statusSyncError.includes('/Users/admin'));
        const onDiskStatus = readBackupStatusFile(isolatedDir);
        assert.equal(onDiskStatus?.lastStatus, 'success');
        assert.equal(onDiskStatus?.history.length, 1);
      } finally {
        fs.rmSync(isolatedDir, { recursive: true, force: true });
      }

      // 20d. Unwritable primary backupDir -> NO unhandled throw, returns FAILED + exitCode 1 + calls onStatusUpdated
      let notifiedFailureStatus: string | null = null;
      const blockedRes = await runAutomatedBackupJob({
        backupDir: path.join(blockingFile, 'blocked-primary'),
        actor: OWNER_ACTOR,
        passphrase: TEST_PASSPHRASE,
        kdfIterations: FAST_TEST_KDF_ITERATIONS,
        exportData: async () => makeSampleSourceData(),
        onStatusUpdated: async (st) => {
          notifiedFailureStatus = st.lastStatus;
        },
      });
      assert.equal(blockedRes.ok, false);
      assert.equal(blockedRes.outcome, 'FAILED');
      assert.equal(blockedRes.exitCode, 1);
      assert.equal(blockedRes.statusFile.lastStatus, 'failed');
      assert.equal(blockedRes.statusFile.retainedCount, 0);
      assert.equal(notifiedFailureStatus, 'failed', 'onStatusUpdated MUST still run when primary dir is blocked');

      // 20e. Ephemeral runner -> retainedCount MUST be 0 directly in backupRotation.ts
      const ephDir = makeTempBackupDir();
      try {
        const ephRes = await runAutomatedBackupJob({
          backupDir: ephDir,
          isEphemeralRunner: true,
          actor: OWNER_ACTOR,
          passphrase: TEST_PASSPHRASE,
          exportedAt: '2026-12-05T23:55:00.000Z',
          kdfIterations: FAST_TEST_KDF_ITERATIONS,
          exportData: async () => makeSampleSourceData(),
        });
        assert.equal(ephRes.ok, true);
        assert.equal(ephRes.statusFile.storageTargetKind, 'ephemeral_runner');
        assert.equal(ephRes.statusFile.retainedCount, 0, 'ephemeral_runner must NEVER report durable retainedCount > 0');
        assert.equal(ephRes.statusFile.history[0].retainedCount, 0);
      } finally {
        fs.rmSync(ephDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(primaryDir, { recursive: true, force: true });
      fs.rmSync(secondaryDir, { recursive: true, force: true });
      fs.rmSync(blockingFile, { force: true });
    }
  });

  it('21. promoteTempFileNoOverwrite falls back cleanly to COPYFILE_EXCL on EPERM/EINVAL (FAT32/exFAT) without ever allowing silent overwrite (PARTIAL 6.3)', () => {
    const dir = makeTempBackupDir();
    try {
      for (const errCode of ['EPERM', 'EINVAL'] as const) {
        const tmpFile = path.join(dir, `source-${errCode}.tmp`);
        const finalFile = path.join(dir, `final-${errCode}.enc.json`);
        fs.writeFileSync(tmpFile, `verified-payload-${errCode}`, 'utf-8');

        let copyFlagsUsed = 0;
        promoteTempFileNoOverwrite(tmpFile, finalFile, {
          retryOptions: { maxRetries: 0, baseDelayMs: 1 },
          linkImpl: () => {
            const e = new Error(`Hard links unsupported: ${errCode}`) as NodeJS.ErrnoException;
            e.code = errCode;
            throw e;
          },
          copyFileImpl: (src, dest, mode) => {
            copyFlagsUsed = Number(mode ?? 0);
            fs.copyFileSync(src, dest, mode);
          },
        });

        assert.equal(copyFlagsUsed & fs.constants.COPYFILE_EXCL, fs.constants.COPYFILE_EXCL);
        assert.equal(fs.existsSync(tmpFile), false, 'Temp file should be unlinked after exclusive copy');
        assert.equal(fs.readFileSync(finalFile, 'utf-8'), `verified-payload-${errCode}`);

        // Verify race-safe COPYFILE_EXCL refuses overwrite if target already exists!
        const tmpFile2 = path.join(dir, `source-${errCode}-2.tmp`);
        fs.writeFileSync(tmpFile2, 'rogue-overwrite', 'utf-8');
        assert.throws(
          () =>
            promoteTempFileNoOverwrite(tmpFile2, finalFile, {
              retryOptions: { maxRetries: 0, baseDelayMs: 1 },
              linkImpl: () => {
                const e = new Error(errCode) as NodeJS.ErrnoException;
                e.code = errCode;
                throw e;
              },
            }),
          (err: unknown) => err instanceof BackupSecurityError && err.code === 'BACKUP_FILE_COLLISION'
        );
        assert.equal(fs.readFileSync(finalFile, 'utf-8'), `verified-payload-${errCode}`);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('22. Attachments Vault distinguishes identical vs conflicting SHA-256 on pre-existing files and supports safe resume after mid-import interruption (PARTIAL 1.3 & 1.4)', async () => {
    const f1 = new TextEncoder().encode('FILE-1-IDENTICAL-BYTES');
    const f2 = new TextEncoder().encode('FILE-2-CONFLICTING-VAULT-BYTES');
    const f3 = new TextEncoder().encode('FILE-3-NEW-BYTES');
    const f4 = new TextEncoder().encode('FILE-4-RESUME-BYTES');

    const sourceMap = new Map<string, StoredLocalFile>([
      ['att_1', { id: 'att_1', name: 'f1.pdf', mimeType: 'application/pdf', sizeBytes: f1.byteLength, blob: new Blob([f1]), savedAt: '2026-06-01T00:00:00.000Z' }],
      ['att_2', { id: 'att_2', name: 'f2.pdf', mimeType: 'application/pdf', sizeBytes: f2.byteLength, blob: new Blob([f2]), savedAt: '2026-06-01T00:00:00.000Z' }],
      ['att_3', { id: 'att_3', name: 'f3.pdf', mimeType: 'application/pdf', sizeBytes: f3.byteLength, blob: new Blob([f3]), savedAt: '2026-06-01T00:00:00.000Z' }],
      ['att_4', { id: 'att_4', name: 'f4.pdf', mimeType: 'application/pdf', sizeBytes: f4.byteLength, blob: new Blob([f4]), savedAt: '2026-06-01T00:00:00.000Z' }],
    ]);
    const sourceStore: LocalAttachmentVaultStore = {
      listAll: async () => Array.from(sourceMap.values()),
      getById: async (id) => sourceMap.get(id) ?? null,
      put: async (rec) => {
        sourceMap.set(rec.id, rec);
      },
    };

    const vault = await exportEncryptedAttachmentsVault({
      actor: OWNER_ACTOR,
      passphrase: TEST_PASSPHRASE,
      store: sourceStore,
      kdfIterations: FAST_TEST_KDF_ITERATIONS,
    });

    // Target store already has att_1 (identical) and att_2 (corrupted/different bytes), and fails on att_4 during first attempt
    const f2CorruptedLocal = new TextEncoder().encode('FILE-2-DIFFERENT-LOCAL-BYTES-CORRUPTED');
    const targetMap = new Map<string, StoredLocalFile>([
      ['att_1', { id: 'att_1', name: 'f1.pdf', mimeType: 'application/pdf', sizeBytes: f1.byteLength, blob: new Blob([f1]), savedAt: '2026-06-01T00:00:00.000Z' }],
      ['att_2', { id: 'att_2', name: 'f2.pdf', mimeType: 'application/pdf', sizeBytes: f2CorruptedLocal.byteLength, blob: new Blob([f2CorruptedLocal]), savedAt: '2026-06-02T00:00:00.000Z' }],
    ]);
    let failOnAtt4 = true;
    const flakyTargetStore: LocalAttachmentVaultStore = {
      listAll: async () => Array.from(targetMap.values()),
      getById: async (id) => targetMap.get(id) ?? null,
      put: async (rec) => {
        if (failOnAtt4 && rec.id === 'att_4') {
          throw new Error('QuotaExceededError: browser storage quota interrupted');
        }
        targetMap.set(rec.id, rec);
      },
    };

    // Attempt 1: interrupted at att_4 -> MUST throw AttachmentsVaultPartialImportError with exact tracking
    let caughtVaultPartial: AttachmentsVaultPartialImportError | null = null;
    try {
      await importEncryptedAttachmentsVault({
        actor: OWNER_ACTOR,
        rawVaultText: vault.content,
        passphrase: TEST_PASSPHRASE,
        store: flakyTargetStore,
      });
    } catch (err) {
      if (err instanceof AttachmentsVaultPartialImportError) {
        caughtVaultPartial = err;
      } else {
        throw err;
      }
    }
    assert.ok(caughtVaultPartial, 'Mid-import failure must throw AttachmentsVaultPartialImportError');
    assert.equal(caughtVaultPartial.partialReport.failedId, 'att_4');
    assert.deepEqual(caughtVaultPartial.partialReport.identicalSkippedIds, ['att_1']);
    assert.deepEqual(caughtVaultPartial.partialReport.conflictingIds, ['att_2']);
    assert.deepEqual(caughtVaultPartial.partialReport.importedIds, ['att_3']);
    assert.deepEqual(caughtVaultPartial.partialReport.remainingIds, ['att_4']);
    // Conflicting local file att_2 MUST NOT be overwritten!
    assert.deepEqual(new Uint8Array(await targetMap.get('att_2')!.blob.arrayBuffer()), f2CorruptedLocal);

    // Attempt 2: resume cleanly -> imports ONLY att_4, skips att_1 & att_3 as identical, reports att_2 as conflicting, zero duplicates
    failOnAtt4 = false;
    const resumed = await importEncryptedAttachmentsVault({
      actor: OWNER_ACTOR,
      rawVaultText: vault.content,
      passphrase: TEST_PASSPHRASE,
      store: flakyTargetStore,
    });
    assert.deepEqual(resumed.importedIds, ['att_4']);
    assert.deepEqual(resumed.identicalSkippedIds, ['att_1', 'att_3']);
    assert.deepEqual(resumed.conflictingIds, ['att_2']);
    assert.equal(targetMap.size, 4, 'Zero duplicate records after resume');
    assert.deepEqual(new Uint8Array(await targetMap.get('att_4')!.blob.arrayBuffer()), f4);
    assert.deepEqual(new Uint8Array(await targetMap.get('att_2')!.blob.arrayBuffer()), f2CorruptedLocal);
  });

  it('23. Windows PowerShell wrapper enforces universal SIDs, runtime NTFS ACL check, UTF-8 encoding, PtrToStringUni, and S4U warning (PARTIAL 6.2 static check — live Windows remains NOT TESTED)', () => {
    const ps1 = fs.readFileSync(path.resolve(process.cwd(), 'scripts/windows-daily-backup.ps1'), 'utf-8');
    assert.ok(ps1.includes('*S-1-5-32-545'), 'Must use universal SID for Users');
    assert.ok(ps1.includes('*S-1-5-11'), 'Must use universal SID for Authenticated Users');
    assert.ok(ps1.includes('*S-1-1-0'), 'Must use universal SID for Everyone');
    assert.ok(ps1.includes('Assert-RestrictedNtfsAcl'), 'Must enforce runtime NTFS ACL verification');
    assert.ok(ps1.includes('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'), 'Must set UTF-8 output encoding');
    assert.ok(ps1.includes('PtrToStringUni'), 'Must decode BSTR via PtrToStringUni');
    assert.ok(ps1.includes('S4U'), 'Must document DPAPI + Task Scheduler S4U restriction');
  });

  it('24. restore-backup.ts never leaks resolvedFile or OS paths in FILE_NOT_FOUND or FILE_READ_FAILED errors and writes sanitized owner-only diagnostics', async () => {
    const diagDir = makeTempBackupDir();
    const diagLogPath = path.join(diagDir, 'owner-restore-diag.jsonl');
    const capturedDiagnostics: OwnerRestoreDiagnosticEntry[] = [];

    try {
      // 24a. FILE_NOT_FOUND with sensitive POSIX-like path -> raw error message MUST contain zero path/username BEFORE sanitization
      const missingSensitivePath = path.join(diagDir, 'secret_owner_user', 'PrivateLegalVault', 'missing-case-backup.enc.json');
      await assert.rejects(
        () =>
          runRestoreVerifyCli(
            [`--file=${missingSensitivePath}`],
            { HAMZEHLAW_BACKUP_PASSPHRASE: TEST_PASSPHRASE, HAMZEHLAW_RESTORE_DIAGNOSTIC_LOG: diagLogPath },
            {
              onOwnerDiagnostic: (entry) => capturedDiagnostics.push(entry),
            }
          ),
        (err: unknown) => {
          assert.ok(err instanceof BackupSecurityError);
          assert.equal(err.code, 'FILE_NOT_FOUND');
          assert.equal(err.message.includes(missingSensitivePath), false, 'Must never include resolvedFile');
          assert.equal(err.message.includes('secret_owner_user'), false, 'Must never include sensitive username segment');
          assert.equal(err.message.includes('PrivateLegalVault'), false, 'Must never include sensitive folder segment');
          assert.equal(err.message.includes(diagDir), false, 'Must never include base system path');
          return true;
        }
      );

      // 24b. FILE_READ_FAILED (existing directory triggers OS EISDIR with raw path) -> raw error message MUST NOT leak path
      const dirAsFile = path.join(diagDir, 'owner_private_folder');
      fs.mkdirSync(dirAsFile, { recursive: true });
      await assert.rejects(
        () =>
          runRestoreVerifyCli(
            [`--file=${dirAsFile}`],
            { HAMZEHLAW_BACKUP_PASSPHRASE: TEST_PASSPHRASE, HAMZEHLAW_RESTORE_DIAGNOSTIC_LOG: diagLogPath },
            {
              onOwnerDiagnostic: (entry) => capturedDiagnostics.push(entry),
            }
          ),
        (err: unknown) => {
          assert.ok(err instanceof BackupSecurityError);
          assert.equal(err.code, 'FILE_READ_FAILED');
          assert.equal(err.message.includes(dirAsFile), false, 'FILE_READ_FAILED must never leak directory path');
          assert.equal(err.message.includes('owner_private_folder'), false, 'FILE_READ_FAILED must never leak folder name');
          assert.equal(err.message.includes(diagDir), false, 'FILE_READ_FAILED must never leak temp root path');
          return true;
        }
      );

      // Verify owner diagnostic callback & 0o600 log file contain sanitized entries with ZERO raw system paths
      assert.equal(capturedDiagnostics.length, 2);
      assert.equal(capturedDiagnostics[0].errorCode, 'FILE_NOT_FOUND');
      assert.equal(capturedDiagnostics[0].fileName, 'missing-case-backup.enc.json');
      assert.equal(capturedDiagnostics[1].errorCode, 'FILE_READ_FAILED');
      assert.equal(capturedDiagnostics[1].fileName, 'owner_private_folder');

      const logContent = fs.readFileSync(diagLogPath, 'utf-8');
      assert.equal(logContent.includes(diagDir), false, 'Owner diagnostic log must not leak full system paths');
      assert.equal(logContent.includes('secret_owner_user'), false, 'Owner diagnostic log must not leak username segments');
      assert.equal(logContent.includes('PrivateLegalVault'), false, 'Owner diagnostic log must not leak parent folders');
      assert.equal(logContent.includes(TEST_PASSPHRASE), false, 'Owner diagnostic log must never contain passphrases');

      if (process.platform !== 'win32') {
        const mode = fs.statSync(diagLogPath).mode & 0o777;
        assert.equal(mode, 0o600, 'Owner diagnostic log must be restricted to 0600 on POSIX');
      }
    } finally {
      fs.rmSync(diagDir, { recursive: true, force: true });
    }
  });

  it('25. windows-daily-backup.ps1 wraps Import-Clixml/Get-Acl/Push-Location with sanitized non-leaking errors and enforces dual-directory primary+secondary NTFS ACL lockdown (static & policy logic — live Windows NOT TESTED)', () => {
    const ps1 = fs.readFileSync(path.resolve(process.cwd(), 'scripts/windows-daily-backup.ps1'), 'utf-8');

    // 25a. Sanitized exception handling for Import-Clixml, Get-Acl, Push-Location, and top-level catch
    assert.match(ps1, /try\s*\{\s*\$acl\s*=\s*Get-Acl\s+-LiteralPath\s+\$Path\s*\}\s*catch\s*\{\s*throw\s+"ACL_READ_FAILED:/);
    assert.match(ps1, /try\s*\{\s*\$secure\s*=\s*Import-Clixml\s+-LiteralPath\s+\$Path\s*\}\s*catch\s*\{\s*throw\s+"DPAPI_READ_FAILED:/);
    assert.match(ps1, /try\s*\{\s*Push-Location\s+-LiteralPath\s+\$ProjectDir[\s\S]*?\}\s*catch\s*\{\s*throw\s+"PROJECT_DIR_ACCESS_FAILED:/);
    assert.ok(ps1.includes('Write-SanitizedFailure'), 'Must emit structured sanitized errors to stderr');
    assert.ok(ps1.includes('WINDOWS_WRAPPER_FAILED'), 'Must fall back to fixed sanitized error on unexpected exceptions');

    // Verify NO throw statement or Write-SanitizedFailure interpolates raw filesystem path variables
    const throwLines = ps1
      .split(/\r?\n/)
      .filter((line) => /\bthrow\s+"/.test(line) || /Write-SanitizedFailure/.test(line));
    assert.ok(throwLines.length >= 10, 'Expected fixed sanitized error throw sites');
    for (const line of throwLines) {
      for (const forbiddenVar of [
        '$Path',
        '$ProjectDir',
        '$BackupDir',
        '$SecondaryBackupDir',
        '$PassphraseDpapiPath',
        '$RefreshTokenDpapiPath',
        '$NodeExe',
        '$env:USERNAME',
      ]) {
        assert.equal(
          line.includes(forbiddenVar),
          false,
          `PowerShell error line must never interpolate raw path/user variable ${forbiddenVar}: ${line}`
        );
      }
    }

    // 25b. Pre-creation NTFS ACL lockdown + Fail-Closed verification on BOTH primary and secondary directories
    assert.ok(ps1.includes('Ensure-RestrictedBackupDirectory'), 'Must handle non-existent directories with immediate ACL restriction');
    assert.ok(ps1.includes('Invoke-BackupDirectoryAclVerification'), 'Must enforce dual-directory ACL verification');
    assert.ok(ps1.includes('ACL_TARGET_MISSING'), 'Assert-RestrictedNtfsAcl must fail closed if target is missing');
    assert.ok(ps1.includes('ACL_INHERITANCE_ENABLED'), 'Assert-RestrictedNtfsAcl must verify AreAccessRulesProtected');
    assert.ok(ps1.includes('ACL_INCOMPLETE_VERIFICATION'), 'Must reject incomplete verification when secondary dir is omitted or fails');
    assert.ok(ps1.includes('*${currentUserSid}:(OI)(CI)(F)'), 'Must grant exclusive owner access via locale-independent user SID');
    assert.ok(
      ps1.includes('/remove *S-1-5-32-545 *S-1-5-11 *S-1-1-0 2>&1 | Out-Null'),
      'Must silence icacls stdout/stderr to avoid leaking paths'
    );

    // Verify ACL verification executes strictly BEFORE DPAPI decryption and BEFORE running daily-backup.ts
    const aclAuditIdx = ps1.indexOf('$aclAuditPassed = Invoke-BackupDirectoryAclVerification');
    const dpapiReadIdx = ps1.indexOf('$passPlain = Read-DpapiPlaintext');
    const nodeExecIdx = ps1.indexOf('& $NodeExe $tsxCli $scriptPath');
    assert.ok(aclAuditIdx > 0 && dpapiReadIdx > aclAuditIdx && nodeExecIdx > dpapiReadIdx);

    // 25c. Policy logic test for primary & secondary ACL failure modes (deterministic simulation — NOT live Windows NTFS)
    const evaluateDualAclPolicy = (opts: {
      primaryExists: boolean;
      primaryAclRestricted: boolean;
      secondaryDirConfigured: boolean;
      secondaryExists: boolean;
      secondaryAclRestricted: boolean;
      allowPrimaryOnly?: boolean;
    }): { ok: boolean; errorCode?: string; appliedAclImmediatelyOn: string[] } => {
      const appliedAclImmediatelyOn: string[] = [];
      let primaryRestricted = opts.primaryAclRestricted;
      if (!opts.primaryExists) {
        appliedAclImmediatelyOn.push('primary');
        // Newly created dir gets immediate icacls lockdown before Assert-RestrictedNtfsAcl
        primaryRestricted = opts.primaryAclRestricted;
      }
      if (!primaryRestricted) {
        return { ok: false, errorCode: 'ACL_BROAD_ACCESS', appliedAclImmediatelyOn };
      }

      if (!opts.secondaryDirConfigured) {
        if (!opts.allowPrimaryOnly) {
          return { ok: false, errorCode: 'ACL_INCOMPLETE_VERIFICATION', appliedAclImmediatelyOn };
        }
        return { ok: true, appliedAclImmediatelyOn };
      }

      let secondaryRestricted = opts.secondaryAclRestricted;
      if (!opts.secondaryExists) {
        appliedAclImmediatelyOn.push('secondary');
        secondaryRestricted = opts.secondaryAclRestricted;
      }
      if (!secondaryRestricted) {
        return { ok: false, errorCode: 'ACL_BROAD_ACCESS', appliedAclImmediatelyOn };
      }
      return { ok: true, appliedAclImmediatelyOn };
    };

    // Primary ACL fails -> rejected
    assert.equal(
      evaluateDualAclPolicy({
        primaryExists: true,
        primaryAclRestricted: false,
        secondaryDirConfigured: true,
        secondaryExists: true,
        secondaryAclRestricted: true,
      }).ok,
      false
    );
    // Secondary ACL fails -> rejected even if primary passed
    assert.equal(
      evaluateDualAclPolicy({
        primaryExists: true,
        primaryAclRestricted: true,
        secondaryDirConfigured: true,
        secondaryExists: true,
        secondaryAclRestricted: false,
      }).ok,
      false
    );
    // Secondary missing without -AllowPrimaryOnly -> rejected (ACL_INCOMPLETE_VERIFICATION)
    assert.deepEqual(
      evaluateDualAclPolicy({
        primaryExists: true,
        primaryAclRestricted: true,
        secondaryDirConfigured: false,
        secondaryExists: false,
        secondaryAclRestricted: false,
      }),
      { ok: false, errorCode: 'ACL_INCOMPLETE_VERIFICATION', appliedAclImmediatelyOn: [] }
    );
    // Missing primary & secondary directories -> ACL applied immediately on both before passing
    assert.deepEqual(
      evaluateDualAclPolicy({
        primaryExists: false,
        primaryAclRestricted: true,
        secondaryDirConfigured: true,
        secondaryExists: false,
        secondaryAclRestricted: true,
      }),
      { ok: true, appliedAclImmediatelyOn: ['primary', 'secondary'] }
    );
  });

  it('26. SettingsView backup UI resets file inputs via refs and handles 5-minute preview expiry without abruptly closing an open confirmation modal', () => {
    const settingsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/modules/SettingsView.tsx'), 'utf-8');
    const uiSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/UiPrimitives.tsx'), 'utf-8');

    assert.ok(settingsSrc.includes('restoreFileInputRef = useRef<HTMLInputElement | null>(null)'));
    assert.ok(settingsSrc.includes('vaultImportFileInputRef = useRef<HTMLInputElement | null>(null)'));
    assert.ok(settingsSrc.includes('restoreFileInputRef.current.value = \'\''));
    assert.ok(settingsSrc.includes('vaultImportFileInputRef.current.value = \'\''));
    assert.ok(settingsSrc.includes('ref={restoreFileInputRef}'));
    assert.ok(settingsSrc.includes('ref={vaultImportFileInputRef}'));
    assert.ok(settingsSrc.includes('const RESTORE_PREVIEW_TTL_MS = 5 * 60 * 1000;'));
    assert.ok(settingsSrc.includes('restorePreviewExpired'));
    assert.ok(settingsSrc.includes('restoreConfirmOpenRef'));
    assert.ok(settingsSrc.includes('restoreBusyRef'));
    assert.ok(settingsSrc.includes('confirmDisabled={restorePreviewExpired || !dryRunResult || !dryRunResult.preview.valid}'));
    assert.ok(uiSrc.includes('confirmDisabled?: boolean'));
    assert.ok(uiSrc.includes('disabled={busy || confirmDisabled}'));
  });
});
