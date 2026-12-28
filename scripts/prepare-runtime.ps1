# Stage self-contained Windows runtime (Pandoc + Embeddable Python 3.12 + required packages)
# and license notices into src-tauri/resources/ for Tauri NSIS installer bundling.
param(
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$runtimeDir = Join-Path $root "src-tauri\resources\runtime"
$noticesDir = Join-Path $root "src-tauri\resources\notices"
$cacheDir = Join-Path $root "src-tauri\resources\.cache"
$pyDir = Join-Path $runtimeDir "python"
$pandocDir = Join-Path $runtimeDir "pandoc"
$sitePkgs = Join-Path $pyDir "Lib\site-packages"

New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
New-Item -ItemType Directory -Force -Path $pandocDir | Out-Null
New-Item -ItemType Directory -Force -Path $noticesDir | Out-Null

# 0. Stage license & third-party notices into installer (<install_dir>/notices)
foreach ($noticeFile in @("LICENSE", "THIRD_PARTY_NOTICES.md", "PANDOC-GPL-2.0.txt")) {
    $srcNotice = Join-Path $root $noticeFile
    if (Test-Path $srcNotice) {
        Copy-Item -Force -LiteralPath $srcNotice -Destination (Join-Path $noticesDir $noticeFile)
    }
}

# 1. Stage pandoc.exe
$targetPandoc = Join-Path $pandocDir "pandoc.exe"
if ($Force -or -not (Test-Path $targetPandoc)) {
    $pandocCandidates = @(
        (Join-Path $env:LOCALAPPDATA "Pandoc\pandoc.exe"),
        "C:\Program Files\Pandoc\pandoc.exe",
        "C:\Program Files (x86)\Pandoc\pandoc.exe"
    )
    $cmdPandoc = Get-Command pandoc -ErrorAction SilentlyContinue
    if ($cmdPandoc -and $cmdPandoc.Source) {
        $pandocCandidates = @($cmdPandoc.Source) + $pandocCandidates
    }
    $srcPandoc = $pandocCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    if (-not $srcPandoc) {
        throw "未在本机找到 pandoc.exe，无法构建内置运行时安装包。"
    }
    Write-Host "[runtime] Copying pandoc.exe from $srcPandoc..." -ForegroundColor Cyan
    Copy-Item -Force -LiteralPath $srcPandoc -Destination $targetPandoc
} else {
    Write-Host "[runtime] pandoc.exe already staged." -ForegroundColor DarkGray
}

# 2. Stage Windows Embeddable Python 3.12
$pyExe = Join-Path $pyDir "python.exe"
$pyZipName = "python-3.12.10-embed-amd64.zip"
$pyZipUrl = "https://www.python.org/ftp/python/3.12.10/$pyZipName"
$pyZipCache = Join-Path $cacheDir $pyZipName

if ($Force -or -not (Test-Path $pyExe)) {
    if (-not (Test-Path $pyZipCache)) {
        Write-Host "[runtime] Downloading $pyZipUrl..." -ForegroundColor Cyan
        Invoke-WebRequest -Uri $pyZipUrl -OutFile $pyZipCache -UseBasicParsing
    }
    if (Test-Path $pyDir) {
        Remove-Item -Recurse -Force $pyDir
    }
    New-Item -ItemType Directory -Force -Path $pyDir | Out-Null
    Write-Host "[runtime] Extracting embeddable Python 3.12..." -ForegroundColor Cyan
    Expand-Archive -Path $pyZipCache -DestinationPath $pyDir -Force
}

$pthFile = Join-Path $pyDir "python312._pth"
$pthContent = @"
python312.zip
.
Lib\site-packages
import site
"@
Set-Content -Path $pthFile -Value $pthContent -Encoding Ascii

# 3. Install minimal required wheels into embeddable Python's Lib\site-packages
$docxMarker = Join-Path $sitePkgs "docx\__init__.py"
$lxmlMarker = Join-Path $sitePkgs "lxml\__init__.py"
$yamlMarker = Join-Path $sitePkgs "yaml\__init__.py"
$pilMarker = Join-Path $sitePkgs "PIL\__init__.py"

if ($Force -or -not ((Test-Path $docxMarker) -and (Test-Path $lxmlMarker) -and (Test-Path $yamlMarker) -and (Test-Path $pilMarker))) {
    $hostPipPython = Join-Path $root ".venv\Scripts\python.exe"
    if (-not (Test-Path $hostPipPython)) {
        $hostPipPython = "python"
    }
    if (Test-Path $sitePkgs) {
        Remove-Item -Recurse -Force $sitePkgs
    }
    New-Item -ItemType Directory -Force -Path $sitePkgs | Out-Null

    Write-Host "[runtime] Installing python-docx, lxml, pyyaml, pillow wheels into portable runtime..." -ForegroundColor Cyan
    & $hostPipPython -m pip install `
        --target $sitePkgs `
        --only-binary=:all: `
        --platform win_amd64 `
        --python-version 3.12 `
        --implementation cp `
        --abi cp312 `
        --no-compile `
        --upgrade `
        python-docx lxml pyyaml pillow
    if ($LASTEXITCODE -ne 0) {
        throw "安装便携 Python 依赖失败 (exit $LASTEXITCODE)"
    }

    Get-ChildItem -Path $sitePkgs -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    Get-ChildItem -Path $sitePkgs -Recurse -Include "*.pyc","*.pyo" -File -ErrorAction SilentlyContinue |
        Remove-Item -Force -ErrorAction SilentlyContinue
} else {
    Write-Host "[runtime] Portable Python packages already staged." -ForegroundColor DarkGray
}

# 4. Isolated smoke verification
Write-Host "[runtime] Verifying isolated portable runtime..." -ForegroundColor Cyan
$prevPath = $env:PATH
$prevPandocEnv = $env:PAGELLA_BUNDLED_PANDOC
try {
    $env:PATH = "C:\Windows\System32;C:\Windows"
    $env:PAGELLA_BUNDLED_PANDOC = $targetPandoc
    $healthOut = '{"action":"health"}' | & $pyExe -B (Join-Path $root "engine\cli.py")
    if ($LASTEXITCODE -ne 0) {
        throw "便携运行时自检退出失败: $healthOut"
    }
    $healthJson = ($healthOut | Select-Object -Last 1) | ConvertFrom-Json
    if (-not $healthJson.data.ok -or -not $healthJson.data.pandoc_path) {
        throw "便携运行时自检未通过: $healthOut"
    }
    foreach ($pkg in @("docx","lxml","yaml","PIL")) {
        if (-not $healthJson.data.packages.$pkg.installed) {
            throw "便携运行时缺少包: $pkg"
        }
    }
    Write-Host "[runtime] Verified OK: Python $($healthJson.data.python_version) + $($healthJson.data.pandoc_version)" -ForegroundColor Green
} finally {
    $env:PATH = $prevPath
    $env:PAGELLA_BUNDLED_PANDOC = $prevPandocEnv
}

# 4b. Write runtime schema version marker so incremental app patches know if runtime is compatible.
$runtimeVersion = if ($env:PAGELLA_RUNTIME_VERSION) { $env:PAGELLA_RUNTIME_VERSION.Trim() } else { "1" }
Set-Content -Path (Join-Path $runtimeDir ".runtime-version") -Value $runtimeVersion -Encoding Ascii -NoNewline
Write-Host "[runtime] Runtime version marker: $runtimeVersion" -ForegroundColor DarkGray

# 5. Seed Tauri NSIS 3.13 & nsis_tauri_utils plugin cache if absent
$nsis313 = Join-Path $env:LOCALAPPDATA "tauri\NSIS-3.13"
if (-not (Test-Path (Join-Path $nsis313 "makensis.exe"))) {
    $nsisZip = Join-Path $cacheDir "nsis-3.13.zip"
    if (-not (Test-Path $nsisZip)) {
        Write-Host "[runtime] Downloading nsis-3.13.zip..." -ForegroundColor Cyan
        Invoke-WebRequest -Uri "https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip" -OutFile $nsisZip -UseBasicParsing
    }
    $tmpExt = Join-Path $cacheDir "nsis_ext"
    if (Test-Path $tmpExt) { Remove-Item -Recurse -Force $tmpExt }
    Expand-Archive -Path $nsisZip -DestinationPath $tmpExt -Force
    $sub = Get-ChildItem $tmpExt -Directory | Select-Object -First 1
    $srcDir = if ($sub -and (Test-Path (Join-Path $sub.FullName "makensis.exe"))) { $sub.FullName } else { $tmpExt }
    New-Item -ItemType Directory -Force -Path $nsis313 | Out-Null
    Copy-Item -Path (Join-Path $srcDir "*") -Destination $nsis313 -Recurse -Force
}

$pluginDir = Join-Path $env:LOCALAPPDATA "tauri\NSIS-plugins\nsis_tauri_utils-0.6.1"
if (-not (Test-Path (Join-Path $pluginDir "Plugins\x86-unicode\nsis_tauri_utils.dll"))) {
    $utilsZip = Join-Path $cacheDir "nsis_tauri_utils-0.6.1.zip"
    if (-not (Test-Path $utilsZip)) {
        Write-Host "[runtime] Downloading nsis_tauri_utils.zip..." -ForegroundColor Cyan
        Invoke-WebRequest -Uri "https://github.com/tauri-apps/nsis-tauri-utils/releases/download/nsis_tauri_utils-v0.6.1/nsis_tauri_utils.zip" -OutFile $utilsZip -UseBasicParsing
    }
    New-Item -ItemType Directory -Force -Path $pluginDir | Out-Null
    Expand-Archive -Path $utilsZip -DestinationPath $pluginDir -Force
}
