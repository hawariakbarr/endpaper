<#
.SYNOPSIS
Local-to-VPS deployment pipeline for Endpaper (milis-bookshelf.my.id).

.DESCRIPTION
Stages:
1. Pre-flight: Verify clean git tree on main (unless -AllowDirty) & SSH key present.
2. Quality gates: Run typecheck, unit/formal tests, and production build locally.
3. Archive & Upload: Package tracked HEAD via git archive and upload via scp.
4. Remote Snapshot & Build: Backup SQLite DB + previous app code on VPS, install deps if package-lock changed, and run next build.
5. Restart & Health Check: Restart ex-libris-mila.service, poll /api/auth + HTTPS 200, and auto-rollback if health check fails.
#>
[CmdletBinding()]
param(
  [string]$VpsHost = "ubuntu@43.163.89.252",
  [string]$SshKey = "$env:USERPROFILE\.ssh\threemonthvps.pem",
  [string]$AppDir = "/opt/ex-libris-mila",
  [string]$ServiceName = "ex-libris-mila.service",
  [string]$SiteUrl = "https://milis-bookshelf.my.id",
  [string]$Branch = "main",
  [switch]$SkipTests,
  [switch]$AllowDirty,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Write-Stage([string]$Title) {
  Write-Host "`n==> $Title" -ForegroundColor Cyan
}

function Assert-Ok([string]$Step) {
  if ($LASTEXITCODE -ne 0) {
    throw "Failed at stage: $Step (exit code $LASTEXITCODE)"
  }
}

Write-Stage "1/5 Pre-flight checks"
if (-not (Test-Path $SshKey)) {
  throw "SSH key not found at $SshKey"
}

$currentBranch = (git rev-parse --abbrev-ref HEAD).Trim()
Assert-Ok "git rev-parse --abbrev-ref HEAD"
if ($currentBranch -ne $Branch) {
  throw "Current branch is '$currentBranch', expected '$Branch'. Switch to '$Branch' or pass -Branch."
}

if (-not $AllowDirty) {
  $dirtyTracked = git diff --name-only
  $dirtyStaged = git diff --cached --name-only
  if ($dirtyTracked -or $dirtyStaged) {
    throw "Working tree has uncommitted tracked/staged changes. Commit first or pass -AllowDirty."
  }
}

$shortSha = (git rev-parse --short HEAD).Trim()
Assert-Ok "git rev-parse --short HEAD"
Write-Host "Deploying commit $shortSha ($Branch) -> $VpsHost ($SiteUrl)"

if ($DryRun) {
  Write-Host "[DryRun] Skipping tests, upload, and remote restart." -ForegroundColor Yellow
  exit 0
}

Write-Stage "2/5 Local quality gates (typecheck, vitest, build)"
npm run typecheck
Assert-Ok "npm run typecheck"

if (-not $SkipTests) {
  npx vitest run --no-file-parallelism
  Assert-Ok "vitest run"
} else {
  Write-Host "Skipping Vitest suite (-SkipTests)." -ForegroundColor Yellow
}

npm run build
Assert-Ok "npm run build"

Write-Stage "3/5 Packaging git archive ($shortSha) & uploading to VPS"
$tmpArchive = Join-Path ([System.IO.Path]::GetTempPath()) "endpaper-release-$shortSha.tar.gz"
$remoteArchive = "/tmp/endpaper-release-$shortSha.tar.gz"

try {
  git archive --format=tar.gz -o $tmpArchive HEAD
  Assert-Ok "git archive"

  scp -i $SshKey -o BatchMode=yes -o ConnectTimeout=15 $tmpArchive "${VpsHost}:${remoteArchive}"
  Assert-Ok "scp upload"
} finally {
  Remove-Item -Force -ErrorAction SilentlyContinue $tmpArchive
}

Write-Stage "4/5 Remote backup, extract, build, restart & health verify"
$remoteScript = @"
set -euo pipefail
APP_DIR="$AppDir"
REL_ARCHIVE="$remoteArchive"
BACKUP_DIR="`$HOME/ex-libris-mila-releases"
PREV_TAR="`$BACKUP_DIR/prev-code.tar.gz"
SHA="$shortSha"

mkdir -p "`$BACKUP_DIR"

# 1. Snapshot live SQLite database cleanly before release
if [ -f "`$APP_DIR/.data/library.db" ]; then
  node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    db.close();
  ' "`$APP_DIR/.data/library.db" || true
  cp "`$APP_DIR/.data/library.db" "`$APP_DIR/.data/library.pre-`$SHA.db.bak"
fi

# 2. Save previous code + .next for instant rollback (excluding .data & node_modules)
tar --exclude='.data' --exclude='node_modules' --exclude='.env.local' -czf "`$PREV_TAR" -C "`$APP_DIR" . || true

rollback() {
  echo "[ROLLBACK] Restoring previous release..." >&2
  if [ -f "`$PREV_TAR" ]; then
    tar -xzf "`$PREV_TAR" -C "`$APP_DIR"
    sudo systemctl restart "$ServiceName" || true
  fi
  sudo journalctl -u "$ServiceName" -n 20 --no-pager >&2 || true
  exit 1
}

trap rollback ERR

# 3. Record old package-lock hash to detect dependency changes
OLD_LOCK_HASH=""
if [ -f "`$APP_DIR/package-lock.json" ]; then
  OLD_LOCK_HASH=`$(sha256sum "`$APP_DIR/package-lock.json" | awk '{print `$1}')
fi

# 4. Extract new release and clean temp archive
tar -xzf "`$REL_ARCHIVE" -C "`$APP_DIR"
rm -f "`$REL_ARCHIVE"

cd "`$APP_DIR"
NEW_LOCK_HASH=`$(sha256sum package-lock.json | awk '{print `$1}')
if [ "`$OLD_LOCK_HASH" != "`$NEW_LOCK_HASH" ]; then
  echo "[DEPS] package-lock.json changed; running npm ci..."
  npm ci
fi

npm run build
sudo systemctl restart "$ServiceName"

# 5. Health check (local port 3000 + public HTTPS)
HEALTH_OK=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS -o /dev/null http://127.0.0.1:3000/ && [ "`$(systemctl is-active "$ServiceName")" = "active" ]; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done

if [ "`$HEALTH_OK" -ne 1 ]; then
  echo "[HEALTH] Service failed local health check" >&2
  false
fi

HTTP_CODE=`$(curl -sS -o /dev/null -w '%{http_code}' "$SiteUrl")
echo "PUBLIC_HTTP_STATUS=`$HTTP_CODE"
if [ "`$HTTP_CODE" != "200" ]; then
  echo "[HEALTH] Public endpoint returned `$HTTP_CODE" >&2
  false
fi

echo "DEPLOY_SUCCESS=$shortSha"
"@

$remoteScriptLf = $remoteScript -replace "`r`n", "`n"
$remoteScriptLf | ssh -i $SshKey -o BatchMode=yes -o ConnectTimeout=15 $VpsHost "bash -s"
Assert-Ok "remote deploy & health check"

Write-Stage "5/5 Done"
Write-Host "Deployed commit $shortSha live to $SiteUrl." -ForegroundColor Green
