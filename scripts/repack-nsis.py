#!/usr/bin/env python3
"""Recompress Tauri's generated NSIS installer with a larger LZMA dictionary.

Tauri's default NSIS recipe uses the NSIS default LZMA dictionary. Repacking
with a 64 MB dictionary keeps the self-contained runtime installer compact.
This script updates only the generated script under target/ and recompiles it.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TAURI_DIR = ROOT / "src-tauri"
NSI_DIR = TAURI_DIR / "target" / "release" / "nsis" / "x64"
NSI_PATH = NSI_DIR / "installer.nsi"
BUILT_INSTALLER = NSI_DIR / "nsis-output.exe"


def find_makensis() -> Path:
    candidates: list[Path] = []
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        candidates.append(Path(local_app_data) / "tauri" / "NSIS-3.13" / "Bin" / "makensis.exe")
    which = shutil.which("makensis")
    if which:
        candidates.append(Path(which))
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    raise SystemExit("未找到 makensis.exe，请先执行 pnpm tauri build --bundles nsis 生成 NSIS 工具链。")


def main() -> int:
    if not NSI_PATH.is_file():
        raise SystemExit(
            "未找到 Tauri 生成的 NSIS 脚本，请先执行 pnpm tauri build --bundles nsis。"
        )

    config = json.loads((TAURI_DIR / "tauri.conf.json").read_text(encoding="utf-8"))
    version = str(config["version"])
    makensis = find_makensis()

    text = NSI_PATH.read_text(encoding="utf-8-sig")
    if "Function MdtReinstall" not in text:
        page = "Page custom PageReinstall PageLeaveReinstall"
        directory = "!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive\n!insertmacro MUI_PAGE_DIRECTORY"
        if text.count(page) != 1 or text.count(directory) != 1:
            raise ValueError("NSIS 页面模板已变化，请核对升级逻辑")
        upgrade = Path(__file__).with_name("upgrade.nsh").read_text(encoding="utf-8-sig")
        text = text.replace(page, upgrade).replace(directory, directory.replace("SkipIfPassive", "MdtDirectory"))
    # Match the Windows Apps size estimate to the omitted bytecode payload.
    cache_bytes = sum(
        Path(match[1]).stat().st_size
        for match in re.finditer(r'(?m)^ +File .*__pycache__.*?" "([^"]+)"$', text)
    )
    text = re.sub(r'(!define ESTIMATEDSIZE ")(\d+)"',
                  lambda m: f'{m[1]}{int(m[2]) - cache_bytes // 1024}"', text)
    original_lines = text.splitlines()
    lines: list[str] = []
    inserted = False
    compressor_re = re.compile(r'^\s*SetCompressor\s+/SOLID\s+"lzma"\s*$')
    for line in original_lines:
        if "SetCompressorDictSize" in line:
            continue
        if "__pycache__" in line and line.strip().startswith("File "):
            continue
        lines.append(line)
        if compressor_re.match(line):
            lines.append("  SetCompressorDictSize 64")
            inserted = True
    if not inserted:
        raise SystemExit("NSIS 脚本中未找到 LZMA 压缩器配置。")
    # makensis needs the UTF-8 BOM to read non-ASCII project paths correctly.
    NSI_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8-sig")

    proc = subprocess.run(
        [str(makensis), str(NSI_PATH)],
        cwd=str(NSI_DIR),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0:
        sys.stderr.write(proc.stdout[-2000:])
        sys.stderr.write(proc.stderr[-2000:])
        return proc.returncode
    if not BUILT_INSTALLER.is_file():
        raise SystemExit("makensis 未生成 nsis-output.exe。")

    filename = f"Pagella_{version}_x64-setup.exe"
    targets = [
        TAURI_DIR / "target" / "release" / "bundle" / "nsis" / filename,
    ]
    if "--local" not in sys.argv:
        targets.append(ROOT / "release" / filename)
    for target in targets:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(BUILT_INSTALLER, target)

    data = BUILT_INSTALLER.read_bytes()
    digest = hashlib.sha256(data).hexdigest().upper()
    size_mib = len(data) / (1024 * 1024)
    print(f"Repacked {filename}: {len(data)} bytes ({size_mib:.2f} MiB)")
    print(f"SHA-256: {digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
