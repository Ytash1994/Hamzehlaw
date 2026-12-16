<#
.SYNOPSIS
  Safe Windows Task Scheduler runner for Hamzehlaw daily encrypted backups.
  - Forces UTF-8 console output encoding for Arabic JSON status messages.
  - Uses explicit absolute paths (never relies on shell PATH or working directory).
  - Verifies NTFS ACLs at runtime against broad world/user SIDs (S-1-1-0, S-1-5-32-545, S-1-5-11).
  - Loads HAMZEHLAW_BACKUP_PASSPHRASE and HAMZEHLAW_BACKUP_REFRESH_TOKEN from
    Windows DPAPI-encrypted XML files (Export-Clixml / Import-Clixml bound to the
    current Windows user account) strictly inside child process memory.
  - Never stores secrets in HKCU\Environment, command-line arguments, or logs.
  - Clears secret environment variables in a finally block on exit.

.NOTES
  One-time secret & NTFS ACL setup using locale-independent universal Windows SIDs
  (works on Arabic, English, French, and all other Windows UI languages):
    *S-1-5-32-545 = BUILTIN\Users
    *S-1-5-11     = NT AUTHORITY\Authenticated Users
    *S-1-1-0      = Everyone

    $secDir = "C:\HamzehlawSecrets"
    $bakDir = "C:\HamzehlawBackups"
    New-Item -ItemType Directory -Force -Path $secDir, $bakDir | Out-Null
    icacls $secDir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)(F)" /remove *S-1-5-32-545 *S-1-5-11 *S-1-1-0
    icacls $bakDir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)(F)" /remove *S-1-5-32-545 *S-1-5-11 *S-1-1-0
    Read-Host -AsSecureString "Enter HAMZEHLAW_BACKUP_PASSPHRASE" | Export-Clixml "$secDir\passphrase.dpapi.xml"
    Read-Host -AsSecureString "Enter HAMZEHLAW_BACKUP_REFRESH_TOKEN" | Export-Clixml "$secDir\refresh-token.dpapi.xml"

  CRITICAL Task Scheduler + DPAPI S4U Requirement:
    - Run Task Scheduler under the EXACT SAME Windows user account that ran Export-Clixml.
    - Select "Run whether user is logged on or not" AND DO NOT check "Do not store password"
      (S4U logon cannot decrypt user-scoped DPAPI secrets when the password is not stored).
    - Exit codes: 0 = SUCCESS, 2 = PARTIAL_SUCCESS (primary saved, secondary mirror failed), 1 = FAILED.
#>

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectDir,

  [Parameter(Mandatory = $true)]
  [string]$BackupDir,

  [Parameter(Mandatory = $true)]
  [string]$PassphraseDpapiPath,

  [Parameter(Mandatory = $true)]
  [string]$RefreshTokenDpapiPath,

  [string]$SecondaryBackupDir = "",

  [switch]$AllowPrimaryOnly,

  [string]$NodeExe = "C:\Program Files\nodejs\node.exe",

  [int]$Retention = 7
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$script:SanitizedErrorPrefixPattern = '^(PREREQ|ACL|DPAPI|PROJECT_DIR|BACKUP_DIR|WINDOWS_WRAPPER)_[A-Z0-9_]+:'

function Write-SanitizedFailure {
  param(
    [Parameter(Mandatory = $true)][string]$Code,
    [Parameter(Mandatory = $true)][string]$Message
  )
  $payload = [ordered]@{
    status    = "FAILED"
    errorCode = $Code
    message   = $Message
  } | ConvertTo-Json -Compress
  [Console]::Error.WriteLine($payload)
}

function Get-CurrentWindowsUserSid {
  try {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if ([string]::IsNullOrWhiteSpace($sid)) {
      throw "ACL_IDENTITY_FAILED: Unable to resolve current Windows user SID."
    }
    return $sid
  } catch {
    if ($_.Exception.Message -match $script:SanitizedErrorPrefixPattern) {
      throw $_.Exception.Message
    }
    throw "ACL_IDENTITY_FAILED: Unable to resolve current Windows user SID."
  }
}

function Assert-RestrictedNtfsAcl {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Label
  )
  if (-not (Test-Path -LiteralPath $Path)) {
    throw "ACL_TARGET_MISSING: Required path does not exist for NTFS ACL verification ($Label)."
  }

  try {
    $acl = Get-Acl -LiteralPath $Path
  } catch {
    throw "ACL_READ_FAILED: Failed to inspect NTFS permissions on $Label."
  }

  if (-not $acl.AreAccessRulesProtected) {
    throw "ACL_INHERITANCE_ENABLED: Unsafe NTFS ACL inheritance is still enabled on $Label. Run icacls /inheritance:r and /remove *S-1-5-32-545 *S-1-5-11 *S-1-1-0 before running backups."
  }

  $forbiddenSids = @(
    "S-1-1-0",       # Everyone
    "S-1-5-32-545",  # BUILTIN\Users
    "S-1-5-11"       # Authenticated Users
  )
  foreach ($rule in $acl.Access) {
    if ($rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) {
      continue
    }
    try {
      $sid = $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
      if ($forbiddenSids -contains $sid) {
        throw "ACL_BROAD_ACCESS: Unsafe NTFS ACL detected on $Label (broad SID $sid has Allow access). Run icacls /inheritance:r and /remove *S-1-5-32-545 *S-1-5-11 *S-1-1-0 before running backups."
      }
    } catch [System.Security.Principal.IdentityNotMappedException] {
      # Unmapped orphaned SID — ignore
    }
  }

  return $true
}

function Ensure-RestrictedBackupDirectory {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Label
  )
  $createdNow = $false
  if (-not (Test-Path -LiteralPath $Path)) {
    try {
      New-Item -ItemType Directory -Path $Path -Force | Out-Null
      $createdNow = $true
    } catch {
      throw "BACKUP_DIR_CREATE_FAILED: Failed to create $Label before applying NTFS permissions."
    }
  }

  if ($createdNow) {
    $currentUserSid = Get-CurrentWindowsUserSid
    try {
      & icacls $Path /inheritance:r /grant:r "*${currentUserSid}:(OI)(CI)(F)" /remove *S-1-5-32-545 *S-1-5-11 *S-1-1-0 2>&1 | Out-Null
      if ($LASTEXITCODE -ne 0) {
        throw "ACL_APPLY_FAILED: Failed to apply restricted NTFS ACL immediately after creating $Label."
      }
    } catch {
      if ($_.Exception.Message -match $script:SanitizedErrorPrefixPattern) {
        throw $_.Exception.Message
      }
      throw "ACL_APPLY_FAILED: Failed to apply restricted NTFS ACL immediately after creating $Label."
    }
  }

  return (Assert-RestrictedNtfsAcl -Path $Path -Label $Label)
}

function Invoke-BackupDirectoryAclVerification {
  param(
    [Parameter(Mandatory = $true)][string]$PrimaryDir,
    [string]$SecondaryDir = "",
    [switch]$AllowSingleDirectory
  )
  $primaryAclVerified = Ensure-RestrictedBackupDirectory -Path $PrimaryDir -Label "Primary backup directory"
  $secondaryAclVerified = $false

  if ([string]::IsNullOrWhiteSpace($SecondaryDir)) {
    if (-not $AllowSingleDirectory) {
      throw "ACL_INCOMPLETE_VERIFICATION: Secondary backup directory is not configured. Both primary and secondary backup directories must pass restricted NTFS ACL verification (use -AllowPrimaryOnly only for explicitly approved single-directory setups)."
    }
  } else {
    $secondaryAclVerified = Ensure-RestrictedBackupDirectory -Path $SecondaryDir -Label "Secondary backup directory"
  }

  if (-not $primaryAclVerified) {
    throw "ACL_INCOMPLETE_VERIFICATION: Primary backup directory did not pass restricted NTFS ACL verification."
  }
  if ((-not $AllowSingleDirectory) -and (-not $secondaryAclVerified)) {
    throw "ACL_INCOMPLETE_VERIFICATION: Secondary backup directory did not pass restricted NTFS ACL verification."
  }

  return $true
}

function Read-DpapiPlaintext {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Label
  )
  if (-not (Test-Path -LiteralPath $Path)) {
    throw "DPAPI_FILE_MISSING: Configured DPAPI secret file was not found ($Label)."
  }
  try {
    $secure = Import-Clixml -LiteralPath $Path
  } catch {
    throw "DPAPI_READ_FAILED: Failed to decrypt $Label via Windows DPAPI. Verify file integrity and that Task Scheduler runs under the same Windows user account without S4U."
  }
  if (-not ($secure -is [System.Security.SecureString])) {
    throw "DPAPI_INVALID_CONTENT: Decrypted content for $Label is not a valid SecureString."
  }
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    return [System.Runtime.InteropServices.Marshal]::PtrToStringUni($bstr)
  } finally {
    if ($bstr -ne [IntPtr]::Zero) {
      [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
  }
}

$passPlain = $null
$tokenPlain = $null
$locationPushed = $false

try {
  $tsxCli = Join-Path $ProjectDir "node_modules\tsx\dist\cli.mjs"
  $scriptPath = Join-Path $ProjectDir "scripts\daily-backup.ts"

  if (-not (Test-Path -LiteralPath $NodeExe)) {
    throw "PREREQ_NODE_MISSING: Node executable was not found at the configured NodeExe location."
  }
  if (-not (Test-Path -LiteralPath $tsxCli)) {
    throw "PREREQ_TSX_MISSING: tsx CLI was not found inside project dependencies (run npm install first)."
  }
  if (-not (Test-Path -LiteralPath $scriptPath)) {
    throw "PREREQ_SCRIPT_MISSING: Backup script was not found inside the project scripts directory."
  }

  # Runtime NTFS ACL verification BEFORE decrypting any secret or writing any backup data
  [void](Assert-RestrictedNtfsAcl -Path $PassphraseDpapiPath -Label "Passphrase DPAPI file")
  [void](Assert-RestrictedNtfsAcl -Path $RefreshTokenDpapiPath -Label "RefreshToken DPAPI file")
  $aclAuditPassed = Invoke-BackupDirectoryAclVerification -PrimaryDir $BackupDir -SecondaryDir $SecondaryBackupDir -AllowSingleDirectory:$AllowPrimaryOnly
  if (-not $aclAuditPassed) {
    throw "ACL_INCOMPLETE_VERIFICATION: Restricted NTFS ACL verification did not complete for required backup directories."
  }

  $passPlain = Read-DpapiPlaintext -Path $PassphraseDpapiPath -Label "Passphrase DPAPI file"
  $tokenPlain = Read-DpapiPlaintext -Path $RefreshTokenDpapiPath -Label "RefreshToken DPAPI file"

  $env:HAMZEHLAW_BACKUP_DIR = $BackupDir
  $env:HAMZEHLAW_BACKUP_RETENTION = [string]$Retention
  $env:HAMZEHLAW_BACKUP_PASSPHRASE = $passPlain
  $env:HAMZEHLAW_BACKUP_REFRESH_TOKEN = $tokenPlain

  if (-not [string]::IsNullOrWhiteSpace($SecondaryBackupDir)) {
    $env:HAMZEHLAW_SECONDARY_BACKUP_DIR = $SecondaryBackupDir
  } else {
    Remove-Item Env:HAMZEHLAW_SECONDARY_BACKUP_DIR -ErrorAction SilentlyContinue
  }

  try {
    Push-Location -LiteralPath $ProjectDir
    $locationPushed = $true
  } catch {
    throw "PROJECT_DIR_ACCESS_FAILED: Failed to enter configured project directory."
  }

  & $NodeExe $tsxCli $scriptPath
  $exitCode = $LASTEXITCODE
  exit $exitCode
} catch {
  $rawMsg = if ($_.Exception -and $_.Exception.Message) { [string]$_.Exception.Message } else { "" }
  if ($rawMsg -match '^([A-Z0-9_]+):\s*(.+)$' -and $rawMsg -match $script:SanitizedErrorPrefixPattern) {
    Write-SanitizedFailure -Code $Matches[1] -Message $Matches[2]
  } else {
    Write-SanitizedFailure -Code "WINDOWS_WRAPPER_FAILED" -Message "Backup runner failed due to an unexpected Windows host error (local paths and usernames redacted)."
  }
  exit 1
} finally {
  if ($locationPushed) {
    try { Pop-Location } catch { }
  }
  $passPlain = $null
  $tokenPlain = $null
  Remove-Item Env:HAMZEHLAW_BACKUP_PASSPHRASE -ErrorAction SilentlyContinue
  Remove-Item Env:HAMZEHLAW_BACKUP_REFRESH_TOKEN -ErrorAction SilentlyContinue
}
