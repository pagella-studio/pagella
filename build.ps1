# Build Windows NSIS installer (with bundled Pandoc, embeddable Python 3.12, and notices)
# and generate release/update.json for GitHub Releases.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Set-Location -LiteralPath $root
if ($env:SSL_CERT_FILE) {
    $env:CARGO_HTTP_CAINFO = $env:SSL_CERT_FILE
    $env:CARGO_HTTP_CHECK_REVOKE = "false"
}

# 1. Stage self-contained runtime & license notices
& "$root\scripts\prepare-runtime.ps1"

# 2. Build Tauri NSIS installer
$env:NSIS_PATH = Join-Path $env:LOCALAPPDATA "tauri\NSIS-3.13"
pnpm tauri build --bundles nsis

# 3. Recompress the generated installer with a 64 MB LZMA dictionary & upgrade wizard
$repackPython = Join-Path $root ".venv\Scripts\python.exe"
& $repackPython (Join-Path $root "scripts\repack-nsis.py")
if ($LASTEXITCODE -ne 0) {
    throw "安装包重新压缩失败 (exit $LASTEXITCODE)"
}

# 4. Generate release/update.json with SHA-256 checksum for GitHub Releases
node (Join-Path $root "scripts\generate-release-manifest.mjs")
if ($LASTEXITCODE -ne 0) {
    throw "生成更新清单失败 (exit $LASTEXITCODE)"
}

$pkg = Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json
$dest = Join-Path $root "release\Pagella_$($pkg.version)_x64-setup.exe"
$sizeMb = [math]::Round((Get-Item $dest).Length / 1MB, 2)
Write-Host "Installer build succeeded: $dest ($sizeMb MB)" -ForegroundColor Green
Write-Host "Update manifest ready: $(Join-Path $root 'release\update.json')" -ForegroundColor Green
