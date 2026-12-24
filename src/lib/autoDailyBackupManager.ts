import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  type Firestore,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  assertOwnerBackupAuthority,
  BackupSecurityError,
  formatAmmanDateKey,
  generateBackupId,
  hasBackupAuthority,
  sanitizeBackupErrorMessage,
  type BackupMode,
  type CreatedCompleteBackupArtifact,
} from './backupEngine';
import {
  defaultIndexedDbVaultStore,
  type LocalAttachmentVaultStore,
} from './attachmentsVault';
import {
  buildCompleteBackupFile,
  logAuditToDb,
} from './firestoreService';
import {
  defaultIndexedDbBackupArchiveStore,
  getOrCreateBackupDeviceId,
  type LocalEncryptedBackupArchiveStore,
} from './localBackupArchiveDb';
import type {
  BackupDailyLockRecord,
  BackupOperationalStatus,
  BackupRunRecord,
  UserProfile,
} from '../types/legal';

export const DEFAULT_BACKUP_LOCK_LEASE_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_RETAIN_LOCAL_APPROVED_BACKUPS = 7;
export const AUTO_DAILY_BACKUP_HOUR_AMMAN = 15; // 3:00 PM Asia/Amman (الساعة الثالثة عصراً بتوقيت الأردن)
export const AUTO_DAILY_BACKUP_MINUTE_AMMAN = 0;

export interface AmmanClockParts {
  ammanDate: string;
  hour: number;
  minute: number;
  second: number;
}

/**
 * Extracts exact local calendar date and 24-hour clock components in `Asia/Amman`
 * independent of client browser timezone.
 */
export function getAmmanClockParts(epochMs: number): AmmanClockParts {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    throw new BackupSecurityError('INVALID_SERVER_TIME', 'تعذّر تحديد ساعة السيرفر بتوقيت الأردن (Asia/Amman).');
  }
  const ammanDate = formatAmmanDateKey(date);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Amman',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const second = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
  return { ammanDate, hour, minute, second };
}

/**
 * Returns exact milliseconds remaining until the daily scheduled time (default 15:00:00 Asia/Amman)
 * on the current Jordan calendar day, or `0` if already at or past the scheduled time.
 */
export function computeMsUntilScheduledAmmanTime(
  serverEpochMs: number,
  targetHour = AUTO_DAILY_BACKUP_HOUR_AMMAN,
  targetMinute = AUTO_DAILY_BACKUP_MINUTE_AMMAN
): number {
  const { hour, minute, second } = getAmmanClockParts(serverEpochMs);
  const currentTotalSec = hour * 3600 + minute * 60 + second;
  const targetTotalSec = targetHour * 3600 + targetMinute * 60;
  if (currentTotalSec >= targetTotalSec) {
    return 0;
  }
  return (targetTotalSec - currentTotalSec) * 1000;
}

export interface AuthoritativeServerTime {
  serverEpochMs: number;
  serverIso: string;
  ammanDate: string;
  source: 'server_api' | 'firestore_server_timestamp' | 'injected_test_clock';
}

/**
 * Obtains authoritative server time in `Asia/Amman`:
 * 1. In browser runtime against the primary Firestore instance, tries the zero-quota
 *    `/api/server-time` endpoint first (saving 1 Firestore write + 1 read on every check).
 * 2. Seamlessly falls back to Google Firestore (`serverTimestamp()`) enforced by
 *    `firestore.rules` (`data.updatedAt == request.time`) on Owner-only
 *    `office_backup_status/clock_probe`.
 * Completely immune to local device clock skew or tampering.
 */
export async function getAuthoritativeServerTime(
  actor: UserProfile,
  firestoreInstance: Firestore = db
): Promise<AuthoritativeServerTime> {
  assertOwnerBackupAuthority(actor, 'backup');

  if (
    firestoreInstance === db &&
    typeof window !== 'undefined' &&
    typeof fetch === 'function'
  ) {
    try {
      const res = await fetch('/api/server-time', {
        cache: 'no-store',
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { serverEpochMs?: unknown };
        if (
          typeof body?.serverEpochMs === 'number' &&
          Number.isFinite(body.serverEpochMs) &&
          body.serverEpochMs > 0
        ) {
          const serverEpochMs = body.serverEpochMs;
          return {
            serverEpochMs,
            serverIso: new Date(serverEpochMs).toISOString(),
            ammanDate: formatAmmanDateKey(serverEpochMs),
            source: 'server_api',
          };
        }
      }
    } catch {
      // Fallback transparently to Firestore serverTimestamp probe below
    }
  }

  const probeRef = doc(firestoreInstance, 'office_backup_status', 'clock_probe');
  await setDoc(probeRef, {
    updatedAt: serverTimestamp(),
    updatedBy: actor.uid,
  });

  const snap = await getDoc(probeRef);
  const rawTs = snap.data()?.updatedAt;
  let serverEpochMs: number | null = null;

  if (rawTs instanceof Timestamp) {
    serverEpochMs = rawTs.toMillis();
  } else if (rawTs && typeof (rawTs as { toMillis?: () => number }).toMillis === 'function') {
    serverEpochMs = (rawTs as { toMillis: () => number }).toMillis();
  }

  if (serverEpochMs === null || !Number.isFinite(serverEpochMs) || serverEpochMs <= 0) {
    throw new BackupSecurityError(
      'SERVER_TIME_UNAVAILABLE',
      'تعذّر التحقق من توقيت السيرفر المعتمد (Asia/Amman) لتحديد يوم النسخ الاحتياطي.'
    );
  }

  const serverIso = new Date(serverEpochMs).toISOString();
  const ammanDate = formatAmmanDateKey(serverEpochMs);
  return {
    serverEpochMs,
    serverIso,
    ammanDate,
    source: 'firestore_server_timestamp',
  };
}

export interface DailyBackupEligibilityCheck {
  needed: boolean;
  reason:
    | 'NEW_ACTIVITY_DAY'
    | 'BEFORE_SCHEDULED_TIME'
    | 'ALREADY_BACKED_UP_TODAY'
    | 'ALREADY_IN_PROGRESS'
    | 'NOT_OWNER';
  ammanDate: string;
  serverTime?: AuthoritativeServerTime;
  primaryStatus?: BackupOperationalStatus | null;
  activeLock?: BackupDailyLockRecord | null;
  /** Milliseconds remaining until 15:00:00 Asia/Amman when reason === 'BEFORE_SCHEDULED_TIME' */
  msUntilScheduledTime?: number;
  scheduledTimeLabelAr?: string;
}

/**
 * Checks whether today (by authoritative server time in `Asia/Amman`) requires
 * the once-daily automatic backup at 3:00 PM Jordan time (`15:00 Asia/Amman`):
 * - Non-owners always return `{ needed: false, reason: 'NOT_OWNER' }`.
 * - If today already has a verified approved backup -> `{ needed: false, reason: 'ALREADY_BACKED_UP_TODAY' }`.
 * - If another device/tab currently holds an active lease -> `{ needed: false, reason: 'ALREADY_IN_PROGRESS' }`.
 * - If current Jordan time is before 15:00 -> `{ needed: false, reason: 'BEFORE_SCHEDULED_TIME', msUntilScheduledTime }`.
 * - At or after 15:00 Jordan time (once per day) -> `{ needed: true, reason: 'NEW_ACTIVITY_DAY' }`.
 */
export async function shouldTriggerAutoDailyBackupForToday(params: {
  actor: UserProfile | null | undefined;
  dbInstance?: Firestore;
  serverTimeOverride?: AuthoritativeServerTime;
  scheduledHourAmman?: number;
  scheduledMinuteAmman?: number;
}): Promise<DailyBackupEligibilityCheck> {
  const { actor } = params;
  if (!actor || !hasBackupAuthority(actor)) {
    return {
      needed: false,
      reason: 'NOT_OWNER',
      ammanDate: '',
    };
  }

  const firestoreInstance = params.dbInstance ?? db;
  const serverTime =
    params.serverTimeOverride ?? (await getAuthoritativeServerTime(actor, firestoreInstance));

  const [primarySnap, lockSnap] = await Promise.all([
    getDoc(doc(firestoreInstance, 'office_backup_status', 'primary')),
    getDoc(doc(firestoreInstance, 'office_backup_status', 'daily_lock')),
  ]);

  const primaryStatus = primarySnap.exists()
    ? (primarySnap.data() as BackupOperationalStatus)
    : null;
  const activeLock = lockSnap.exists() ? (lockSnap.data() as BackupDailyLockRecord) : null;

  if (primaryStatus?.approvedBackupDateAmman === serverTime.ammanDate) {
    return {
      needed: false,
      reason: 'ALREADY_BACKED_UP_TODAY',
      ammanDate: serverTime.ammanDate,
      serverTime,
      primaryStatus,
      activeLock,
    };
  }

  if (
    activeLock &&
    activeLock.status === 'in_progress' &&
    typeof activeLock.expiresAtMs === 'number' &&
    activeLock.expiresAtMs > serverTime.serverEpochMs
  ) {
    return {
      needed: false,
      reason: 'ALREADY_IN_PROGRESS',
      ammanDate: serverTime.ammanDate,
      serverTime,
      primaryStatus,
      activeLock,
    };
  }

  const targetHour = params.scheduledHourAmman ?? AUTO_DAILY_BACKUP_HOUR_AMMAN;
  const targetMinute = params.scheduledMinuteAmman ?? AUTO_DAILY_BACKUP_MINUTE_AMMAN;
  const msUntilScheduledTime = computeMsUntilScheduledAmmanTime(
    serverTime.serverEpochMs,
    targetHour,
    targetMinute
  );

  if (msUntilScheduledTime > 0) {
    return {
      needed: false,
      reason: 'BEFORE_SCHEDULED_TIME',
      ammanDate: serverTime.ammanDate,
      serverTime,
      primaryStatus,
      activeLock,
      msUntilScheduledTime,
      scheduledTimeLabelAr: 'الساعة 3:00 عصراً بتوقيت الأردن',
    };
  }

  return {
    needed: true,
    reason: 'NEW_ACTIVITY_DAY',
    ammanDate: serverTime.ammanDate,
    serverTime,
    primaryStatus,
    activeLock,
    msUntilScheduledTime: 0,
    scheduledTimeLabelAr: 'الساعة 3:00 عصراً بتوقيت الأردن',
  };
}

export interface AcquireLockResult {
  acquired: boolean;
  reason: 'ACQUIRED' | 'ALREADY_BACKED_UP_TODAY' | 'LOCK_CONTENTION';
  lockId: string;
  backupId: string;
  activeLock?: BackupDailyLockRecord;
}

/**
 * Atomically acquires `office_backup_status/daily_lock` and registers `backup_runs/{backupId}`
 * inside a Firestore transaction. Prevents:
 * 1. Two devices/tabs running concurrent backups simultaneously (`LOCK_CONTENTION`).
 * 2. Duplicate automatic daily backups on the same `Asia/Amman` day (`ALREADY_BACKED_UP_TODAY`).
 * 3. Deadlocks after browser crash/close (expired leases are cleanly taken over).
 */
export async function acquireDailyBackupLock(params: {
  actor: UserProfile;
  ammanDate: string;
  mode: BackupMode;
  backupId: string;
  deviceId: string;
  serverNowMs: number;
  serverNowIso: string;
  leaseMs?: number;
  dbInstance?: Firestore;
}): Promise<AcquireLockResult> {
  assertOwnerBackupAuthority(params.actor, 'backup');
  const firestoreInstance = params.dbInstance ?? db;
  const leaseMs = Math.max(1_000, params.leaseMs ?? DEFAULT_BACKUP_LOCK_LEASE_MS);
  const lockId = `lock_${params.backupId}`;

  const primaryRef = doc(firestoreInstance, 'office_backup_status', 'primary');
  const lockRef = doc(firestoreInstance, 'office_backup_status', 'daily_lock');
  const runRef = doc(firestoreInstance, 'backup_runs', params.backupId);

  return runTransaction(firestoreInstance, async (tx) => {
    const [primarySnap, lockSnap] = await Promise.all([tx.get(primaryRef), tx.get(lockRef)]);
    const existingPrimary = primarySnap.exists()
      ? (primarySnap.data() as BackupOperationalStatus)
      : null;
    const existingLock = lockSnap.exists() ? (lockSnap.data() as BackupDailyLockRecord) : null;

    // Prevent duplicate automatic daily backups on the same Jordan day
    if (
      params.mode === 'daily_auto_activity' &&
      existingPrimary?.approvedBackupDateAmman === params.ammanDate
    ) {
      return {
        acquired: false,
        reason: 'ALREADY_BACKED_UP_TODAY' as const,
        lockId,
        backupId: params.backupId,
      };
    }

    // Prevent concurrent AUTOMATIC runs across 2 devices/tabs while an active lease is valid.
    // Manual backups (`mode === 'manual'`) remain ALWAYS available to any Admin and
    // resolve concurrency via atomic latest-valid completion promotion (`completedAtMs`).
    const otherRunHoldsActiveLock = Boolean(
      existingLock &&
        existingLock.status === 'in_progress' &&
        typeof existingLock.expiresAtMs === 'number' &&
        existingLock.expiresAtMs > params.serverNowMs &&
        existingLock.lockId !== lockId
    );

    if (otherRunHoldsActiveLock && params.mode === 'daily_auto_activity') {
      return {
        acquired: false,
        reason: 'LOCK_CONTENTION' as const,
        lockId,
        backupId: params.backupId,
        activeLock: existingLock ?? undefined,
      };
    }

    const acquiredLockId = otherRunHoldsActiveLock ? '' : lockId;

    if (!otherRunHoldsActiveLock) {
      const nextLock: Record<string, unknown> = {
        lockId,
        backupId: params.backupId,
        ammanDate: params.ammanDate,
        holderUid: params.actor.uid,
        holderDeviceId: params.deviceId,
        status: 'in_progress',
        startedAt: serverTimestamp(),
        startedAtMs: params.serverNowMs,
        expiresAtMs: params.serverNowMs + leaseMs,
        updatedAt: serverTimestamp(),
        updatedBy: params.actor.uid,
      };
      tx.set(lockRef, nextLock);
    }

    const runDoc: Record<string, unknown> = {
      backupId: params.backupId,
      ammanDate: params.ammanDate,
      mode: params.mode,
      status: 'running',
      deviceId: params.deviceId,
      startedAt: serverTimestamp(),
      startedAtIso: params.serverNowIso,
      startedAtMs: params.serverNowMs,
      updatedAt: serverTimestamp(),
      createdBy: params.actor.uid,
      updatedBy: params.actor.uid,
    };
    tx.set(runRef, runDoc);

    // Update ONLY lastAttempt* metadata on primary (NEVER touch existing approved* fields!)
    const primaryUpdate: Record<string, unknown> = {
      lastBackupStatus: existingPrimary?.lastBackupStatus ?? 'success',
      lastAttemptBackupId: params.backupId,
      lastAttemptDateAmman: params.ammanDate,
      lastAttemptStartedAt: params.serverNowIso,
      lastAttemptStatus: 'running',
      lastAttemptMode: params.mode,
      updatedAt: serverTimestamp(),
      updatedBy: params.actor.uid,
    };
    tx.set(primaryRef, primaryUpdate, { merge: true });

    return {
      acquired: true,
      reason: 'ACQUIRED' as const,
      lockId: acquiredLockId,
      backupId: params.backupId,
    };
  });
}

export interface CommitPromotionResult {
  promoted: boolean;
  finalStatus: 'verified_approved' | 'verified_superseded';
  approvedBackupId: string;
  approvedCompletedAtMs: number;
}

/**
 * Atomically commits a verified backup completion and decides whether to promote it
 * as the official approved backup.
 *
 * Strict Latest-Valid Promotion Rules:
 * - Only promotes if the backup passed ALL integrity & completeness checks (`artifact.verified === true`)
 *   AND its server completion timestamp (`completedAtMs`) is STRICTLY NEWER than any
 *   previously approved backup (`completedAtMs > existing.approvedCompletedAtMs`).
 * - If a late-completing older process finishes after a newer verified backup was already
 *   promoted, it is recorded as `verified_superseded` and NEVER overwrites the newer approved backup!
 * - Releases `daily_lock` ONLY if still owned by `lockId`.
 */
export async function commitVerifiedBackupPromotion(params: {
  actor: UserProfile;
  artifact: CreatedCompleteBackupArtifact;
  mode: BackupMode;
  lockId: string;
  deviceId: string;
  startedAtIso: string;
  startedAtMs: number;
  completedAtIso: string;
  completedAtMs: number;
  dbInstance?: Firestore;
}): Promise<CommitPromotionResult> {
  assertOwnerBackupAuthority(params.actor, 'backup');
  if (!params.artifact.verified) {
    throw new BackupSecurityError(
      'UNVERIFIED_BACKUP_CANNOT_PROMOTE',
      'لا يمكن اعتماد نسخة احتياطية لم تجتز التحقق الكامل من التشفير والسلامة.'
    );
  }

  const firestoreInstance = params.dbInstance ?? db;
  const primaryRef = doc(firestoreInstance, 'office_backup_status', 'primary');
  const lockRef = doc(firestoreInstance, 'office_backup_status', 'daily_lock');
  const runRef = doc(firestoreInstance, 'backup_runs', params.artifact.backupId);

  return runTransaction(firestoreInstance, async (tx) => {
    const [primarySnap, lockSnap] = await Promise.all([tx.get(primaryRef), tx.get(lockRef)]);
    const existingPrimary = primarySnap.exists()
      ? (primarySnap.data() as BackupOperationalStatus)
      : null;
    const existingLock = lockSnap.exists() ? (lockSnap.data() as BackupDailyLockRecord) : null;

    const existingApprovedMs =
      typeof existingPrimary?.approvedCompletedAtMs === 'number'
        ? existingPrimary.approvedCompletedAtMs
        : -1;

    const isNewerThanCurrentApproved = params.completedAtMs > existingApprovedMs;
    const finalStatus: 'verified_approved' | 'verified_superseded' = isNewerThanCurrentApproved
      ? 'verified_approved'
      : 'verified_superseded';

    // Record immutable execution outcome in `backup_runs/{backupId}`
    tx.set(
      runRef,
      {
        backupId: params.artifact.backupId,
        ammanDate: params.artifact.backupDateAmman,
        mode: params.mode,
        status: finalStatus,
        deviceId: params.deviceId,
        startedAtIso: params.startedAtIso,
        startedAtMs: params.startedAtMs,
        completedAtIso: params.completedAtIso,
        completedAtMs: params.completedAtMs,
        recordCount: params.artifact.totalAllFirestoreDocs,
        attachmentCount: params.artifact.attachmentsCount,
        totalBytes: params.artifact.attachmentsTotalBytes,
        payloadSha256: params.artifact.payloadSha256,
        envelopeSha256: params.artifact.envelopeSha256,
        fileName: params.artifact.fileName.slice(0, 180),
        appVersion: params.artifact.appVersion,
        schemaVersion: params.artifact.schemaVersion,
        errorMessage: '',
        updatedAt: serverTimestamp(),
        createdBy: params.actor.uid,
        updatedBy: params.actor.uid,
      },
      { merge: true }
    );

    if (isNewerThanCurrentApproved) {
      tx.set(
        primaryRef,
        {
          lastBackupAt: params.completedAtIso,
          lastBackupStatus: 'success',
          lastBackupMode: params.mode,
          lastBackupFileName: params.artifact.fileName.slice(0, 180),
          lastBackupChecksum: params.artifact.payloadSha256.slice(0, 64),
          lastBackupRecordCount: params.artifact.totalAllFirestoreDocs,
          lastBackupError: '',
          ...(params.mode === 'daily_auto_activity' || params.mode === 'daily_scheduled'
            ? { lastDailyBackupAt: params.completedAtIso }
            : {}),
          storageTargetKind: 'browser_local_encrypted',
          storageLocationHint: 'نسخة كاملة مشفّرة ومحقّقة (Firestore + المرفقات الثنائية)',
          approvedBackupId: params.artifact.backupId,
          approvedBackupDateAmman: params.artifact.backupDateAmman,
          approvedCompletedAtMs: params.completedAtMs,
          approvedCompletedAtIso: params.completedAtIso,
          approvedChecksum: params.artifact.payloadSha256,
          approvedEnvelopeSha256: params.artifact.envelopeSha256,
          approvedFileName: params.artifact.fileName.slice(0, 180),
          approvedRecordCount: params.artifact.totalAllFirestoreDocs,
          approvedAttachmentCount: params.artifact.attachmentsCount,
          approvedTotalBytes: params.artifact.attachmentsTotalBytes,
          approvedAppVersion: params.artifact.appVersion,
          approvedSchemaVersion: params.artifact.schemaVersion,
          approvedMode: params.mode,
          lastAttemptBackupId: params.artifact.backupId,
          lastAttemptDateAmman: params.artifact.backupDateAmman,
          lastAttemptStartedAt: params.startedAtIso,
          lastAttemptFinishedAt: params.completedAtIso,
          lastAttemptStatus: 'verified_approved',
          lastAttemptMode: params.mode,
          updatedAt: serverTimestamp(),
          updatedBy: params.actor.uid,
        },
        { merge: true }
      );
    } else {
      // Late-finishing older backup MUST NOT overwrite the newer approved backup!
      tx.set(
        primaryRef,
        {
          lastBackupStatus: existingPrimary?.lastBackupStatus ?? 'success',
          lastAttemptBackupId: params.artifact.backupId,
          lastAttemptDateAmman: params.artifact.backupDateAmman,
          lastAttemptStartedAt: params.startedAtIso,
          lastAttemptFinishedAt: params.completedAtIso,
          lastAttemptStatus: 'verified_superseded',
          lastAttemptMode: params.mode,
          updatedAt: serverTimestamp(),
          updatedBy: params.actor.uid,
        },
        { merge: true }
      );
    }

    // Release daily lock ONLY if still owned by this run
    if (existingLock && existingLock.lockId === params.lockId) {
      tx.set(
        lockRef,
        {
          lockId: existingLock.lockId,
          backupId: existingLock.backupId,
          ammanDate: existingLock.ammanDate,
          holderUid: params.actor.uid,
          holderDeviceId: existingLock.holderDeviceId,
          status: 'released',
          startedAtMs: existingLock.startedAtMs,
          expiresAtMs: existingLock.expiresAtMs,
          releasedAtMs: params.completedAtMs,
          updatedAt: serverTimestamp(),
          updatedBy: params.actor.uid,
        },
        { merge: true }
      );
    }

    return {
      promoted: isNewerThanCurrentApproved,
      finalStatus,
      approvedBackupId: isNewerThanCurrentApproved
        ? params.artifact.backupId
        : (existingPrimary?.approvedBackupId ?? params.artifact.backupId),
      approvedCompletedAtMs: isNewerThanCurrentApproved
        ? params.completedAtMs
        : existingApprovedMs,
    };
  });
}

/**
 * Records a failed backup run in `backup_runs/{backupId}` and updates `lastAttempt*`
 * & `lastBackupError` on `office_backup_status/primary` while strictly preserving ALL
 * `approved*` fields of the previous valid approved backup completely untouched!
 */
export async function recordFailedBackupRun(params: {
  actor: UserProfile;
  backupId: string;
  ammanDate: string;
  mode: BackupMode;
  lockId?: string;
  deviceId: string;
  startedAtIso: string;
  startedAtMs: number;
  failedAtIso: string;
  failedAtMs: number;
  error: unknown;
  dbInstance?: Firestore;
}): Promise<string> {
  assertOwnerBackupAuthority(params.actor, 'backup');
  const firestoreInstance = params.dbInstance ?? db;
  const safeError = sanitizeBackupErrorMessage(
    params.error,
    'فشلت عملية إنشاء النسخة الاحتياطية الكاملة.'
  ).slice(0, 300);

  const primaryRef = doc(firestoreInstance, 'office_backup_status', 'primary');
  const lockRef = doc(firestoreInstance, 'office_backup_status', 'daily_lock');
  const runRef = doc(firestoreInstance, 'backup_runs', params.backupId);

  await runTransaction(firestoreInstance, async (tx) => {
    const [primarySnap, lockSnap] = await Promise.all([tx.get(primaryRef), tx.get(lockRef)]);
    const existingLock = lockSnap.exists() ? (lockSnap.data() as BackupDailyLockRecord) : null;
    const hasPriorApproved = Boolean(
      primarySnap.exists() &&
        typeof (primarySnap.data() as BackupOperationalStatus).approvedBackupId === 'string' &&
        (primarySnap.data() as BackupOperationalStatus).approvedBackupId!.length > 0
    );

    tx.set(
      runRef,
      {
        backupId: params.backupId,
        ammanDate: params.ammanDate,
        mode: params.mode,
        status: 'failed',
        deviceId: params.deviceId,
        startedAtIso: params.startedAtIso,
        startedAtMs: params.startedAtMs,
        completedAtIso: params.failedAtIso,
        completedAtMs: params.failedAtMs,
        errorMessage: safeError,
        updatedAt: serverTimestamp(),
        createdBy: params.actor.uid,
        updatedBy: params.actor.uid,
      },
      { merge: true }
    );

    // CRITICAL: Preserve ALL existing `approved*` fields untouched via `{ merge: true }`!
    tx.set(
      primaryRef,
      {
        lastBackupStatus: 'failed',
        lastBackupMode: params.mode,
        lastBackupError: safeError,
        lastAttemptBackupId: params.backupId,
        lastAttemptDateAmman: params.ammanDate,
        lastAttemptStartedAt: params.startedAtIso,
        lastAttemptFinishedAt: params.failedAtIso,
        lastAttemptStatus: 'failed',
        lastAttemptMode: params.mode,
        ...(!hasPriorApproved
          ? {
              storageTargetKind: 'browser_local_encrypted',
              storageLocationHint: 'لم تُعتمد نسخة احتياطية كاملة صالحة بعد',
            }
          : {}),
        updatedAt: serverTimestamp(),
        updatedBy: params.actor.uid,
      },
      { merge: true }
    );

    if (params.lockId && existingLock && existingLock.lockId === params.lockId) {
      tx.set(
        lockRef,
        {
          lockId: existingLock.lockId,
          backupId: existingLock.backupId,
          ammanDate: existingLock.ammanDate,
          holderUid: params.actor.uid,
          holderDeviceId: existingLock.holderDeviceId,
          status: 'released',
          startedAtMs: existingLock.startedAtMs,
          expiresAtMs: existingLock.expiresAtMs,
          releasedAtMs: params.failedAtMs,
          updatedAt: serverTimestamp(),
          updatedBy: params.actor.uid,
        },
        { merge: true }
      );
    }
  });

  return safeError;
}

export interface RunCompleteBackupResult {
  status: 'verified_approved' | 'verified_superseded' | 'skipped_already_done' | 'skipped_lock_contention';
  ammanDate: string;
  backupId?: string;
  artifact?: CreatedCompleteBackupArtifact;
  promotion?: CommitPromotionResult;
  messageAr: string;
}

/**
 * Full end-to-end orchestrator for BOTH:
 * - Activity-triggered automatic daily backups (`mode: 'daily_auto_activity'`)
 * - Manual complete backups (`mode: 'manual'`)
 *
 * Execution flow:
 * 1. Enforce Owner-only authority.
 * 2. Obtain authoritative server time (`Asia/Amman`) via Firestore `serverTimestamp()`.
 * 3. Atomically acquire `office_backup_status/daily_lock` + create `backup_runs/{backupId}`.
 * 4. Export ALL Firestore collections + ALL IndexedDB binary attachments, encrypt (AES-256-GCM +
 *    PBKDF2-SHA-256), enforce completeness, and run full round-trip verification.
 * 5. Save encrypted artifact locally as PENDING (previous approved backup stays untouched!).
 * 6. Obtain authoritative completion server timestamp and atomically promote ONLY IF newer
 *    than any previously approved backup (`latest verified completion wins`).
 * 7. Promote & prune local archive ONLY AFTER promotion succeeds; on failure or supersession,
 *    clean up ONLY the unapproved pending artifact and keep previous approved backup 100% intact.
 */
export async function runActivityTriggeredDailyBackup(params: {
  actor: UserProfile;
  passphrase: string;
  mode?: BackupMode;
  dbInstance?: Firestore;
  attachmentsStore?: LocalAttachmentVaultStore;
  archiveStore?: LocalEncryptedBackupArchiveStore;
  deviceId?: string;
  leaseMs?: number;
  retainApprovedCount?: number;
  kdfIterations?: number;
  skipAudit?: boolean;
  /** Optional deterministic server clock hooks for automated multi-day / race testing */
  startServerTimeOverride?: AuthoritativeServerTime;
  completeServerTimeOverride?: AuthoritativeServerTime;
  /** Optional lifecycle hook (e.g., to test mid-process failure or concurrent case edits) */
  onAfterLockAcquired?: (backupId: string) => Promise<void> | void;
  onBeforePromote?: (artifact: CreatedCompleteBackupArtifact) => Promise<void> | void;
}): Promise<RunCompleteBackupResult> {
  assertOwnerBackupAuthority(params.actor, 'backup');

  const firestoreInstance = params.dbInstance ?? db;
  const attachmentsStore = params.attachmentsStore ?? defaultIndexedDbVaultStore;
  const archiveStore = params.archiveStore ?? defaultIndexedDbBackupArchiveStore;
  const mode: BackupMode = params.mode ?? 'daily_auto_activity';
  const deviceId = params.deviceId ?? getOrCreateBackupDeviceId();

  const startServerTime =
    params.startServerTimeOverride ??
    (await getAuthoritativeServerTime(params.actor, firestoreInstance));
  const backupId = generateBackupId(startServerTime.ammanDate);

  const lockResult = await acquireDailyBackupLock({
    actor: params.actor,
    ammanDate: startServerTime.ammanDate,
    mode,
    backupId,
    deviceId,
    serverNowMs: startServerTime.serverEpochMs,
    serverNowIso: startServerTime.serverIso,
    leaseMs: params.leaseMs,
    dbInstance: firestoreInstance,
  });

  if (!lockResult.acquired) {
    if (lockResult.reason === 'ALREADY_BACKED_UP_TODAY') {
      return {
        status: 'skipped_already_done',
        ammanDate: startServerTime.ammanDate,
        messageAr: `تم إنشاء واعتماد النسخة الاحتياطية اليومية مسبقاً ليوم ${startServerTime.ammanDate} (توقيت الأردن).`,
      };
    }
    return {
      status: 'skipped_lock_contention',
      ammanDate: startServerTime.ammanDate,
      messageAr: 'توجد عملية نسخ احتياطي جارية حالياً من جهاز أو نافذة أخرى — تم منع التعارض تلقائياً.',
    };
  }

  let pendingSaved = false;
  try {
    if (params.onAfterLockAcquired) {
      await params.onAfterLockAcquired(backupId);
    }

    const artifact = await buildCompleteBackupFile(params.actor, params.passphrase, {
      dbInstance: firestoreInstance,
      attachmentsStore,
      mode,
      backupId,
      backupDateAmman: startServerTime.ammanDate,
      startedAt: startServerTime.serverIso,
      exportedAt: startServerTime.serverIso,
      kdfIterations: params.kdfIterations,
      skipAudit: true,
      updatePrimaryStatus: false,
    });

    if (params.onBeforePromote) {
      await params.onBeforePromote(artifact);
    }

    const completeServerTime =
      params.completeServerTimeOverride ??
      (await getAuthoritativeServerTime(params.actor, firestoreInstance));

    // Step 5: Save encrypted artifact locally as PENDING (never touching prior approved backup!)
    await archiveStore.savePending({
      backupId: artifact.backupId,
      ammanDate: artifact.backupDateAmman,
      fileName: artifact.fileName,
      mode,
      appVersion: artifact.appVersion,
      schemaVersion: artifact.schemaVersion,
      startedAtIso: startServerTime.serverIso,
      completedAtIso: completeServerTime.serverIso,
      completedAtMs: completeServerTime.serverEpochMs,
      payloadSha256: artifact.payloadSha256,
      envelopeSha256: artifact.envelopeSha256,
      recordCount: artifact.totalAllFirestoreDocs,
      attachmentCount: artifact.attachmentsCount,
      attachmentsTotalBytes: artifact.attachmentsTotalBytes,
      contentBytes: new TextEncoder().encode(artifact.content).byteLength,
      approved: false,
      content: artifact.content,
    });
    pendingSaved = true;

    // Step 6: Atomic latest-valid promotion
    const promotion = await commitVerifiedBackupPromotion({
      actor: params.actor,
      artifact,
      mode,
      lockId: lockResult.lockId,
      deviceId,
      startedAtIso: startServerTime.serverIso,
      startedAtMs: startServerTime.serverEpochMs,
      completedAtIso: completeServerTime.serverIso,
      completedAtMs: completeServerTime.serverEpochMs,
      dbInstance: firestoreInstance,
    });

    // Step 7: Promote & prune local archive ONLY if promoted; otherwise discard unapproved superseded artifact
    if (promotion.promoted) {
      // Once Firestore promotion succeeded, NEVER jump to the outer catch (which would delete the local copy and mark the run failed)
      pendingSaved = false;
      try {
        await archiveStore.promoteApproved(
          artifact.backupId,
          params.retainApprovedCount ?? DEFAULT_RETAIN_LOCAL_APPROVED_BACKUPS
        );
      } catch {
        // Pending artifact remains safely stored in IndexedDB and Firestore already tracks the approved backup
      }

      // Keep ONLY non-sensitive `lastBackupAt` on `office_settings/primary`
      try {
        const settingsRef = doc(firestoreInstance, 'office_settings', 'primary');
        const settingsSnap = await getDoc(settingsRef);
        if (settingsSnap.exists()) {
          await setDoc(
            settingsRef,
            {
              lastBackupAt: completeServerTime.serverIso,
              updatedAt: serverTimestamp(),
              updatedBy: params.actor.uid,
            },
            { merge: true }
          );
        }
      } catch {
        // Non-critical display timestamp
      }

      if (!params.skipAudit) {
        await logAuditToDb(
          firestoreInstance,
          params.actor,
          'backup',
          'office_backup_status',
          'primary',
          `اعتماد نسخة احتياطية كاملة (${mode === 'daily_auto_activity' ? 'تلقائية يومية' : 'يدوية'}) ليوم ${artifact.backupDateAmman}: ${artifact.totalAllFirestoreDocs} سجل Firestore + ${artifact.attachmentsCount} مرفق ثنائي (${artifact.backupId})`
        );
      }

      return {
        status: 'verified_approved',
        ammanDate: artifact.backupDateAmman,
        backupId: artifact.backupId,
        artifact,
        promotion,
        messageAr: `تم إنشاء واعتماد النسخة الاحتياطية الكاملة بنجاح (${artifact.totalAllFirestoreDocs} سجل + ${artifact.attachmentsCount} مرفق ثنائي).`,
      };
    }

    // Superseded by a newer verified backup — discard unapproved pending local file, keep newer approved intact!
    await archiveStore.deleteUnapproved(artifact.backupId);
    return {
      status: 'verified_superseded',
      ammanDate: artifact.backupDateAmman,
      backupId: artifact.backupId,
      artifact,
      promotion,
      messageAr:
        'تم التحقق من النسخة ولكن توجد نسخة أحدث معتمدة بالفعل، لذلك تم الإبقاء على النسخة الأحدث كمعتمدة.',
    };
  } catch (err) {
    if (pendingSaved) {
      try {
        await archiveStore.deleteUnapproved(backupId);
      } catch {
        // Ignore cleanup failure
      }
    }

    const failedTime = params.completeServerTimeOverride ?? {
      serverEpochMs: Date.now(),
      serverIso: new Date().toISOString(),
      ammanDate: startServerTime.ammanDate,
      source: 'injected_test_clock' as const,
    };

    try {
      await recordFailedBackupRun({
        actor: params.actor,
        backupId,
        ammanDate: startServerTime.ammanDate,
        mode,
        lockId: lockResult.lockId,
        deviceId,
        startedAtIso: startServerTime.serverIso,
        startedAtMs: startServerTime.serverEpochMs,
        failedAtIso: failedTime.serverIso,
        failedAtMs: failedTime.serverEpochMs,
        error: err,
        dbInstance: firestoreInstance,
      });
    } catch {
      // Do not obscure the primary error
    }

    if (!params.skipAudit) {
      try {
        await logAuditToDb(
          firestoreInstance,
          params.actor,
          'backup',
          'office_backup_status',
          'primary',
          `فشل إنشاء نسخة احتياطية كاملة (${backupId}) مع الحفاظ على آخر نسخة صالحة معتمدة — ${sanitizeBackupErrorMessage(err, 'خطأ غير محدد')}`
        );
      } catch {
        // Ignore audit write failure
      }
    }

    throw err;
  }
}

/**
 * Helper to fetch the current Owner-only `office_backup_status/primary` document directly.
 */
export async function fetchBackupOperationalStatus(
  actor: UserProfile,
  firestoreInstance: Firestore = db
): Promise<BackupOperationalStatus | null> {
  if (!hasBackupAuthority(actor)) return null;
  const snap = await getDoc(doc(firestoreInstance, 'office_backup_status', 'primary'));
  return snap.exists() ? (snap.data() as BackupOperationalStatus) : null;
}
