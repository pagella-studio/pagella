from __future__ import annotations

import base64
import hashlib
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import unquote
import yaml
from recognition import CAP, GROUP_CAP, STANDALONE_IMAGE, Recognition, file_section, section_marker


HEADING_LINE_RE = re.compile(r"^(#{1,6})[ \t]+(.+)$")
# Strip existing numeric section prefixes such as "1.1.1 ", "2.2.2.1 ", "1. ", "2、"
HEADING_NUM_PREFIX_RE = re.compile(r"^(?:\d+(?:\.\d+)+\.?|\d+[.、])[\s、]*")
INLINE_CODE_SPLIT_RE = re.compile(r"(`+[^`]*?`+)")
# Match block $$...$$ or inline $...$ spans
RAW_MATH_SPLIT_RE = re.compile(r"(\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)")
MATH_MD_ESCAPE_RE = re.compile(r"([\\_*^~$])")
EQ_TAG_RE = re.compile(r"\\tag\*?\{([^{}]+)\}")
EQ_LABEL_RE = re.compile(r"\\label\{[^{}]+\}")
MD_LINK_OR_IMG_RE = re.compile(r"(!?\[[^\]]*\]\([^)]+\))")
BOLD_ITALIC_STAR_RE = re.compile(r"\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*")
BOLD_STAR_RE = re.compile(r"\*\*(?=\S)(.+?)(?<=\S)\*\*")
BOLD_UNDER_RE = re.compile(r"(?<![A-Za-z0-9_])__(?=\S)(.+?)(?<=\S)__(?![A-Za-z0-9_])")
LEGACY_FENCE_LINE_RE = re.compile(r"^[ \t]{0,3}(?:`{3,}|~{3,})[^\r\n]*$", re.MULTILINE)

# Markdown structural line prefixes whose trailing space MUST be preserved for Pandoc syntax
MD_PREFIX_RE = re.compile(r"^([ \t]*(?:#{1,6}|>+|\d+[.)]|[-*+])[ \t]+)(.*)$")

# CJK char + CJK punctuation classes for stripping Markdown/Pangu spaces on Word export
_CJK = r"\u4e00-\u9fff\u3400-\u4dbf"
_CJK_PUNCT = r"\u3000-\u303f\uff00-\uffef"
_CJK_ALL = _CJK + _CJK_PUNCT
_ASCII_NEIGHBOR = r"A-Za-z0-9(\[{<"
_ASCII_RIGHT_NEIGHBOR = r"A-Za-z0-9)\]}>%°℃"

_SPACE_CJK_CJK = re.compile(f"([{_CJK_ALL}])[ \\t\\u00a0]+([{_CJK_ALL}])")
_SPACE_CJK_ASCII = re.compile(f"([{_CJK_ALL}])[ \\t\\u00a0]+([{_ASCII_NEIGHBOR}])")
_SPACE_ASCII_CJK = re.compile(f"([{_ASCII_RIGHT_NEIGHBOR}])[ \\t\\u00a0]+([{_CJK_ALL}])")
_MATH_PH_RE = re.compile(r"\x00MATH(\d+)\x00")
_CODE_PH_RE = re.compile(r"\x00CODE(\d+)\x00")
_TABLE_SEP_LINE_RE = re.compile(r"^\s*\|?[\s:-]+\|[\s|:-]*$")
_UNESCAPED_PIPE_RE = re.compile(r"(?<!\\)\|")
_TABLE_RUN_SPACES_RE = re.compile(r"[ \t\u00a0]+")
_EN_WORD_END_RE = re.compile(r"(?:[A-Za-z]|[A-Za-z][.,;:])$")
_EN_WORD_START_RE = re.compile(r"^[A-Za-z]")
HIGHLIGHT_START_PREFIX = "PGHLSTART"
HIGHLIGHT_END_MARKER = "PGHLEND"
_DEFAULT_HIGHLIGHT_HEX = "FEF08A"
_MARK_HTML_RE = re.compile(
    r"""<mark(?:\s+style=(["'])(?:[^"']*?;)?\s*background(?:-color)?\s*:\s*([^;"']+)[^"']*\1)?\s*>([\s\S]*?)</mark>""",
    re.IGNORECASE,
)
_EQ_HIGHLIGHT_RE = re.compile(r"(?<![=\\])==(?=\S)([^=\n]*?\S|\S)==(?!=)")


def _normalize_highlight_hex(raw: Optional[str]) -> str:
    s = (raw or "").strip()
    m = re.fullmatch(r"#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})", s)
    if m:
        body = m.group(1)
        if len(body) == 3:
            body = "".join(ch * 2 for ch in body)
        return body.upper()
    rgb = re.fullmatch(
        r"rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)",
        s,
        re.IGNORECASE,
    )
    if rgb:
        vals = [max(0, min(255, int(rgb.group(i)))) for i in (1, 2, 3)]
        return "".join(f"{v:02X}" for v in vals)
    return _DEFAULT_HIGHLIGHT_HEX


def _encode_highlight_markers(text: str) -> str:
    """Convert `==text==` and `<mark style="background-color:#HEX">text</mark>` into Pandoc-safe markers."""
    if "==" not in text and "<mark" not in text.lower():
        return text

    def _repl_mark(m: re.Match) -> str:
        inner = m.group(3)
        if not inner:
            return m.group(0)
        hex_val = _normalize_highlight_hex(m.group(2))
        return f"{HIGHLIGHT_START_PREFIX}{hex_val}END{inner}{HIGHLIGHT_END_MARKER}"

    out = _MARK_HTML_RE.sub(_repl_mark, text)
    out = _EQ_HIGHLIGHT_RE.sub(
        lambda m: f"{HIGHLIGHT_START_PREFIX}{_DEFAULT_HIGHLIGHT_HEX}END{m.group(1)}{HIGHLIGHT_END_MARKER}",
        out,
    )
    return out


BLANK_LINE_MARKER = "MDTBLANKLINE"
_COLWIDTHS_COMMENT_RE = re.compile(r"^\s*<!--\s*colwidths\s*:\s*([0-9.,%\s]+?)\s*-->\s*$", re.IGNORECASE)
_FIGURE_COLS_COMMENT_RE = re.compile(r"^\s*<!--\s*figure-cols\s*:\s*([1-6])\s*-->\s*$", re.IGNORECASE)
TABLE_SPANS_COMMENT_RE = re.compile(r"^\s*<!-- table-spans: ((?:[0-9]{1,4},){3}[0-9]{1,4}(?:;(?:[0-9]{1,4},){3}[0-9]{1,4})*) -->\s*$")
TABLE_SPANS_MARKER_RE = re.compile(r"PGTSPANSTART((?:[0-9]{1,4}X){3}[0-9]{1,4}(?:Z(?:[0-9]{1,4}X){3}[0-9]{1,4})*)PGTSPANEND ?")
TABLE_CELL_BREAK = "PGTCELLBREAKEND"
FIGURE_GROUP_START_PREFIX = "PGFIGGROUPSTART"
FIGURE_GROUP_END_MARKER = "PGFIGGROUPEND"


def _parse_figure_cols_comment(line: str) -> Optional[int]:
    m = _FIGURE_COLS_COMMENT_RE.fullmatch(line.strip("\r"))
    if not m:
        return None
    val = int(m.group(1))
    return val if 1 <= val <= 6 else None


def _figure_cols_above(lines: List[str], start_idx: int) -> Optional[int]:
    if start_idx <= 0:
        return None
    cols = _parse_figure_cols_comment(lines[start_idx - 1])
    if cols is not None:
        return cols
    if start_idx > 1 and not lines[start_idx - 1].strip():
        return _parse_figure_cols_comment(lines[start_idx - 2])
    return None


def _extract_figure_group_cols(
    body: str, rules: Optional[Dict[str, Any]] = None
) -> List[Optional[int]]:
    """
    Scan Markdown body in document order (before HTML comments are stripped)
    and return the optional `<!-- figure-cols: N -->` column count for each
    subfigure group recognized by `Recognition`.
    """
    syntax = Recognition((rules or {}).get("recognition"), body)
    if not syntax.enabled:
        return []
    lines = re.sub(r"\r+\n", "\n", body).replace("\r", "\n").split("\n")
    result: List[Optional[int]] = []
    in_display_math = False
    group: Optional[Tuple[str, int]] = None  # (normalized_group_number, first_panel_line_idx)

    def _flush_group() -> None:
        nonlocal group
        if group is not None:
            result.append(_figure_cols_above(lines, group[1]))
            group = None

    for idx, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("$$"):
            _flush_group()
            if stripped == "$$" or not stripped.endswith("$$") or len(stripped) < 4:
                in_display_math = not in_display_math
            continue
        if in_display_math:
            if stripped.endswith("$$"):
                in_display_math = False
            continue
        if not stripped:
            continue
        if _parse_figure_cols_comment(line) is not None:
            _flush_group()
            continue
        indented = line.startswith(("    ", "\t"))
        image = STANDALONE_IMAGE.fullmatch(stripped) if not indented else None
        panel = syntax._match_caption(image[1], syntax.figure_captions) if image else None
        panel_number = re.sub(r"[—–]", "-", panel[2]) if panel and panel[3] else None
        if group and panel_number != group[0]:
            _flush_group()
            marker = re.fullmatch(r"!\[(.+)\]", stripped) if not indented and not image else None
            title = syntax._match_caption(marker[1], syntax.figure_captions) if marker else None
            if title and not title[3]:
                continue
        if panel_number:
            if group is None:
                group = (panel_number, idx)
        else:
            _flush_group()
    _flush_group()
    return result


def _prepare_explicit_figure_groups(
    body: str, rules: Optional[Dict[str, Any]] = None
) -> str:
    """
    Wrap consecutive non-panel standalone image lines preceded by `<!-- figure-cols: N -->` (N >= 2)
    with temporary markers so docx_builder places them in an N-column borderless grid.
    """
    if "figure-cols" not in body.lower():
        return body
    syntax = Recognition((rules or {}).get("recognition"), body)
    lines = re.sub(r"\r+\n", "\n", body).replace("\r", "\n").split("\n")
    n = len(lines)
    out: List[str] = []
    i = 0
    in_display_math = False
    while i < n:
        line = lines[i]
        stripped = line.strip()
        if stripped.startswith("$$"):
            if stripped == "$$" or not stripped.endswith("$$") or len(stripped) < 4:
                in_display_math = not in_display_math
            out.append(line)
            i += 1
            continue
        if in_display_math:
            if stripped.endswith("$$"):
                in_display_math = False
            out.append(line)
            i += 1
            continue
        cols = _parse_figure_cols_comment(line)
        if cols is not None and cols >= 2:
            j = i + 1
            if j < n and not lines[j].strip():
                j += 1
            run_images: List[int] = []
            k = j
            while k < n:
                s = lines[k].strip()
                if not s:
                    break
                if _parse_figure_cols_comment(lines[k]) is not None:
                    break
                if lines[k].startswith(("    ", "\t")):
                    break
                img_m = STANDALONE_IMAGE.fullmatch(s)
                if not img_m:
                    break
                panel = syntax._match_caption(img_m[1], syntax.figure_captions) if syntax.enabled else None
                if panel and panel[3]:
                    # Standard (a)/(b) panel group is already handled via _extract_figure_group_cols.
                    run_images = []
                    break
                run_images.append(k)
                k += 1
            if len(run_images) >= 2:
                last_img = run_images[-1]
                out.append(line)
                out.append("")
                out.append(f"{FIGURE_GROUP_START_PREFIX}{cols}END")
                out.append("")
                out.extend(lines[i + 1 : last_img + 1])
                out.append("")
                out.append(FIGURE_GROUP_END_MARKER)
                out.append("")
                i = last_img + 1
                continue
        out.append(line)
        i += 1
    return "\n".join(out)


def _parse_colwidths_comment(line: str) -> Optional[List[float]]:
    m = _COLWIDTHS_COMMENT_RE.fullmatch(line.strip("\r"))
    if not m:
        return None
    raw = m.group(1)
    parts = raw.split(",") if "," in raw else raw.strip().split()
    vals: List[float] = []
    for part in parts:
        cleaned = part.strip().rstrip("%").strip()
        if not cleaned:
            continue
        try:
            v = float(cleaned)
        except ValueError:
            return None
        if v <= 0:
            return None
        vals.append(v)
    if len(vals) < 2:
        return None
    total = sum(vals)
    if total <= 0:
        return None
    return [v * 100.0 / total for v in vals]


def _extract_table_colwidths(body: str) -> List[Optional[List[float]]]:
    """
    Scan Markdown body in document order (before HTML comments are stripped)
    and return a list of normalized percentage widths (or None) for each pipe
    table found.
    """
    lines = re.sub(r"\r+\n", "\n", body).replace("\r", "\n").split("\n")
    result: List[Optional[List[float]]] = []
    n = len(lines)
    i = 0
    in_display_math = False
    while i < n:
        stripped = lines[i].strip()
        if stripped.startswith("$$"):
            if stripped == "$$" or not stripped.endswith("$$") or len(stripped) < 4:
                in_display_math = not in_display_math
            i += 1
            continue
        if in_display_math:
            if stripped.endswith("$$"):
                in_display_math = False
            i += 1
            continue
        if _TABLE_SEP_LINE_RE.fullmatch(lines[i]) and i > 0 and "|" in lines[i - 1] and lines[i - 1].strip():
            hdr_idx = i - 1
            widths: Optional[List[float]] = None
            if hdr_idx > 0:
                widths = _parse_colwidths_comment(lines[hdr_idx - 1])
                if widths is None and hdr_idx > 1 and (
                    not lines[hdr_idx - 1].strip() or TABLE_SPANS_COMMENT_RE.fullmatch(lines[hdr_idx - 1])
                ):
                    widths = _parse_colwidths_comment(lines[hdr_idx - 2])
            result.append(widths)
            # Advance past table body rows
            j = i + 1
            while j < n and lines[j].strip() and "|" in lines[j]:
                j += 1
            i = j
            continue
        i += 1
    return result


def _preserve_extra_blank_lines(text: str) -> str:
    """
    Preserve intentional extra blank lines (2nd+ consecutive blank lines between
    blocks and 2nd+ trailing blank lines at EOF) as explicit placeholder
    paragraphs so Pandoc does not collapse them. Runs before HTML comments are
    stripped so removed comments never become blank paragraphs.
    """
    normalized = re.sub(r"\r+\n", "\n", text).replace("\r", "\n")
    lines = normalized.split("\n")
    if not lines:
        return text

    last_non_blank = -1
    for idx in range(len(lines) - 1, -1, -1):
        if lines[idx].strip() != "":
            last_non_blank = idx
            break
    if last_non_blank < 0:
        return text

    out: List[str] = []
    in_comment = False
    in_display_math = False

    for idx, line in enumerate(lines):
        stripped = line.strip()

        if in_comment:
            out.append(line)
            if "-->" in line:
                in_comment = False
            continue

        if not in_display_math and "<!--" in line:
            out.append(line)
            if "-->" not in line[line.index("<!--") + 4 :]:
                in_comment = True
            continue

        if stripped.startswith("$$"):
            out.append(line)
            if stripped == "$$" or not stripped.endswith("$$") or len(stripped) < 4:
                in_display_math = not in_display_math
            continue

        if in_display_math:
            out.append(line)
            if stripped.endswith("$$"):
                in_display_math = False
            continue

        if stripped == "":
            if idx < last_non_blank:
                # 1st blank line after a non-blank line is the standard Markdown separator.
                # 2nd+ consecutive blank lines are intentional blank paragraphs.
                if idx > 0 and lines[idx - 1].strip() == "":
                    if out and out[-1] != "":
                        out.append("")
                    out.append(BLANK_LINE_MARKER)
                    out.append("")
                else:
                    if not out or out[-1] != "":
                        out.append("")
            else:
                # At EOF: lines[last_non_blank + 1] is the standard trailing newline
                # (when file ends with "\n"); any further empty lines are intentional
                # trailing blank paragraphs.
                if idx >= last_non_blank + 2:
                    if out and out[-1] != "":
                        out.append("")
                    out.append(BLANK_LINE_MARKER)
                    out.append("")
                else:
                    if not out or out[-1] != "":
                        out.append("")
        else:
            out.append(line)

    return "\n".join(out)


def extract_frontmatter(md_text: str) -> Tuple[Dict[str, Any], str]:
    """Strip leading YAML frontmatter if present and return (meta, body)."""
    if not md_text.startswith("---"):
        return {}, md_text
    match = re.match(r"^---\r?\n(.*?)\r?\n---(?:\r?\n|$)", md_text, re.DOTALL)
    if not match:
        return {}, md_text
    raw_yaml = match.group(1)
    body = md_text[match.end():]
    try:
        meta = yaml.safe_load(raw_yaml)
        if not isinstance(meta, dict):
            meta = {}
    except Exception:
        meta = {}
    return meta, body


def strip_heading_number_prefix(title: str) -> str:
    """Remove leading numeric heading prefixes (e.g. '1.1.1 ', '2.2.2.1 ', '1. ') while preserving pure-number titles."""
    cleaned = HEADING_NUM_PREFIX_RE.sub("", title.strip()).strip()
    return cleaned if cleaned else title.strip()


def _strip_table_cell_spaces_strict(cell: str) -> str:
    """
    Strict Markdown space cleanup for table cells:
    - Trims outer whitespace.
    - Removes all internal spaces (CJK-adjacent, math-adjacent, punctuation/operator,
      and number-to-unit such as '62 mm' -> '62mm'), preserving ONLY:
      1. Single space between pure English words (e.g. 'Darcy friction', 'a, b').
      2. Protective space between two adjacent math placeholders so '$a$ $b$' does not
         fuse into '$a$$b$' before Pandoc (docx_builder removes the space run afterward).
    """
    parts = MD_LINK_OR_IMG_RE.split(cell.strip())
    for idx in range(0, len(parts), 2):
        seg = parts[idx]
        if not seg:
            continue

        def _repl(m: re.Match) -> str:
            left = seg[: m.start()]
            right = seg[m.end() :]
            if not left or not right:
                return ""
            # Keep Pandoc tex_math_dollars delimiter safety:
            # - two adjacent math spans must not fuse into '$$'
            # - a closing '$' followed by a digit (e.g. '$x$4000') disables Pandoc math parsing
            # Post-Pandoc docx_builder removes the space run around <m:oMath> in table cells.
            if re.search(r"\x00MATH\d+\x00$", left) and (
                re.match(r"^\x00MATH\d+\x00", right) or re.match(r"^[0-9]", right)
            ):
                return " "
            if re.search(r"[0-9]$", left) and re.match(r"^\x00MATH\d+\x00", right):
                return " "
            # Emphasis delimiters depend on surrounding whitespace. Clean these
            # boundaries after Pandoc creates separate formatted Word runs.
            if left.endswith(("**", "__")) or right.startswith(("**", "__")):
                return " "
            if _EN_WORD_END_RE.search(left) and _EN_WORD_START_RE.match(right):
                return " "
            return ""

        parts[idx] = _TABLE_RUN_SPACES_RE.sub(_repl, seg)
    return "".join(parts).strip()


def _detect_table_line_indices(lines: List[str]) -> set:
    """Identify indices of all Markdown table header/body lines (with or without outer pipes)."""
    table_rows: set = set()
    n = len(lines)
    for i, line in enumerate(lines):
        if _TABLE_SEP_LINE_RE.fullmatch(line):
            # Header row immediately above separator
            if i > 0 and "|" in lines[i - 1] and lines[i - 1].strip():
                table_rows.add(i - 1)
            # Body rows immediately below separator
            j = i + 1
            while j < n and lines[j].strip() and "|" in lines[j]:
                if not _TABLE_SEP_LINE_RE.fullmatch(lines[j]):
                    table_rows.add(j)
                j += 1
        elif line.lstrip().startswith("|") and line.rstrip().endswith("|") and line.count("|") >= 2:
            table_rows.add(i)
    return table_rows


def _prepare_table_markup(body: str) -> str:
    """Carry table structure and hard cell breaks through Pandoc's pipe parser."""
    lines = body.splitlines(keepends=True)
    rows = _detect_table_line_indices([line.rstrip("\r\n") for line in lines])
    for i in rows:
        line = lines[i]
        if i and i + 1 < len(lines) and _TABLE_SEP_LINE_RE.fullmatch(lines[i + 1].rstrip("\r\n")):
            info = TABLE_SPANS_COMMENT_RE.fullmatch(lines[i - 1])
            if not info and i > 1 and _COLWIDTHS_COMMENT_RE.fullmatch(lines[i - 1]):
                info = TABLE_SPANS_COMMENT_RE.fullmatch(lines[i - 2])
            if info:
                data = info[1].replace(",", "X").replace(";", "Z")
                line = re.sub(r"^([ \t]*\|?[ \t]*)", rf"\g<1>PGTSPANSTART{data}PGTSPANEND ", line, count=1)
        if "<br" in line:
            parts = INLINE_CODE_SPLIT_RE.split(line)
            parts[::2] = [re.sub(r"(?<!\\)<br\s*/?>", TABLE_CELL_BREAK, part, flags=re.I)
                          for part in parts[::2]]
            line = "".join(parts)
        lines[i] = line
    return "".join(lines)


def _strip_cjk_spaces_in_prose_segment(
    seg: str, inline_ph_indices: Optional[set] = None, syntax=None
) -> str:
    """
    Remove Markdown/Pangu spaces:
    - Table rows: strict cell-level cleanup (preserving only pure English word spaces).
    - Body prose: remove spaces adjacent to Chinese characters/punctuation and inline math next to CJK,
      while preserving Markdown structural prefixes (# , - , 1. , > ), standalone caption separator,
      and spaces between ASCII/English words.
    """
    lines = seg.split("\n")
    table_row_indices = _detect_table_line_indices(lines)
    out_lines: List[str] = []

    for idx, line in enumerate(lines):
        # Preserve Markdown table separator rows untouched
        if _TABLE_SEP_LINE_RE.fullmatch(line):
            out_lines.append(line)
            continue

        # Handle table rows cell-by-cell with strict cleanup
        if idx in table_row_indices:
            stripped_l = line.lstrip()
            stripped_r = line.rstrip()
            if stripped_l.startswith("|") and stripped_r.endswith("|"):
                cells = _UNESCAPED_PIPE_RE.split(line)
                cleaned_cells = [cells[0]]
                for cell in cells[1:-1]:
                    c = _strip_table_cell_spaces_strict(cell)
                    cleaned_cells.append(f" {c} ")
                cleaned_cells.append(cells[-1])
                out_lines.append("|".join(cleaned_cells))
            else:
                cells = _UNESCAPED_PIPE_RE.split(line)
                cleaned_cells = [_strip_table_cell_spaces_strict(cell) for cell in cells]
                out_lines.append(" | ".join(cleaned_cells))
            continue

        # Preserve single space separating caption number and caption title (e.g. "表2-1 参数汇总")
        stripped = line.strip()
        cm = (syntax or Recognition()).caption(stripped)
        if cm:
            label, num, tail = cm.group(1), cm.group(3), cm.group(4) or ""
            tail_clean = _strip_cjk_spaces_inline(tail.strip())
            if inline_ph_indices:
                tail_clean = _strip_cjk_math_spaces(tail_clean, inline_ph_indices)
            sep = " " if tail_clean and not tail_clean.startswith((":", "：", "、", ".")) else ""
            marker = GROUP_CAP if stripped.startswith(GROUP_CAP) else CAP
            out_lines.append(f"{marker}{label}{num}{sep}{tail_clean}")
            continue

        pm = MD_PREFIX_RE.match(line)
        if pm:
            prefix, rest = pm.group(1), pm.group(2)
            cleaned_rest = _strip_cjk_spaces_inline(rest)
            if inline_ph_indices:
                cleaned_rest = _strip_cjk_math_spaces(cleaned_rest, inline_ph_indices)
            out_lines.append(prefix + cleaned_rest)
        else:
            cleaned_line = _strip_cjk_spaces_inline(line)
            if inline_ph_indices:
                cleaned_line = _strip_cjk_math_spaces(cleaned_line, inline_ph_indices)
            out_lines.append(cleaned_line)
    return "\n".join(out_lines)


def _strip_cjk_math_spaces(text: str, inline_ph_indices: set) -> str:
    text = re.sub(
        f"([{_CJK_ALL}])[ \\t\\u00a0]+(\\x00MATH(\\d+)\\x00)",
        lambda m: f"{m.group(1)}{m.group(2)}" if int(m.group(3)) in inline_ph_indices else m.group(0),
        text,
    )
    text = re.sub(
        f"(\\x00MATH(\\d+)\\x00)[ \\t\\u00a0]+([{_CJK_ALL}])",
        lambda m: f"{m.group(1)}{m.group(3)}" if int(m.group(2)) in inline_ph_indices else m.group(0),
        text,
    )
    return text


def _strip_cjk_spaces_inline(text: str) -> str:
    """Strip spaces between CJK-CJK, CJK-ASCII, and ASCII-CJK within a single line segment (preserving link/image URLs)."""
    parts = MD_LINK_OR_IMG_RE.split(text)
    for idx in range(0, len(parts), 2):
        s = parts[idx]
        # Run twice so chained patterns like "如 表 2-1 所示" collapse completely
        for _ in range(2):
            s = _SPACE_CJK_CJK.sub(r"\1\2", s)
            s = _SPACE_CJK_ASCII.sub(r"\1\2", s)
            s = _SPACE_ASCII_CJK.sub(r"\1\2", s)
        parts[idx] = s
    return "".join(parts)


def _transform_inline_non_code(
    text: str,
    escape_inline_math: bool = True,
    escape_block_math: bool = True,
    eq_tags_out: Optional[List[Optional[str]]] = None,
    strip_cjk_spaces: bool = True,
    syntax=None,
    show_image_caption: bool = True,
    strip_bold: bool = False,
) -> str:
    """
    Outside inline code spans:
    - Protect inline `code` and $...$ / $$...$$ with placeholders first so table rows
      and **bold** markers spanning inline code/math are processed intact.
    - Selectively escape $...$ (inline math) or $$...$$ (block math) when disabled.
    - When block math is enabled, extract \\tag{...} into eq_tags_out (since Pandoc drops \\tag{}).
    - Strip Markdown/Pangu spaces (strict mode inside table cells, CJK-adjacent in body prose).
    """
    code_tokens: List[str] = []

    def _stash_code(m: re.Match) -> str:
        idx = len(code_tokens)
        code_tokens.append(m.group(0))
        return f"\x00CODE{idx}\x00"

    stashed = INLINE_CODE_SPLIT_RE.sub(_stash_code, text)

    math_tokens: List[Tuple[str, bool]] = []  # (processed_math, is_block)

    def _stash_math(m: re.Match) -> str:
        mseg = m.group(0)
        is_block = mseg.startswith("$$") and mseg.endswith("$$") and len(mseg) >= 4
        if is_block:
            if escape_block_math:
                proc = MATH_MD_ESCAPE_RE.sub(r"\\\1", mseg)
            else:
                tag_match = EQ_TAG_RE.search(mseg)
                raw_tag = tag_match.group(1).strip() if tag_match else ""
                tag_val = raw_tag.strip("()（）").strip() or None
                if eq_tags_out is not None:
                    eq_tags_out.append(tag_val)
                cleaned_eq = EQ_LABEL_RE.sub("", mseg)
                if tag_match:
                    cleaned_eq = EQ_TAG_RE.sub("", cleaned_eq)
                # A tag on its own line leaves a blank paragraph inside $$,
                # which makes Pandoc emit plain text and shifts subsequent tags.
                proc = "$$" + cleaned_eq[2:-2].strip() + "$$"
        else:
            if escape_inline_math:
                proc = MATH_MD_ESCAPE_RE.sub(r"\\\1", mseg)
            else:
                inner = mseg[1:-1].strip()
                proc = f"${inner}$" if inner else mseg
        idx = len(math_tokens)
        math_tokens.append((proc, is_block))
        return f"\x00MATH{idx}\x00"

    # 1. Stash math spans so **bold** and table rows stay intact across inline math
    stashed = RAW_MATH_SPLIT_RE.sub(_stash_math, stashed)

    if syntax:
        stashed = "\n".join(syntax.expand_lines(stashed.split("\n"), show_image_caption))

    if strip_bold:
        stashed = BOLD_ITALIC_STAR_RE.sub(r"*\1*", stashed)
        stashed = BOLD_STAR_RE.sub(r"\1", stashed)
        stashed = BOLD_UNDER_RE.sub(r"\1", stashed)
    else:
        stashed = _encode_highlight_markers(stashed)

    # 3. Clean Markdown spaces (strict in tables, CJK-adjacent in body prose)
    if strip_cjk_spaces:
        inline_ph_indices = {idx for idx, (_, is_blk) in enumerate(math_tokens) if not is_blk}
        stashed = _strip_cjk_spaces_in_prose_segment(stashed, inline_ph_indices, syntax)

    # 4. Restore processed math & inline code spans
    stashed = _MATH_PH_RE.sub(lambda m: math_tokens[int(m.group(1))][0], stashed)
    stashed = _CODE_PH_RE.sub(lambda m: code_tokens[int(m.group(1))], stashed)
    return stashed


def _strip_bold_markers(text: str) -> str:
    """Remove Markdown **bold** and __bold__ markers outside inline code and math spans."""
    return _transform_inline_non_code(
        text, escape_inline_math=False, escape_block_math=False, strip_cjk_spaces=False, strip_bold=True
    )


def _consume_until_newline(text: str, pos: int) -> int:
    nl = text.find("\n", pos)
    return len(text) if nl < 0 else nl + 1


def strip_html_comments_preserve_layout(text: str, preserve_colwidths: bool = False) -> str:
    """Remove HTML comments outside fenced code, inline code and math.

    Line endings inside removed comments are kept so downstream line-based
    processing and source-to-preview line mapping stay stable.
    """
    if not text or "<!--" not in text:
        return text

    out: List[str] = []
    n = len(text)
    i = 0
    line_start = True
    fence_char = ""
    fence_len = 0

    while i < n:
        if line_start and not fence_char:
            j = i
            indent = 0
            while j < n and text[j] == " " and indent < 3:
                j += 1
                indent += 1
            if j < n and text[j] in ("`", "~"):
                ch = text[j]
                k = j
                while k < n and text[k] == ch:
                    k += 1
                if k - j >= 3:
                    end = _consume_until_newline(text, k)
                    out.append(text[i:end])
                    i = end
                    line_start = True
                    fence_char = ch
                    fence_len = k - j
                    continue
        elif line_start and fence_char:
            j = i
            indent = 0
            while j < n and text[j] == " " and indent < 3:
                j += 1
                indent += 1
            if j < n and text[j] == fence_char:
                k = j
                while k < n and text[k] == fence_char:
                    k += 1
                if k - j >= fence_len:
                    m = k
                    while m < n and text[m] in (" ", "\t", "\r"):
                        m += 1
                    if m == n or text[m] == "\n":
                        end = n if m == n else m + 1
                        out.append(text[i:end])
                        i = end
                        line_start = True
                        fence_char = ""
                        fence_len = 0
                        continue

        if fence_char:
            ch = text[i]
            out.append(ch)
            i += 1
            line_start = ch == "\n"
            continue

        if text.startswith("<!--", i):
            close = text.find("-->", i + 4)
            end = n if close < 0 else close + 3
            segment = text[i:end]
            if preserve_colwidths and (_COLWIDTHS_COMMENT_RE.fullmatch(segment.strip("\r"))
                                       or _FIGURE_COLS_COMMENT_RE.fullmatch(segment.strip("\r"))
                                       or TABLE_SPANS_COMMENT_RE.fullmatch(segment)):
                out.append(segment)
                i = end
                line_start = i > 0 and text[i - 1] == "\n"
                continue
            for ch in segment:
                if ch in ("\r", "\n"):
                    out.append(ch)
            i = end
            line_start = i > 0 and text[i - 1] == "\n"
            continue

        if text[i] == "`":
            k = i
            while k < n and text[k] == "`":
                k += 1
            run = text[i:k]
            close = text.find(run, k)
            if close >= 0:
                end = close + len(run)
                out.append(text[i:end])
                i = end
                line_start = text[i - 1] == "\n"
                continue
            out.append(run)
            i = k
            line_start = False
            continue

        if text[i] == "$":
            if text.startswith("$$", i):
                close = text.find("$$", i + 2)
                if close >= 0:
                    end = close + 2
                    out.append(text[i:end])
                    i = end
                    line_start = text[i - 1] == "\n"
                    continue
            elif i + 1 < n and not text[i + 1].isspace():
                k = i + 1
                while k < n and text[k] != "\n":
                    if text[k] == "$" and text[k - 1] != "\\" and not text[k - 1].isspace():
                        out.append(text[i : k + 1])
                        i = k + 1
                        line_start = False
                        break
                    k += 1
                else:
                    pass
                if k < n and i == k + 1:
                    continue

        ch = text[i]
        out.append(ch)
        i += 1
        line_start = ch == "\n"

    return "".join(out)


_IMAGE_EXTS = (".svg", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".avif", ".tif", ".tiff")
_SKIP_SEARCH_DIRS = {".git", ".venv", "venv", "node_modules", "target", "__pycache__", "dist"}
_OBSIDIAN_IMG_RE = re.compile(r"!\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]")
_MD_IMG_ATTR_RE = re.compile(r"!\[((?:\\.|[^\]\\])*)\]\(((?:[^()\r\n]|\([^()\r\n]*\))+)\)(\{[^{}]*\})?")


def _norm_path_key(p: str) -> str:
    s = p.strip().replace("\\", "/")
    if s.startswith("//?/"):
        s = s[4:]
    return s.lower()


def _is_within_dir(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except Exception:
        return False


def _ordered_image_search_roots(
    source_dir: Path, workspace_folders: Optional[List[str]]
) -> List[Path]:
    """Return image search roots ordered nearest-first without escaping workspace roots."""
    roots: List[Path] = []
    seen: set = set()

    def _add(p: Path) -> None:
        if not p.is_dir():
            return
        try:
            rp = p.resolve()
        except Exception:
            rp = p
        k = _norm_path_key(str(rp))
        if k not in seen:
            seen.add(k)
            roots.append(rp)

    ws_paths: List[Path] = []
    for wf in workspace_folders or []:
        wp = Path(wf)
        if wp.is_dir():
            try:
                ws_paths.append(wp.resolve())
            except Exception:
                ws_paths.append(wp)

    # 1. Same directory as the Markdown file comes first
    _add(source_dir)

    # 2. Chapter/parent directory comes second ONLY if inside a workspace root (or no workspace configured)
    if source_dir.parent and source_dir.parent != source_dir and source_dir.parent.is_dir():
        parent_ok = (not ws_paths) or any(_is_within_dir(source_dir.parent, wp) for wp in ws_paths)
        if parent_ok:
            _add(source_dir.parent)

    # 3. Configured workspace folders
    for wp in ws_paths:
        _add(wp)

    return roots


def _build_workspace_image_index(
    source_dir: Path, workspace_folders: Optional[List[str]]
) -> Tuple[Dict[str, List[Tuple[int, Path]]], Dict[str, List[Tuple[int, Path]]]]:
    """Build (by_filename_lower, by_stem_lower) ordered candidate lists across chapter & workspace roots."""
    by_name: Dict[str, List[Tuple[int, Path]]] = {}
    by_stem: Dict[str, List[Tuple[int, Path]]] = {}
    seen_files: set = set()
    roots = _ordered_image_search_roots(source_dir, workspace_folders)

    for rank, root in enumerate(roots):
        for cur, dirs, files in os.walk(root):
            dirs[:] = sorted(
                d for d in dirs if not d.startswith(".") and d.lower() not in _SKIP_SEARCH_DIRS
            )
            cur_p = Path(cur)
            for fname in sorted(files):
                low = fname.lower()
                ext = Path(low).suffix
                if ext not in _IMAGE_EXTS:
                    continue
                full = (cur_p / fname).resolve()
                fkey = _norm_path_key(str(full))
                if fkey in seen_files:
                    continue
                seen_files.add(fkey)
                by_name.setdefault(low, []).append((rank, full))
                stem_low = Path(low).stem
                by_stem.setdefault(stem_low, []).append((rank, full))
    return by_name, by_stem


def _extract_clean_path_segments(raw_path: str) -> List[str]:
    segs: List[str] = []
    for part in raw_path.replace("\\", "/").split("/"):
        p = part.strip()
        if not p or p == "." or p == "..":
            continue
        segs.append(p.lower())
    return segs


def _pick_best_image_candidate(
    candidates: List[Tuple[int, Path]],
    hint_segs: List[str],
    match_ext_priority: bool = False,
) -> Optional[Path]:
    if not candidates:
        return None

    ext_rank_map = {ext: idx for idx, ext in enumerate(_IMAGE_EXTS)}

    def _score(item: Tuple[int, Path]) -> Tuple[int, int, int, str]:
        root_rank, cand_path = item
        norm_segs = _norm_path_key(str(cand_path)).split("/")
        # Count matching trailing path segments (excluding filename already matched)
        matched_parent_segs = 0
        if len(hint_segs) > 1 and len(norm_segs) > 1:
            hint_parents = hint_segs[:-1]
            cand_parents = norm_segs[:-1]
            for hp, cp in zip(reversed(hint_parents), reversed(cand_parents)):
                if hp == cp:
                    matched_parent_segs += 1
                else:
                    break
        ext_pri = ext_rank_map.get(cand_path.suffix.lower(), 99) if match_ext_priority else 0
        # Prefer: more matching parent directory segments -> nearer search root -> image ext priority -> deterministic path
        return (-matched_parent_segs, root_rank, ext_pri, _norm_path_key(str(cand_path)))

    return min(candidates, key=_score)[1]


def _resolve_image_path(
    raw_path: str,
    source_dir: Path,
    workspace_folders: Optional[List[str]],
    img_by_name: Dict[str, List[Tuple[int, Path]]],
    img_by_stem: Dict[str, List[Tuple[int, Path]]],
) -> Optional[Path]:
    cleaned = unquote(raw_path.strip().strip("\"'").strip("<>"))
    if not cleaned or cleaned.startswith(("http://", "https://", "data:")):
        return None

    def _try_path(cand: Path) -> Optional[Path]:
        if cand.is_file():
            return cand.resolve()
        if not cand.suffix:
            for ext in _IMAGE_EXTS:
                c2 = cand.with_suffix(ext)
                if c2.is_file():
                    return c2.resolve()
        return None

    p = Path(cleaned)
    if p.is_absolute():
        hit = _try_path(p)
        if hit:
            return hit

    for base in _ordered_image_search_roots(source_dir, workspace_folders):
        hit = _try_path(base / p)
        if hit:
            return hit

    hint_segs = _extract_clean_path_segments(cleaned)
    fname_low = p.name.lower()
    if fname_low in img_by_name:
        return _pick_best_image_candidate(img_by_name[fname_low], hint_segs, match_ext_priority=False)
    if not p.suffix:
        stem_low = p.stem.lower()
        if stem_low in img_by_stem:
            return _pick_best_image_candidate(img_by_stem[stem_low], hint_segs, match_ext_priority=True)
    return None


def preprocess_markdown(
    md_text: str,
    source_path: Path,
    rules: Dict[str, Any],
    temp_dir: Optional[Path] = None,
    workspace_folders: Optional[List[str]] = None,
    svg_png_map: Optional[Dict[str, str]] = None,
    *,
    blank_lines_prepared: bool = False,
) -> Tuple[str, Dict[str, Any]]:
    """
    Preprocess standard Markdown before passing to Pandoc for Word export:
    - Strip YAML frontmatter (extracting title if present)
    - Strip existing numeric heading prefixes (e.g. '1.1.1 ', '2.2.1 ')
    - Extract display equation \\tag{...} numbers into meta["eq_tags"] for native Word numbering & cross-refs
    - Strip redundant CJK-adjacent Markdown spaces (strict mode in tables)
    - Resolve local & workspace images (Markdown + Obsidian wikilinks), substitute SVG PNG fallbacks,
      and respect/override {width=...}
    """
    source_dir = source_path.parent
    meta, body = extract_frontmatter(md_text)
    # Fenced code blocks are intentionally unsupported for research-paper
    # authoring. Drop fence markers (keeping the inner text and line count) so
    # legacy snippets are processed as ordinary prose.
    body = LEGACY_FENCE_LINE_RE.sub("", body)
    table_colwidths = _extract_table_colwidths(body)
    figure_group_cols = _extract_figure_group_cols(body, rules)
    body = _prepare_explicit_figure_groups(body, rules)
    # Heading normalization already marked authored blank lines before removing
    # comments. Its remaining empty lines only separate Markdown blocks.
    if not blank_lines_prepared:
        body = _preserve_extra_blank_lines(body)
    body = strip_html_comments_preserve_layout(_prepare_table_markup(body))

    if "title" not in meta or not meta["title"]:
        h1_match = re.search(r"^#\s+(.+)$", body, re.MULTILINE)
        h1_title = strip_heading_number_prefix(h1_match.group(1)) if h1_match else ""
        meta["title"] = (
            h1_title
            if h1_title and h1_title not in ("标题1", "标题2")
            else source_path.stem
        )

    math_cfg = rules.get("math") or {}
    img_cfg = rules.get("image") or {}
    inline_math_enabled = bool(math_cfg.get("inline_enabled", True))
    block_math_enabled = bool(math_cfg.get("block_enabled", True))
    respect_md_width = bool(img_cfg.get("respect_md_width", True))
    syntax = Recognition(rules.get("recognition"), body)
    show_img_caption = bool(img_cfg.get("show_caption", True))
    strip_export_spaces = bool(rules.get("strip_export_spaces", True))
    heading_auto_number = bool(rules.get("heading_auto_number", False))
    eq_tags: List[Optional[str]] = []

    img_by_name, img_by_stem = _build_workspace_image_index(source_dir, workspace_folders)
    norm_svg_map: Dict[str, str] = {}
    for k, v in (svg_png_map or {}).items():
        if k and v:
            norm_svg_map[_norm_path_key(k)] = v
    svg_written_cache: Dict[str, Path] = {}
    svg_originals_by_hash: Dict[str, str] = {}

    def _materialize_image(resolved: Path) -> Path:
        if resolved.suffix.lower() != ".svg" or not temp_dir:
            return resolved
        key = _norm_path_key(str(resolved))
        if key in svg_written_cache:
            return svg_written_cache[key]
        b64 = norm_svg_map.get(key)
        if not b64:
            # Fallback for casing/junction differences: match longest common trailing path segments first,
            # and only accept a bare basename match when it is unambiguous.
            key_segs = key.split("/")
            bname = resolved.name.lower()
            basename_matches = [
                (mk, mv)
                for mk, mv in norm_svg_map.items()
                if mk.endswith("/" + bname) or mk == bname
            ]
            if len(basename_matches) == 1:
                b64 = basename_matches[0][1]
            elif len(basename_matches) > 1:
                best_depth = 0
                best_val: Optional[str] = None
                tied = False
                for mk, mv in basename_matches:
                    mk_segs = mk.split("/")
                    depth = 0
                    for a, b in zip(reversed(key_segs), reversed(mk_segs)):
                        if a == b:
                            depth += 1
                        else:
                            break
                    if depth > best_depth:
                        best_depth = depth
                        best_val = mv
                        tied = False
                    elif depth == best_depth:
                        tied = True
                if best_depth >= 2 and not tied and best_val:
                    b64 = best_val
        if b64:
            raw_b64 = b64.split(",", 1)[1] if "," in b64 else b64
            try:
                png_bytes = base64.b64decode(raw_b64)
                png_hash = hashlib.sha256(png_bytes).hexdigest()
                path_hash = hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]
                out_png = temp_dir / f"svg_render_{path_hash}_{png_hash[:12]}.png"
                if not out_png.exists():
                    out_png.write_bytes(png_bytes)
                svg_written_cache[key] = out_png
                svg_originals_by_hash[png_hash] = str(resolved)
                return out_png
            except Exception:
                pass
        return resolved

    def _convert_obsidian_img(m: re.Match) -> str:
        target = m.group(1).strip()
        opt = (m.group(2) or "").strip()
        attr = ""
        if opt:
            if re.fullmatch(r"\d+(?:\.\d+)?%", opt):
                attr = f"{{width={opt}}}"
            elif re.fullmatch(r"\d+", opt):
                attr = f"{{width={opt}px}}"
        return f"![]({target}){attr}"

    def _transform_prose(chunk: str) -> str:
        # 0. Normalize Obsidian ![[image.png|...]] embeds to standard Markdown image syntax
        chunk = _OBSIDIAN_IMG_RE.sub(_convert_obsidian_img, chunk)

        # 1. Strip heading numeric prefixes only when heading auto-numbering is enabled
        heading_cleaned_lines: List[str] = []
        for line in chunk.splitlines():
            hm = HEADING_LINE_RE.match(line)
            if hm:
                hashes = hm.group(1)
                raw_h = _strip_bold_markers(hm.group(2))
                title = strip_heading_number_prefix(raw_h) if heading_auto_number else raw_h.strip()
                explicit = re.match(r"^(\d+(?:\.\d+)+)(?=\s|[、.]\s)", raw_h)
                marker = section_marker(explicit[1]) if explicit else ""
                heading_cleaned_lines.append(f"{hashes} {marker}{title}")
            else:
                heading_cleaned_lines.append(line)
        chunk = "\n".join(heading_cleaned_lines)

        # 2. Process math and clean CJK-adjacent Markdown spaces
        chunk = _transform_inline_non_code(
            chunk,
            escape_inline_math=not inline_math_enabled,
            escape_block_math=not block_math_enabled,
            eq_tags_out=eq_tags,
            strip_cjk_spaces=strip_export_spaces,
            syntax=syntax,
            show_image_caption=show_img_caption,
        )

        # 3. Resolve image paths, substitute SVG PNG fallbacks and handle {width=...}
        lines = chunk.splitlines()
        out_lines: List[str] = []
        n_lines = len(lines)
        for idx, line in enumerate(lines):
            if "![" not in line:
                out_lines.append(line)
                continue

            def _fix_md_img(m: re.Match) -> str:
                alt = m.group(1)
                raw_path = m.group(2).strip().strip("<>")
                attr = m.group(3) or ""
                if not respect_md_width:
                    attr = ""
                final_alt = alt if show_img_caption else ""

                if raw_path.startswith(("http://", "https://", "data:")):
                    return f"![{final_alt}]({raw_path}){attr}"

                resolved = _resolve_image_path(
                    raw_path, source_dir, workspace_folders, img_by_name, img_by_stem
                )
                if resolved is not None:
                    actual = _materialize_image(resolved)
                    return f"![{final_alt}]({actual.as_posix()}){attr}"
                return f"![{final_alt}]({raw_path}){attr}"

            replaced_line = _MD_IMG_ATTR_RE.sub(_fix_md_img, line)
            # Ensure standalone image lines are separated by blank lines so Pandoc puts the image
            # and any immediately following caption ("图 2-1 ...") in distinct paragraphs.
            is_standalone_img = STANDALONE_IMAGE.fullmatch(replaced_line.strip())
            if is_standalone_img:
                if out_lines and out_lines[-1].strip() != "":
                    out_lines.append("")
                out_lines.append(replaced_line.strip())
                if idx + 1 < n_lines and lines[idx + 1].strip() != "":
                    out_lines.append("")
            else:
                out_lines.append(replaced_line)

        return "\n".join(out_lines)

    body = _transform_prose(body)
    section = file_section(source_path)
    if not heading_auto_number and section and section_marker(section[1]) not in body:
        body = section_marker(section[1]) + "\n\n" + body
    meta["eq_tags"] = eq_tags
    meta["svg_originals"] = svg_originals_by_hash
    meta["table_colwidths"] = table_colwidths
    meta["figure_group_cols"] = figure_group_cols
    return body, meta
