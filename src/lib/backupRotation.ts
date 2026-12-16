import fs from 'node:fs';
import path from 'node:path';
import type { BackupStorageTargetKind, UserProfile } from '../types/legal';
import {
  BackupSecurityError,
  createVerifiedEncryptedBackup,
  sanitizeBackupErrorMessage,
  verifyAndDecryptBackup,
  type BackupMode,
  type CreateBackupSourceData,
} from './backupEngine';

export const DEFAULT_DAILY_RETENTION = 7;
export const DEFAULT_STALE_LOCK_MS = 2 * 60 * 60 * 1000; // 2 hours
export const BACKUP_LOCK_FILENAME = '.backup.lock';
export const BACKUP_RECLAIM_LOCK_FILENAME = '.backup.reclaim.lock';
export const BACKUP_STATUS_FILENAME = 'backup-status.json';

// Supports both new collision-free names (...-SSSZ-<hex>.enc.json) and legacy (...-SSZ.enc.json)
const BACKUP_FILE_REGEX =
  /^hamzehlaw-backup-(?:daily|manual)-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-\d{3})?Z(?:-[a-f0-9]{6,16})?\.enc\.json$/;

export interface SecondaryMirrorResult {
  configured: boolean;
  ok: boolean;
  targetDir?: string;
  filePath?: string;
  retainedCount?: number;
  prunedFiles?: string[];
  errorMessage?: string;
}

export type BackupRunStatus = 'success' | 'partial_success' | 'failed';
export type BackupOutcome = 'SUCCESS' | 'PARTIAL_SUCCESS' | 'FAILED';

export interface BackupRunRecord {
  attemptedAt: string;
  completedAt: string;
  mode: BackupMode;
  status: BackupRunStatus;
  fileName?: string;
  payloadSha256?: string;
  envelopeSha256?: string;
  totalRecords?: number;
  retainedCount: number;
  prunedFiles?: string[];
  storageTargetKind?: BackupStorageTargetKind;
  secondaryMirrorStatus?: 'not_configured' | 'success' | 'failed';
  secondaryMirrorError?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface BackupStatusFile {
  lastAttemptAt: string;
  lastSuccessAt?: string;
  lastStatus: BackupRunStatus;
  lastFileName?: string;
  lastChecksumSha256?: string;
  lastTotalRecords?: number;
  retainedCount: number;
  retainedFiles: string[];
  storageTargetKind: BackupStorageTargetKind;
  storageLocationHint: string;
  secondaryMirrorStatus: 'not_configured' | 'success' | 'failed';
  secondaryMirrorLastSuccessAt?: string;
  secondaryMirrorError?: string;
  platformSecurityNote?: string;
  lastError?: string;
  history: BackupRunRecord[];
}

export interface AutomatedBackupResult {
  ok: boolean;
  outcome: BackupOutcome;
  exitCode: 0 | 1 | 2;
  filePath?: string;
  fileName?: string;
  exportedAt?: string;
  payloadSha256?: string;
  envelopeSha256?: string;
  totalRecords?: number;
  retainedFiles: string[];
  prunedFiles: string[];
  secondaryMirror?: SecondaryMirrorResult;
  statusSyncError?: string;
  errorCode?: string;
  errorMessage?: string;
  statusFile: BackupStatusFile;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

export function getPlatformStorageSecurityNote(platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform === 'win32') {
    return 'تنبيه Windows: صلاحيات chmod 0700/0600 لا تفرض حماية NTFS ACL تلقائياً؛ يجب تطبيق icacls لتقييد الوصول إلى مجلد النسخ الاحتياطي.';
  }
  return undefined;
}

function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  try {
    const arr = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(arr, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // bounded fallback
    }
  }
}

/**
 * Bounded retry helper for Windows NTFS transient file-lock errors (`EPERM` / `EBUSY`),
 * such as brief antivirus / Windows Defender scans during atomic rename/link operations.
 */
export function withWindowsFsRetry<T>(
  operation: () => T,
  options?: { maxRetries?: number; baseDelayMs?: number }
): T {
  const maxRetries = Math.max(0, options?.maxRetries ?? 5);
  const baseDelayMs = Math.max(1, options?.baseDelayMs ?? 40);
  let attempt = 0;

  while (true) {
    try {
      return operation();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const retryable = code === 'EPERM' || code === 'EBUSY';
      if (!retryable || attempt >= maxRetries) {
        throw err;
      }
      attempt += 1;
      sleepSyncMs(baseDelayMs * attempt);
    }
  }
}

export function resolveSafeBackupPath(backupDir: string, fileName: string): string {
  const baseDir = path.resolve(backupDir);
  const resolved = path.resolve(baseDir, fileName);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new BackupSecurityError('PATH_TRAVERSAL_BLOCKED', 'مسار ملف النسخة الاحتياطية غير مسموح به.');
  }
  return resolved;
}

export function ensureProtectedBackupDir(backupDir: string): string {
  const baseDir = path.resolve(backupDir);
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(baseDir, 0o700);
    } catch {
      // Non-POSIX mounts may reject chmod
    }
  }
  return baseDir;
}

/**
 * Writes UTF-8 content exclusively to a new temp file (`O_CREAT | O_EXCL`),
 * flushes kernel buffers via `fsyncSync` where supported, and sets 0600 on POSIX.
 */
export function writeTempFileDurableSync(tmpPath: string, content: string): void {
  const fd = fs.openSync(tmpPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, content, { encoding: 'utf-8' });
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some virtual filesystems do not support fsync on regular files
    }
  } finally {
    fs.closeSync(fd);
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Ignore on non-POSIX filesystems
    }
  }
}

/**
 * Promotes a verified temp file to its final destination WITHOUT allowing silent overwrite.
 * Uses OS-atomic `linkSync` (fails with `EEXIST` if destination exists) + `unlinkSync`,
 * with bounded `EPERM`/`EBUSY` retry for Windows NTFS.
 * On filesystems that reject hard links (EXDEV / ENOSYS / ENOTSUP / EPERM / EINVAL,
 * e.g. FAT32/exFAT external USB drives), falls back safely to `copyFileSync(..., COPYFILE_EXCL)`
 * + `unlinkSync` so silent overwrite remains impossible!
 */
export function promoteTempFileNoOverwrite(
  tmpPath: string,
  finalPath: string,
  options?: {
    linkImpl?: typeof fs.linkSync;
    copyFileImpl?: typeof fs.copyFileSync;
    unlinkImpl?: typeof fs.unlinkSync;
    retryOptions?: { maxRetries?: number; baseDelayMs?: number };
  }
): void {
  const linkFn = options?.linkImpl ?? fs.linkSync;
  const copyFileFn = options?.copyFileImpl ?? fs.copyFileSync;
  const unlinkFn = options?.unlinkImpl ?? fs.unlinkSync;

  if (fs.existsSync(finalPath)) {
    throw new BackupSecurityError(
      'BACKUP_FILE_COLLISION',
      'توجد نسخة احتياطية موثّقة بنفس الاسم مسبقاً — تم منع الاستبدال الصامت لحماية النسخة القائمة.'
    );
  }

  try {
    withWindowsFsRetry(() => linkFn(tmpPath, finalPath), options?.retryOptions);
    withWindowsFsRetry(() => unlinkFn(tmpPath), options?.retryOptions);
    return;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EEXIST') {
      throw new BackupSecurityError(
        'BACKUP_FILE_COLLISION',
        'توجد نسخة احتياطية موثّقة بنفس الاسم مسبقاً — تم منع الاستبدال الصامت لحماية النسخة القائمة.'
      );
    }
    // Fallback only if hard links are unsupported on this mount/filesystem
    // (EXDEV / ENOSYS / ENOTSUP / EPERM / EINVAL — including FAT32/exFAT external USB drives)
    if (
      code !== 'EXDEV' &&
      code !== 'ENOSYS' &&
      code !== 'ENOTSUP' &&
      code !== 'EPERM' &&
      code !== 'EINVAL'
    ) {
      throw err;
    }
  }

  // Safe non-overwriting fallback: COPYFILE_EXCL fails atomically with EEXIST if target already exists
  if (fs.existsSync(finalPath)) {
    throw new BackupSecurityError(
      'BACKUP_FILE_COLLISION',
      'توجد نسخة احتياطية موثّقة بنفس الاسم مسبقاً — تم منع الاستبدال الصامت لحماية النسخة القائمة.'
    );
  }
  try {
    withWindowsFsRetry(
      () => copyFileFn(tmpPath, finalPath, fs.constants.COPYFILE_EXCL),
      options?.retryOptions
    );
  } catch (copyErr) {
    const copyCode = (copyErr as NodeJS.ErrnoException)?.code;
    if (copyCode === 'EEXIST') {
      throw new BackupSecurityError(
        'BACKUP_FILE_COLLISION',
        'توجد نسخة احتياطية موثّقة بنفس الاسم مسبقاً — تم منع الاستبدال الصامت لحماية النسخة القائمة.'
      );
    }
    throw copyErr;
  }
  withWindowsFsRetry(() => unlinkFn(tmpPath), options?.retryOptions);
}

export function listBackupFilesSortedNewestFirst(backupDir: string): string[] {
  const baseDir = path.resolve(backupDir);
  if (!fs.existsSync(baseDir)) return [];
  const entries = fs.readdirSync(baseDir);
  return entries
    .filter((name) => BACKUP_FILE_REGEX.test(name))
    .sort((a, b) => b.localeCompare(a));
}

export function readBackupStatusFile(backupDir: string): BackupStatusFile | null {
  const statusPath = resolveSafeBackupPath(backupDir, BACKUP_STATUS_FILENAME);
  if (!fs.existsSync(statusPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(statusPath, 'utf-8')) as BackupStatusFile;
  } catch {
    return null;
  }
}

function writeBackupStatusFile(backupDir: string, status: BackupStatusFile): void {
  const statusPath = resolveSafeBackupPath(backupDir, BACKUP_STATUS_FILENAME);
  const tmpPath = `${statusPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
  writeTempFileDurableSync(tmpPath, JSON.stringify(status, null, 2));
  withWindowsFsRetry(() => fs.renameSync(tmpPath, statusPath));
}

export interface BackupLockHandle {
  lockPath: string;
  token: string;
  release: () => void;
}

function inspectStaleLock(
  lockPath: string,
  staleLockMs: number
): { isStale: boolean; token?: string } {
  try {
    const raw = fs.readFileSync(lockPath, 'utf-8');
    const parsed = JSON.parse(raw) as { pid?: number; startedAt?: string; token?: string };
    const startedMs = parsed.startedAt ? Date.parse(parsed.startedAt) : 0;
    const ageMs = Date.now() - startedMs;
    if (
      Number.isFinite(ageMs) &&
      ageMs > staleLockMs &&
      typeof parsed.pid === 'number' &&
      !isProcessAlive(parsed.pid) &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0
    ) {
      return { isStale: true, token: parsed.token };
    }
  } catch {
    // Unreadable or being written -> treat as active
  }
  return { isStale: false };
}

/**
 * Acquires an OS-atomic exclusive lock file (`O_CREAT | O_EXCL` via `'wx'`)
 * so two backup processes/runs can NEVER execute concurrently.
 * Stale-lock reclamation is serialized via `.backup.reclaim.lock` so a second
 * process can NEVER unlink a live lock freshly acquired by another process.
 */
export function acquireBackupLock(
  backupDir: string,
  options?: { staleLockMs?: number }
): BackupLockHandle {
  const baseDir = ensureProtectedBackupDir(backupDir);
  const lockPath = resolveSafeBackupPath(baseDir, BACKUP_LOCK_FILENAME);
  const reclaimLockPath = resolveSafeBackupPath(baseDir, BACKUP_RECLAIM_LOCK_FILENAME);
  const staleLockMs = options?.staleLockMs ?? DEFAULT_STALE_LOCK_MS;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const tryCreateLock = (): void => {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try {
      const body = JSON.stringify({
        pid: process.pid,
        token,
        startedAt: new Date().toISOString(),
      });
      fs.writeFileSync(fd, body, { encoding: 'utf-8' });
      try {
        fs.fsyncSync(fd);
      } catch {
        // ignore if unsupported
      }
    } finally {
      fs.closeSync(fd);
    }
  };

  try {
    tryCreateLock();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EEXIST') {
      throw err;
    }

    const firstCheck = inspectStaleLock(lockPath, staleLockMs);
    if (!firstCheck.isStale) {
      throw new BackupSecurityError(
        'BACKUP_ALREADY_RUNNING',
        'توجد عملية نسخ احتياطي قيد التشغيل حالياً — تم منع التشغيل المتزامن لحماية سلامة النسخ.'
      );
    }

    // Serialize stale-lock reclaim using an atomic guard lock so two reclaimers
    // cannot delete each other's newly created `.backup.lock`.
    let reclaimFd: number | null = null;
    try {
      reclaimFd = fs.openSync(reclaimLockPath, 'wx', 0o600);
      fs.writeFileSync(
        reclaimFd,
        JSON.stringify({ pid: process.pid, at: new Date().toISOString() }),
        { encoding: 'utf-8' }
      );
      fs.closeSync(reclaimFd);
      reclaimFd = null;

      // Re-verify inside the reclaim lock that the exact same stale token is still present!
      const secondCheck = inspectStaleLock(lockPath, staleLockMs);
      if (secondCheck.isStale && secondCheck.token === firstCheck.token) {
        withWindowsFsRetry(() => fs.unlinkSync(lockPath));
        tryCreateLock();
      } else {
        throw new BackupSecurityError(
          'BACKUP_ALREADY_RUNNING',
          'توجد عملية نسخ احتياطي قيد التشغيل حالياً — تم منع التشغيل المتزامن لحماية سلامة النسخ.'
        );
      }
    } catch (reclaimErr) {
      if (reclaimErr instanceof BackupSecurityError) throw reclaimErr;
      throw new BackupSecurityError(
        'BACKUP_ALREADY_RUNNING',
        'توجد عملية نسخ احتياطي قيد التشغيل حالياً — تم منع التشغيل المتزامن لحماية سلامة النسخ.'
      );
    } finally {
      if (reclaimFd !== null) {
        try {
          fs.closeSync(reclaimFd);
        } catch {
          // ignore
        }
      }
      try {
        if (fs.existsSync(reclaimLockPath)) {
          fs.unlinkSync(reclaimLockPath);
        }
      } catch {
        // ignore
      }
    }
  }

  let released = false;
  return {
    lockPath,
    token,
    release: () => {
      if (released) return;
      released = true;
      try {
        const raw = fs.readFileSync(lockPath, 'utf-8');
        const parsed = JSON.parse(raw) as { token?: string };
        if (parsed.token === token) {
          withWindowsFsRetry(() => fs.unlinkSync(lockPath));
        }
      } catch {
        // Lock already removed
      }
    },
  };
}

/**
 * Mirrors an already-verified encrypted backup file to an admin-configured secondary
 * destination (e.g., encrypted external USB drive or second mounted partition).
 * Verifies full decryption + SHA-256 on the secondary disk BEFORE promoting or rotating.
 * Failures here NEVER delete primary local backups or existing secondary backups.
 */
async function mirrorVerifiedBackupToSecondary(params: {
  secondaryDir: string;
  fileName: string;
  content: string;
  passphrase: string;
  expectedPayloadSha256: string;
  expectedEnvelopeSha256: string;
  expectedTotalRecords: number;
  retentionCount: number;
}): Promise<SecondaryMirrorResult> {
  const targetDir = path.resolve(params.secondaryDir);
  let tmpPath: string | null = null;
  try {
    ensureProtectedBackupDir(targetDir);
    const finalPath = resolveSafeBackupPath(targetDir, params.fileName);
    tmpPath = `${finalPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;

    writeTempFileDurableSync(tmpPath, params.content);

    const diskBytes = fs.readFileSync(tmpPath, 'utf-8');
    const diskVerified = await verifyAndDecryptBackup(diskBytes, params.passphrase);
    if (
      !diskVerified.checksumValid ||
      diskVerified.payloadSha256 !== params.expectedPayloadSha256 ||
      diskVerified.envelopeSha256 !== params.expectedEnvelopeSha256 ||
      diskVerified.totalRecords !== params.expectedTotalRecords
    ) {
      throw new BackupSecurityError(
        'SECONDARY_DISK_VERIFICATION_FAILED',
        'فشل التحقق من سلامة النسخة الاحتياطية على الوجهة الثانوية.'
      );
    }

    promoteTempFileNoOverwrite(tmpPath, finalPath);
    tmpPath = null;

    const allAfterCommit = listBackupFilesSortedNewestFirst(targetDir);
    const toKeep = allAfterCommit.slice(0, params.retentionCount);
    const toPrune = allAfterCommit.slice(params.retentionCount);
    const prunedFiles: string[] = [];

    for (const oldFile of toPrune) {
      const oldPath = resolveSafeBackupPath(targetDir, oldFile);
      withWindowsFsRetry(() => fs.unlinkSync(oldPath));
      prunedFiles.push(oldFile);
    }

    return {
      configured: true,
      ok: true,
      targetDir,
      filePath: finalPath,
      retainedCount: toKeep.length,
      prunedFiles,
    };
  } catch (err) {
    if (tmpPath && fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // best effort cleanup
      }
    }
    return {
      configured: true,
      ok: false,
      targetDir,
      errorMessage: sanitizeBackupErrorMessage(
        err,
        'تعذّر نسخ الملف المشفّر إلى الوجهة الثانوية؛ النسخة المحلية الأساسية ما زالت محفوظة وسليمة.'
      ),
    };
  }
}

function buildStorageLocationHint(params: {
  isEphemeralRunner: boolean;
  hasSecondary: boolean;
  backupDir: string;
}): { kind: BackupStorageTargetKind; hint: string } {
  if (params.isEphemeralRunner) {
    return {
      kind: 'ephemeral_runner',
      hint: 'بيئة تشغيل مؤقتة (Ephemeral Runner) — لا يُحتسب تخزيناً دائماً',
    };
  }
  const folderLabel = path.basename(path.resolve(params.backupDir)) || 'backups';
  if (params.hasSecondary) {
    return {
      kind: 'local_with_secondary_mirror',
      hint: `تخزين محلي على جهاز المسؤول (${folderLabel}) + نسخة ثانية على وجهة خارجية`,
    };
  }
  return {
    kind: 'local_persistent',
    hint: `تخزين محلي على جهاز المسؤول (${folderLabel})`,
  };
}

/**
 * Executes a complete, atomic, concurrency-locked, verified backup run with
 * strict 7-backup retention (old backups are pruned ONLY AFTER the new backup
 * is written with fsync to disk, verified by round-trip decryption + SHA-256,
 * and promoted without allowing silent overwrite!).
 */
export async function runAutomatedBackupJob(params: {
  backupDir: string;
  secondaryBackupDir?: string;
  isEphemeralRunner?: boolean;
  actor: Pick<UserProfile, 'uid' | 'email' | 'role' | 'isActive'>;
  passphrase: string;
  exportData: () => Promise<CreateBackupSourceData>;
  mode?: BackupMode;
  retentionCount?: number;
  exportedAt?: string;
  kdfIterations?: number;
  staleLockMs?: number;
  forceFileName?: string;
  onStatusUpdated?: (status: BackupStatusFile) => Promise<void>;
}): Promise<AutomatedBackupResult> {
  const secondaryDirTrimmed = params.secondaryBackupDir?.trim() || undefined;
  const isEphemeralRunner = Boolean(params.isEphemeralRunner);
  const retentionCount = Math.max(1, params.retentionCount ?? DEFAULT_DAILY_RETENTION);
  const mode: BackupMode = params.mode ?? 'daily_scheduled';
  const attemptedAt = new Date().toISOString();
  const platformSecurityNote = getPlatformStorageSecurityNote();

  const initialStorageMeta = buildStorageLocationHint({
    isEphemeralRunner,
    hasSecondary: false,
    backupDir: params.backupDir,
  });

  // Step 0: Guard primary backup directory creation so unwritable/blocked paths
  // return a structured FAILED result AND still notify Firestore via onStatusUpdated.
  let baseDir: string;
  try {
    baseDir = ensureProtectedBackupDir(params.backupDir);
  } catch (dirErr) {
    const completedAt = new Date().toISOString();
    const errorCode = dirErr instanceof BackupSecurityError ? dirErr.code : 'BACKUP_DIR_UNAVAILABLE';
    const errorMessage = sanitizeBackupErrorMessage(
      dirErr,
      'تعذّر إنشاء مجلد النسخ الاحتياطي الأساسي أو الوصول إليه.'
    );
    const runRecord: BackupRunRecord = {
      attemptedAt,
      completedAt,
      mode,
      status: 'failed',
      retainedCount: 0,
      storageTargetKind: initialStorageMeta.kind,
      secondaryMirrorStatus: secondaryDirTrimmed ? 'failed' : 'not_configured',
      errorCode,
      errorMessage,
    };
    const statusFile: BackupStatusFile = {
      lastAttemptAt: attemptedAt,
      lastStatus: 'failed',
      retainedCount: 0,
      retainedFiles: [],
      storageTargetKind: initialStorageMeta.kind,
      storageLocationHint: initialStorageMeta.hint,
      secondaryMirrorStatus: secondaryDirTrimmed ? 'failed' : 'not_configured',
      ...(platformSecurityNote ? { platformSecurityNote } : {}),
      lastError: errorMessage,
      history: [runRecord],
    };
    let statusSyncError: string | undefined;
    if (params.onStatusUpdated) {
      try {
        await params.onStatusUpdated(statusFile);
      } catch (syncErr) {
        statusSyncError = sanitizeBackupErrorMessage(
          syncErr,
          'تعذّر إرسال تنبيه فشل النسخ الاحتياطي إلى Firestore.'
        );
      }
    }
    return {
      ok: false,
      outcome: 'FAILED',
      exitCode: 1,
      retainedFiles: [],
      prunedFiles: [],
      errorCode,
      errorMessage,
      ...(statusSyncError ? { statusSyncError } : {}),
      statusFile,
    };
  }

  let lock: BackupLockHandle;
  try {
    lock = acquireBackupLock(baseDir, { staleLockMs: params.staleLockMs });
  } catch (err) {
    const retainedFiles = listBackupFilesSortedNewestFirst(baseDir);
    const prev = readBackupStatusFile(baseDir);
    const errorCode = err instanceof BackupSecurityError ? err.code : 'LOCK_ERROR';
    const errorMessage = sanitizeBackupErrorMessage(err, 'تعذّر حجز قفل النسخ الاحتياطي.');
    const lockStorageMeta = buildStorageLocationHint({
      isEphemeralRunner,
      hasSecondary: false,
      backupDir: baseDir,
    });
    const statusFile: BackupStatusFile = {
      lastAttemptAt: attemptedAt,
      lastSuccessAt: prev?.lastSuccessAt,
      lastStatus: prev?.lastStatus ?? 'failed',
      lastFileName: prev?.lastFileName,
      lastChecksumSha256: prev?.lastChecksumSha256,
      lastTotalRecords: prev?.lastTotalRecords,
      retainedCount: isEphemeralRunner ? 0 : retainedFiles.length,
      retainedFiles,
      storageTargetKind: prev?.storageTargetKind ?? lockStorageMeta.kind,
      storageLocationHint: prev?.storageLocationHint ?? lockStorageMeta.hint,
      secondaryMirrorStatus: prev?.secondaryMirrorStatus ?? (secondaryDirTrimmed ? 'failed' : 'not_configured'),
      secondaryMirrorLastSuccessAt: prev?.secondaryMirrorLastSuccessAt,
      secondaryMirrorError: prev?.secondaryMirrorError,
      ...(platformSecurityNote ? { platformSecurityNote } : {}),
      lastError: errorMessage,
      history: prev?.history ?? [],
    };
    return {
      ok: false,
      outcome: 'FAILED',
      exitCode: 1,
      retainedFiles,
      prunedFiles: [],
      errorCode,
      errorMessage,
      statusFile,
    };
  }

  let tmpPath: string | null = null;
  let committedResult: {
    finalPath: string;
    targetFileName: string;
    exportedAt: string;
    payloadSha256: string;
    envelopeSha256: string;
    totalRecords: number;
    toKeep: string[];
    prunedFiles: string[];
    secondaryMirror: SecondaryMirrorResult;
    outcome: 'SUCCESS' | 'PARTIAL_SUCCESS';
    exitCode: 0 | 2;
    statusFile: BackupStatusFile;
  } | null = null;

  try {
    // 1. Export authorized data & create + verify encrypted backup in memory
    const sourceData = await params.exportData();
    const artifact = await createVerifiedEncryptedBackup({
      actor: params.actor,
      data: sourceData,
      passphrase: params.passphrase,
      mode,
      exportedAt: params.exportedAt,
      kdfIterations: params.kdfIterations,
    });
    const targetFileName = params.forceFileName?.trim() || artifact.fileName;

    // 2. Write encrypted content durably (O_EXCL + fsync + mode 0600 on POSIX)
    const finalPath = resolveSafeBackupPath(baseDir, targetFileName);
    tmpPath = `${finalPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
    writeTempFileDurableSync(tmpPath, artifact.content);

    // 3. Re-read from disk and verify full decryption + SHA-256 BEFORE promoting!
    const diskBytes = fs.readFileSync(tmpPath, 'utf-8');
    const diskVerified = await verifyAndDecryptBackup(diskBytes, params.passphrase);
    if (
      !diskVerified.checksumValid ||
      diskVerified.payloadSha256 !== artifact.payloadSha256 ||
      diskVerified.envelopeSha256 !== artifact.envelopeSha256 ||
      diskVerified.totalRecords !== artifact.totalRecords
    ) {
      throw new BackupSecurityError(
        'DISK_VERIFICATION_FAILED',
        'فشل التحقق من سلامة ملف النسخة الاحتياطية بعد كتابته على القرص.'
      );
    }

    // 4. Atomic promote into final verified filename WITHOUT silent overwrite!
    promoteTempFileNoOverwrite(tmpPath, finalPath);
    tmpPath = null;

    // 5. ONLY AFTER new backup is promoted & verified, prune backups beyond `retentionCount`
    const allAfterCommit = listBackupFilesSortedNewestFirst(baseDir);
    const toKeep = allAfterCommit.slice(0, retentionCount);
    const toPrune = allAfterCommit.slice(retentionCount);
    const prunedFiles: string[] = [];

    for (const oldFile of toPrune) {
      const oldPath = resolveSafeBackupPath(baseDir, oldFile);
      withWindowsFsRetry(() => fs.unlinkSync(oldPath));
      prunedFiles.push(oldFile);
    }

    // 6. Optional secondary encrypted destination mirror (failure NEVER removes primary local backup!)
    let secondaryMirror: SecondaryMirrorResult = { configured: false, ok: true };
    if (secondaryDirTrimmed) {
      secondaryMirror = await mirrorVerifiedBackupToSecondary({
        secondaryDir: secondaryDirTrimmed,
        fileName: targetFileName,
        content: artifact.content,
        passphrase: params.passphrase,
        expectedPayloadSha256: artifact.payloadSha256,
        expectedEnvelopeSha256: artifact.envelopeSha256,
        expectedTotalRecords: artifact.totalRecords,
        retentionCount,
      });
    }

    const completedAt = new Date().toISOString();
    const prev = readBackupStatusFile(baseDir);
    const secondaryStatus: 'not_configured' | 'success' | 'failed' = !secondaryMirror.configured
      ? 'not_configured'
      : secondaryMirror.ok
        ? 'success'
        : 'failed';
    const isPartialSuccess = secondaryMirror.configured && !secondaryMirror.ok;
    const runStatus: BackupRunStatus = isPartialSuccess ? 'partial_success' : 'success';
    const outcome: 'SUCCESS' | 'PARTIAL_SUCCESS' = isPartialSuccess ? 'PARTIAL_SUCCESS' : 'SUCCESS';
    const exitCode: 0 | 2 = isPartialSuccess ? 2 : 0;

    // Reflect ONLY what ACTUALLY succeeded (never claim `local_with_secondary_mirror` if secondary failed!)
    const effectiveStorageMeta = buildStorageLocationHint({
      isEphemeralRunner,
      hasSecondary: secondaryMirror.configured && secondaryMirror.ok,
      backupDir: baseDir,
    });
    // Never count ephemeral CI files as durable retained copies
    const effectiveRetainedCount = isEphemeralRunner ? 0 : toKeep.length;

    const runRecord: BackupRunRecord = {
      attemptedAt,
      completedAt,
      mode,
      status: runStatus,
      fileName: targetFileName,
      payloadSha256: artifact.payloadSha256,
      envelopeSha256: artifact.envelopeSha256,
      totalRecords: artifact.totalRecords,
      retainedCount: effectiveRetainedCount,
      prunedFiles,
      storageTargetKind: effectiveStorageMeta.kind,
      secondaryMirrorStatus: secondaryStatus,
      ...(secondaryMirror.errorMessage ? { secondaryMirrorError: secondaryMirror.errorMessage } : {}),
    };

    const statusFile: BackupStatusFile = {
      lastAttemptAt: attemptedAt,
      lastSuccessAt: completedAt,
      lastStatus: runStatus,
      lastFileName: targetFileName,
      lastChecksumSha256: artifact.payloadSha256,
      lastTotalRecords: artifact.totalRecords,
      retainedCount: effectiveRetainedCount,
      retainedFiles: toKeep,
      storageTargetKind: effectiveStorageMeta.kind,
      storageLocationHint: effectiveStorageMeta.hint,
      secondaryMirrorStatus: secondaryStatus,
      secondaryMirrorLastSuccessAt:
        secondaryStatus === 'success' ? completedAt : prev?.secondaryMirrorLastSuccessAt,
      ...(secondaryMirror.errorMessage ? { secondaryMirrorError: secondaryMirror.errorMessage } : {}),
      ...(platformSecurityNote ? { platformSecurityNote } : {}),
      history: [runRecord, ...(prev?.history ?? [])].slice(0, 30),
    };

    try {
      writeBackupStatusFile(baseDir, statusFile);
    } catch {
      // Primary backup is already promoted and verified; do not flip status to failed
    }

    committedResult = {
      finalPath,
      targetFileName,
      exportedAt: artifact.exportedAt,
      payloadSha256: artifact.payloadSha256,
      envelopeSha256: artifact.envelopeSha256,
      totalRecords: artifact.totalRecords,
      toKeep,
      prunedFiles,
      secondaryMirror,
      outcome,
      exitCode,
      statusFile,
    };
  } catch (err) {
    // Cleanup incomplete temp file — NEVER delete ANY existing verified backup!
    if (tmpPath && fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // best effort cleanup
      }
    }

    const completedAt = new Date().toISOString();
    const retainedFiles = listBackupFilesSortedNewestFirst(baseDir);
    const prev = readBackupStatusFile(baseDir);
    const errorCode = err instanceof BackupSecurityError ? err.code : 'BACKUP_FAILED';
    const errorMessage = sanitizeBackupErrorMessage(err, 'فشلت عملية النسخ الاحتياطي.');
    const failStorageMeta = buildStorageLocationHint({
      isEphemeralRunner,
      hasSecondary: false,
      backupDir: baseDir,
    });
    const effectiveRetainedCount = isEphemeralRunner ? 0 : retainedFiles.length;

    const runRecord: BackupRunRecord = {
      attemptedAt,
      completedAt,
      mode,
      status: 'failed',
      retainedCount: effectiveRetainedCount,
      storageTargetKind: failStorageMeta.kind,
      errorCode,
      errorMessage,
    };

    const statusFile: BackupStatusFile = {
      lastAttemptAt: attemptedAt,
      lastSuccessAt: prev?.lastSuccessAt,
      lastStatus: 'failed',
      lastFileName: prev?.lastFileName,
      lastChecksumSha256: prev?.lastChecksumSha256,
      lastTotalRecords: prev?.lastTotalRecords,
      retainedCount: effectiveRetainedCount,
      retainedFiles,
      storageTargetKind: failStorageMeta.kind,
      storageLocationHint: failStorageMeta.hint,
      secondaryMirrorStatus: prev?.secondaryMirrorStatus ?? (secondaryDirTrimmed ? 'failed' : 'not_configured'),
      secondaryMirrorLastSuccessAt: prev?.secondaryMirrorLastSuccessAt,
      secondaryMirrorError: prev?.secondaryMirrorError,
      ...(platformSecurityNote ? { platformSecurityNote } : {}),
      lastError: errorMessage,
      history: [runRecord, ...(prev?.history ?? [])].slice(0, 30),
    };

    // Guard local status write so a full/read-only primary disk NEVER blocks Firestore alert!
    try {
      writeBackupStatusFile(baseDir, statusFile);
    } catch {
      // Disk may be full or read-only — still notify Firestore via onStatusUpdated below
    }

    let statusSyncError: string | undefined;
    if (params.onStatusUpdated) {
      try {
        await params.onStatusUpdated(statusFile);
      } catch (syncErr) {
        statusSyncError = sanitizeBackupErrorMessage(
          syncErr,
          'تعذّر إرسال تنبيه فشل النسخ الاحتياطي إلى Firestore.'
        );
      }
    }

    return {
      ok: false,
      outcome: 'FAILED',
      exitCode: 1,
      retainedFiles,
      prunedFiles: [],
      errorCode,
      errorMessage,
      ...(statusSyncError ? { statusSyncError } : {}),
      statusFile,
    };
  } finally {
    lock.release();
  }

  // Step 7: Sync status to Firestore in an ISOLATED try/catch AFTER local commit & lock release!
  // A transient status-sync error MUST NEVER flip `lastStatus` to `'failed'` or append a second
  // contradictory history entry in `backup-status.json`.
  let statusSyncError: string | undefined;
  if (params.onStatusUpdated) {
    try {
      await params.onStatusUpdated(committedResult.statusFile);
    } catch (syncErr) {
      statusSyncError = sanitizeBackupErrorMessage(
        syncErr,
        'تم حفظ النسخة الاحتياطية المحلية بنجاح، لكن تعذّر تحديث حالة النسخ في Firestore.'
      );
    }
  }

  return {
    ok: true,
    outcome: committedResult.outcome,
    exitCode: committedResult.exitCode,
    filePath: committedResult.finalPath,
    fileName: committedResult.targetFileName,
    exportedAt: committedResult.exportedAt,
    payloadSha256: committedResult.payloadSha256,
    envelopeSha256: committedResult.envelopeSha256,
    totalRecords: committedResult.totalRecords,
    retainedFiles: committedResult.toKeep,
    prunedFiles: committedResult.prunedFiles,
    secondaryMirror: committedResult.secondaryMirror,
    ...(statusSyncError ? { statusSyncError } : {}),
    statusFile: committedResult.statusFile,
  };
}
