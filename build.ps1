# Build Windows NSIS installer (with bundled Pandoc, embeddable Python 3.12, and notices),
# lightweight incremental app patch zip (pagella.exe only), and release/update.json.
param(
    [switch]$PatchOnly
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Set-Location -LiteralPath $root
if ($env:SSL_CERT_FILE) {
    $env:CARGO_HTTP_CAINFO = $env:SSL_CERT_FILE
    $env:CARGO_HTTP_CHECK_REVOKE = "false"
}

$pkg = Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json
$releaseDir = Join-Path $root "release"
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null

# 1. Stage self-contained runtime & license notices
& "$root\scripts\prepare-runtime.ps1"

if ($PatchOnly) {
    # 2a. Fast path: build only pagella.exe (frontend + engine are embedded).
    pnpm tauri build --no-bundle
} else {
    # 2b. Full path: build Tauri NSIS installer + pagella.exe.
    $env:NSIS_PATH = Join-Path $env:LOCALAPPDATA "tauri\NSIS-3.13"
    pnpm tauri build --bundles nsis

    # 3. Recompress the generated installer with a 64 MB LZMA dictionary & upgrade wizard
    $repackPython = Join-Path $root ".venv\Scripts\python.exe"
    & $repackPython (Join-Path $root "scripts\repack-nsis.py")
    if ($LASTEXITCODE -ne 0) {
        throw "安装包重新压缩失败 (exit $LASTEXITCODE)"
    }
}

# 4. Pack lightweight incremental app patch (pagella.exe only; frontend & engine are embedded).
$exePath = Join-Path $root "src-tauri\target\release\pagella.exe"
if (-not (Test-Path -LiteralPath $exePath)) {
    throw "未找到 release 可执行文件: $exePath"
}
$patchName = "Pagella_$($pkg.version)_win64-app.zip"
$patchPath = Join-Path $releaseDir $patchName
if (Test-Path -LiteralPath $patchPath) {
    Remove-Item -Force -LiteralPath $patchPath
}
Compress-Archive -LiteralPath $exePath -DestinationPath $patchPath -CompressionLevel Optimal -Force
$patchSizeMb = [math]::Round((Get-Item $patchPath).Length / 1MB, 2)
Write-Host "App patch build succeeded: $patchPath ($patchSizeMb MB)" -ForegroundColor Green

# 5. Generate release/update.json with SHA-256 checksums for GitHub Releases
node (Join-Path $root "scripts\generate-release-manifest.mjs")
if ($LASTEXITCODE -ne 0) {
    throw "生成更新清单失败 (exit $LASTEXITCODE)"
}

$dest = Join-Path $releaseDir "Pagella_$($pkg.version)_x64-setup.exe"
if (Test-Path -LiteralPath $dest) {
    $sizeMb = [math]::Round((Get-Item $dest).Length / 1MB, 2)
    Write-Host "Installer build succeeded: $dest ($sizeMb MB)" -ForegroundColor Green
}
Write-Host "Update manifest ready: $(Join-Path $releaseDir 'update.json')" -ForegroundColor Green
