from __future__ import annotations

import importlib.util
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# Reserve clean stdout for NDJSON protocol; redirect accidental library prints to stderr
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

_PROTOCOL_OUT = sys.stdout
sys.stdout = sys.stderr

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from recognition import file_section
from plugin_hooks import PluginHookRunner
from rules import deep_merge, default_md_to_word_rules


def emit(event: Dict[str, Any]) -> None:
    _PROTOCOL_OUT.write(json.dumps(event, ensure_ascii=False) + "\n")
    _PROTOCOL_OUT.flush()


def emit_progress(percent: int, message: str) -> None:
    emit({"type": "progress", "percent": percent, "message": message})


def find_pandoc(custom_path: str = "") -> Optional[str]:
    if custom_path and Path(custom_path).exists():
        return str(Path(custom_path))
    bundled_env = (
        os.environ.get("PAGELLA_BUNDLED_PANDOC", "").strip()
        or os.environ.get("MDT_BUNDLED_PANDOC", "").strip()
    )
    if bundled_env and Path(bundled_env).exists():
        return str(Path(bundled_env))
    # Bundled sibling pandoc in installed runtime layout (<runtime>/engine/cli.py -> <runtime>/pandoc/pandoc.exe)
    sibling_pandoc = ENGINE_DIR.parent / "pandoc" / "pandoc.exe"
    if sibling_pandoc.exists():
        return str(sibling_pandoc)
    found = shutil.which("pandoc")
    if found:
        return found
    # Common Windows install paths
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "Pandoc" / "pandoc.exe",
        Path("C:/Program Files/Pandoc/pandoc.exe"),
        Path("C:/Program Files (x86)/Pandoc/pandoc.exe"),
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    return None


def list_windows_fonts() -> List[str]:
    """Query installed font family names cleanly via Windows registry."""
    curated = [
        "微软雅黑", "宋体", "黑体", "仿宋", "楷体", "等线", "思源黑体", "思源宋体",
        "霞鹜文楷", "PingFang SC", "Calibri", "Cambria", "Times New Roman", "Arial",
        "Georgia", "Segoe UI", "Inter", "Consolas", "Cascadia Code", "JetBrains Mono",
        "Fira Code", "Courier New",
    ]
    if platform.system() != "Windows":
        return curated
    try:
        import winreg

        found = set()
        for root_key in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            try:
                with winreg.OpenKey(root_key, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts") as k:
                    i = 0
                    while True:
                        try:
                            name, _, _ = winreg.EnumValue(k, i)
                            i += 1
                            clean = name.split("(")[0].strip()
                            for suffix in (" Regular", " Bold", " Italic", " Light", " Medium", " Semibold", " UI"):
                                if clean.endswith(suffix):
                                    clean = clean[: -len(suffix)].strip()
                            if clean and not clean.startswith("@"):
                                found.add(clean)
                        except OSError:
                            break
            except OSError:
                pass
        # Put curated fonts first if installed, then remaining sorted
        ordered = []
        seen = set()
        for f in curated:
            if f in found or f in ("微软雅黑", "宋体", "黑体", "仿宋", "楷体", "Calibri", "Times New Roman", "Consolas"):
                ordered.append(f)
                seen.add(f)
        for f in sorted(found):
            if f not in seen:
                ordered.append(f)
                seen.add(f)
        return ordered[:150]
    except Exception:
        return curated


KNOWN_OPENTYPE_MATH_FONTS = [
    "Cambria Math",
    "Latin Modern Math",
    "TeX Gyre Termes Math",
    "TeX Gyre Pagella Math",
    "TeX Gyre Bonum Math",
    "TeX Gyre Schola Math",
    "TeX Gyre DejaVu Math",
    "STIX Two Math",
    "STIX Math",
    "XITS Math",
    "Asana Math",
    "Libertinus Math",
    "Fira Math",
    "NewComputerModernMath",
    "DejaVu Math TeX Gyre",
    "Garamond-Math",
    "Concrete Math",
]


def list_windows_math_fonts() -> List[str]:
    """Return only real installed OpenType Math fonts usable by Word OMML Equation Editor."""
    if platform.system() != "Windows":
        return ["Cambria Math"]
    try:
        import winreg

        reg_names: List[str] = []
        for root_key in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            try:
                with winreg.OpenKey(root_key, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts") as k:
                    i = 0
                    while True:
                        try:
                            name, _, _ = winreg.EnumValue(k, i)
                            i += 1
                            reg_names.append(name.lower())
                        except OSError:
                            break
            except OSError:
                pass

        available: List[str] = ["Cambria Math"]
        for mf in KNOWN_OPENTYPE_MATH_FONTS:
            if mf == "Cambria Math":
                continue
            low = mf.lower()
            if any(low in rn for rn in reg_names):
                available.append(mf)
        return available
    except Exception:
        return ["Cambria Math"]


def cmd_health(payload: Dict[str, Any]) -> Dict[str, Any]:
    pandoc_path = find_pandoc(payload.get("pandoc_path", ""))
    pandoc_version = ""
    if pandoc_path:
        try:
            proc = subprocess.run([pandoc_path, "--version"], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=5)
            if proc.returncode == 0 and proc.stdout:
                pandoc_version = proc.stdout.splitlines()[0].strip()
        except Exception:
            pass

    pkgs = {}
    for mod_name, label in [
        ("docx", "python-docx (Word 样式排版)"),
        ("lxml", "lxml (Word OOXML / 公式处理)"),
        ("yaml", "PyYAML (Frontmatter 读取)"),
        ("PIL", "Pillow (图片尺寸处理)"),
    ]:
        pkgs[mod_name] = {
            "label": label,
            "installed": importlib.util.find_spec(mod_name) is not None,
        }

    return {
        "ok": True,
        "python_executable": sys.executable,
        "python_version": platform.python_version(),
        "pandoc_path": pandoc_path or "",
        "pandoc_version": pandoc_version,
        "packages": pkgs,
        "fonts": list_windows_fonts(),
        "math_fonts": list_windows_math_fonts(),
    }


_HEADING_RAW_RE = re.compile(r"^(#{1,6})[ \t]+(.+)$")
_EXPLICIT_DOTTED_NUM_RE = re.compile(
    r"^(?:\*\*|__)?(\d+(?:\.\d+)+)(?:\.)?(?:[ \t、:：]|(?=[\u4e00-\u9fffA-Za-z])|$)"
)
_EXPLICIT_H1_CHAP_RE = re.compile(
    r"^(?:\*\*|__)?(?:第\s*(\d+)\s*章|(\d+)(?:[ \t.、:：]|(?=[\u4e00-\u9fff])|$))"
)
_FRONTMATTER_HEAD_RE = re.compile(r"^---\r?\n.*?\r?\n---(?:\r?\n|$)", re.DOTALL)
_LEGACY_FENCE_LINE_RE = re.compile(r"^[ \t]{0,3}(?:`{3,}|~{3,})[^\r\n]*$", re.MULTILINE)


def _strip_legacy_code_fences(md_text: str) -> str:
    """Code blocks are unsupported; keep inner text as ordinary Markdown."""
    return _LEGACY_FENCE_LINE_RE.sub("", md_text)


def _extract_explicit_heading_nums(hash_level: int, raw_title: str) -> Optional[Tuple[int, ...]]:
    """
    Extract explicit hierarchical numbering from a Markdown heading title:
    - Multi-part dotted numbers (e.g. '2.1', '2.2.1', '2.2.2.1') -> tuple of ints
    - Single chapter number on level-1 heading (e.g. '# 第2章 ...', '# 2 ...') -> (2,)
    Returns None when no valid explicit numbering is present.
    """
    t = raw_title.strip()
    dm = _EXPLICIT_DOTTED_NUM_RE.match(t)
    if dm:
        parts = [int(p) for p in dm.group(1).split(".")]
        if all(1 <= v <= 99 for v in parts):
            return tuple(parts)
    if hash_level == 1:
        cm = _EXPLICIT_H1_CHAP_RE.match(t)
        if cm:
            val = int(cm.group(1) or cm.group(2))
            if 1 <= val <= 99:
                return (val,)
    return None


def _detect_chapter_number(md_text: str, source_path: Path) -> Optional[int]:
    """Infer fallback chapter number from headings, filename ('2.1_xxx.md'), folder ('Chapter_02'), captions, or equations."""
    in_fence = False
    fence_mk = ""
    for line in md_text.splitlines():
        s = line.lstrip()
        if s.startswith("```") or s.startswith("~~~"):
            mk = s[:3]
            if not in_fence:
                in_fence = True
                fence_mk = mk
            elif mk == fence_mk:
                in_fence = False
            continue
        if in_fence:
            continue
        hm = _HEADING_RAW_RE.match(line)
        if hm:
            nums = _extract_explicit_heading_nums(len(hm.group(1)), hm.group(2))
            if nums:
                return nums[0]
    # Filename prefix like "2.1_xxx.md" or parent folder "Chapter_02"
    stem_m = re.match(r"^(\d+)\.\d+", source_path.stem)
    if stem_m:
        val = int(stem_m.group(1))
        if 1 <= val <= 99:
            return val
    chap_m = re.search(r"chapter[_\-\s]*0*(\d+)", str(source_path), re.IGNORECASE)
    if chap_m:
        val = int(chap_m.group(1))
        if 1 <= val <= 99:
            return val
    # Caption or equation chapter prefix (图 2-1 / 表 2-2 / \tag{2-1})
    cap_m = re.search(r"(?:表|图|Table|Figure|Fig\.?)\s*(\d+)[-—–.]\d+", md_text, re.IGNORECASE)
    if cap_m:
        val = int(cap_m.group(1))
        if 1 <= val <= 99:
            return val
    eq_m = re.search(r"\\tag\*?\{(\d+)[-—–.]\d+\}", md_text)
    if eq_m:
        val = int(eq_m.group(1))
        if 1 <= val <= 99:
            return val
    return None


def _peek_next_file_heading_hints(
    items: List[Dict[str, Any]], start_idx: int
) -> Tuple[Optional[int], Optional[int], Optional[int]]:
    """Look ahead to the next document chunk for its first explicit heading numbers."""
    from md_preprocess import strip_html_comments_preserve_layout

    for nxt in items[start_idx + 1 :]:
        if str(nxt.get("kind") or "file").lower() != "file":
            continue
        src_p = Path(nxt["path"])
        raw_md = str(nxt.get("markdown") or "")
        if raw_md.startswith("---"):
            fm = _FRONTMATTER_HEAD_RE.match(raw_md)
            if fm:
                raw_md = raw_md[fm.end() :]
        body = strip_html_comments_preserve_layout(raw_md)
        in_fence = False
        fence_mk = ""
        for line in body.splitlines():
            s = line.lstrip()
            if s.startswith("```") or s.startswith("~~~"):
                mk = s[:3]
                if not in_fence:
                    in_fence = True
                    fence_mk = mk
                elif mk == fence_mk:
                    in_fence = False
                continue
            if in_fence:
                continue
            hm = _HEADING_RAW_RE.match(line)
            if not hm:
                continue
            nums = _extract_explicit_heading_nums(len(hm.group(1)), hm.group(2))
            if nums:
                vals: List[Optional[int]] = list(nums) + [None] * max(0, 3 - len(nums))
                return vals[0], vals[1], vals[2]
        section = file_section(src_p)
        sec_val: Optional[int] = None
        if section:
            try:
                _, minor = section[1].split(".", 1)
                sec_val = int(minor)
            except (TypeError, ValueError):
                sec_val = None
        return _detect_chapter_number(body, src_p), sec_val, None
    return None, None, None


def _chapter_heading_parts(item: Dict[str, Any]) -> Tuple[int, str]:
    """Normalize an inserted chapter card into a single-line Markdown heading."""
    raw_md = str(item.get("markdown") or "")
    level_raw = item.get("heading_level")
    if level_raw is None:
        hm0 = re.match(r"^(#{1,6})[ \t]+", raw_md)
        level = len(hm0.group(1)) if hm0 else 1
    else:
        try:
            level = int(level_raw)
        except (TypeError, ValueError):
            level = 1
    level = max(1, min(6, level))
    title = str(item.get("title") or "").strip()
    if not title:
        first_line = next((ln.strip() for ln in raw_md.splitlines() if ln.strip()), "")
        hm = re.match(r"^#{1,6}[ \t]+(.+)$", first_line)
        title = hm.group(1).strip() if hm else first_line
    title = " ".join(part.strip() for part in title.splitlines() if part.strip())
    title = re.sub(r"^#{1,6}[ \t]+", "", title).strip() or "第一章"
    return level, title


def _needs_chapter_field(markdown: str, meta: Dict[str, Any], rules: Dict[str, Any]) -> bool:
    from recognition import Recognition

    chapter_number = re.compile(r"\d+\D\d+")
    if any(chapter_number.fullmatch(tag or "") for tag in meta.get("eq_tags", [])):
        return True
    syntax = Recognition(rules.get("recognition"))
    for line in markdown.splitlines():
        caption = syntax.caption(line.strip())
        if caption and chapter_number.fullmatch(caption[3]):
            return True
    return False


def _normalize_chunks_heading_hierarchy(
    items: List[Dict[str, Any]], *, add_missing_chapter: bool = True
) -> Tuple[List[Dict[str, Any]], List[Dict[str, int]]]:
    """
    Analyze Markdown headings across one or more ordered chunks before Pandoc conversion:
    - When explicit numeric prefixes exist (e.g. '### 2.2.1 ...', '## 2.2 ...'):
      * Identify chapter/section/subsection indices and outline depth from the explicit numbers.
      * Automatically insert missing '# 标题1' (level 1) and/or '## 标题2' (level 2) before deeper
        headings, avoiding duplicates within the same chapter/section across merged files.
      * Record per-chapter starting numbers (chap, sec, sub) so Word's native numbering & STYLEREF
        resolve to the exact chapter/section numbers.
    - Inserted chapter cards (kind='chapter') are emitted literally at their chosen
      heading level. Numeric context is inferred from the next document chunk when
      possible, so a chapter card placed before '2.1 ...' does not create a spurious
      chapter placeholder.
    - When no explicit numeric prefix exists on a heading:
      * Strictly preserve the Markdown '#' / '##' / '###' syntax level for outline & heading depth.
      * Only prepend missing parent '# 标题1' (and '## 标题2' if starting directly at '###' or deeper)
        so Word's heading outline and STYLEREF fields never break.
    """
    from md_preprocess import _preserve_extra_blank_lines, strip_html_comments_preserve_layout

    current_h1_emitted = False
    current_h2_emitted = False
    current_chap: Optional[int] = None
    current_sec: Optional[int] = None
    chapter_starts: List[Dict[str, int]] = []
    out_items: List[Dict[str, Any]] = []

    def _emit_h1(out_lines: List[str], chap_val: int, insert_placeholder: bool) -> None:
        nonlocal current_h1_emitted, current_h2_emitted, current_chap, current_sec
        if insert_placeholder:
            if out_lines and out_lines[-1].strip() != "":
                out_lines.append("")
            out_lines.append("# 标题1")
            out_lines.append("")
        current_h1_emitted = True
        current_chap = chap_val
        current_h2_emitted = False
        current_sec = None
        chapter_starts.append({"chap": chap_val, "sec": 0, "sub": 0})

    def _emit_h2(out_lines: List[str], sec_val: int, insert_placeholder: bool) -> None:
        nonlocal current_h2_emitted, current_sec
        if insert_placeholder:
            if out_lines and out_lines[-1].strip() != "":
                out_lines.append("")
            out_lines.append("## 标题2")
            out_lines.append("")
        current_h2_emitted = True
        current_sec = sec_val
        if chapter_starts and chapter_starts[-1]["sec"] == 0:
            chapter_starts[-1]["sec"] = sec_val

    for item_idx, item in enumerate(items):
        src_p = Path(item["path"])
        raw_md = str(item.get("markdown") or "")
        kind = str(item.get("kind") or "file").lower()
        if kind == "chapter":
            level, title = _chapter_heading_parts(item)
            hints = _peek_next_file_heading_hints(items, item_idx)
            nums = _extract_explicit_heading_nums(level, title)
            marker_lines: List[str] = []

            if level == 1:
                if nums:
                    chap_val = nums[0]
                elif hints[0] is not None and (
                    not current_h1_emitted or current_chap is None or hints[0] != current_chap
                ):
                    chap_val = int(hints[0])
                else:
                    chap_val = (current_chap + 1) if current_chap is not None else int(hints[0] or 1)
                _emit_h1(marker_lines, chap_val, insert_placeholder=False)
                marker_lines.append(f"# {title}")
            elif level == 2:
                if nums:
                    chap_val = nums[0]
                    sec_val = nums[1] if len(nums) >= 2 else 1
                    if not current_h1_emitted or (
                        current_chap is not None and chap_val != current_chap
                    ):
                        _emit_h1(marker_lines, chap_val, insert_placeholder=True)
                else:
                    if hints[0] is not None and (
                        not current_h1_emitted or current_chap is None or hints[0] != current_chap
                    ):
                        _emit_h1(marker_lines, int(hints[0]), insert_placeholder=True)
                    elif not current_h1_emitted:
                        _emit_h1(marker_lines, 1, insert_placeholder=True)
                    if hints[1] is not None and (
                        not current_h2_emitted or current_sec is None or hints[1] != current_sec
                    ):
                        sec_val = int(hints[1])
                    else:
                        sec_val = (current_sec + 1) if current_sec is not None else 1
                _emit_h2(marker_lines, sec_val, insert_placeholder=False)
                marker_lines.append(f"## {title}")
            else:
                sub_val: Optional[int] = None
                if nums:
                    chap_val = nums[0]
                    sec_val = nums[1] if len(nums) >= 2 else 1
                    sub_val = nums[2] if len(nums) >= 3 else None
                    if not current_h1_emitted or (
                        current_chap is not None and chap_val != current_chap
                    ):
                        _emit_h1(marker_lines, chap_val, insert_placeholder=True)
                    if not current_h2_emitted or (
                        current_sec is not None and sec_val != current_sec
                    ):
                        _emit_h2(marker_lines, sec_val, insert_placeholder=True)
                else:
                    if hints[0] is not None and (
                        not current_h1_emitted or current_chap is None or hints[0] != current_chap
                    ):
                        _emit_h1(marker_lines, int(hints[0]), insert_placeholder=True)
                    elif not current_h1_emitted:
                        _emit_h1(marker_lines, 1, insert_placeholder=True)
                    if hints[1] is not None and (
                        not current_h2_emitted or current_sec is None or hints[1] != current_sec
                    ):
                        _emit_h2(marker_lines, int(hints[1]), insert_placeholder=True)
                    elif not current_h2_emitted:
                        _emit_h2(marker_lines, 1, insert_placeholder=True)
                    if level == 3:
                        if (
                            hints[1] is not None
                            and hints[2] is not None
                            and current_sec == hints[1]
                            and chapter_starts
                            and chapter_starts[-1]["sub"] == 0
                        ):
                            sub_val = int(hints[2])
                        else:
                            prev_sub = chapter_starts[-1]["sub"] if chapter_starts else 0
                            sub_val = (prev_sub + 1) if prev_sub > 0 else 1
                if level == 3 and sub_val is not None and chapter_starts and chapter_starts[-1]["sub"] == 0:
                    chapter_starts[-1]["sub"] = int(sub_val)
                marker_lines.append(f"{'#' * level} {title}")

            out_items.append(
                {
                    **item,
                    "path": src_p,
                    "kind": "chapter",
                    "title": title,
                    "heading_level": level,
                    "markdown": "\n".join(marker_lines),
                }
            )
            continue

        fm_prefix = ""
        body = raw_md
        if raw_md.startswith("---"):
            fm_m = _FRONTMATTER_HEAD_RE.match(raw_md)
            if fm_m:
                fm_prefix = raw_md[: fm_m.end()]
                body = raw_md[fm_m.end() :]
        body = _preserve_extra_blank_lines(body)
        body = strip_html_comments_preserve_layout(body, preserve_colwidths=True)

        section = file_section(src_p)
        if section:
            existing = re.search(r"(?m)^##[ \t]+(.+)$", body)
            if not existing:
                body = f"## {section[1]} {section[2]}\n\n" + body
            elif not re.match(r"\d+\.\d+", existing[1]):
                body = body[:existing.start(1)] + section[1] + " " + body[existing.start(1):]
        det_chap = _detect_chapter_number(body, src_p)
        out_lines: List[str] = []
        in_fence = False
        fence_mk = ""

        for line in body.splitlines():
            s = line.lstrip()
            if s.startswith("```") or s.startswith("~~~"):
                mk = s[:3]
                if not in_fence:
                    in_fence = True
                    fence_mk = mk
                elif mk == fence_mk:
                    in_fence = False
                out_lines.append(line)
                continue
            if in_fence:
                out_lines.append(line)
                continue

            hm = _HEADING_RAW_RE.match(line)
            if not hm:
                out_lines.append(line)
                continue

            hash_level = len(hm.group(1))
            raw_title = hm.group(2)
            nums = _extract_explicit_heading_nums(hash_level, raw_title)

            if nums is not None:
                # Explicit numeric heading: infer structural level from dotted segments
                eff_level = min(6, len(nums)) if len(nums) >= 2 else hash_level
                chap = nums[0]

                if eff_level == 1:
                    _emit_h1(out_lines, chap, insert_placeholder=False)
                    out_lines.append(f"# {raw_title}")
                elif eff_level == 2:
                    sec = nums[1]
                    if not current_h1_emitted or (current_chap is not None and chap != current_chap):
                        _emit_h1(out_lines, chap, insert_placeholder=True)
                    _emit_h2(out_lines, sec, insert_placeholder=False)
                    out_lines.append(f"## {raw_title}")
                else:
                    sec = nums[1]
                    sub = nums[2]
                    if not current_h1_emitted or (current_chap is not None and chap != current_chap):
                        _emit_h1(out_lines, chap, insert_placeholder=True)
                    if not current_h2_emitted or (current_sec is not None and sec != current_sec):
                        _emit_h2(out_lines, sec, insert_placeholder=True)
                    if eff_level == 3 and chapter_starts and chapter_starts[-1]["sub"] == 0:
                        if chapter_starts[-1]["sec"] == sec:
                            chapter_starts[-1]["sub"] = sub
                    out_lines.append(f"{'#' * eff_level} {raw_title}")
            else:
                # No explicit numbering: strictly respect Markdown '#' syntax level
                if hash_level == 1:
                    next_chap = (current_chap + 1) if current_chap is not None else (det_chap or 1)
                    _emit_h1(out_lines, next_chap, insert_placeholder=False)
                    out_lines.append(line)
                elif hash_level == 2:
                    if not current_h1_emitted:
                        _emit_h1(out_lines, det_chap or 1, insert_placeholder=True)
                    next_sec = (current_sec + 1) if current_sec is not None else 1
                    _emit_h2(out_lines, next_sec, insert_placeholder=False)
                    out_lines.append(line)
                else:
                    if not current_h1_emitted:
                        _emit_h1(out_lines, det_chap or 1, insert_placeholder=True)
                    if not current_h2_emitted:
                        _emit_h2(out_lines, 1, insert_placeholder=True)
                    if hash_level == 3 and chapter_starts and chapter_starts[-1]["sub"] == 0:
                        chapter_starts[-1]["sub"] = 1
                    out_lines.append(line)

        out_items.append(
            {
                **item,
                "path": src_p,
                "kind": "file",
                "markdown": fm_prefix + "\n".join(out_lines),
            }
        )

    # If the entire export had zero headings (e.g. standalone summary prose), prepend '# 标题1'
    # so Word's STYLEREF 1 \s in captions/equations never errors on F9.
    if add_missing_chapter and not current_h1_emitted and out_items:
        first = out_items[0]
        first_p = Path(first["path"])
        first_md = str(first.get("markdown") or "")
        fm_prefix = ""
        body = first_md
        if first_md.startswith("---"):
            fm_m = _FRONTMATTER_HEAD_RE.match(first_md)
            if fm_m:
                fm_prefix = first_md[: fm_m.end()]
                body = first_md[fm_m.end() :]
        fallback_chap = _detect_chapter_number(body, first_p) or 1
        out_items[0] = {**first, "markdown": fm_prefix + "# 标题1\n\n" + body.lstrip()}
        chapter_starts.append({"chap": fallback_chap, "sec": 1, "sub": 1})

    for cs in chapter_starts:
        if cs["sec"] <= 0:
            cs["sec"] = 1
        if cs["sub"] <= 0:
            cs["sub"] = 1

    return out_items, chapter_starts


def convert_md_to_docx(
    input_path: Path,
    output_path: Path,
    rules: Dict[str, Any],
    pandoc_bin: str,
    override_markdown: Optional[str] = None,
    plugin_runner: Optional[PluginHookRunner] = None,
    workspace_folders: Optional[List[str]] = None,
    svg_png_map: Optional[Dict[str, str]] = None,
    merge_inputs: Optional[List[Dict[str, Any]]] = None,
    page_break_between_files: bool = False,
) -> Dict[str, Any]:
    from docx_builder import build_reference_docx, postprocess_docx
    from md_preprocess import preprocess_markdown

    emit_progress(10, "正在读取并预处理 Markdown...")
    is_merged = bool(merge_inputs and len(merge_inputs) > 0)
    hook_ctx: Dict[str, Any] = {
        "direction": "md_to_docx",
        "input_path": str(input_path),
        "output_path": str(output_path),
        "meta": {},
    }

    with tempfile.TemporaryDirectory(prefix="pagella_md2docx_") as tmp:
        tmp_dir = Path(tmp)
        resource_dirs: List[str] = [str(tmp_dir)]

        if is_merged and merge_inputs:
            chunk_parts: List[Tuple[str, str]] = []
            combined_eq_tags: List[Optional[str]] = []
            combined_table_colwidths: List[Optional[List[float]]] = []
            combined_figure_group_cols: List[int] = []
            merged_svg_originals: Dict[str, str] = {}
            merged_meta: Dict[str, Any] = {}
            raw_items: List[Dict[str, Any]] = []
            chapter_seq = 0
            for item in merge_inputs:
                kind = str(item.get("kind") or "file").lower()
                if kind == "chapter":
                    chapter_seq += 1
                    src_p = tmp_dir / f"__chapter_{chapter_seq}.md"
                    raw_chunk = item.get("override_markdown")
                    if raw_chunk is None:
                        raw_chunk = str(item.get("title") or "第一章")
                    raw_items.append(
                        {
                            "path": src_p,
                            "markdown": str(raw_chunk),
                            "kind": "chapter",
                            "title": item.get("title"),
                            "heading_level": item.get("heading_level"),
                        }
                    )
                    continue
                src_p = Path(item["path"])
                if src_p.parent.is_dir() and str(src_p.parent) not in resource_dirs:
                    resource_dirs.append(str(src_p.parent))
                raw_chunk = (
                    item["override_markdown"]
                    if item.get("override_markdown") is not None
                    else src_p.read_text(encoding="utf-8", errors="replace")
                )
                raw_chunk = _strip_legacy_code_fences(str(raw_chunk))
                raw_items.append({"path": src_p, "markdown": raw_chunk, "kind": "file"})

            auto_number = bool(rules.get("heading_auto_number", False))
            if auto_number:
                normalized_items, chapter_starts = _normalize_chunks_heading_hierarchy(raw_items)
            else:
                normalized_items, chapter_starts = raw_items, []
            for norm_item in normalized_items:
                src_p = Path(norm_item["path"])
                norm_chunk = str(norm_item.get("markdown") or "")
                kind = str(norm_item.get("kind") or "file").lower()
                if plugin_runner:
                    norm_chunk = plugin_runner.run_text_hook(
                        "before_md_preprocess", norm_chunk, rules, hook_ctx
                    )
                proc_chunk, chunk_meta = preprocess_markdown(
                    norm_chunk,
                    source_path=src_p,
                    rules=rules,
                    temp_dir=tmp_dir,
                    workspace_folders=workspace_folders,
                    svg_png_map=svg_png_map,
                    blank_lines_prepared=auto_number and kind == "file",
                )
                if kind != "chapter" and not merged_meta.get("title") and chunk_meta.get("title"):
                    merged_meta["title"] = chunk_meta["title"]
                combined_eq_tags.extend(chunk_meta.get("eq_tags") or [])
                combined_table_colwidths.extend(chunk_meta.get("table_colwidths") or [])
                combined_figure_group_cols.extend(chunk_meta.get("figure_group_cols") or [])
                merged_svg_originals.update(chunk_meta.get("svg_originals") or {})
                chunk_text = proc_chunk.strip()
                if chunk_text:
                    chunk_parts.append((kind, chunk_text))

            if page_break_between_files:
                # Chapter cards belong to the content that follows them: keep a
                # heading with its first file and only break between logical groups.
                page_break_sep = (
                    "\n\n```{=openxml}\n<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>\n```\n\n"
                )
                groups: List[List[str]] = []
                current_group: List[str] = []
                has_file = False
                for kind, chunk_text in chunk_parts:
                    if has_file:
                        groups.append(current_group)
                        current_group = []
                        has_file = False
                    current_group.append(chunk_text)
                    if kind == "file":
                        has_file = True
                if current_group:
                    groups.append(current_group)
                processed_md = page_break_sep.join("\n\n".join(group) for group in groups)
            else:
                processed_md = "\n\n".join(text for _, text in chunk_parts)
            meta = merged_meta
            meta["eq_tags"] = combined_eq_tags
            meta["table_colwidths"] = combined_table_colwidths
            meta["figure_group_cols"] = combined_figure_group_cols
            meta["svg_originals"] = merged_svg_originals
            if chapter_starts:
                meta["chapter_starts"] = chapter_starts
                meta["first_chapter_start"] = chapter_starts[0]["chap"]
            hook_ctx["meta"] = meta
            if plugin_runner:
                processed_md = plugin_runner.run_text_hook(
                    "after_md_preprocess", processed_md, rules, hook_ctx
                )
        else:
            if override_markdown is not None:
                raw_md = override_markdown
            else:
                with input_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
                    raw_md = fh.read()
            raw_md = re.sub(r"\r+\n", "\n", raw_md).replace("\r", "\n")
            raw_md = _strip_legacy_code_fences(raw_md)
            if input_path.parent.is_dir():
                resource_dirs.insert(0, str(input_path.parent))
            auto_number = bool(rules.get("heading_auto_number", False))
            if auto_number:
                normalized_items, chapter_starts = _normalize_chunks_heading_hierarchy(
                    [{"path": input_path, "markdown": raw_md, "kind": "file"}],
                    add_missing_chapter=False,
                )
            else:
                normalized_items, chapter_starts = (
                    [{"path": input_path, "markdown": raw_md, "kind": "file"}],
                    [],
                )
            norm_md = str(normalized_items[0]["markdown"])
            if plugin_runner:
                norm_md = plugin_runner.run_text_hook("before_md_preprocess", norm_md, rules, hook_ctx)
            processed_md, meta = preprocess_markdown(
                norm_md,
                source_path=input_path,
                rules=rules,
                temp_dir=tmp_dir,
                workspace_folders=workspace_folders,
                svg_png_map=svg_png_map,
                blank_lines_prepared=auto_number,
            )
            # A standalone note without headings needs no synthetic chapter
            # unless a chapter-qualified STYLEREF field depends on one.
            if auto_number and not chapter_starts and _needs_chapter_field(processed_md, meta, rules):
                processed_md = "# 标题1\n\n" + processed_md
                chapter_starts = [{"chap": _detect_chapter_number(raw_md, input_path) or 1, "sec": 1, "sub": 1}]
            if chapter_starts:
                meta["chapter_starts"] = chapter_starts
                meta["first_chapter_start"] = chapter_starts[0]["chap"]
            hook_ctx["meta"] = meta
            if plugin_runner:
                processed_md = plugin_runner.run_text_hook(
                    "after_md_preprocess", processed_md, rules, hook_ctx
                )

        for wf in workspace_folders or []:
            if wf and Path(wf).is_dir() and wf not in resource_dirs:
                resource_dirs.append(wf)

        processed_md_path = tmp_dir / "input_processed.md"
        processed_md_path.write_text(processed_md, encoding="utf-8")

        emit_progress(32, "正在按预设参数生成 Word 母版与样式...")
        ref_docx_path = tmp_dir / "reference.docx"
        title_fallback = output_path.stem if is_merged else input_path.stem
        build_reference_docx(rules, ref_docx_path, meta, title_fallback)

        emit_progress(52, "正在调用 Pandoc 生成 Word 文档...")
        math_cfg = rules.get("math") or {}
        any_math = bool(math_cfg.get("inline_enabled", True)) or bool(
            math_cfg.get("block_enabled", False)
        )

        from_exts = [
            "markdown",
            "+pipe_tables",
            "+grid_tables",
            "+tex_math_dollars" if any_math else "-tex_math_dollars",
            "-tex_math_single_backslash",
            "-raw_tex",
            "-subscript",
            "-superscript",
            # User-authored fences are stripped before Pandoc; keep fenced
            # blocks enabled for the internal raw-openxml page-break marker.
            "+fenced_code_blocks",
            "+backtick_code_blocks",
            "-fenced_code_attributes",
            "+raw_attribute",
            "-strikeout",
            "-task_lists",
            "+yaml_metadata_block",
            "+hard_line_breaks",
            "+footnotes",
        ]

        output_path.parent.mkdir(parents=True, exist_ok=True)

        cmd = [
            pandoc_bin,
            str(processed_md_path),
            "-f", "".join(from_exts),
            "-t", "docx",
            "-o", str(output_path),
            f"--reference-doc={ref_docx_path}",
            f"--resource-path={os.pathsep.join(resource_dirs)}",
        ]

        if plugin_runner:
            cmd = plugin_runner.run_pandoc_args_hook(cmd, rules, hook_ctx)

        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if proc.returncode != 0:
            raise RuntimeError(f"Pandoc 转换失败: {proc.stderr.strip()}")

        emit_progress(78, "正在执行排版后处理（双字体 / 表格 / 图片 / 页码）...")
        postprocess_docx(
            output_path,
            rules,
            meta,
            title_fallback,
        )

        if plugin_runner:
            emit_progress(92, "正在执行插件 Word 后处理钩子...")
            plugin_runner.run_after_docx_build(output_path, rules, hook_ctx)

        emit_progress(100, "转换完成")
        return {
            "output_path": str(output_path),
            "engine": "pandoc + python-docx",
            "size_bytes": output_path.stat().st_size if output_path.exists() else 0,
        }


def cmd_convert(payload: Dict[str, Any]) -> Dict[str, Any]:
    direction = payload.get("direction", "")
    input_path = Path(payload["input_path"])
    output_path = Path(payload["output_path"])
    pandoc_bin = find_pandoc(payload.get("pandoc_path", ""))

    override_md = payload.get("override_markdown")
    merge_inputs = payload.get("merge_inputs") or None
    if direction != "md_to_docx" and not input_path.exists():
        raise FileNotFoundError(f"输入文件不存在: {input_path}")
    if direction == "md_to_docx" and not merge_inputs and override_md is None and not input_path.exists():
        raise FileNotFoundError(f"输入文件不存在: {input_path}")

    plugin_runner = PluginHookRunner(payload.get("enabled_plugins"))

    if direction == "md_to_docx":
        if not pandoc_bin:
            raise RuntimeError("未检测到 Pandoc，请在“环境与设置”中配置 Pandoc 路径")
        rules = deep_merge(default_md_to_word_rules(), payload.get("rules"))
        result = convert_md_to_docx(
            input_path=input_path,
            output_path=output_path,
            rules=rules,
            pandoc_bin=pandoc_bin,
            override_markdown=override_md,
            plugin_runner=plugin_runner,
            workspace_folders=payload.get("workspace_folders") or [],
            svg_png_map=payload.get("svg_png_map") or {},
            merge_inputs=merge_inputs,
            page_break_between_files=bool(payload.get("page_break_between_files", False)),
        )
        return {"ok": True, **result}

    raise ValueError(f"当前仅支持 Markdown → Word 转换，不支持方向: {direction}")


def main() -> None:
    try:
        raw = sys.stdin.read().lstrip("\ufeff")
        if not raw.strip():
            raise ValueError("Empty stdin payload")
        payload = json.loads(raw)
        action = payload.get("action", "health")

        if action == "health":
            res = cmd_health(payload)
            emit({"type": "result", "data": res})
        elif action == "convert":
            res = cmd_convert(payload)
            emit({"type": "result", "data": res})
        else:
            raise ValueError(f"Unknown action: {action}")
    except Exception as exc:
        emit({
            "type": "error",
            "message": str(exc),
            "traceback": traceback.format_exc(),
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
