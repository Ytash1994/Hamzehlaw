import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import {
  BackupSecurityError,
  inspectBackupLocalAttachmentRefs,
  sanitizeBackupErrorMessage,
  validatePayloadForRestore,
  verifyAndDecryptBackup,
} from '../src/lib/backupEngine';

dotenv.config();

interface VerifyCliArgs {
  filePath: string;
  mode: 'skip_existing' | 'merge_existing';
  requestedExecute: boolean;
}

function parseArgs(argv: string[]): VerifyCliArgs {
  let filePath = '';
  let mode: 'skip_existing' | 'merge_existing' = 'skip_existing';
  let requestedExecute = false;

  for (const arg of argv) {
    if (arg.startsWith('--file=')) {
      filePath = arg.slice('--file='.length).trim();
    } else if (arg.startsWith('--mode=')) {
      const m = arg.slice('--mode='.length).trim();
      if (m === 'skip_existing' || m === 'merge_existing') {
        mode = m;
      } else {
        throw new BackupSecurityError(
          'INVALID_RESTORE_MODE',
          'وضع المعاينة غير صالح. القيم المسموحة: skip_existing أو merge_existing.'
        );
      }
    } else if (arg === '--execute' || arg === '--allow-live-restore') {
      requestedExecute = true;
    } else if (arg === '--dry-run' || arg === '--verify-only') {
      // Explicit verify-only flag (default behavior)
    }
  }

  return { filePath, mode, requestedExecute };
}

export interface OwnerRestoreDiagnosticEntry {
  timestamp: string;
  errorCode: string;
  fileName: string;
  sanitizedDetail: string;
}

export interface RestoreVerifyCliOptions {
  ownerDiagnosticLogPath?: string;
  onOwnerDiagnostic?: (entry: OwnerRestoreDiagnosticEntry) => void;
}

function toSafeFileNameOnly(rawPath: string): string {
  const base = path.basename(rawPath || '').replace(/[\\/:*?"<>|\r\n]+/g, '').trim();
  return base || 'unknown-backup-file';
}

function recordOwnerSanitizedDiagnostic(
  entry: OwnerRestoreDiagnosticEntry,
  env: NodeJS.ProcessEnv,
  options?: RestoreVerifyCliOptions
): void {
  const sanitizedEntry: OwnerRestoreDiagnosticEntry = {
    timestamp: entry.timestamp,
    errorCode: entry.errorCode,
    fileName: toSafeFileNameOnly(entry.fileName),
    sanitizedDetail: sanitizeBackupErrorMessage(entry.sanitizedDetail, 'فشل التحقق من ملف النسخة الاحتياطية.'),
  };

  try {
    options?.onOwnerDiagnostic?.(sanitizedEntry);
  } catch {
    // Diagnostic callback must never mask the primary verification error
  }

  const logPath = (options?.ownerDiagnosticLogPath || env.HAMZEHLAW_RESTORE_DIAGNOSTIC_LOG || '').trim();
  if (!logPath) return;

  try {
    const resolvedLogPath = path.resolve(logPath);
    fs.mkdirSync(path.dirname(resolvedLogPath), { recursive: true, mode: 0o700 });
    fs.appendFileSync(resolvedLogPath, `${JSON.stringify(sanitizedEntry)}\n`, {
      encoding: 'utf-8',
      mode: 0o600,
    });
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(resolvedLogPath, 0o600);
      } catch {
        // Ignore chmod failure on filesystems that do not support POSIX modes
      }
    }
  } catch {
    // Owner diagnostic log write failure must never leak paths or mask the real error
  }
}

/**
 * Strictly verify-only CLI for encrypted Hamzehlaw backups.
 * NEVER writes to Firestore (production or emulator) — rejects `--execute` explicitly
 * so operators are never misled into believing CLI writes occurred.
 */
export async function runRestoreVerifyCli(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  options?: RestoreVerifyCliOptions
): Promise<{
  ok: boolean;
  verifyOnly: true;
  dryRun: true;
  mode: 'skip_existing' | 'merge_existing';
  schemaVersion: string;
  exportedAt: string;
  officeName: string;
  payloadSha256: string;
  totalRecords: number;
  collectionCounts: Record<string, number>;
  localAttachmentRefsCount: number;
}> {
  const args = parseArgs(argv);

  if (args.requestedExecute) {
    throw new BackupSecurityError(
      'CLI_EXECUTE_NOT_SUPPORTED',
      'هذه الأداة مخصّصة للتحقق المسبق وفك التشفير فقط (Verify Only) ولا تنفّذ أي كتابة على قاعدة البيانات. لتنفيذ الاستعادة الفعلية بالذرية الكاملة ومزامنة القضايا والأطراف، استخدم شاشة «استعادة نسخة احتياطية» من لوحة الإدارة بحساب المالك.'
    );
  }

  if (!args.filePath) {
    throw new BackupSecurityError(
      'MISSING_FILE_ARG',
      'يجب تحديد ملف النسخة الاحتياطية باستخدام --file=<مسار_الملف>.'
    );
  }

  const resolvedFile = path.resolve(args.filePath);
  const safeFileName = toSafeFileNameOnly(args.filePath);

  if (!fs.existsSync(resolvedFile)) {
    recordOwnerSanitizedDiagnostic(
      {
        timestamp: new Date().toISOString(),
        errorCode: 'FILE_NOT_FOUND',
        fileName: safeFileName,
        sanitizedDetail: 'لم يتم العثور على ملف النسخة الاحتياطية المحدد عند التحقق.',
      },
      env,
      options
    );
    throw new BackupSecurityError(
      'FILE_NOT_FOUND',
      'ملف النسخة الاحتياطية المحدد غير موجود أو تعذّر الوصول إليه.'
    );
  }

  // Passphrase must come from environment variable (never CLI flags to avoid shell/ps leakage)
  const passphrase = env.HAMZEHLAW_BACKUP_PASSPHRASE?.trim() || '';
  if (!passphrase) {
    throw new BackupSecurityError(
      'MISSING_PASSPHRASE_ENV',
      'يجب ضبط كلمة مرور فك التشفير عبر المتغير البيئي HAMZEHLAW_BACKUP_PASSPHRASE (لا تمرّرها في سطر الأوامر).'
    );
  }

  let rawText: string;
  try {
    rawText = fs.readFileSync(resolvedFile, 'utf-8');
  } catch (err) {
    recordOwnerSanitizedDiagnostic(
      {
        timestamp: new Date().toISOString(),
        errorCode: 'FILE_READ_FAILED',
        fileName: safeFileName,
        sanitizedDetail: sanitizeBackupErrorMessage(err, 'تعذّرت قراءة ملف النسخة الاحتياطية.'),
      },
      env,
      options
    );
    throw new BackupSecurityError(
      'FILE_READ_FAILED',
      'تعذّرت قراءة ملف النسخة الاحتياطية المحدد. تحقق من وجود الملف وصلاحيات الوصول.'
    );
  }

  const verified = await verifyAndDecryptBackup(rawText, passphrase);
  const validation = validatePayloadForRestore(verified.payload);
  if (!validation.valid) {
    const sanitizedValidationMsg = sanitizeBackupErrorMessage(
      validation.errors.slice(0, 5).join(' | '),
      'بيانات النسخة الاحتياطية غير متوافقة مع المخطط.'
    );
    recordOwnerSanitizedDiagnostic(
      {
        timestamp: new Date().toISOString(),
        errorCode: 'RESTORE_VALIDATION_FAILED',
        fileName: safeFileName,
        sanitizedDetail: sanitizedValidationMsg,
      },
      env,
      options
    );
    throw new BackupSecurityError(
      'RESTORE_VALIDATION_FAILED',
      `فشل فحص توافق بيانات النسخة الاحتياطية: ${sanitizedValidationMsg}`
    );
  }

  const localRefs = inspectBackupLocalAttachmentRefs(
    verified.payload.collections.documents as Array<Record<string, unknown>>
  );

  return {
    ok: true,
    verifyOnly: true,
    dryRun: true,
    mode: args.mode,
    schemaVersion: verified.schemaVersion,
    exportedAt: verified.payload.exportedAt,
    officeName: verified.payload.officeName,
    payloadSha256: verified.payloadSha256,
    totalRecords: verified.totalRecords,
    collectionCounts: verified.collectionCounts,
    localAttachmentRefsCount: localRefs.length,
  };
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runRestoreVerifyCli()
    .then((summary) => {
      console.log(
        JSON.stringify(
          {
            status: 'VERIFIED_ONLY',
            message:
              'تم التحقق الكامل من تشفير النسخة الاحتياطية وبصمة SHA-256 وتوافق المخطط بنجاح (فحص فقط دون أي كتابة على قاعدة البيانات). لتنفيذ الاستعادة الفعلية بآلية المزامنة الذرية للقضايا والأطراف، استخدم شاشة «استعادة نسخة احتياطية» من حساب المالك داخل لوحة الإدارة.',
            ...summary,
          },
          null,
          2
        )
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error(
        JSON.stringify(
          {
            status: 'FAILED',
            errorCode: err instanceof BackupSecurityError ? err.code : 'RESTORE_CLI_ERROR',
            message: sanitizeBackupErrorMessage(err, 'فشل التحقق من ملف النسخة الاحتياطية.'),
          },
          null,
          2
        )
      );
      process.exit(1);
    });
}
