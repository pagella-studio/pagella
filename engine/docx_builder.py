from __future__ import annotations

import datetime
import hashlib
import re
from copy import deepcopy
from itertools import zip_longest
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from xml.sax.saxutils import escape as xml_escape

from recognition import CAP, GROUP_CAP, REF, SECTION, Recognition, figure_panels, unpack_reference
from md_preprocess import (
    FIGURE_GROUP_END_MARKER,
    FIGURE_GROUP_START_PREFIX,
    HIGHLIGHT_END_MARKER,
    HIGHLIGHT_START_PREFIX,
    TABLE_CELL_BREAK,
    TABLE_SPANS_MARKER_RE,
)
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ALIGN_VERTICAL
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.opc.packuri import PackURI
from docx.opc.part import Part
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Inches, Pt, RGBColor, Twips


PAGE_DIMENSIONS_CM = {
    "A4": (21.0, 29.7),
    "Letter": (21.59, 27.94),
    "B5": (17.6, 25.0),
}


M_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math"
TABLE_CONTENT_STYLE = "表格内容"
TABLE_CAPTION_STYLE = "表格题注"
IMAGE_STYLE = "图片"
FIGURE_CAPTION_STYLE = "图片题注"

MASTER_PARAGRAPH_STYLE_NAMES = (
    "Normal",
    "Heading 1",
    "Heading 2",
    "Heading 3",
    "Heading 4",
    TABLE_CONTENT_STYLE,
    TABLE_CAPTION_STYLE,
    IMAGE_STYLE,
    FIGURE_CAPTION_STYLE,
)

MASTER_CUSTOM_STYLE_IDS = {
    TABLE_CONTENT_STYLE: "MdtTableContent",
    TABLE_CAPTION_STYLE: "MdtTableCaption",
    IMAGE_STYLE: "MdtImage",
    FIGURE_CAPTION_STYLE: "MdtFigureCaption",
}


def _mqn(tag: str) -> str:
    return f"{{{M_NS}}}{tag}"


def _is_transparent(color: Optional[str]) -> bool:
    return (color or "").strip().lower() in ("transparent", "none", "透明")


def _hex_clean(color: str, fallback: str = "1F2937") -> str:
    if not color or _is_transparent(color):
        return fallback
    c = color.strip().lstrip("#")
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    if re.fullmatch(r"[0-9A-Fa-f]{6}", c):
        return c.upper()
    return fallback


def _rgb_or_none(color: Optional[str], fallback: str = "1F2937") -> Optional[RGBColor]:
    if _is_transparent(color):
        return None
    h = _hex_clean(color or "", fallback)
    return RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _rgb(color: str, fallback: str = "1F2937") -> RGBColor:
    h = _hex_clean(color, fallback)
    return RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _set_rfonts(rPr, cn_font: str, en_font: str) -> None:
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    for theme_attr in ("w:asciiTheme", "w:hAnsiTheme", "w:eastAsiaTheme", "w:cstheme"):
        if qn(theme_attr) in rFonts.attrib:
            del rFonts.attrib[qn(theme_attr)]
    rFonts.set(qn("w:ascii"), en_font)
    rFonts.set(qn("w:hAnsi"), en_font)
    rFonts.set(qn("w:eastAsia"), cn_font)
    rFonts.set(qn("w:cs"), en_font)


def _set_style_fonts(style, cn_font: str, en_font: str) -> None:
    rPr = style.element.get_or_add_rPr()
    _set_rfonts(rPr, cn_font, en_font)


def _set_p_shading(p, fill_hex: str) -> None:
    pPr = p._p.get_or_add_pPr()
    for existing in pPr.findall(qn("w:shd")):
        pPr.remove(existing)
    if _is_transparent(fill_hex):
        return
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="{_hex_clean(fill_hex)}"/>')
    pPr.append(shd)


def _set_p_borders(
    p,
    top: Optional[Tuple[str, int, str]] = None,
    bottom: Optional[Tuple[str, int, str]] = None,
    left: Optional[Tuple[str, int, str]] = None,
    right: Optional[Tuple[str, int, str]] = None,
    space: int = 6,
) -> None:
    """Set paragraph borders. Each side is (val, sz_eighths, hex_color)."""
    pPr = p._p.get_or_add_pPr()
    for existing in pPr.findall(qn("w:pBdr")):
        pPr.remove(existing)
    pBdr = OxmlElement("w:pBdr")
    for side_name, spec in [("top", top), ("left", left), ("bottom", bottom), ("right", right)]:
        if spec:
            val, sz, color = spec
            el = OxmlElement(f"w:{side_name}")
            if _is_transparent(color) or val == "none":
                el.set(qn("w:val"), "none")
                el.set(qn("w:sz"), "0")
                el.set(qn("w:space"), "0")
                el.set(qn("w:color"), "auto")
            else:
                el.set(qn("w:val"), val)
                el.set(qn("w:sz"), str(sz))
                el.set(qn("w:space"), str(space))
                el.set(qn("w:color"), _hex_clean(color))
            pBdr.append(el)
    if len(pBdr) > 0:
        pPr.append(pBdr)


def _set_first_line_indent_chars_el(el, chars: float) -> None:
    pPr = el.find(qn("w:pPr"))
    if pPr is None:
        pPr = OxmlElement("w:pPr")
        el.insert(0, pPr)
    ind = pPr.find(qn("w:ind"))
    if ind is None:
        ind = OxmlElement("w:ind")
        pPr.append(ind)
    if chars and chars > 0:
        ind.set(qn("w:firstLineChars"), str(int(round(chars * 100))))
        if qn("w:firstLine") in ind.attrib:
            del ind.attrib[qn("w:firstLine")]
    else:
        # Explicitly write 0 so Word overrides inherited Normal/Body style first-line indent
        ind.set(qn("w:firstLineChars"), "0")
        ind.set(qn("w:firstLine"), "0")
        for attr in ("w:hanging", "w:hangingChars"):
            if qn(attr) in ind.attrib:
                del ind.attrib[qn(attr)]


def _set_first_line_indent_chars(p, chars: float) -> None:
    _set_first_line_indent_chars_el(p._p, chars)


def _add_field(paragraph, field_name: str, font_size_pt: float = 9.0, color_hex: str = "6B7280", cn_font: str = "微软雅黑", en_font: str = "Calibri") -> None:
    run = paragraph.add_run()
    run.font.size = Pt(font_size_pt)
    run.font.color.rgb = _rgb(color_hex)
    _set_rfonts(run._r.get_or_add_rPr(), cn_font, en_font)

    fldChar1 = OxmlElement("w:fldChar")
    fldChar1.set(qn("w:fldCharType"), "begin")
    instrText = OxmlElement("w:instrText")
    instrText.set(qn("xml:space"), "preserve")
    instrText.text = f" {field_name} "
    fldChar2 = OxmlElement("w:fldChar")
    fldChar2.set(qn("w:fldCharType"), "separate")
    fldChar3 = OxmlElement("w:fldChar")
    fldChar3.set(qn("w:fldCharType"), "end")

    run._r.append(fldChar1)
    run._r.append(instrText)
    run._r.append(fldChar2)
    run._r.append(fldChar3)


def _set_zero_indent(el) -> None:
    """Explicitly zero left/right/firstLine indents on a paragraph or style element."""
    pPr = el.find(qn("w:pPr"))
    if pPr is None:
        pPr = OxmlElement("w:pPr")
        el.insert(0, pPr)
    ind = pPr.find(qn("w:ind"))
    if ind is None:
        ind = OxmlElement("w:ind")
        pPr.append(ind)
    for attr in ("w:hanging", "w:hangingChars"):
        if qn(attr) in ind.attrib:
            del ind.attrib[qn(attr)]
    ind.set(qn("w:left"), "0")
    ind.set(qn("w:leftChars"), "0")
    ind.set(qn("w:right"), "0")
    ind.set(qn("w:rightChars"), "0")
    ind.set(qn("w:firstLine"), "0")
    ind.set(qn("w:firstLineChars"), "0")


def _clear_paragraph_direct_formatting(
    p,
    keep_numpr: bool = False,
    keep_borders_shading: bool = False,
) -> None:
    """Remove redundant direct paragraph overrides so the paragraph strictly inherits its Word style."""
    pPr = p._p.find(qn("w:pPr"))
    if pPr is None:
        return
    drop_tags = {
        qn("w:spacing"),
        qn("w:ind"),
        qn("w:jc"),
        qn("w:keepNext"),
        qn("w:keepLines"),
        qn("w:pageBreakBefore"),
        qn("w:snapToGrid"),
        qn("w:outlineLvl"),
        qn("w:rPr"),
    }
    if not keep_numpr:
        drop_tags.add(qn("w:numPr"))
    if not keep_borders_shading:
        drop_tags.add(qn("w:pBdr"))
        drop_tags.add(qn("w:shd"))
    for child in list(pPr):
        if child.tag in drop_tags:
            pPr.remove(child)


def _clear_run_direct_formatting(
    r,
    keep_color: bool = False,
    keep_italic: bool = False,
    keep_bold: bool = False,
) -> None:
    """Remove redundant direct character formatting so the run strictly inherits its paragraph style."""
    rPr = r._r.find(qn("w:rPr"))
    if rPr is None:
        return
    # Preserve inline hyperlink character style if present
    r_style_el = rPr.find(qn("w:rStyle"))
    keep_rstyle = (
        r_style_el is not None
        and (r_style_el.get(qn("w:val")) or "").lower() == "hyperlink"
    )
    drop_tags = {
        qn("w:rFonts"),
        qn("w:sz"),
        qn("w:szCs"),
        qn("w:b"),
        qn("w:bCs"),
        qn("w:lang"),
    }
    if keep_bold:
        drop_tags.difference_update({qn("w:b"), qn("w:bCs")})
    if not keep_rstyle:
        drop_tags.add(qn("w:rStyle"))
    if not keep_color:
        drop_tags.add(qn("w:color"))
    if not keep_italic:
        drop_tags.add(qn("w:i"))
        drop_tags.add(qn("w:iCs"))
    for child in list(rPr):
        if child.tag in drop_tags:
            rPr.remove(child)
    if len(rPr) == 0:
        r._r.remove(rPr)


def _build_plain_run_el(txt: str):
    """Build a clean <w:r> with no direct <w:rPr> so it inherits its containing paragraph style."""
    r = OxmlElement("w:r")
    if txt:
        t = OxmlElement("w:t")
        if txt.startswith(" ") or txt.endswith(" "):
            t.set(qn("xml:space"), "preserve")
        t.text = txt
        r.append(t)
    return r


def _build_plain_complex_field_els(instr: str, cached_text: str) -> List[Any]:
    """Build a style-inheriting 5-run OOXML complex field with zero direct <w:rPr> overrides."""
    r_begin = OxmlElement("w:r")
    fc_begin = OxmlElement("w:fldChar")
    fc_begin.set(qn("w:fldCharType"), "begin")
    r_begin.append(fc_begin)

    r_instr = OxmlElement("w:r")
    it = OxmlElement("w:instrText")
    it.set(qn("xml:space"), "preserve")
    it.text = f" {instr.strip()} "
    r_instr.append(it)

    r_sep = OxmlElement("w:r")
    fc_sep = OxmlElement("w:fldChar")
    fc_sep.set(qn("w:fldCharType"), "separate")
    r_sep.append(fc_sep)

    r_disp = _build_plain_run_el(cached_text)

    r_end = OxmlElement("w:r")
    fc_end = OxmlElement("w:fldChar")
    fc_end.set(qn("w:fldCharType"), "end")
    r_end.append(fc_end)

    return [r_begin, r_instr, r_sep, r_disp, r_end]


def _append_plain_complex_field(paragraph, instr: str, cached_text: str) -> None:
    for el in _build_plain_complex_field_els(instr, cached_text):
        paragraph._p.append(el)


def _build_styled_run_el(
    txt: str,
    font_size_pt: float,
    color_rgb: Optional[RGBColor],
    cn_font: str,
    en_font: str,
    bold: bool = False,
):
    r = OxmlElement("w:r")
    rPr = OxmlElement("w:rPr")
    _set_rfonts(rPr, cn_font, en_font)
    b_el = OxmlElement("w:b")
    b_el.set(qn("w:val"), "1" if bold else "0")
    rPr.append(b_el)
    if color_rgb is not None:
        c_el = OxmlElement("w:color")
        c_el.set(qn("w:val"), str(color_rgb))
        rPr.append(c_el)
    sz_val = str(int(round(font_size_pt * 2)))
    sz_el = OxmlElement("w:sz")
    sz_el.set(qn("w:val"), sz_val)
    rPr.append(sz_el)
    sz_cs = OxmlElement("w:szCs")
    sz_cs.set(qn("w:val"), sz_val)
    rPr.append(sz_cs)
    r.append(rPr)
    if txt:
        t = OxmlElement("w:t")
        if txt.startswith(" ") or txt.endswith(" "):
            t.set(qn("xml:space"), "preserve")
        t.text = txt
        r.append(t)
    return r


def _build_complex_field_els(
    instr: str,
    cached_text: str,
    font_size_pt: float,
    color_rgb: Optional[RGBColor],
    cn_font: str,
    en_font: str,
    bold: bool = False,
) -> List[Any]:
    r_begin = _build_styled_run_el("", font_size_pt, color_rgb, cn_font, en_font, bold)
    fc_begin = OxmlElement("w:fldChar")
    fc_begin.set(qn("w:fldCharType"), "begin")
    r_begin.append(fc_begin)

    r_instr = _build_styled_run_el("", font_size_pt, color_rgb, cn_font, en_font, bold)
    it = OxmlElement("w:instrText")
    it.set(qn("xml:space"), "preserve")
    it.text = f" {instr.strip()} "
    r_instr.append(it)

    r_sep = _build_styled_run_el("", font_size_pt, color_rgb, cn_font, en_font, bold)
    fc_sep = OxmlElement("w:fldChar")
    fc_sep.set(qn("w:fldCharType"), "separate")
    r_sep.append(fc_sep)

    r_disp = _build_styled_run_el(cached_text, font_size_pt, color_rgb, cn_font, en_font, bold)

    r_end = _build_styled_run_el("", font_size_pt, color_rgb, cn_font, en_font, bold)
    fc_end = OxmlElement("w:fldChar")
    fc_end.set(qn("w:fldCharType"), "end")
    r_end.append(fc_end)

    return [r_begin, r_instr, r_sep, r_disp, r_end]


def _append_complex_field(
    paragraph,
    instr: str,
    cached_text: str,
    font_size_pt: float,
    color_rgb: Optional[RGBColor],
    cn_font: str,
    en_font: str,
    bold: bool = False,
) -> None:
    """Append a standard 5-run OOXML complex field (begin / instrText / separate / cached display / end)."""
    for el in _build_complex_field_els(
        instr, cached_text, font_size_pt, color_rgb, cn_font, en_font, bold
    ):
        paragraph._p.append(el)


def _enable_update_fields_on_open(doc: Document) -> None:
    """Set <w:updateFields w:val='true'/> in word/settings.xml so Word refreshes SEQ/REF fields automatically."""
    try:
        settings_el = doc.settings.element
        if settings_el.find(qn("w:updateFields")) is None:
            uf = OxmlElement("w:updateFields")
            uf.set(qn("w:val"), "true")
            settings_el.append(uf)
    except Exception:
        pass


def _next_bookmark_id(doc: Document) -> int:
    max_id = 999
    for bm in doc.element.body.findall(f".//{qn('w:bookmarkStart')}"):
        try:
            max_id = max(max_id, int(bm.get(qn("w:id"), "0")))
        except ValueError:
            pass
    return max_id + 1


_CJK_CHARS = r"\u4e00-\u9fff\u3400-\u4dbf"
_CJK_PUNCTS = r"\u3000-\u303f\uff00-\uffef"
_CJK_ALL_CHARS = _CJK_CHARS + _CJK_PUNCTS
_CJK_CHAR_RE = re.compile(f"[{_CJK_ALL_CHARS}]")
_SP_CJK_CJK = re.compile(f"([{_CJK_ALL_CHARS}])[ \\t\\u00a0]+([{_CJK_ALL_CHARS}])")
_SP_CJK_ASC = re.compile(f"([{_CJK_ALL_CHARS}])[ \\t\\u00a0]+([A-Za-z0-9(\\[{{<])")
_SP_ASC_CJK = re.compile(f"([A-Za-z0-9)\\]}}>%°℃])[ \\t\\u00a0]+([{_CJK_ALL_CHARS}])")
_SP_RUN_RE = re.compile(r"[ \t\u00a0]+")
_EN_END_RE = re.compile(r"(?:[A-Za-z]|[A-Za-z][.,;:])$")
_EN_START_RE = re.compile(r"^[A-Za-z]")


def _clean_cjk_spaces_str(s: str) -> str:
    for _ in range(2):
        s = _SP_CJK_CJK.sub(r"\1\2", s)
        s = _SP_CJK_ASC.sub(r"\1\2", s)
        s = _SP_ASC_CJK.sub(r"\1\2", s)
    return s


def _clean_table_cell_internal_spaces_str(s: str) -> str:
    """
    Clean internal spaces inside a table-cell text run strictly:
    remove all internal spaces except single space separating pure English words
    (preserving outer leading/trailing spaces of the run for Pass 2 neighbor checks).
    """
    if not s or not any(ch in s for ch in (" ", "\t", "\u00a0")):
        return s

    def _repl(m: re.Match) -> str:
        left = s[: m.start()]
        right = s[m.end() :]
        # Keep leading/trailing run-edge spaces for Pass 2 cross-run inspection
        if not left or not right:
            return m.group(0)
        if _EN_END_RE.search(left) and _EN_START_RE.match(right):
            return " "
        return ""

    return _SP_RUN_RE.sub(_repl, s)


def _is_plain_text_run(el) -> bool:
    if el.tag != qn("w:r"):
        return False
    if (
        el.find(qn("w:fldChar")) is not None
        or el.find(qn("w:instrText")) is not None
        or el.find(qn("w:drawing")) is not None
        or el.find(qn("w:tab")) is not None
        or el.find(qn("w:br")) is not None
    ):
        return False
    rPr = el.find(qn("w:rPr"))
    if rPr is not None:
        rStyle = rPr.find(qn("w:rStyle"))
        if rStyle is not None:
            sv = rStyle.get(qn("w:val"), "")
            if "Verbatim" in sv or "Code" in sv:
                return False
    return el.find(qn("w:t")) is not None


def _clean_cjk_spaces_in_paragraph(p, strict_table_cell: bool = False) -> None:
    """
    Remove redundant Markdown/Pangu spaces around CJK text & inline <m:oMath> in a paragraph.
    When strict_table_cell=True, strips all spaces (including CJK, math-adjacent, and number-to-unit)
    except single spaces separating pure English words.
    """
    p_el = p._p
    # Pass 1: clean internal spaces inside each plain text run
    for child in list(p_el):
        if not _is_plain_text_run(child):
            continue
        for t in child.findall(qn("w:t")):
            if t.text:
                cleaned = (
                    _clean_table_cell_internal_spaces_str(t.text)
                    if strict_table_cell
                    else _clean_cjk_spaces_str(t.text)
                )
                if cleaned != t.text:
                    t.text = cleaned
                    if cleaned.startswith(" ") or cleaned.endswith(" "):
                        t.set(qn("xml:space"), "preserve")

    # Pass 2: clean boundary spaces between sibling runs and <m:oMath>
    siblings = [c for c in list(p_el) if c.tag != qn("w:pPr")]

    def _neighbor_info(idx: int, step: int) -> Tuple[str, str]:
        k = idx + step
        while 0 <= k < len(siblings):
            el = siblings[k]
            if el.tag in (qn("w:bookmarkStart"), qn("w:bookmarkEnd")):
                k += step
                continue
            if el.tag == _mqn("oMath"):
                return ("math", "")
            if _is_plain_text_run(el):
                txt = "".join(t.text or "" for t in el.findall(qn("w:t")))
                if not txt:
                    k += step
                    continue
                stripped = txt.strip(" \t\u00a0")
                if not stripped:
                    k += step
                    continue
                if step < 0:
                    ch = stripped[-1]
                    if _CJK_CHAR_RE.match(ch):
                        return ("cjk", ch)
                    if _EN_END_RE.search(stripped):
                        return ("en", ch)
                    return ("other", ch)
                else:
                    ch = stripped[0]
                    if _CJK_CHAR_RE.match(ch):
                        return ("cjk", ch)
                    if _EN_START_RE.match(stripped):
                        return ("en", ch)
                    return ("other", ch)
            return ("other", "")
        return ("none", "")

    to_remove = []
    for idx, el in enumerate(siblings):
        if not _is_plain_text_run(el):
            continue
        t_nodes = el.findall(qn("w:t"))
        full_txt = "".join(t.text or "" for t in t_nodes)
        if not full_txt:
            continue

        prev_kind, _ = _neighbor_info(idx, -1)
        next_kind, _ = _neighbor_info(idx, 1)

        if full_txt.strip(" \t\u00a0") == "":
            if strict_table_cell:
                # Keep space run only between two English words
                if not (prev_kind == "en" and next_kind == "en"):
                    to_remove.append(el)
            else:
                # Standalone space run: drop if either side is CJK
                if prev_kind == "cjk" or next_kind == "cjk":
                    to_remove.append(el)
            continue

        first_t = t_nodes[0]
        if first_t.text and first_t.text[0] in (" ", "\t", "\u00a0"):
            first_non_sp = full_txt.lstrip(" \t\u00a0")[:1]
            if strict_table_cell:
                keep_lead = prev_kind == "en" and bool(first_non_sp) and bool(_EN_START_RE.match(first_non_sp))
                if not keep_lead:
                    first_t.text = first_t.text.lstrip(" \t\u00a0")
            elif prev_kind == "cjk" or (
                first_non_sp and _CJK_CHAR_RE.match(first_non_sp) and prev_kind in ("math", "other", "en")
            ):
                first_t.text = first_t.text.lstrip(" \t\u00a0")

        last_t = t_nodes[-1]
        if last_t.text and last_t.text[-1] in (" ", "\t", "\u00a0"):
            r_stripped = full_txt.rstrip(" \t\u00a0")
            last_non_sp = r_stripped[-1:]
            if strict_table_cell:
                keep_trail = next_kind == "en" and bool(r_stripped) and bool(_EN_END_RE.search(r_stripped))
                if not keep_trail:
                    last_t.text = last_t.text.rstrip(" \t\u00a0")
            elif next_kind == "cjk" or (
                last_non_sp and _CJK_CHAR_RE.match(last_non_sp) and next_kind in ("math", "other", "en")
            ):
                last_t.text = last_t.text.rstrip(" \t\u00a0")

    for el in to_remove:
        if el.getparent() is p_el:
            p_el.remove(el)


def _deterministic_bookmark_name(kind: str, norm_num: str, used_names: set) -> str:
    """
    Build a deterministic Word bookmark name from kind + normalized number (e.g. _Ref_tbl_2_2,
    _Ref_fig_2_1, _Ref_eq_2_4) so separate chapter exports never collide when merged in Word.
    """
    safe = re.sub(r"[^0-9A-Za-z]+", "_", norm_num).strip("_") or "0"
    base = f"_Ref_{kind}_{safe}"[:36]
    cand = base
    suffix = 2
    while cand in used_names:
        cand = f"{base}_{suffix}"[:40]
        suffix += 1
    used_names.add(cand)
    return cand


def _block_math_size(rules: Dict[str, Any], body_size: float) -> float:
    math = rules.get("math") or {}
    return body_size if math.get("block_follow_body_size", True) else float(math.get("block_size_pt", body_size))


def _math_width_em(node) -> float:
    """Estimate the width of editable OMML in ems, including nested math structures."""
    kind = node.tag.split("}")[-1]
    if kind == "r":
        text = node.findtext(_mqn("t")) or ""
        # Alignment markers and invisible function application have no ink or advance.
        widths = (
            1.0 if char in "+−=<>≤≥≈≠±×÷∓" else
            0.30 if char.isspace() or char in ".,:;|!il′" else
            0.40 if char in "()[]{}" else
            0.85 if char in "mMwW" else
            1.0 if ord(char) >= 0x2E80 else 0.57
            for char in text if char not in "\u200b\ufeff\u2061\u2062\u2063\u2064"
        )
        return sum(widths)

    children = [child for child in node if child.tag.startswith(f"{{{M_NS}}}") and not child.tag.endswith("Pr")]
    widths = [_math_width_em(child) for child in children]
    if kind == "f":
        fraction_type = node.find(f"./{_mqn('fPr')}/{_mqn('type')}")
        if fraction_type is not None and fraction_type.get(_mqn("val")) in ("lin", "skw"):
            return sum(widths) + 0.45
        return max(widths, default=0) + 0.20
    if kind in ("sSub", "sSup", "sSubSup"):
        return widths[0] + 0.72 * max(widths[1:], default=0) if widths else 0
    if kind == "sPre":
        return widths[-1] + 0.72 * max(widths[:-1], default=0) if widths else 0
    if kind == "d":
        return sum(widths) + 0.65 * (len(widths) + 1)
    if kind == "rad":
        return sum(widths) + 0.95
    if kind == "nary":
        return (widths[-1] + max(1.20, 0.72 * sum(widths[:-1]))) if widths else 1.20
    if kind in ("limLow", "limUpp", "groupChr"):
        return max(widths, default=0) + 0.20
    if kind == "eqArr":
        # An aligned row cannot automatically wrap. Account for the shared alignment column.
        left = right = 0.0
        for row, width in zip(children, widths):
            prefix = 0.0
            for term in row:
                if term.tag == _mqn("r") and term.findtext(_mqn("t")) == "&":
                    width -= _math_width_em(term)
                    break
                prefix += _math_width_em(term)
            else:
                prefix = 0.0
            left, right = max(left, prefix), max(right, width - prefix)
        return left + right
    if kind == "m":
        rows = [[_math_width_em(cell) for cell in row.findall(_mqn("e"))] for row in children]
        return sum(max(column) + 0.60 for column in zip_longest(*rows, fillvalue=0))
    return sum(widths)


def _fitted_math_size(omath, size_pt: float, available_twips: int) -> float:
    # Reserve a little room for glyph overhang and Word's math spacing.
    available_pt = available_twips / 20 / 1.04
    width = _math_width_em(omath)
    if width * size_pt <= available_pt:
        return size_pt

    # For very long expressions with top-level operators, keep the requested size
    # where possible and let Word wrap at an operator. A compound object such as
    # an aligned array, matrix or fraction must fit as a unit.
    segments = [0.0]
    for term in omath:
        if term.tag == _mqn("r") and term.findtext(_mqn("t")) in {"=", "+", "−", "±", "≤", "≥", "≈"} and segments[-1]:
            segments.append(0.0)
        if term.tag.startswith(f"{{{M_NS}}}"):
            segments[-1] += _math_width_em(term)
    fitted = available_pt / width
    if fitted < size_pt * 0.85 and len(segments) > 1:
        # Word's default continuation indent takes up half an inch.
        fitted = min(size_pt, max(1, available_pt - 36) / max(segments))
    return max(1.0, int(fitted * 2) / 2)


def _math_container_width(p_el, content_width_twips: int, equation_tables=()) -> int:
    cell = next(p_el.iterancestors(qn("w:tc")), None)
    if cell is not None:
        width = cell.find(f"./{qn('w:tcPr')}/{qn('w:tcW')}")
        if width is not None and width.get(qn("w:type")) == "dxa":
            twips = int(width.get(qn("w:w"), "0"))
            if twips > 0:
                table = next(cell.iterancestors(qn("w:tbl")), None)
                padding = 0 if table in equation_tables else 260
                return max(1, min(content_width_twips, twips - padding))
    return content_width_twips


def _rewrite_numbered_display_equations(
    doc: Document,
    meta: Dict[str, Any],
    rules: Dict[str, Any],
    content_width_twips: int,
    bm_id_counter: int,
    body_size: float,
    used_bookmarks: Optional[set] = None,
) -> Tuple[Dict[str, Tuple[str, str]], set, int]:
    """
    Wrap each display equation (<m:oMathPara>) that carried a LaTeX \\tag{...} in a full-width
    borderless Word table so:
    - <m:oMathPara> stays in genuine Word Display mode (full-size fractions/integrals).
    - The right column holds a right-aligned native Word numbered label '(2-2)' using
      STYLEREF 1 \\s + SEQ 公式 (or SEQ 公式) wrapped in bookmark _Ref_eq_N for cross-references.
    Returns (eq_registry, eq_table_ids, next_bm_id_counter).
    """
    eq_tags = meta.get("eq_tags") or []
    eq_registry: Dict[str, Tuple[str, str]] = {}
    eq_table_ids: set = set()
    if not eq_tags or not any(eq_tags):
        return eq_registry, eq_table_ids, bm_id_counter

    math_cfg = rules.get("math") or {}
    block_align = str(math_cfg.get("block_align") or "center").lower()
    if block_align not in ("left", "center", "right"):
        block_align = "center"
    block_pt = _block_math_size(rules, body_size)

    omath_paras = doc.element.body.findall(f".//{_mqn('oMathPara')}")
    eq_counter = 0

    for idx, omath_para in enumerate(omath_paras):
        if idx >= len(eq_tags):
            break
        raw_tag = eq_tags[idx]
        if not raw_tag:
            continue
        raw_num = str(raw_tag).strip().strip("()（）").strip()
        if not raw_num:
            continue

        p_el = omath_para.getparent()
        if p_el is None or p_el.tag != qn("w:p"):
            continue
        parent_container = p_el.getparent()
        if parent_container is None:
            continue

        eq_counter += 1
        norm_num = re.sub(r"[—–]", "-", raw_num)
        bm_name = _deterministic_bookmark_name(
            "eq", norm_num, used_bookmarks if used_bookmarks is not None else set()
        )
        bm_id = bm_id_counter
        bm_id_counter += 1

        # Use symmetric columns for equations that fit at the requested size.
        # Wider equations can use the left gutter too.
        area_w = _math_container_width(p_el, content_width_twips)
        num_w = min(max(1, area_w // 3), int((len(raw_num) + 2) * body_size * 11 + 120))
        centered_w = area_w - 2 * num_w
        if block_align == "center" and _math_width_em(omath_para) * block_pt * 20 * 1.04 <= centered_w:
            col_widths = [num_w, centered_w, num_w]
            math_col_idx = 1
            num_col_idx = 2
        else:
            col_widths = [max(1, area_w - num_w), num_w]
            math_col_idx = 0
            num_col_idx = 1

        tbl = OxmlElement("w:tbl")
        tblPr = parse_xml(
            f"""<w:tblPr {nsdecls("w")}>
                <w:tblW w:w="{area_w}" w:type="dxa"/>
                <w:jc w:val="center"/>
                <w:tblBorders>
                    <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                    <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                    <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                    <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                    <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                    <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                </w:tblBorders>
                <w:tblLayout w:type="fixed"/>
                <w:tblCellMar>
                    <w:top w:w="0" w:type="dxa"/>
                    <w:left w:w="0" w:type="dxa"/>
                    <w:bottom w:w="0" w:type="dxa"/>
                    <w:right w:w="0" w:type="dxa"/>
                </w:tblCellMar>
            </w:tblPr>"""
        )
        tbl.append(tblPr)

        tblGrid = OxmlElement("w:tblGrid")
        for cw in col_widths:
            gc = OxmlElement("w:gridCol")
            gc.set(qn("w:w"), str(cw))
            tblGrid.append(gc)
        tbl.append(tblGrid)

        tr = OxmlElement("w:tr")
        trPr = OxmlElement("w:trPr")
        trPr.append(OxmlElement("w:cantSplit"))
        tr.append(trPr)

        for ci, cw in enumerate(col_widths):
            tc = OxmlElement("w:tc")
            no_wrap_xml = "<w:noWrap/>" if ci == num_col_idx else ""
            tcPr = parse_xml(
                f"""<w:tcPr {nsdecls("w")}>
                    <w:tcW w:w="{cw}" w:type="dxa"/>
                    {no_wrap_xml}
                    <w:vAlign w:val="center"/>
                </w:tcPr>"""
            )
            tc.append(tcPr)

            cell_p = OxmlElement("w:p")
            cell_pPr = OxmlElement("w:pPr")
            sp = OxmlElement("w:spacing")
            sp.set(qn("w:before"), "80")
            sp.set(qn("w:after"), "80")
            cell_pPr.append(sp)
            # Explicitly zero all indents so equation & "(2-1)" never inherit Normal's 2-char first-line indent
            ind = OxmlElement("w:ind")
            ind.set(qn("w:left"), "0")
            ind.set(qn("w:right"), "0")
            ind.set(qn("w:firstLine"), "0")
            ind.set(qn("w:firstLineChars"), "0")
            cell_pPr.append(ind)
            jc = OxmlElement("w:jc")
            if ci == math_col_idx:
                jc.set(qn("w:val"), block_align)
            elif ci == num_col_idx:
                jc.set(qn("w:val"), "right")
            else:
                jc.set(qn("w:val"), "left")
            cell_pPr.append(jc)
            cell_p.append(cell_pPr)

            if ci == math_col_idx:
                # Move the original <m:oMathPara> into the math cell so Display mode is preserved
                p_el.remove(omath_para)
                cell_p.append(omath_para)
            elif ci == num_col_idx:
                # Build bookmark _Ref_eq_N wrapping "(STYLEREF 1 \s - SEQ 公式)" or "(SEQ 公式)"
                bm_start = OxmlElement("w:bookmarkStart")
                bm_start.set(qn("w:id"), str(bm_id))
                bm_start.set(qn("w:name"), bm_name)
                cell_p.append(bm_start)

                cell_p.append(_build_plain_run_el("("))
                num_parts = re.match(r"^(\d+)([^\d])(\d+)$", raw_num)
                if num_parts:
                    chap_str, sep, item_str = (
                        num_parts.group(1),
                        num_parts.group(2),
                        num_parts.group(3),
                    )
                    for el in _build_plain_complex_field_els("STYLEREF 1 \\s", chap_str):
                        cell_p.append(el)
                    cell_p.append(_build_plain_run_el(sep))
                    for el in _build_plain_complex_field_els(
                        "SEQ 公式 \\* ARABIC \\s 1", item_str
                    ):
                        cell_p.append(el)
                else:
                    for el in _build_plain_complex_field_els("SEQ 公式 \\* ARABIC", raw_num):
                        cell_p.append(el)

                cell_p.append(_build_plain_run_el(")"))
                bm_end = OxmlElement("w:bookmarkEnd")
                bm_end.set(qn("w:id"), str(bm_id))
                cell_p.append(bm_end)

            tc.append(cell_p)
            tr.append(tc)

        tbl.append(tr)

        # Replace the original <w:p> with the borderless equation table in place
        p_pos = list(parent_container).index(p_el)
        parent_container.insert(p_pos, tbl)
        parent_container.remove(p_el)
        if parent_container.tag == qn("w:tc") and parent_container[-1] is tbl:
            parent_container.append(OxmlElement("w:p"))

        norm_num = re.sub(r"[—–]", "-", raw_num)
        eq_registry[norm_num] = None if norm_num in eq_registry else (bm_name, f"({raw_num})")
        eq_table_ids.add(tbl)

    return eq_registry, eq_table_ids, bm_id_counter


def _rewrite_caption_with_seq_bookmark(
    doc: Document,
    p,
    match: re.Match,
    bookmark_id: int,
    bookmark_name: str,
    seq_name: str,
    cap_size: float,
    cap_color: RGBColor,
    cap_cn: str,
    cap_en: str,
    cap_align: WD_ALIGN_PARAGRAPH,
    cap_before: float,
    cap_after: float,
    is_table_caption: bool,
    strip_export_spaces: bool = True,
    cap_before_unit: str = "lines",
    cap_before_lines: float = 0.5,
    cap_after_unit: str = "lines",
    cap_after_lines: float = 0.5,
    existing_number_bookmark: Optional[str] = None,
    group_bookmark: Optional[Tuple[int, str]] = None,
) -> str:
    """
    Rebuild caption paragraph with native Word Caption style, Bookmark, STYLEREF 1 \\s (for chapter-numbered
    captions like '2-1' / '1-1'), and SEQ field codes so both numbers update dynamically in Word.
    """
    label = match.group(1)
    is_zh_label = bool(re.search(r"[\u4e00-\u9fff]", label))
    orig_space_between = match.group(2) or ""
    space_between = "" if (is_zh_label and strip_export_spaces) else (orig_space_between if orig_space_between else " ")
    raw_num = match.group(3)
    raw_panel = "" if is_table_caption else (match["panel"] or "")
    panel_label = figure_panels(raw_panel)[0] if raw_panel else ""
    panel = (" " + panel_label) if panel_label else ""
    tail_start = match.end("panel") if raw_panel else match.end(3)
    tail_text = match.string[tail_start:]
    if tail_text:
        clean_t = _clean_cjk_spaces_str(tail_text.strip()) if strip_export_spaces else tail_text.strip()
        sep_t = " " if clean_t and not clean_t.startswith((":", "：", "、", ".")) else ""
        tail_text = f"{sep_t}{clean_t}"

    # Bind strictly to our program master caption styles ("表格题注" / "图片题注")
    target_style = TABLE_CAPTION_STYLE if is_table_caption else FIGURE_CAPTION_STYLE
    if target_style in doc.styles:
        try:
            p.style = doc.styles[target_style]
        except Exception:
            pass

    # Preserve any OMML <m:oMath> children in caption tail (e.g. "表2-2 系数 $f$ 计算公式")
    prefix_len = tail_start
    tail_nodes: List[Any] = []
    has_math_in_caption = p._p.find(_mqn("oMath")) is not None
    if has_math_in_caption:
        consumed = 0
        first_tail_added = False
        for child in list(p._p):
            if child.tag == qn("w:pPr"):
                continue
            if child.tag == qn("w:r"):
                r_txt = "".join(t.text or "" for t in child.findall(qn("w:t")))
                if consumed + len(r_txt) <= prefix_len:
                    consumed += len(r_txt)
                    continue
                if consumed < prefix_len:
                    rem = r_txt[prefix_len - consumed:]
                    consumed = prefix_len
                else:
                    rem = r_txt
                rem_clean = _clean_cjk_spaces_str(rem) if strip_export_spaces else rem
                if not first_tail_added:
                    rem_stripped = rem_clean.lstrip(" \t\u00a0")
                    if rem_stripped:
                        sep_t = " " if not rem_stripped.startswith((":", "：", "、", ".")) else ""
                        tail_nodes.append(_build_plain_run_el(f"{sep_t}{rem_stripped}"))
                        first_tail_added = True
                else:
                    if rem_clean:
                        tail_nodes.append(_build_plain_run_el(rem_clean))
            elif child.tag == _mqn("oMath"):
                consumed = max(consumed, prefix_len)
                if not first_tail_added:
                    tail_nodes.append(_build_plain_run_el(" "))
                    first_tail_added = True
                tail_nodes.append(child)

    # Clear existing runs/children except pPr, and remove direct pPr overrides so the caption
    # strictly inherits alignment, spacing, line spacing, indent, and font from 表格题注 / 图片题注.
    for child in list(p._p):
        if child.tag != qn("w:pPr"):
            p._p.remove(child)
    _clear_paragraph_direct_formatting(p)

    def _add_plain(txt: str):
        if not txt:
            return
        p._p.append(_build_plain_run_el(txt))

    # Start bookmark wrapping ONLY the visible label ("表 2-1" / "图 2-1" / "(a)")
    bm_start = OxmlElement("w:bookmarkStart")
    bm_start.set(qn("w:id"), str(bookmark_id))
    bm_start.set(qn("w:name"), bookmark_name)
    p._p.append(bm_start)

    if panel_label:
        # Subfigure captions omit the "图 x-x" prefix and display only "(a) ..."
        _add_plain(panel_label)
        bm_end = OxmlElement("w:bookmarkEnd")
        bm_end.set(qn("w:id"), str(bookmark_id))
        p._p.append(bm_end)
        if has_math_in_caption:
            for tn in tail_nodes:
                p._p.append(tn)
        elif tail_text:
            _add_plain(tail_text)
        return panel_label

    if group_bookmark:
        group_start = OxmlElement("w:bookmarkStart")
        group_start.set(qn("w:id"), str(group_bookmark[0]))
        group_start.set(qn("w:name"), group_bookmark[1])
        p._p.append(group_start)

    shown_number = f"{label}{space_between}{raw_num}"
    num_parts = re.match(r"^(\d+)([^\d])(\d+)$", raw_num)
    if existing_number_bookmark:
        _append_plain_complex_field(p, f"REF {existing_number_bookmark} \\h \\* CHARFORMAT", shown_number)
    elif num_parts:
        chap_str, sep, item_str = num_parts.group(1), num_parts.group(2), num_parts.group(3)
        _add_plain(f"{label}{space_between}")
        _append_plain_complex_field(p, "STYLEREF 1 \\s", chap_str)
        _add_plain(sep)
        _append_plain_complex_field(p, f"SEQ {seq_name} \\* ARABIC \\s 1", item_str)
    else:
        _add_plain(f"{label}{space_between}")
        _append_plain_complex_field(p, f"SEQ {seq_name} \\* ARABIC", raw_num)

    if group_bookmark:
        group_end = OxmlElement("w:bookmarkEnd")
        group_end.set(qn("w:id"), str(group_bookmark[0]))
        p._p.append(group_end)
    _add_plain(panel)
    bm_end = OxmlElement("w:bookmarkEnd")
    bm_end.set(qn("w:id"), str(bookmark_id))
    p._p.append(bm_end)

    if has_math_in_caption:
        for tn in tail_nodes:
            p._p.append(tn)
    elif tail_text:
        _add_plain(tail_text)

    return shown_number + panel


def _register_sections(doc, next_id, used):
    """Anchor explicit section numbers before Word replaces source numbering."""
    sections = {}
    for p in doc.paragraphs:
        m = SECTION.match(p.text)
        if not m or not p.runs:
            continue
        num = m[1].replace("X", ".")
        p.runs[0].text = p.runs[0].text[m.end():]
        target = p._p
        if not p.text:
            following = target.getnext()
            if following is not None and following.tag == qn("w:p"):
                target.getparent().remove(target)
                target = following
            else:
                p.paragraph_format.line_spacing = Pt(1)
                p.paragraph_format.space_after = Pt(0)
        name = _deterministic_bookmark_name("sec", num, used)
        start, end = OxmlElement("w:bookmarkStart"), OxmlElement("w:bookmarkEnd")
        start.set(qn("w:name"), name)
        for node in (start, end):
            node.set(qn("w:id"), str(next_id))
        target.insert(1 if target.find(qn("w:pPr")) is not None else 0, start)
        target.append(end)
        sections[num] = None if num in sections else (name, num)
        next_id += 1
    return sections, next_id


def _resolve_marked_bibliography_definitions(doc):
    """Strip internal bibliography-entry markers so entries stay as normal end-of-document list items."""
    from recognition import BIB_DEF
    for node in doc.element.body.iter(qn("w:t")):
        text = node.text or ""
        if BIB_DEF in text:
            node.text = text.replace(BIB_DEF, "")


def _resolve_marked_references(doc, captions, equations, sections, auto_number):
    """Replace only explicit source tokens. Never reparse ordinary Word text."""
    split_figures = {num.rsplit("(", 1)[0] for family, num in captions if family == "图" and figure_panels(num)}
    for node in list(doc.element.body.iter(qn("w:t"))):
        text = node.text or ""
        if "MDTXREF" not in text:
            continue
        run = node.getparent()
        if run.tag != qn("w:r"):
            continue
        elements = []
        cursor = 0
        for m in REF.finditer(text):
            data = unpack_reference(m)
            if not data:
                continue
            kind, num, label, sub, raw = data
            key = re.sub(r"[—–]", "-", num)
            panels = figure_panels(sub) if kind == "fig" else []
            group_number = key
            use_composite = bool(panels and group_number not in split_figures and ("图", group_number) in captions)
            if m.start() > cursor:
                elements.append(_build_plain_run_el(text[cursor:m.start()]))
            cursor = m.end()
            if kind == "bib":
                bib_run = _build_plain_run_el(f"[{num}]")
                bib_rpr = bib_run.get_or_add_rPr()
                vert = OxmlElement("w:vertAlign")
                vert.set(qn("w:val"), "superscript")
                bib_rpr.append(vert)
                elements.append(bib_run)
                continue
            if kind == "sec":
                registry = sections
            elif kind == "eq":
                registry = equations
            else:
                registry = captions
                key = ("图" if kind == "fig" else "表", key)
            hit = registry.get(key)
            if key in registry and hit is None:
                elements.append(_build_plain_run_el(raw))
                continue
            prefix = label if kind == "eq" else ""
            suffix = " 节" if kind == "sec" else sub if use_composite else ""
            display = num if kind == "sec" else f"({num})" if kind == "eq" else label + num
            if not hit:
                elements.append(_build_plain_run_el(prefix + display + sub + suffix))
                continue
            name, shown = hit
            if prefix:
                elements.append(_build_plain_run_el(prefix))
            if kind == "sec" and not auto_number:
                link = OxmlElement("w:hyperlink")
                link.set(qn("w:anchor"), name)
                link.append(_build_plain_run_el(shown))
                elements.append(link)
            else:
                switch = r" \w" if kind == "sec" else ""
                elements.extend(_build_plain_complex_field_els(
                    f"REF {name}{switch} \\h \\* CHARFORMAT", shown))
            if suffix:
                elements.append(_build_plain_run_el(suffix))
            for panel in panels if not use_composite else []:
                target = captions.get(("图", group_number + panel))
                if target:
                    elements.extend(_build_plain_complex_field_els(
                        f"REF {target[0]} \\h \\* CHARFORMAT", panel))
                else:
                    elements.append(_build_plain_run_el(panel))
        if not cursor:
            continue
        # Keep other children (line breaks, drawings and runs outside this token).
        parent = run.getparent()
        pos = parent.index(run)
        tail = OxmlElement("w:r")
        if cursor < len(text):
            elements.append(_build_plain_run_el(text[cursor:]))
        for child in list(run)[run.index(node)+1:]:
            tail.append(child)
        run.remove(node)
        if len(tail):
            elements.append(tail)
        properties = run.find(qn("w:rPr"))
        bold = [] if properties is None else [
            prop for prop in properties if prop.tag in (qn("w:b"), qn("w:bCs"))
        ]
        for idx, el in enumerate(elements):
            if bold:
                for replacement_run in el.iter(qn("w:r")):
                    replacement_run.get_or_add_rPr().extend(deepcopy(prop) for prop in bold)
            parent.insert(pos + 1 + idx, el)


def _interpolate_hf(text: str, meta: Dict[str, Any], source_name: str) -> str:
    today = datetime.date.today().isoformat()
    return (
        text.replace("{title}", str(meta.get("title") or source_name))
        .replace("{filename}", source_name)
        .replace("{date}", str(meta.get("date") or today))
        .replace("{author}", str(meta.get("author") or ""))
    )


def _align_from_str(align: str) -> WD_ALIGN_PARAGRAPH:
    a = (align or "left").lower()
    if a == "center":
        return WD_ALIGN_PARAGRAPH.CENTER
    if a == "right":
        return WD_ALIGN_PARAGRAPH.RIGHT
    if a == "justify":
        return WD_ALIGN_PARAGRAPH.JUSTIFY
    return WD_ALIGN_PARAGRAPH.LEFT


def _style_has_native_numbering(style) -> bool:
    if style is None:
        return False
    try:
        pPr = style.element.find(qn("w:pPr"))
        if pPr is not None:
            numPr = pPr.find(qn("w:numPr"))
            if numPr is not None:
                numId = numPr.find(qn("w:numId"))
                if numId is not None and int(numId.get(qn("w:val"), "0")) > 0:
                    return True
    except Exception:
        pass
    return False


def _apply_page_and_hf(
    doc: Document,
    rules: Dict[str, Any],
    meta: Dict[str, Any],
    source_name: str,
) -> None:
    page = rules.get("page", {})
    fonts = rules.get("fonts", {})
    hf = rules.get("header_footer", {})
    cn_font = fonts.get("cn_font", "微软雅黑")
    en_font = fonts.get("en_font", "Calibri")

    w_cm, h_cm = PAGE_DIMENSIONS_CM.get(page.get("size", "A4"), (21.0, 29.7))
    orientation = page.get("orientation", "portrait")

    for section in doc.sections:
        if orientation == "landscape":
            section.orientation = WD_ORIENT.LANDSCAPE
            section.page_width = Cm(max(w_cm, h_cm))
            section.page_height = Cm(min(w_cm, h_cm))
        else:
            section.orientation = WD_ORIENT.PORTRAIT
            section.page_width = Cm(min(w_cm, h_cm))
            section.page_height = Cm(max(w_cm, h_cm))

        section.top_margin = Cm(float(page.get("margin_top_cm", 2.54)))
        section.bottom_margin = Cm(float(page.get("margin_bottom_cm", 2.54)))
        section.left_margin = Cm(float(page.get("margin_left_cm", 2.8)))
        section.right_margin = Cm(float(page.get("margin_right_cm", 2.8)))
        section.different_first_page_header_footer = bool(hf.get("different_first_page", False))

        header_align = _align_from_str(str(hf.get("header_align") or "right"))
        page_num_align = _align_from_str(str(hf.get("page_number_align") or "center"))

        header = section.header
        header.is_linked_to_previous = False
        hp = header.paragraphs[0] if header.paragraphs else header.add_paragraph()
        hp.style = doc.styles["Normal"]
        _set_zero_indent(hp._p)
        hp.text = ""
        if hf.get("show_header", False):
            htext = _interpolate_hf(hf.get("header_text", ""), meta, source_name).strip()
            if htext:
                hp.alignment = header_align
                r = hp.add_run(htext)
                r.font.size = Pt(8.5)
                r.font.color.rgb = _rgb("6B7280")
                _set_rfonts(r._r.get_or_add_rPr(), cn_font, en_font)
                _set_p_borders(hp, bottom=("single", 4, "E5E7EB"), space=4)

        footer = section.footer
        footer.is_linked_to_previous = False
        fp = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
        fp.style = doc.styles["Normal"]
        _set_zero_indent(fp._p)
        fp.text = ""
        if hf.get("show_footer", False) or hf.get("show_page_number", False):
            fp.alignment = page_num_align
            ftext = _interpolate_hf(hf.get("footer_text", ""), meta, source_name).strip()
            if hf.get("show_footer", False) and ftext:
                r = fp.add_run(ftext + ("    " if hf.get("show_page_number", False) else ""))
                r.font.size = Pt(8.5)
                r.font.color.rgb = _rgb("6B7280")
                _set_rfonts(r._r.get_or_add_rPr(), cn_font, en_font)

            if hf.get("show_page_number", False):
                fmt = hf.get("page_number_format", "of_total")
                if fmt == "of_total":
                    for part in ["第 ", "__PAGE__", " 页 / 共 ", "__NUMPAGES__", " 页"]:
                        if part == "__PAGE__":
                            _add_field(fp, "PAGE", 8.5, "6B7280", cn_font, en_font)
                        elif part == "__NUMPAGES__":
                            _add_field(fp, "NUMPAGES", 8.5, "6B7280", cn_font, en_font)
                        else:
                            r = fp.add_run(part)
                            r.font.size = Pt(8.5)
                            r.font.color.rgb = _rgb("6B7280")
                            _set_rfonts(r._r.get_or_add_rPr(), cn_font, en_font)
                elif fmt == "dash":
                    r1 = fp.add_run("— ")
                    r1.font.size = Pt(8.5)
                    r1.font.color.rgb = _rgb("6B7280")
                    _add_field(fp, "PAGE", 8.5, "6B7280", cn_font, en_font)
                    r2 = fp.add_run(" —")
                    r2.font.size = Pt(8.5)
                    r2.font.color.rgb = _rgb("6B7280")
                else:
                    _add_field(fp, "PAGE", 8.5, "6B7280", cn_font, en_font)


def _set_spacing_before_after(
    container_el,
    before_pt: Optional[float] = None,
    before_unit: str = "pt",
    before_lines: Optional[float] = None,
    after_pt: Optional[float] = None,
    after_unit: str = "pt",
    after_lines: Optional[float] = None,
) -> None:
    """
    Write native Word OOXML paragraph spacing (<w:pPr>/<w:spacing>) supporting both:
    - Fixed value in points ('pt' -> w:before / w:after in twips, 1 pt = 20 twips)
    - Multiple line units ('lines' -> w:beforeLines / w:afterLines in 1/100 line, 0.5 line = 50)
    """
    pPr = container_el.find(qn("w:pPr"))
    if pPr is None:
        pPr = OxmlElement("w:pPr")
        container_el.insert(0, pPr)
    sp = pPr.find(qn("w:spacing"))
    if sp is None:
        sp = OxmlElement("w:spacing")
        pPr.append(sp)

    if before_unit == "lines":
        if qn("w:before") in sp.attrib:
            del sp.attrib[qn("w:before")]
        val = max(0, int(round(float(before_lines or 0.0) * 100)))
        sp.set(qn("w:beforeLines"), str(val))
    elif before_pt is not None:
        if qn("w:beforeLines") in sp.attrib:
            del sp.attrib[qn("w:beforeLines")]
        val = max(0, int(round(float(before_pt) * 20)))
        sp.set(qn("w:before"), str(val))

    if after_unit == "lines":
        if qn("w:after") in sp.attrib:
            del sp.attrib[qn("w:after")]
        val = max(0, int(round(float(after_lines or 0.0) * 100)))
        sp.set(qn("w:afterLines"), str(val))
    elif after_pt is not None:
        if qn("w:afterLines") in sp.attrib:
            del sp.attrib[qn("w:afterLines")]
        val = max(0, int(round(float(after_pt) * 20)))
        sp.set(qn("w:after"), str(val))


def _ensure_paragraph_style(
    doc: Document,
    name: str,
    base: str = "Normal",
    style_id: Optional[str] = None,
):
    """Return a built-in/custom paragraph style, creating it from scratch when absent."""
    if name in doc.styles:
        return doc.styles[name]
    from docx.enum.style import WD_STYLE_TYPE

    style = doc.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
    if style_id:
        existing_ids = {
            s.get(qn("w:styleId"))
            for s in doc.styles.element.findall(qn("w:style"))
        }
        if style_id not in existing_ids:
            style.element.set(qn("w:styleId"), style_id)
    if base and base != name and base in doc.styles:
        try:
            style.base_style = doc.styles[base]
        except Exception:
            pass
    return style


def _clear_bottom_paragraph_border(style) -> None:
    """The heading bottom-border feature was removed; strip any baseline/legacy border."""
    pPr = style.element.find(qn("w:pPr"))
    if pPr is None:
        return
    pBdr = pPr.find(qn("w:pBdr"))
    if pBdr is None:
        return
    for side in list(pBdr.findall(qn("w:bottom"))) + list(pBdr.findall(qn("w:between"))):
        pBdr.remove(side)
    if len(pBdr) == 0:
        pPr.remove(pBdr)


def _configure_caption_style(
    doc: Document,
    style_name: str,
    cfg: Dict[str, Any],
    cn_font: str,
    en_font: str,
    default_before: float,
    default_after: float,
    keep_with_next: bool,
) -> None:
    st = _ensure_paragraph_style(
        doc,
        style_name,
        base="Normal",
        style_id=MASTER_CUSTOM_STYLE_IDS.get(style_name),
    )
    cap_cn = (cfg.get("cn_font") or "").strip() or cn_font
    cap_en = (cfg.get("en_font") or "").strip() or en_font
    st.font.name = cap_en
    st.font.size = Pt(float(cfg.get("font_size_pt", 10.5)))
    st.font.bold = False
    st.font.italic = False
    st.font.color.rgb = _rgb(str(cfg.get("color") or "#000000"), "000000")
    _set_style_fonts(st, cap_cn, cap_en)
    _clear_italic(st.element.find(qn("w:rPr")))
    st.paragraph_format.alignment = _align_from_str(str(cfg.get("align") or "center"))
    st.paragraph_format.line_spacing = 1.25
    st.paragraph_format.keep_with_next = keep_with_next
    _set_zero_indent(st.element)
    _set_snap_to_grid_off(st.element)
    _set_spacing_before_after(
        st.element,
        before_pt=float(cfg.get("space_before_pt", default_before)),
        before_unit=str(cfg.get("space_before_unit") or "lines"),
        before_lines=float(cfg.get("space_before_lines", 0.5)),
        after_pt=float(cfg.get("space_after_pt", default_after)),
        after_unit=str(cfg.get("space_after_unit") or "lines"),
        after_lines=float(cfg.get("space_after_lines", 0.5)),
    )


def _clear_italic(rPr) -> None:
    """Remove inherited <w:i/> / <w:iCs/> flags from style rPr (e.g. Word's default italic Heading 4)."""
    if rPr is None:
        return
    for tag in ("w:i", "w:iCs"):
        for el in list(rPr.findall(qn(tag))):
            rPr.remove(el)


def _set_snap_to_grid_off(el) -> None:
    """Disable East-Asian grid snapping on body paragraphs so inline math subscripts don't double line height."""
    pPr = el.get_or_add_pPr()
    for old in list(pPr.findall(qn("w:snapToGrid"))):
        pPr.remove(old)
    node = OxmlElement("w:snapToGrid")
    node.set(qn("w:val"), "0")
    _insert_ppr_child_in_order(pPr, node)


def _reset_doc_defaults(doc: Document, cn_font: str, en_font: str, body_size_pt: float) -> None:
    """
    Neutralize python-docx's built-in docDefaults (which injects w:after='200' = 10pt and eastAsia='en-US')
    so body paragraphs with afterLines='0' never inherit a phantom 10pt gap.
    """
    try:
        styles_el = doc.styles.element
        dd = styles_el.find(qn("w:docDefaults"))
        if dd is None:
            dd = OxmlElement("w:docDefaults")
            styles_el.insert(0, dd)

        ppr_def = dd.find(qn("w:pPrDefault"))
        if ppr_def is None:
            ppr_def = OxmlElement("w:pPrDefault")
            dd.append(ppr_def)
        pPr = ppr_def.find(qn("w:pPr"))
        if pPr is None:
            pPr = OxmlElement("w:pPr")
            ppr_def.append(pPr)
        for old_sp in list(pPr.findall(qn("w:spacing"))):
            pPr.remove(old_sp)
        sp = OxmlElement("w:spacing")
        sp.set(qn("w:before"), "0")
        sp.set(qn("w:after"), "0")
        sp.set(qn("w:line"), "240")
        sp.set(qn("w:lineRule"), "auto")
        _insert_ppr_child_in_order(pPr, sp)

        rpr_def = dd.find(qn("w:rPrDefault"))
        if rpr_def is None:
            rpr_def = OxmlElement("w:rPrDefault")
            dd.insert(0, rpr_def)
        rPr = rpr_def.find(qn("w:rPr"))
        if rPr is None:
            rPr = OxmlElement("w:rPr")
            rpr_def.append(rPr)
        _set_rfonts(rPr, cn_font, en_font)
        sz_val = str(max(2, int(round(body_size_pt * 2))))
        for sz_tag in ("w:sz", "w:szCs"):
            el = rPr.find(qn(sz_tag))
            if el is None:
                el = OxmlElement(sz_tag)
                rPr.append(el)
            el.set(qn("w:val"), sz_val)
        lang = rPr.find(qn("w:lang"))
        if lang is None:
            lang = OxmlElement("w:lang")
            rPr.append(lang)
        lang.set(qn("w:val"), "en-US")
        lang.set(qn("w:eastAsia"), "zh-CN")
    except Exception:
        pass


_STYLE_CHILD_ORDER = (
    "name",
    "aliases",
    "basedOn",
    "next",
    "link",
    "autoRedefine",
    "hidden",
    "uiPriority",
    "semiHidden",
    "unhideWhenUsed",
    "qFormat",
    "locked",
    "personal",
    "personalCompose",
    "personalReply",
    "rsid",
    "pPr",
    "rPr",
    "tblPr",
    "trPr",
    "tcPr",
    "tblStylePr",
)
_STYLE_ORDER_INDEX = {qn(f"w:{name}"): idx for idx, name in enumerate(_STYLE_CHILD_ORDER)}


def _insert_style_child_in_order(style_el, child) -> None:
    target_rank = _STYLE_ORDER_INDEX.get(child.tag, len(_STYLE_CHILD_ORDER))
    for idx, existing in enumerate(list(style_el)):
        existing_rank = _STYLE_ORDER_INDEX.get(existing.tag, len(_STYLE_CHILD_ORDER))
        if existing_rank > target_rank:
            style_el.insert(idx, child)
            return
    style_el.append(child)


def _configure_master_styles(doc: Document, rules: Dict[str, Any]) -> None:
    """
    Configure all 9 fixed program-owned Word paragraph styles directly from `rules`:
    1. 正文 (Normal)
    2. 标题 1 (Heading 1)
    3. 标题 2 (Heading 2)
    4. 标题 3 (Heading 3)
    5. 标题 4 (Heading 4)
    6. 表格内容
    7. 表格题注
    8. 图片
    9. 图片题注
    """
    fonts = rules.get("fonts") or {}
    body = rules.get("body") or {}
    headings = {int(h.get("level", 1)): h for h in (rules.get("headings") or [])}
    tcfg = rules.get("table") or {}
    img_cfg = rules.get("image") or {}

    cn_font = str(fonts.get("cn_font") or "宋体")
    en_font = str(fonts.get("en_font") or "Times New Roman")
    body_size = float(body.get("font_size_pt", 12))
    body_align_str = str(body.get("align") or "justify").lower()
    indent_chars = float(body.get("first_line_indent_chars", 2))

    # 1. 正文 (Normal)
    normal = doc.styles["Normal"] if "Normal" in doc.styles else _ensure_paragraph_style(doc, "Normal", base="")
    normal.font.name = en_font
    normal.font.size = Pt(body_size)
    normal.font.bold = False
    normal.font.italic = False
    normal.font.color.rgb = _rgb(str(body.get("color") or "#000000"), "000000")
    _set_style_fonts(normal, cn_font, en_font)
    _clear_italic(normal.element.find(qn("w:rPr")))
    normal.paragraph_format.line_spacing = float(body.get("line_spacing", 1.25))
    normal.paragraph_format.alignment = _align_from_str(body_align_str)
    _set_snap_to_grid_off(normal.element)
    _set_spacing_before_after(
        normal.element,
        before_pt=float(body.get("space_before_pt", 0)),
        before_unit=str(body.get("space_before_unit") or "lines"),
        before_lines=float(body.get("space_before_lines", 0)),
        after_pt=float(body.get("space_after_pt", 0)),
        after_unit=str(body.get("space_after_unit") or "lines"),
        after_lines=float(body.get("space_after_lines", 0)),
    )
    if indent_chars > 0 and body_align_str not in ("center", "right"):
        _set_first_line_indent_chars_el(normal.element, indent_chars)
    else:
        _set_zero_indent(normal.element)

    # 2..5. 标题 1 ~ 标题 4 (Heading 1..4)
    default_heading_sizes = {1: 18, 2: 16, 3: 15, 4: 14}
    for lvl in range(1, 5):
        h = headings.get(lvl, {})
        h_cn = (h.get("cn_font") or "").strip() or cn_font
        h_en = (h.get("en_font") or "").strip() or en_font
        st = _ensure_paragraph_style(doc, f"Heading {lvl}", base="Normal")
        st.font.name = h_en
        st.font.size = Pt(float(h.get("size_pt", default_heading_sizes[lvl])))
        st.font.bold = bool(h.get("bold", True))
        st.font.italic = False
        st.font.color.rgb = _rgb(str(h.get("color") or "#000000"), "000000")
        _set_style_fonts(st, h_cn, h_en)
        _clear_italic(st.element.find(qn("w:rPr")))
        _set_spacing_before_after(
            st.element,
            before_pt=float(h.get("space_before_pt", 12)),
            before_unit=str(h.get("space_before_unit") or "lines"),
            before_lines=float(h.get("space_before_lines", 0.5)),
            after_pt=float(h.get("space_after_pt", 6)),
            after_unit=str(h.get("space_after_unit") or "lines"),
            after_lines=float(h.get("space_after_lines", 0.5)),
        )
        st.paragraph_format.line_spacing = 1.25
        st.paragraph_format.page_break_before = bool(h.get("page_break_before", False))
        st.paragraph_format.keep_with_next = True
        st.paragraph_format.alignment = _align_from_str(str(h.get("align") or "justify"))
        _set_zero_indent(st.element)
        _set_snap_to_grid_off(st.element)
        _clear_bottom_paragraph_border(st)
        pPr = st.element.get_or_add_pPr()
        outline = pPr.find(qn("w:outlineLvl"))
        if outline is None:
            outline = OxmlElement("w:outlineLvl")
            pPr.append(outline)
        outline.set(qn("w:val"), str(lvl - 1))

    _strip_heading_italic_styles(doc)

    # 6. 表格内容
    tbl_st = _ensure_paragraph_style(
        doc,
        TABLE_CONTENT_STYLE,
        base="Normal",
        style_id=MASTER_CUSTOM_STYLE_IDS[TABLE_CONTENT_STYLE],
    )
    tbl_cn = (tcfg.get("cn_font") or "").strip() or cn_font
    tbl_en = (tcfg.get("en_font") or "").strip() or en_font
    tbl_st.font.name = tbl_en
    tbl_st.font.size = Pt(float(tcfg.get("font_size_pt", 10.5)))
    tbl_st.font.bold = False
    tbl_st.font.italic = False
    tbl_st.font.color.rgb = _rgb("#000000", "000000")
    _set_style_fonts(tbl_st, tbl_cn, tbl_en)
    _clear_italic(tbl_st.element.find(qn("w:rPr")))
    tbl_st.paragraph_format.alignment = _align_from_str(str(tcfg.get("align") or "center"))
    tbl_st.paragraph_format.line_spacing = 1.25
    _set_zero_indent(tbl_st.element)
    _set_snap_to_grid_off(tbl_st.element)
    _set_spacing_before_after(
        tbl_st.element,
        before_pt=0,
        before_unit="pt",
        after_pt=0,
        after_unit="pt",
    )

    # 7. 表格题注
    _configure_caption_style(
        doc,
        TABLE_CAPTION_STYLE,
        rules.get("table_caption") or {},
        cn_font,
        en_font,
        default_before=6,
        default_after=4,
        keep_with_next=True,
    )

    # 8. 图片
    img_st = _ensure_paragraph_style(
        doc,
        IMAGE_STYLE,
        base="Normal",
        style_id=MASTER_CUSTOM_STYLE_IDS[IMAGE_STYLE],
    )
    img_st.font.name = en_font
    img_st.font.size = Pt(body_size)
    img_st.font.bold = False
    img_st.font.italic = False
    img_st.font.color.rgb = _rgb(str(body.get("color") or "#000000"), "000000")
    _set_style_fonts(img_st, cn_font, en_font)
    _clear_italic(img_st.element.find(qn("w:rPr")))
    img_st.paragraph_format.alignment = _align_from_str(str(img_cfg.get("align") or "center"))
    img_st.paragraph_format.line_spacing = 1.0
    img_st.paragraph_format.keep_with_next = True
    _set_zero_indent(img_st.element)
    _set_snap_to_grid_off(img_st.element)
    _set_spacing_before_after(
        img_st.element,
        before_pt=float(img_cfg.get("space_before_pt", 6)),
        before_unit=str(img_cfg.get("space_before_unit") or "lines"),
        before_lines=float(img_cfg.get("space_before_lines", 0.5)),
        after_pt=float(img_cfg.get("space_after_pt", 4)),
        after_unit=str(img_cfg.get("space_after_unit") or "lines"),
        after_lines=float(img_cfg.get("space_after_lines", 0.5)),
    )

    # 9. 图片题注
    _configure_caption_style(
        doc,
        FIGURE_CAPTION_STYLE,
        rules.get("figure_caption") or {},
        cn_font,
        en_font,
        default_before=4,
        default_after=8,
        keep_with_next=False,
    )


def _curate_quick_style_gallery(
    doc: Document,
    rules: Dict[str, Any],
    used_heading_levels: Optional[set] = None,
    prune_extra_styles: bool = True,
) -> None:
    """
    Enforce the strict 9-style program master stylesheet & Word Quick Style Gallery:
    1. 正文 (Normal)
    2. 标题 1 (Heading 1)
    3. 标题 2 (Heading 2)
    4. 标题 3 (Heading 3)
    5. 标题 4 (Heading 4)
    6. 表格内容
    7. 表格题注
    8. 图片
    9. 图片题注

    Prunes all extra paragraph styles (Pandoc First Paragraph / Body Text / Compact /
    Block Text / Quote / Heading 5..9 / Word default clutter) from `styles.xml` and hides all
    remaining built-in latent styles so the exported document strictly uses only these 9 styles.
    """
    _configure_master_styles(doc, rules)

    gallery_priorities: Dict[str, int] = {
        name.lower(): idx + 1 for idx, name in enumerate(MASTER_PARAGRAPH_STYLE_NAMES)
    }

    # Detect whether any run in the document references Hyperlink character style
    used_char_style_ids: set = set()
    if prune_extra_styles:
        for rstyle_el in doc.element.findall(f".//{qn('w:rStyle')}"):
            val = rstyle_el.get(qn("w:val"))
            if val:
                used_char_style_ids.add(val)

    styles_el = doc.styles.element
    kept_style_ids: set = set()

    for st_el in list(styles_el.findall(qn("w:style"))):
        stype = (st_el.get(qn("w:type")) or "paragraph").lower()
        sid = st_el.get(qn("w:styleId")) or ""
        is_default = st_el.get(qn("w:default")) in ("1", "true")
        name_el = st_el.find(qn("w:name"))
        sname_lower = ((name_el.get(qn("w:val")) if name_el is not None else "") or "").strip().lower()

        if stype == "paragraph":
            prio = gallery_priorities.get(sname_lower)
            if prio is None:
                if prune_extra_styles:
                    styles_el.remove(st_el)
                    continue
            else:
                kept_style_ids.add(sid)
        elif stype == "character":
            # Keep only DefaultParagraphFont and any character style actually referenced in body runs
            if prune_extra_styles and not is_default and sid not in used_char_style_ids:
                styles_el.remove(st_el)
                continue
            kept_style_ids.add(sid)
        else:
            # Keep default table / numbering styles (TableNormal, NoList) required by Word
            if prune_extra_styles and not is_default:
                styles_el.remove(st_el)
                continue
            kept_style_ids.add(sid)

    # Clean dangling links / basedOn / next references & enforce exact gallery priorities (1..9)
    for st_el in styles_el.findall(qn("w:style")):
        stype = (st_el.get(qn("w:type")) or "paragraph").lower()
        name_el = st_el.find(qn("w:name"))
        sname_lower = ((name_el.get(qn("w:val")) if name_el is not None else "") or "").strip().lower()
        prio = gallery_priorities.get(sname_lower) if stype == "paragraph" else None

        # Strip dangling <w:link>, <w:basedOn>, <w:next>
        for ref_tag in ("w:link", "w:basedOn", "w:next"):
            ref_el = st_el.find(qn(ref_tag))
            if ref_el is not None and ref_el.get(qn("w:val")) not in kept_style_ids:
                st_el.remove(ref_el)

        if stype == "paragraph" and sname_lower != "normal":
            if st_el.find(qn("w:next")) is None and "Normal" in kept_style_ids:
                nxt = OxmlElement("w:next")
                nxt.set(qn("w:val"), "Normal")
                _insert_style_child_in_order(st_el, nxt)

        for tag in ("w:qFormat", "w:semiHidden", "w:unhideWhenUsed", "w:uiPriority"):
            for old in list(st_el.findall(qn(tag))):
                st_el.remove(old)

        if prio is not None:
            up = OxmlElement("w:uiPriority")
            up.set(qn("w:val"), str(prio))
            _insert_style_child_in_order(st_el, up)
            _insert_style_child_in_order(st_el, OxmlElement("w:qFormat"))
        else:
            up = OxmlElement("w:uiPriority")
            up.set(qn("w:val"), "99")
            _insert_style_child_in_order(st_el, up)
            _insert_style_child_in_order(st_el, OxmlElement("w:semiHidden"))
            _insert_style_child_in_order(st_el, OxmlElement("w:unhideWhenUsed"))

    # Scrub qFormat="1" from latentStyles exceptions so Word never resurrects extra built-in styles
    latent = styles_el.find(qn("w:latentStyles"))
    if latent is not None:
        latent.set(qn("w:defQFormat"), "0")
        latent.set(qn("w:defSemiHidden"), "1")
        latent.set(qn("w:defUnhideWhenUsed"), "1")
        for exc in latent.findall(qn("w:lsdException")):
            nm = (exc.get(qn("w:name")) or "").strip().lower()
            prio = gallery_priorities.get(nm)
            if prio is not None:
                exc.set(qn("w:uiPriority"), str(prio))
                exc.set(qn("w:qFormat"), "1")
                exc.set(qn("w:semiHidden"), "0")
                exc.set(qn("w:unhideWhenUsed"), "0")
            else:
                if qn("w:qFormat") in exc.attrib:
                    del exc.attrib[qn("w:qFormat")]
                exc.set(qn("w:semiHidden"), "1")
                exc.set(qn("w:unhideWhenUsed"), "1")


def _strip_heading_italic_styles(doc: Document) -> None:
    """Ensure built-in Heading 1..6 and Heading1Char..Heading6Char styles never carry default italic."""
    for lvl in range(1, 7):
        for sname in (f"Heading {lvl}", f"Heading {lvl} Char"):
            if sname in doc.styles:
                st = doc.styles[sname]
                _clear_italic(st.element.find(qn("w:rPr")))
                try:
                    st.font.italic = False
                except Exception:
                    pass
                _clear_italic(st.element.find(qn("w:rPr")))


def build_reference_docx(rules: Dict[str, Any], output_path: Path, meta: Dict[str, Any], source_name: str) -> Path:
    """
    Generate the Pandoc reference document entirely from rule parameters with strictly 9 fixed
    program-owned paragraph styles (正文、标题 1~4、表格内容、表格题注、图片、图片题注).
    """
    doc = Document()

    fonts = rules.get("fonts", {})
    body = rules.get("body", {})
    cn_font = fonts.get("cn_font", "宋体")
    en_font = fonts.get("en_font", "Times New Roman")

    _reset_doc_defaults(doc, cn_font, en_font, float(body.get("font_size_pt", 12)))
    _apply_page_and_hf(doc, rules, meta, source_name)
    _configure_master_styles(doc, rules)
    _configure_heading_level_starts(doc, meta, rules, [])
    _curate_quick_style_gallery(doc, rules, prune_extra_styles=True)

    doc.save(str(output_path))
    return output_path


def _set_cell_shading(cell, fill_hex: str) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    for existing in tcPr.findall(qn("w:shd")):
        tcPr.remove(existing)
    if _is_transparent(fill_hex):
        return
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="{_hex_clean(fill_hex)}"/>')
    tcPr.append(shd)


def _set_cell_margins(cell, top=100, bottom=100, left=140, right=140) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    for existing in tcPr.findall(qn("w:tcMar")):
        tcPr.remove(existing)
    tcMar = OxmlElement("w:tcMar")
    for side, val in [("top", top), ("bottom", bottom), ("left", left), ("right", right)]:
        node = OxmlElement(f"w:{side}")
        node.set(qn("w:w"), str(val))
        node.set(qn("w:type"), "dxa")
        tcMar.append(node)
    tcPr.append(tcMar)


def _set_cell_borders(cell, **sides) -> None:
    """Each kwarg (top, bottom, left, right) is (val, sz, color)."""
    tcPr = cell._tc.get_or_add_tcPr()
    for existing in tcPr.findall(qn("w:tcBorders")):
        tcPr.remove(existing)
    tcBorders = OxmlElement("w:tcBorders")
    for side, spec in sides.items():
        if spec is None:
            continue
        val, sz, color = spec
        el = OxmlElement(f"w:{side}")
        if _is_transparent(color) or val == "none":
            el.set(qn("w:val"), "none")
            el.set(qn("w:sz"), "0")
            el.set(qn("w:space"), "0")
            el.set(qn("w:color"), "auto")
        else:
            el.set(qn("w:val"), val)
            el.set(qn("w:sz"), str(sz))
            el.set(qn("w:space"), "0")
            el.set(qn("w:color"), _hex_clean(color))
        tcBorders.append(el)
    tcPr.append(tcBorders)


def _set_table_borders(table, borders_xml: str) -> None:
    tblPr = table._tbl.tblPr
    for existing in tblPr.findall(qn("w:tblBorders")):
        tblPr.remove(existing)
    tblPr.append(parse_xml(borders_xml))


def _format_table(
    table,
    rules: Dict[str, Any],
    content_width_twips: int,
    col_widths_pct: Optional[List[float]] = None,
) -> None:
    tcfg = rules.get("table", {})
    fonts = rules.get("fonts", {})
    cn_font = (tcfg.get("cn_font") or "").strip() or fonts.get("cn_font", "微软雅黑")
    en_font = (tcfg.get("en_font") or "").strip() or fonts.get("en_font", "Calibri")

    style_mode = "grid" if tcfg.get("style") == "grid" else "three_line"
    raw_border = tcfg.get("border_color", "#D1D5DB")
    raw_header_bg = tcfg.get("header_bg", "#F3F4F6")
    raw_header_text = tcfg.get("header_text", "#111827")
    raw_stripe_bg = tcfg.get("stripe_bg", "#F9FAFB")
    border_is_trans = _is_transparent(raw_border)
    border_hex = _hex_clean(raw_border)
    header_bg = "" if _is_transparent(raw_header_bg) else _hex_clean(raw_header_bg)
    header_text_rgb = _rgb_or_none(raw_header_text)
    stripe_bg = "" if _is_transparent(raw_stripe_bg) else _hex_clean(raw_stripe_bg)
    font_size = float(tcfg.get("font_size_pt", 9.5))

    table.alignment = WD_TABLE_ALIGNMENT.CENTER

    col_twips: Optional[List[int]] = None
    num_cols = len(table.columns)
    if col_widths_pct and len(col_widths_pct) == num_cols and num_cols >= 2:
        total_pct = sum(col_widths_pct)
        if total_pct > 0:
            raw_twips = [max(240, int(round(content_width_twips * (w / total_pct)))) for w in col_widths_pct]
            diff = content_width_twips - sum(raw_twips)
            raw_twips[-1] = max(240, raw_twips[-1] + diff)
            col_twips = raw_twips

    if tcfg.get("full_width", True) or col_twips is not None:
        tblPr = table._tbl.tblPr
        for existing in tblPr.findall(qn("w:tblW")):
            tblPr.remove(existing)
        tblW = OxmlElement("w:tblW")
        tblW.set(qn("w:w"), str(content_width_twips))
        tblW.set(qn("w:type"), "dxa")
        tblPr.append(tblW)

    if col_twips is not None:
        tblPr = table._tbl.tblPr
        for existing in tblPr.findall(qn("w:tblLayout")):
            tblPr.remove(existing)
        tblLayout = OxmlElement("w:tblLayout")
        tblLayout.set(qn("w:type"), "fixed")
        tblPr.append(tblLayout)

        for existing in table._tbl.findall(qn("w:tblGrid")):
            table._tbl.remove(existing)
        tblGrid = OxmlElement("w:tblGrid")
        for tw in col_twips:
            gridCol = OxmlElement("w:gridCol")
            gridCol.set(qn("w:w"), str(tw))
            tblGrid.append(gridCol)
        tblPr.addnext(tblGrid)

    if style_mode == "three_line":
        _set_table_borders(
            table,
            f"""<w:tblBorders {nsdecls("w")}>
                <w:top w:val="single" w:sz="12" w:space="0" w:color="111827"/>
                <w:bottom w:val="single" w:sz="12" w:space="0" w:color="111827"/>
                <w:left w:val="none"/>
                <w:right w:val="none"/>
                <w:insideH w:val="none"/>
                <w:insideV w:val="none"/>
            </w:tblBorders>""",
        )
    else:  # grid
        b_val = "none" if border_is_trans else "single"
        _set_table_borders(
            table,
            f"""<w:tblBorders {nsdecls("w")}>
                <w:top w:val="{b_val}" w:sz="6" w:space="0" w:color="{border_hex}"/>
                <w:bottom w:val="{b_val}" w:sz="6" w:space="0" w:color="{border_hex}"/>
                <w:left w:val="{b_val}" w:sz="6" w:space="0" w:color="{border_hex}"/>
                <w:right w:val="{b_val}" w:sz="6" w:space="0" w:color="{border_hex}"/>
                <w:insideH w:val="{b_val}" w:sz="4" w:space="0" w:color="{border_hex}"/>
                <w:insideV w:val="{b_val}" w:sz="4" w:space="0" w:color="{border_hex}"/>
            </w:tblBorders>""",
        )

    for row_idx, row in enumerate(table.rows):
        trPr = row._tr.get_or_add_trPr()
        if trPr.find(qn("w:cantSplit")) is None:
            trPr.append(OxmlElement("w:cantSplit"))
        if row_idx == 0:
            if trPr.find(qn("w:tblHeader")) is None:
                trPr.append(OxmlElement("w:tblHeader"))

        for col_idx, cell in enumerate(row.cells):
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            _set_cell_margins(cell, top=90, bottom=90, left=130, right=130)
            if col_twips is not None and col_idx < len(col_twips):
                tcPr = cell._tc.get_or_add_tcPr()
                for existing in tcPr.findall(qn("w:tcW")):
                    tcPr.remove(existing)
                tcW = OxmlElement("w:tcW")
                tcW.set(qn("w:w"), str(col_twips[col_idx]))
                tcW.set(qn("w:type"), "dxa")
                tcPr.insert(0, tcW)

            if row_idx == 0:
                if style_mode == "three_line":
                    _set_cell_borders(cell, bottom=("single", 6, "374151"))
                    if header_bg and header_bg != "FFFFFF":
                        _set_cell_shading(cell, header_bg)
                elif header_bg:
                    _set_cell_shading(cell, header_bg)

            strip_export_spaces = bool(rules.get("strip_export_spaces", True))
            tbl_doc = getattr(getattr(table, "part", None), "document", None)
            table_content_st = (
                tbl_doc.styles[TABLE_CONTENT_STYLE]
                if tbl_doc is not None and TABLE_CONTENT_STYLE in tbl_doc.styles
                else None
            )
            header_color_is_custom = (
                row_idx == 0
                and header_text_rgb is not None
                and str(header_text_rgb).upper() not in ("000000", "111827")
            )
            for p in cell.paragraphs:
                if strip_export_spaces:
                    _clean_cjk_spaces_in_paragraph(p, strict_table_cell=True)
                if table_content_st is not None:
                    p.style = table_content_st
                _clear_paragraph_direct_formatting(p)
                for r in p.runs:
                    _clear_run_direct_formatting(r, keep_bold=True)
                    if header_color_is_custom:
                        r.font.color.rgb = header_text_rgb


def _set_drawing_width(ext, width):
    cx = int(ext.get("cx", "0"))
    cy = int(ext.get("cy", "0"))
    if cx <= 0 or cy <= 0:
        return
    height = int(round(cy * width / float(cx)))
    ext.set("cx", str(width))
    ext.set("cy", str(height))
    for a_ext in ext.getparent().iter(qn("a:ext")):
        if a_ext.get("cx") == str(cx):
            a_ext.set("cx", str(width))
            a_ext.set("cy", str(height))


def _set_picture_aspect_locks(doc: Document, locked: bool) -> None:
    value = "1" if locked else "0"
    for picture in doc.element.body.iter(qn("pic:pic")):
        frame = next(picture.iterancestors(qn("wp:inline"), qn("wp:anchor")), None)
        if frame is None:
            continue

        # Word reads the frame lock for Size and Position, as well as the DrawingML picture lock.
        frame_props = frame.find(qn("wp:cNvGraphicFramePr"))
        if frame_props is None:
            frame_props = OxmlElement("wp:cNvGraphicFramePr")
            frame.find(qn("a:graphic")).addprevious(frame_props)
        frame_locks = frame_props.find(qn("a:graphicFrameLocks"))
        if frame_locks is None:
            frame_locks = OxmlElement("a:graphicFrameLocks")
            frame_props.insert(0, frame_locks)
        frame_locks.set("noChangeAspect", value)

        picture_props = picture.find(f"./{qn('pic:nvPicPr')}/{qn('pic:cNvPicPr')}")
        if picture_props is not None:
            picture_locks = picture_props.find(qn("a:picLocks"))
            if picture_locks is None:
                picture_locks = OxmlElement("a:picLocks")
                picture_props.insert(0, picture_locks)
            picture_locks.set("noChangeAspect", value)


def _scale_images(
    doc: Document,
    rules: Dict[str, Any],
    content_width_emu: int,
    table_caption_paragraph_ids: Optional[set] = None,
) -> None:
    img_cfg = rules.get("image", {})
    fcap_cfg = rules.get("figure_caption") or {}
    fonts_cfg = rules.get("fonts") or {}

    max_pct = max(10, min(100, float(img_cfg.get("max_width_pct", 85))))
    max_w = int(content_width_emu * (max_pct / 100.0))
    respect_md_width = bool(img_cfg.get("respect_md_width", True))
    align_val = _align_from_str(str(img_cfg.get("align") or "center"))
    space_before = float(img_cfg.get("space_before_pt", 6))
    space_before_unit = str(img_cfg.get("space_before_unit") or "lines")
    space_before_lines = float(img_cfg.get("space_before_lines", 0.5))
    space_after = float(img_cfg.get("space_after_pt", 4))
    space_after_unit = str(img_cfg.get("space_after_unit") or "lines")
    space_after_lines = float(img_cfg.get("space_after_lines", 0.5))
    border_enabled = bool(img_cfg.get("border_enabled", False))
    border_hex = _hex_clean(str(img_cfg.get("border_color") or "#CBD5E1"))
    border_is_trans = _is_transparent(img_cfg.get("border_color"))
    show_caption = bool(img_cfg.get("show_caption", True))

    fcap_cn = (fcap_cfg.get("cn_font") or "").strip() or fonts_cfg.get("cn_font", "宋体")
    fcap_en = (fcap_cfg.get("en_font") or "").strip() or fonts_cfg.get("en_font", "Times New Roman")
    fcap_size = float(fcap_cfg.get("font_size_pt", 10.5))
    fcap_color = _rgb_or_none(fcap_cfg.get("color", "#000000"))
    fcap_align = _align_from_str(str(fcap_cfg.get("align") or "center"))
    fcap_before = float(fcap_cfg.get("space_before_pt", 4))
    fcap_after = float(fcap_cfg.get("space_after_pt", 8))
    fcap_before_unit = str(fcap_cfg.get("space_before_unit") or "lines")
    fcap_before_lines = float(fcap_cfg.get("space_before_lines", 0.5))
    fcap_after_unit = str(fcap_cfg.get("space_after_unit") or "lines")
    fcap_after_lines = float(fcap_cfg.get("space_after_lines", 0.5))

    wp_ns = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
    a_ns = "http://schemas.openxmlformats.org/drawingml/2006/main"
    pic_ns = "http://schemas.openxmlformats.org/drawingml/2006/picture"

    for p in list(doc.paragraphs):
        drawings = p._p.findall(f".//{{{wp_ns}}}extent")
        if drawings:
            if not p.text.strip() and IMAGE_STYLE in doc.styles:
                p.style = doc.styles[IMAGE_STYLE]
                _clear_paragraph_direct_formatting(p)
            else:
                p.alignment = align_val
                _set_spacing_before_after(
                    p._p,
                    before_pt=space_before,
                    before_unit=space_before_unit,
                    before_lines=space_before_lines,
                    after_pt=space_after,
                    after_unit=space_after_unit,
                    after_lines=space_after_lines,
                )
                p.paragraph_format.keep_with_next = True
                _set_first_line_indent_chars(p, 0)
            for ext in drawings:
                cx = int(ext.get("cx", "0"))
                should_resize = (cx > max_w) if respect_md_width else (cx > 0)
                if should_resize:
                    _set_drawing_width(ext, max_w)
                # Optional DrawingML border on <pic:spPr>
                if border_enabled and not border_is_trans:
                    parent_inline = ext.getparent()
                    if parent_inline is not None:
                        for spPr in parent_inline.findall(f".//{{{pic_ns}}}spPr"):
                            for old_ln in spPr.findall(f"{{{a_ns}}}ln"):
                                spPr.remove(old_ln)
                            ln_el = parse_xml(
                                f'<a:ln xmlns:a="{a_ns}" w="12700"><a:solidFill><a:srgbClr val="{border_hex}"/></a:solidFill></a:ln>'
                            )
                            spPr.append(ln_el)
        elif p.style and p.style.name in (FIGURE_CAPTION_STYLE, "Image Caption", "Caption"):
            if table_caption_paragraph_ids and id(p._p) in table_caption_paragraph_ids:
                continue
            if not show_caption or not p.text.strip():
                parent = p._p.getparent()
                if parent is not None:
                    parent.remove(p._p)
            else:
                if FIGURE_CAPTION_STYLE in doc.styles:
                    p.style = doc.styles[FIGURE_CAPTION_STYLE]
                _clear_paragraph_direct_formatting(p)
                for r in p.runs:
                    _clear_run_direct_formatting(r)


def _set_table_nil_borders(table) -> None:
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        border = OxmlElement(f"w:{edge}")
        border.set(qn("w:val"), "nil")
        borders.append(border)
    table._tbl.tblPr.insert_element_before(
        borders, "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook"
    )


def _add_minimal_cell_paragraph(cell) -> None:
    p = cell.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = Pt(1)
    run = p.add_run()
    run.font.size = Pt(1)


def _place_figure_groups(doc, groups, content_width_twips, figure_group_cols=None):
    """Move already styled images, captions and bookmarks into borderless Word tables."""
    cols_iter = iter(figure_group_cols or [])
    for entry in groups:
        if len(entry) == 3:
            panels, total, explicit_cols = entry
        else:
            panels, total = entry
            explicit_cols = None
        if not panels:
            continue
        if explicit_cols is None:
            raw_cols = next(cols_iter, None)
        else:
            raw_cols = explicit_cols
        try:
            columns = max(1, min(6, int(raw_cols))) if raw_cols is not None else 2
        except (TypeError, ValueError):
            columns = 2

        has_captions = any(caption is not None for _, caption in panels)
        row_stride = 2 if has_captions else 1
        panel_rows = (len(panels) + columns - 1) // columns
        total_rows = panel_rows * row_stride + (1 if total is not None else 0)
        table = doc.add_table(rows=total_rows, cols=columns)
        panels[0][0].addprevious(table._tbl)
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        table.autofit = False
        width = content_width_twips // columns
        padding = 45
        for column in table.columns:
            column.width = Twips(width)
        _set_table_nil_borders(table)

        for index, row in enumerate(table.rows):
            row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
            is_picture_row = (index < panel_rows * row_stride) and (index % row_stride == 0)
            for cell in row.cells:
                cell.width = Twips(width)
                _set_cell_margins(cell, top=0, bottom=0, left=padding, right=padding)
                cell.vertical_alignment = (
                    WD_ALIGN_VERTICAL.BOTTOM if is_picture_row else WD_ALIGN_VERTICAL.TOP
                )
                cell.paragraphs[0].paragraph_format.keep_with_next = (
                    (has_captions and is_picture_row)
                    or (total is not None and index == panel_rows * row_stride - 1)
                )

        def place(cell, element, keep_with_next=False):
            first = cell.paragraphs[0]
            cell._tc.remove(first._p)
            cell._tc.append(element)
            paragraph = cell.paragraphs[0]
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.keep_with_next = keep_with_next

        max_width = int(Twips(max(1, width - padding * 2)))
        for picture, _ in panels:
            for extent in picture.iter(qn("wp:extent")):
                if int(extent.get("cx", "0")) > max_width:
                    _set_drawing_width(extent, max_width)

        remainder = len(panels) % columns
        full_count = len(panels) - remainder if (0 < remainder < columns) else len(panels)

        for index in range(full_count):
            picture, caption = panels[index]
            row_idx, col_idx = divmod(index, columns)
            picture_cell = table.cell(row_idx * row_stride, col_idx)
            place(picture_cell, picture, keep_with_next=has_captions)
            if has_captions and caption is not None:
                caption_cell = table.cell(row_idx * row_stride + 1, col_idx)
                place(caption_cell, caption, keep_with_next=total is not None and row_idx == panel_rows - 1)

        if 0 < remainder < columns:
            last_row = panel_rows - 1
            tail = panels[full_count:]
            if remainder == 1:
                picture, caption = tail[0]
                picture_cell = table.cell(last_row * row_stride, 0).merge(
                    table.cell(last_row * row_stride, columns - 1)
                )
                side_pad = padding + ((columns - 1) * width) // 2
                _set_cell_margins(picture_cell, top=0, bottom=0, left=side_pad, right=side_pad)
                place(picture_cell, picture, keep_with_next=has_captions)
                if has_captions:
                    caption_cell = table.cell(last_row * row_stride + 1, 0).merge(
                        table.cell(last_row * row_stride + 1, columns - 1)
                    )
                    _set_cell_margins(caption_cell, top=0, bottom=0, left=side_pad, right=side_pad)
                    if caption is not None:
                        place(caption_cell, caption, keep_with_next=total is not None)
            else:
                # Center `remainder` (2 <= remainder < columns) panels inside a merged full-width row
                # using a borderless centered inner table whose columns match the main grid width.
                def _place_centered_row(outer_row_idx: int, elements: List[Any], is_pic: bool, keep_next: bool):
                    host = table.cell(outer_row_idx, 0).merge(
                        table.cell(outer_row_idx, columns - 1)
                    )
                    _set_cell_margins(host, top=0, bottom=0, left=0, right=0)
                    lead_p = host.paragraphs[0]._p
                    inner = host.add_table(rows=1, cols=remainder)
                    host._tc.remove(lead_p)
                    inner.alignment = WD_TABLE_ALIGNMENT.CENTER
                    inner.autofit = False
                    _set_table_nil_borders(inner)
                    inner.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
                    for c_idx in range(remainder):
                        inner.columns[c_idx].width = Twips(width)
                        ic = inner.cell(0, c_idx)
                        ic.width = Twips(width)
                        _set_cell_margins(ic, top=0, bottom=0, left=padding, right=padding)
                        ic.vertical_alignment = (
                            WD_ALIGN_VERTICAL.BOTTOM if is_pic else WD_ALIGN_VERTICAL.TOP
                        )
                        el = elements[c_idx]
                        if el is not None:
                            place(ic, el, keep_with_next=keep_next)
                    _add_minimal_cell_paragraph(host)

                _place_centered_row(
                    last_row * row_stride,
                    [pic for pic, _ in tail],
                    is_pic=True,
                    keep_next=has_captions,
                )
                if has_captions:
                    _place_centered_row(
                        last_row * row_stride + 1,
                        [cap for _, cap in tail],
                        is_pic=False,
                        keep_next=total is not None,
                    )

        if total is not None:
            merged = table.cell(panel_rows * row_stride, 0)
            if columns > 1:
                merged = merged.merge(table.cell(panel_rows * row_stride, columns - 1))
            merged.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            place(merged, total)


def _separate_adjacent_tables(doc: Document) -> None:
    # Word combines consecutive tables of the same style without a paragraph between them.
    for table in doc.tables:
        previous = table._tbl.getprevious()
        if previous is None or previous.tag != qn("w:tbl"):
            continue
        separator = doc.add_paragraph()
        separator.paragraph_format.space_before = Pt(0)
        separator.paragraph_format.space_after = Pt(0)
        separator.paragraph_format.line_spacing = Pt(1)
        separator.paragraph_format.keep_with_next = True
        table._tbl.addprevious(separator._p)


def _attach_native_svg_blips(doc: Document, meta: Dict[str, Any]) -> None:
    """
    Attach native original .svg vector parts via Office 2016+ <asvg:svgBlip> inside <a:blip>
    while preserving the 300 DPI PNG fallback for legacy viewers.
    This produces the exact OOXML structure Word creates when inserting an SVG directly.
    """
    svg_originals: Dict[str, str] = meta.get("svg_originals") or {}
    if not svg_originals:
        return

    a_ns = "http://schemas.openxmlformats.org/drawingml/2006/main"
    r_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    asvg_ns = "http://schemas.microsoft.com/office/drawing/2016/SVG/main"
    svg_ext_uri = "{96DAC541-7B7A-43D3-8B79-37D633B846F1}"

    added_svg_rids: Dict[str, str] = {}
    svg_counter = 0

    for blip in doc.element.body.findall(f".//{{{a_ns}}}blip"):
        rid = blip.get(f"{{{r_ns}}}embed")
        if not rid or rid not in doc.part.rels:
            continue
        rel = doc.part.rels[rid]
        try:
            blob = rel.target_part.blob
        except Exception:
            continue
        sha = hashlib.sha256(blob).hexdigest()
        svg_path_str = svg_originals.get(sha)
        if not svg_path_str:
            continue
        svg_path = Path(svg_path_str)
        if not svg_path.is_file():
            continue

        svg_rid = added_svg_rids.get(svg_path_str)
        if not svg_rid:
            try:
                svg_bytes = svg_path.read_bytes()
                svg_counter += 1
                pack_uri = PackURI(f"/word/media/svg_vector_{svg_counter}.svg")
                svg_part = Part(pack_uri, "image/svg+xml", svg_bytes, doc.part.package)
                svg_rid = doc.part.relate_to(svg_part, RT.IMAGE)
                added_svg_rids[svg_path_str] = svg_rid
            except Exception:
                continue

        ext_lst = blip.find(f"{{{a_ns}}}extLst")
        if ext_lst is None:
            ext_lst = parse_xml(f'<a:extLst xmlns:a="{a_ns}"/>')
            blip.append(ext_lst)
        if any(e.get("uri") == svg_ext_uri for e in ext_lst.findall(f"{{{a_ns}}}ext")):
            continue
        ext_el = parse_xml(
            f'<a:ext xmlns:a="{a_ns}" uri="{svg_ext_uri}">'
            f'<asvg:svgBlip xmlns:asvg="{asvg_ns}" xmlns:r="{r_ns}" r:embed="{svg_rid}"/>'
            f"</a:ext>"
        )
        ext_lst.append(ext_el)


def _get_paragraph_or_style_numpr(p, default_ilvl: int) -> Tuple[Optional[str], int]:
    """Return (numId, ilvl) from a paragraph or its style inheritance chain."""
    p_numPr = p._p.find(f"./{qn('w:pPr')}/{qn('w:numPr')}")
    if p_numPr is not None:
        nid_el = p_numPr.find(qn("w:numId"))
        ilvl_el = p_numPr.find(qn("w:ilvl"))
        if nid_el is not None and nid_el.get(qn("w:val")) not in (None, "0"):
            ilvl_v = int(ilvl_el.get(qn("w:val"))) if (ilvl_el is not None and ilvl_el.get(qn("w:val"))) else default_ilvl
            return str(nid_el.get(qn("w:val"))), ilvl_v
    st = p.style
    while st is not None:
        s_numPr = st.element.find(f"./{qn('w:pPr')}/{qn('w:numPr')}")
        if s_numPr is not None:
            nid_el = s_numPr.find(qn("w:numId"))
            ilvl_el = s_numPr.find(qn("w:ilvl"))
            if nid_el is not None and nid_el.get(qn("w:val")) not in (None, "0"):
                ilvl_v = int(ilvl_el.get(qn("w:val"))) if (ilvl_el is not None and ilvl_el.get(qn("w:val"))) else default_ilvl
                return str(nid_el.get(qn("w:val"))), ilvl_v
        st = getattr(st, "base_style", None)
    return None, default_ilvl


def _set_num_lvl_override(num_el, ilvl: int, start_val: int) -> None:
    """Insert or replace <w:lvlOverride w:ilvl='...'><w:startOverride w:val='...'/></w:lvlOverride>."""
    for ov in list(num_el.findall(qn("w:lvlOverride"))):
        if ov.get(qn("w:ilvl")) == str(ilvl):
            num_el.remove(ov)
    lvl_ov = parse_xml(
        f'<w:lvlOverride {nsdecls("w")} w:ilvl="{ilvl}">'
        f'<w:startOverride w:val="{start_val}"/>'
        f"</w:lvlOverride>"
    )
    # Keep lvlOverrides sorted by ilvl after abstractNumId (ECMA-376 CT_Num order)
    existing = num_el.findall(qn("w:lvlOverride"))
    inserted = False
    for ov in existing:
        try:
            if int(ov.get(qn("w:ilvl"), "99")) > ilvl:
                num_el.insert(list(num_el).index(ov), lvl_ov)
                inserted = True
                break
        except ValueError:
            pass
    if not inserted:
        num_el.append(lvl_ov)


_PPR_ELEMENT_ORDER = (
    "pStyle",
    "keepNext",
    "keepLines",
    "pageBreakBefore",
    "framePr",
    "widowControl",
    "numPr",
    "suppressLineNumbers",
    "pBdr",
    "shd",
    "tabs",
    "suppressAutoHyphens",
    "kinsoku",
    "wordWrap",
    "overflowPunct",
    "topLinePunct",
    "autoSpaceDE",
    "autoSpaceDN",
    "bidi",
    "adjustRightInd",
    "snapToGrid",
    "spacing",
    "ind",
    "contextualSpacing",
    "mirrorIndents",
    "suppressOverlap",
    "jc",
    "textDirection",
    "textAlignment",
    "textboxTightWrap",
    "outlineLvl",
    "divId",
    "cnfStyle",
    "rPr",
    "sectPr",
    "pPrChange",
)
_PPR_ORDER_INDEX = {qn(f"w:{name}"): idx for idx, name in enumerate(_PPR_ELEMENT_ORDER)}


def _insert_ppr_child_in_order(pPr, child) -> None:
    """Insert a child element into <w:pPr> at its exact ECMA-376 CT_PPrBase sequence position."""
    target_rank = _PPR_ORDER_INDEX.get(child.tag, len(_PPR_ELEMENT_ORDER))
    for idx, existing in enumerate(list(pPr)):
        existing_rank = _PPR_ORDER_INDEX.get(existing.tag, len(_PPR_ELEMENT_ORDER))
        if existing_rank > target_rank:
            pPr.insert(idx, child)
            return
    pPr.append(child)


def _ensure_numbering_root(doc: Document):
    """Return word/numbering.xml root element, creating the numbering part when absent."""
    try:
        numbering_part = doc.part.numbering_part
        if numbering_part is not None:
            return numbering_part._element
    except Exception:
        pass
    try:
        from docx.opc.constants import CONTENT_TYPE as CT, RELATIONSHIP_TYPE as RT
        from docx.opc.packuri import PackURI
        from docx.parts.numbering import NumberingPart

        xml_bytes = f'<w:numbering {nsdecls("w")}/>'.encode("utf-8")
        part = NumberingPart.load(
            PackURI("/word/numbering.xml"),
            CT.WML_NUMBERING,
            xml_bytes,
            doc.part.package,
        )
        doc.part.relate_to(part, RT.NUMBERING)
        return part._element
    except Exception:
        return None


def _set_style_numpr(style, num_id: str, ilvl: int) -> None:
    s_pPr = style.element.get_or_add_pPr()
    for old_np in list(s_pPr.findall(qn("w:numPr"))):
        s_pPr.remove(old_np)
    # Word's native Heading 1 style omits redundant <w:ilvl w:val="0"/> while Heading 2..6 carry ilvl="1..5"
    ilvl_xml = "" if ilvl == 0 else f'<w:ilvl w:val="{ilvl}"/>'
    num_pr = parse_xml(
        f'<w:numPr {nsdecls("w")}>{ilvl_xml}<w:numId w:val="{num_id}"/></w:numPr>'
    )
    _insert_ppr_child_in_order(s_pPr, num_pr)


def _clear_numpr(el) -> None:
    pPr = el.find(qn("w:pPr"))
    if pPr is None:
        return
    for old_np in list(pPr.findall(qn("w:numPr"))):
        pPr.remove(old_np)


def _set_paragraph_numpr(p, num_id: str, ilvl: int) -> None:
    pPr = p._p.get_or_add_pPr()
    for old_np in list(pPr.findall(qn("w:numPr"))):
        pPr.remove(old_np)
    num_pr = parse_xml(
        f'<w:numPr {nsdecls("w")}><w:ilvl w:val="{ilvl}"/><w:numId w:val="{num_id}"/></w:numPr>'
    )
    _insert_ppr_child_in_order(pPr, num_pr)


def _build_heading_lvl_rpr_xml(hcfg: Dict[str, Any], cn_font: str, en_font: str) -> str:
    h_cn = xml_escape(str(hcfg.get("cn_font") or cn_font))
    h_en = xml_escape(str(hcfg.get("en_font") or en_font))
    h_size_half = max(2, int(round(float(hcfg.get("size_pt", 14)) * 2)))
    h_bold = bool(hcfg.get("bold", True))
    h_color_raw = hcfg.get("color", "#000000")
    bold_xml = "<w:b/><w:bCs/>" if h_bold else '<w:b w:val="0"/><w:bCs w:val="0"/>'
    italic_xml = '<w:i w:val="0"/><w:iCs w:val="0"/>'
    color_xml = "" if _is_transparent(h_color_raw) else f'<w:color w:val="{_hex_clean(str(h_color_raw), "000000")}"/>'
    return (
        "<w:rPr>"
        f'<w:rFonts w:ascii="{h_en}" w:hAnsi="{h_en}" w:eastAsia="{h_cn}" w:cs="{h_en}" w:hint="eastAsia"/>'
        f"{bold_xml}"
        f"{italic_xml}"
        f"{color_xml}"
        f'<w:sz w:val="{h_size_half}"/><w:szCs w:val="{h_size_half}"/>'
        "</w:rPr>"
    )


def _configure_heading_level_starts(
    doc: Document,
    meta: Dict[str, Any],
    rules: Dict[str, Any],
    heading_entries: List[Tuple[int, Any]],
) -> None:
    """
    Configure Word native multi-level heading numbering (Heading 1..6):
    - When `heading_auto_number` is True:
      * Builds an ECMA-376 valid <w:abstractNum> (1 / 1.1 / 1.1.1 / ...) with <w:pStyle w:val="Heading1..6"/>,
        <w:suff w:val="space"/>, zero indent, and per-level heading typography (<w:rPr>).
      * Binds all Heading 1..6 styles in `styles.xml` with <w:numPr> at its valid CT_PPrBase position.
      * Applies per-chapter start overrides (and clones <w:num> on non-contiguous chapter jumps) so
        Word displays exact section numbers and `STYLEREF 1 \\s` resolves cleanly on F9 Update Fields.
    - When `heading_auto_number` is False:
      * Strips any stale heading numbering from Heading 1..6 styles and heading paragraphs so
        original Markdown heading text is preserved verbatim with zero auto-numbering.
    """
    auto_number = bool(rules.get("heading_auto_number", False))

    if not auto_number:
        for lvl in range(1, 7):
            st_name = f"Heading {lvl}"
            if st_name in doc.styles:
                _clear_numpr(doc.styles[st_name].element)
        for _, hp in heading_entries:
            _clear_numpr(hp._p)
        return

    chapter_starts: List[Dict[str, int]] = list(meta.get("chapter_starts") or [])
    if not chapter_starts and meta.get("first_chapter_start"):
        chapter_starts = [{"chap": int(meta["first_chapter_start"]), "sec": 1, "sub": 1}]
    if not chapter_starts:
        chapter_starts = [{"chap": 1, "sec": 1, "sub": 1}]

    def set_initial_numbers(num):
        # The first included chapter may not be chapter 1. Keep the abstract
        # style reusable, overriding only the concrete numbering instance.
        for level, key in enumerate(("chap", "sec", "sub")):
            start = int(chapter_starts[0].get(key) or 1)
            if start > 1 and (level == 0 or len(chapter_starts) == 1):
                _set_num_lvl_override(num, level, start)

    # Group heading paragraphs into chapter blocks (each level-1 heading begins a new chapter block)
    chapters: List[List[Tuple[int, Any]]] = []
    for lvl, p in heading_entries:
        if lvl == 1 or not chapters:
            chapters.append([(lvl, p)])
        else:
            chapters[-1].append((lvl, p))

    try:
        num_root = _ensure_numbering_root(doc)
        if num_root is None:
            return

        # Ensure Heading 1..4 styles exist and resolve their exact w:styleId values
        heading_styles: Dict[int, Any] = {}
        heading_style_ids: Dict[int, str] = {}
        for lvl in range(1, 5):
            st = _ensure_paragraph_style(doc, f"Heading {lvl}", base="Normal")
            heading_styles[lvl] = st
            heading_style_ids[lvl] = st.element.get(qn("w:styleId")) or f"Heading{lvl}"

        # If our own program master numbering (nsid 4D445401) already exists, ensure Heading 1..4
        # stay linked cleanly starting from 1 and clear stale paragraph-level numPr overrides.
        existing_master_abs_id = None
        for abs_el in num_root.findall(qn("w:abstractNum")):
            nsid_el = abs_el.find(qn("w:nsid"))
            if nsid_el is not None and nsid_el.get(qn("w:val")) == "4D445401":
                existing_master_abs_id = abs_el.get(qn("w:abstractNumId"))
                break
        if existing_master_abs_id is not None:
            existing_master_num_id = None
            for nel in num_root.findall(qn("w:num")):
                aid_el = nel.find(qn("w:abstractNumId"))
                if aid_el is not None and aid_el.get(qn("w:val")) == existing_master_abs_id:
                    existing_master_num_id = nel.get(qn("w:numId"))
                    for ov in list(nel.findall(qn("w:lvlOverride"))):
                        nel.remove(ov)
                    set_initial_numbers(nel)
                    break
            if existing_master_num_id is not None:
                for lvl in range(1, 5):
                    _set_style_numpr(heading_styles[lvl], str(existing_master_num_id), lvl - 1)
                for _, hp in heading_entries:
                    _clear_numpr(hp._p)
                return

        def _next_ids() -> Tuple[int, int]:
            used_abs = set()
            for a in num_root.findall(qn("w:abstractNum")):
                try:
                    used_abs.add(int(a.get(qn("w:abstractNumId"), "-1")))
                except ValueError:
                    pass
            used_num = set()
            for n in num_root.findall(qn("w:num")):
                try:
                    used_num.add(int(n.get(qn("w:numId"), "-1")))
                except ValueError:
                    pass
            next_abs = 1
            while next_abs in used_abs:
                next_abs += 1
            next_num = 1
            while next_num in used_num:
                next_num += 1
            return next_abs, next_num

        # Always start document heading numbering from 1 (1 / 1.1 / 1.1.1 / 1.1.1.1) and let Word
        # increment/restart naturally across chapters.
        new_abs_id, new_num_id = _next_ids()
        fonts_cfg = rules.get("fonts") or {}
        cn_font = str(fonts_cfg.get("cn_font") or "宋体")
        en_font = str(fonts_cfg.get("en_font") or "Times New Roman")
        headings_cfg = {int(h["level"]): h for h in rules.get("headings", [])}
        starts = [1, 1, 1, 1, 1, 1, 1, 1, 1]

        lvl_xmls = []
        for ilvl in range(9):
            lvl = ilvl + 1
            lvl_text = ".".join(f"%{j + 1}" for j in range(lvl))
            pstyle_tag = (
                f'<w:pStyle w:val="{xml_escape(heading_style_ids[lvl])}"/>'
                if lvl <= 4
                else ""
            )
            rpr_xml = (
                _build_heading_lvl_rpr_xml(headings_cfg.get(lvl, {}), cn_font, en_font)
                if lvl <= 4
                else '<w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr>'
            )
            lvl_xmls.append(
                f'<w:lvl w:ilvl="{ilvl}">'
                f'<w:start w:val="{starts[ilvl]}"/>'
                f'<w:numFmt w:val="decimal"/>'
                f"{pstyle_tag}"
                f'<w:suff w:val="space"/>'
                f'<w:lvlText w:val="{lvl_text}"/>'
                f'<w:lvlJc w:val="left"/>'
                f'<w:pPr><w:ind w:left="0" w:firstLine="0"/></w:pPr>'
                f"{rpr_xml}"
                f"</w:lvl>"
            )

        abs_el = parse_xml(
            f'<w:abstractNum {nsdecls("w")} w:abstractNumId="{new_abs_id}">'
            f'<w:nsid w:val="4D445401"/>'
            f'<w:multiLevelType w:val="multilevel"/>'
            f'<w:tmpl w:val="4D445402"/>'
            f'{"".join(lvl_xmls)}'
            f"</w:abstractNum>"
        )
        num_el = parse_xml(
            f'<w:num {nsdecls("w")} w:numId="{new_num_id}">'
            f'<w:abstractNumId w:val="{new_abs_id}"/>'
            f"</w:num>"
        )
        first_w_num = num_root.find(qn("w:num"))
        if first_w_num is not None:
            num_root.insert(list(num_root).index(first_w_num), abs_el)
        else:
            num_root.append(abs_el)
        set_initial_numbers(num_el)
        num_root.append(num_el)

        # Link Heading 1..4 styles in styles.xml with <w:numPr> in valid CT_PPrBase order
        for lvl in range(1, 5):
            _set_style_numpr(heading_styles[lvl], str(new_num_id), lvl - 1)

        # Clear any stale paragraph-level numPr so headings cleanly inherit style multilevel numbering
        for _, hp in heading_entries:
            _clear_numpr(hp._p)
    except Exception:
        pass


_OMML_EXOTIC_SPACES_RE = re.compile(r"[\u2000-\u200a\u202f\u205f]")
_OMML_ZERO_WIDTH_RE = re.compile(r"[\u200b\ufeff]")


def _apply_omml_math_styles(
    doc: Document, rules: Dict[str, Any], content_width_twips: int, equation_tables: set
) -> None:
    """
    Configure native Word OMML (<m:oMath> / <m:oMathPara>):
    - Sets document-level <m:mathPr><m:mathFont/> in word/settings.xml to the chosen OpenType Math font.
    - Inline formulas automatically inherit surrounding context size & color (body / table / caption / heading).
    - Block formulas use block_size_pt (or body size), body color, and block_align.
    """
    math_cfg = rules.get("math") or {}
    body_cfg = rules.get("body") or {}
    fonts_cfg = rules.get("fonts") or {}
    tbl_cfg = rules.get("table") or {}
    cap_cfg = rules.get("table_caption") or {}
    headings_cfg = {int(h["level"]): h for h in rules.get("headings", [])}

    math_font = str(math_cfg.get("font") or "Cambria Math").strip() or "Cambria Math"
    cn_font = str(fonts_cfg.get("cn_font") or "宋体").strip() or "宋体"
    body_size = float(body_cfg.get("font_size_pt", 10.5))
    body_color_hex = "" if _is_transparent(body_cfg.get("color")) else _hex_clean(str(body_cfg.get("color") or "#000000"), "000000")
    tbl_size = float(tbl_cfg.get("font_size_pt", 9.5))
    cap_size = float(cap_cfg.get("font_size_pt", 10.5))
    cap_color_hex = "" if _is_transparent(cap_cfg.get("color")) else _hex_clean(str(cap_cfg.get("color") or "#000000"), "000000")

    block_pt = _block_math_size(rules, body_size)
    block_align_str = str(math_cfg.get("block_align") or "center").lower()

    # 1. Document-level default math font in word/settings.xml
    try:
        settings_el = doc.settings.element
        mathPr = settings_el.find(_mqn("mathPr"))
        if mathPr is None:
            mathPr = parse_xml(
                f'<m:mathPr xmlns:m="{M_NS}"><m:mathFont m:val="{math_font}"/></m:mathPr>'
            )
            settings_el.append(mathPr)
        else:
            mf = mathPr.find(_mqn("mathFont"))
            if mf is None:
                mf = parse_xml(f'<m:mathFont xmlns:m="{M_NS}" m:val="{math_font}"/>')
                mathPr.insert(0, mf)
            else:
                mf.set(_mqn("val"), math_font)
    except Exception:
        pass

    # 2. Style every <m:oMath> in body, captions, headings, and tables
    all_omaths = doc.element.body.findall(f".//{_mqn('oMath')}")
    if not all_omaths:
        return

    jc_map = {"left": "left", "center": "center", "right": "right"}
    jc_val = jc_map.get(block_align_str, "center")

    def _resolve_inline_context(omath_el) -> Tuple[float, str]:
        cur = omath_el.getparent()
        p_el = None
        in_table_cell = False
        while cur is not None:
            if cur.tag == qn("w:p") and p_el is None:
                p_el = cur
            if cur.tag == qn("w:tc"):
                in_table_cell = True
                break
            cur = cur.getparent()
        if in_table_cell:
            return (tbl_size, body_color_hex)
        if p_el is not None:
            pPr = p_el.find(qn("w:pPr"))
            pStyle = pPr.find(qn("w:pStyle")) if pPr is not None else None
            st_val = (pStyle.get(qn("w:val")) or "") if pStyle is not None else ""
            if st_val in ("Caption", "表格题注", "图片题注"):
                return (cap_size, cap_color_hex)
            hm = re.search(r"Heading\s*(\d)|标题\s*(\d)", st_val, re.IGNORECASE)
            if hm:
                lvl = int(hm.group(1) or hm.group(2))
                hc = headings_cfg.get(lvl)
                if hc:
                    h_col = "" if _is_transparent(hc.get("color")) else _hex_clean(str(hc.get("color") or "#000000"), "000000")
                    return (float(hc.get("size_pt", body_size)), h_col)
        return (body_size, body_color_hex)

    for omath in all_omaths:
        parent = omath.getparent()
        is_block = parent is not None and parent.tag == _mqn("oMathPara")
        if is_block:
            target_pt, target_color_hex = block_pt, body_color_hex
        else:
            target_pt, target_color_hex = _resolve_inline_context(omath)

        if is_block and parent is not None:
            # Set alignment on <m:oMathParaPr> as well as enclosing <w:pPr>
            om_pr = parent.find(_mqn("oMathParaPr"))
            if om_pr is None:
                om_pr = parse_xml(f'<m:oMathParaPr xmlns:m="{M_NS}"><m:jc m:val="{jc_val}"/></m:oMathParaPr>')
                parent.insert(0, om_pr)
            else:
                om_jc = om_pr.find(_mqn("jc"))
                if om_jc is None:
                    om_jc = parse_xml(f'<m:jc xmlns:m="{M_NS}" m:val="{jc_val}"/>')
                    om_pr.append(om_jc)
                else:
                    om_jc.set(_mqn("val"), jc_val)

            p_el = parent.getparent()
            if p_el is not None and p_el.tag == qn("w:p"):
                available_twips = _math_container_width(p_el, content_width_twips, equation_tables)
                target_pt = _fitted_math_size(omath, target_pt, available_twips)
                pPr = p_el.get_or_add_pPr()
                pPr.get_or_add_jc().set(qn("w:val"), jc_val)
                ind = pPr.get_or_add_ind()
                ind.set(qn("w:firstLineChars"), "0")
                ind.set(qn("w:firstLine"), "0")

                # Give tall structures room to grow even if the surrounding style uses a grid.
                snap = pPr.find(qn("w:snapToGrid"))
                if snap is None:
                    snap = OxmlElement("w:snapToGrid")
                    pPr.insert_element_before(snap, "w:spacing", "w:ind", "w:jc")
                snap.set(qn("w:val"), "0")
                spacing = pPr.get_or_add_spacing()
                spacing.set(qn("w:lineRule"), "auto")
                spacing.set(qn("w:line"), str(round(float(body_cfg.get("line_spacing", 1.25)) * 240)))

        sz_val = str(int(round(target_pt * 2)))

        # Pandoc represents a leading ^\circ as a superscript on a zero-width
        # base. Word shows an input box for that base, so use a degree glyph.
        for script in list(omath.iter(_mqn("sSup"))):
            base = script.find(_mqn("e"))
            exponent = script.find(_mqn("sup"))
            if base is None or exponent is None or len(base) != 1 or len(exponent) != 1:
                continue
            base_run, degree_run = base[0], exponent[0]
            if base_run.tag != _mqn("r") or degree_run.tag != _mqn("r"):
                continue
            base_text, degree_text = base_run.find(_mqn("t")), degree_run.find(_mqn("t"))
            if (base_text is not None and base_text.text == "\u200b"
                    and degree_text is not None and degree_text.text == "\u2218"):
                degree_text.text = "\u00b0"
                script.getparent().replace(script, degree_run)

        # Sanitize exotic Unicode thin/math spaces (U+2009 from LaTeX `\,`, U+2004/U+2005/U+2001)
        # that render as hollow vertical tofu boxes when SimSun/Chinese font fallback is active.
        for mt in omath.findall(f".//{_mqn('t')}"):
            if mt.text:
                fixed_t = _OMML_ZERO_WIDTH_RE.sub("", mt.text)
                fixed_t = _OMML_EXOTIC_SPACES_RE.sub(" ", fixed_t)
                if fixed_t != mt.text:
                    mt.text = fixed_t
                    if fixed_t.startswith(" ") or fixed_t.endswith(" "):
                        mt.set(qn("xml:space"), "preserve")

        for mr in omath.findall(f".//{_mqn('r')}"):
            w_rPr = mr.find(qn("w:rPr"))
            if w_rPr is None:
                w_rPr = OxmlElement("w:rPr")
                m_rPr = mr.find(_mqn("rPr"))
                insert_idx = list(mr).index(m_rPr) + 1 if m_rPr is not None else 0
                mr.insert(insert_idx, w_rPr)

            _set_rfonts(w_rPr, cn_font, math_font)

            sz = w_rPr.find(qn("w:sz"))
            if sz is None:
                sz = OxmlElement("w:sz")
                w_rPr.append(sz)
            sz.set(qn("w:val"), sz_val)

            szCs = w_rPr.find(qn("w:szCs"))
            if szCs is None:
                szCs = OxmlElement("w:szCs")
                w_rPr.append(szCs)
            szCs.set(qn("w:val"), sz_val)

            if target_color_hex:
                c_el = w_rPr.find(qn("w:color"))
                if c_el is None:
                    c_el = OxmlElement("w:color")
                    w_rPr.append(c_el)
                c_el.set(qn("w:val"), target_color_hex)


def _restore_table_structure(table):
    """Turn pipe-table layout metadata into real Word cells and line breaks."""
    spans = []
    for text in table._tbl.xpath(".//w:t"):
        value = text.text or ""
        marker = TABLE_SPANS_MARKER_RE.match(value)
        if marker:
            spans = [tuple(map(int, item.split("X"))) for item in marker[1].split("Z")]
            text.text = value[marker.end():]
            value = text.text
        if TABLE_CELL_BREAK in value:
            first, *rest = value.split(TABLE_CELL_BREAK)
            text.text = first
            previous = text
            for part in rest:
                br = OxmlElement("w:br")
                next_text = deepcopy(text)
                next_text.text = part
                next_text.set(qn("xml:space"), "preserve")
                previous.addnext(br)
                br.addnext(next_text)
                previous = next_text
    if not spans:
        return

    rows = [row.cells for row in table.rows]
    occupied = set()
    merges = []
    for span in spans:
        if len(span) != 4:
            return
        r, c, height, width = span
        if not height or not width or height * width > 5000 or r + height > len(rows):
            return
        if any(c + width > len(row) for row in rows[r:r + height]):
            return
        area = {(y, x) for y in range(r, r + height) for x in range(c, c + width)}
        if area & occupied or any(
            any((node.text or "").strip() or node.tag != qn("w:t")
                for node in rows[y][x]._tc.xpath(".//w:t | .//w:drawing | .//m:oMath | .//w:br"))
            for y, x in area - {(r, c)}
        ):
            return
        occupied.update(area)
        merges.append((rows[r][c], rows[r + height - 1][c + width - 1]))
    for first, last in merges:
        first.merge(last)
    if any(span[0] == 0 and span[2] > 1 for span in spans):
        for repeat in table.rows[0]._tr.xpath("./w:trPr/w:tblHeader"):
            repeat.getparent().remove(repeat)


_HIGHLIGHT_TOKEN_RE = re.compile(
    rf"({re.escape(HIGHLIGHT_START_PREFIX)}([0-9A-F]{{6}})END|{re.escape(HIGHLIGHT_END_MARKER)})"
)

_ORDERED_LIST_STYLE_MAP = {
    "decimal": ("decimal", "%1."),
    "circled": ("decimalEnclosedCircle", "%1"),
    "paren": ("decimal", "(%1)"),
    "full_paren": ("decimal", "（%1）"),
    "bracket": ("decimal", "[%1]"),
    "lower_alpha": ("lowerLetter", "%1."),
}


def _set_run_shading(r_el, fill_hex: str) -> None:
    rPr = r_el.find(qn("w:rPr"))
    if rPr is None:
        rPr = OxmlElement("w:rPr")
        r_el.insert(0, rPr)
    for existing in rPr.findall(qn("w:shd")):
        rPr.remove(existing)
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="{_hex_clean(fill_hex)}"/>')
    rPr.append(shd)


def _apply_highlight_markers_in_paragraph(p_el) -> None:
    """Replace PGHLSTART<HEX>END...PGHLEND markers across runs with native <w:shd> shading."""
    full_text = "".join(t_el.text or "" for t_el in p_el.findall(f".//{qn('w:t')}"))
    if HIGHLIGHT_START_PREFIX not in full_text and HIGHLIGHT_END_MARKER not in full_text:
        return
    active_hex: Optional[str] = None
    for r_el in list(p_el.findall(f"./{qn('w:r')}")):
        t_els = list(r_el.findall(f"./{qn('w:t')}"))
        if len(t_els) != 1:
            continue
        t_el = t_els[0]
        raw = t_el.text or ""
        if HIGHLIGHT_START_PREFIX not in raw and HIGHLIGHT_END_MARKER not in raw:
            if active_hex:
                _set_run_shading(r_el, active_hex)
            continue
        parts: List[Tuple[str, Optional[str]]] = []
        pos = 0
        for m in _HIGHLIGHT_TOKEN_RE.finditer(raw):
            if m.start() > pos:
                parts.append((raw[pos : m.start()], active_hex))
            if m.group(2):
                active_hex = m.group(2).upper()
            else:
                active_hex = None
            pos = m.end()
        if pos < len(raw):
            parts.append((raw[pos:], active_hex))
        if not parts:
            p_el.remove(r_el)
            continue
        anchor = r_el
        for idx, (chunk, fill) in enumerate(parts):
            clone = deepcopy(r_el)
            clone_t = clone.find(f"./{qn('w:t')}")
            if clone_t is not None:
                clone_t.text = chunk
                if chunk.startswith(" ") or chunk.endswith(" "):
                    clone_t.set(qn("xml:space"), "preserve")
                elif qn("xml:space") in clone_t.attrib:
                    del clone_t.attrib[qn("xml:space")]
            if fill:
                _set_run_shading(clone, fill)
            if idx == 0:
                anchor.addprevious(clone)
                p_el.remove(r_el)
            else:
                anchor.addnext(clone)
            anchor = clone


def _apply_highlight_markers(doc: Document) -> None:
    for p_el in doc.element.body.findall(f".//{qn('w:p')}"):
        _apply_highlight_markers_in_paragraph(p_el)


def _configure_ordered_list_styles(
    doc: Document,
    rules: Dict[str, Any],
    body_cfg: Dict[str, Any],
    cn_font: str,
    en_font: str,
) -> None:
    """Apply the configured ordered list style (1., ①, (1), （1）, [1], a.) to Word's numbering.xml."""
    list_cfg = rules.get("list") or {}
    style_key = str(list_cfg.get("ordered_style") or "decimal").strip()
    num_fmt, lvl_text = _ORDERED_LIST_STYLE_MAP.get(style_key, _ORDERED_LIST_STYLE_MAP["decimal"])

    try:
        num_part = doc.part.numbering_part
    except Exception:
        return
    if num_part is None:
        return
    num_root = num_part._element

    # Collect numIds used by non-heading paragraphs.
    body_num_ids = set()
    for p in doc.paragraphs:
        sname = p.style.name if p.style else "Normal"
        if re.fullmatch(r"(?:Heading|标题)\s*\d", sname, re.IGNORECASE):
            continue
        p_numPr = p._p.find(f"./{qn('w:pPr')}/{qn('w:numPr')}")
        if p_numPr is None:
            continue
        nid_el = p_numPr.find(qn("w:numId"))
        if nid_el is not None and nid_el.get(qn("w:val")) not in (None, "0"):
            body_num_ids.add(str(nid_el.get(qn("w:val"))))
    if not body_num_ids:
        return

    abs_ids = set()
    for num_el in num_root.findall(qn("w:num")):
        if str(num_el.get(qn("w:numId"))) in body_num_ids:
            aid_el = num_el.find(qn("w:abstractNumId"))
            if aid_el is not None and aid_el.get(qn("w:val")) is not None:
                abs_ids.add(str(aid_el.get(qn("w:val"))))
    if not abs_ids:
        return

    body_sz_val = str(int(round(float(body_cfg.get("font_size_pt", 12)) * 2)))
    body_color_hex = "" if _is_transparent(body_cfg.get("color")) else _hex_clean(str(body_cfg.get("color") or "#000000"), "000000")

    for abs_el in num_root.findall(qn("w:abstractNum")):
        if str(abs_el.get(qn("w:abstractNumId"))) not in abs_ids:
            continue
        # Never touch the heading numbering definition
        nsid_el = abs_el.find(qn("w:nsid"))
        if nsid_el is not None and nsid_el.get(qn("w:val")) == "4D445401":
            continue
        lvl0 = None
        for lvl_el in abs_el.findall(qn("w:lvl")):
            if lvl_el.get(qn("w:ilvl")) == "0":
                lvl0 = lvl_el
                break
        if lvl0 is None:
            continue
        nf_el = lvl0.find(qn("w:numFmt"))
        if nf_el is None:
            continue
        cur_fmt = str(nf_el.get(qn("w:val")) or "")
        if cur_fmt == "bullet":
            continue
        nf_el.set(qn("w:val"), num_fmt)
        lt_el = lvl0.find(qn("w:lvlText"))
        if lt_el is None:
            lt_el = OxmlElement("w:lvlText")
            lvl0.append(lt_el)
        lt_el.set(qn("w:val"), lvl_text)
        suff_el = lvl0.find(qn("w:suff"))
        if suff_el is None:
            suff_el = OxmlElement("w:suff")
            nf_el.addnext(suff_el)
        suff_el.set(qn("w:val"), "space")
        rPr = lvl0.find(qn("w:rPr"))
        if rPr is None:
            rPr = OxmlElement("w:rPr")
            lvl0.append(rPr)
        _set_rfonts(rPr, cn_font, en_font)
        sz_el = rPr.find(qn("w:sz"))
        if sz_el is None:
            sz_el = OxmlElement("w:sz")
            rPr.append(sz_el)
        sz_el.set(qn("w:val"), body_sz_val)
        sz_cs = rPr.find(qn("w:szCs"))
        if sz_cs is None:
            sz_cs = OxmlElement("w:szCs")
            rPr.append(sz_cs)
        sz_cs.set(qn("w:val"), body_sz_val)
        if body_color_hex:
            c_el = rPr.find(qn("w:color"))
            if c_el is None:
                c_el = OxmlElement("w:color")
                rPr.append(c_el)
            c_el.set(qn("w:val"), body_color_hex)


def postprocess_docx(
    docx_path: Path,
    rules: Dict[str, Any],
    meta: Dict[str, Any],
    source_name: str,
) -> Path:
    """Apply high-craft typography, tables, callouts, headers/footers & images."""
    doc = Document(str(docx_path))

    fonts = rules.get("fonts", {})
    body_cfg = rules.get("body", {})
    headings_cfg = {int(h["level"]): h for h in rules.get("headings", [])}
    auto_number = bool(rules.get("heading_auto_number", False))
    strip_export_spaces = bool(rules.get("strip_export_spaces", True))
    bq_cfg = rules.get("blockquote", {})

    cn_font = fonts.get("cn_font", "微软雅黑")
    en_font = fonts.get("en_font", "Calibri")
    mono_font = fonts.get("mono_font", "Consolas")

    _apply_page_and_hf(doc, rules, meta, source_name)

    sec = doc.sections[0]
    content_width_emu = int(sec.page_width - sec.left_margin - sec.right_margin)
    content_width_twips = int(content_width_emu / 635)  # 1 twip = 635 EMU

    # 1. Walk paragraphs for headings, body, blockquotes, table captions
    counters = [0, 0, 0, 0, 0, 0]
    body_align_str = str(body_cfg.get("align") or "left").lower()
    body_align = _align_from_str(body_align_str)
    indent_chars = float(body_cfg.get("first_line_indent_chars", 0))
    body_size = float(body_cfg.get("font_size_pt", 10.5))
    body_color = _rgb_or_none(body_cfg.get("color", "#1F2937"))
    body_line = float(body_cfg.get("line_spacing", 1.45))
    body_before = float(body_cfg.get("space_before_pt", 0))
    body_before_unit = str(body_cfg.get("space_before_unit") or "lines")
    body_before_lines = float(body_cfg.get("space_before_lines", 0))
    body_after = float(body_cfg.get("space_after_pt", 6))
    body_after_unit = str(body_cfg.get("space_after_unit") or "lines")
    body_after_lines = float(body_cfg.get("space_after_lines", 0))

    cap_cfg = rules.get("table_caption") or {}
    cap_cn = (cap_cfg.get("cn_font") or "").strip() or cn_font
    cap_en = (cap_cfg.get("en_font") or "").strip() or en_font
    cap_size = float(cap_cfg.get("font_size_pt", 10.5))
    cap_color = _rgb_or_none(cap_cfg.get("color", "#000000"))
    cap_align = _align_from_str(str(cap_cfg.get("align") or "center"))
    cap_before = float(cap_cfg.get("space_before_pt", 6))
    cap_after = float(cap_cfg.get("space_after_pt", 4))
    cap_before_unit = str(cap_cfg.get("space_before_unit") or "lines")
    cap_before_lines = float(cap_cfg.get("space_before_lines", 0.5))
    cap_after_unit = str(cap_cfg.get("space_after_unit") or "lines")
    cap_after_lines = float(cap_cfg.get("space_after_lines", 0.5))

    fcap_cfg = rules.get("figure_caption") or {}
    fcap_cn = (fcap_cfg.get("cn_font") or "").strip() or cn_font
    fcap_en = (fcap_cfg.get("en_font") or "").strip() or en_font
    fcap_size = float(fcap_cfg.get("font_size_pt", 10.5))
    fcap_color = _rgb_or_none(fcap_cfg.get("color", "#000000"))
    fcap_align = _align_from_str(str(fcap_cfg.get("align") or "center"))
    fcap_before = float(fcap_cfg.get("space_before_pt", 4))
    fcap_after = float(fcap_cfg.get("space_after_pt", 8))
    fcap_before_unit = str(fcap_cfg.get("space_before_unit") or "lines")
    fcap_before_lines = float(fcap_cfg.get("space_before_lines", 0.5))
    fcap_after_unit = str(fcap_cfg.get("space_after_unit") or "lines")
    fcap_after_lines = float(fcap_cfg.get("space_after_lines", 0.5))

    # Pre-pass: reset docDefaults, configure all 9 master styles, strip default Heading4 italic,
    # and configure multi-level numbering strictly for Heading 1..4 (demoting Heading 5/6 to Normal).
    _reset_doc_defaults(doc, cn_font, en_font, body_size)
    _configure_master_styles(doc, rules)
    _strip_heading_italic_styles(doc)
    heading_entries: List[Tuple[int, Any]] = []
    heading_lvl_by_pid: Dict[int, int] = {}
    for p in doc.paragraphs:
        sname = p.style.name if p.style else "Normal"
        hm = re.fullmatch(r"(?:Heading|标题)\s*(\d)", sname, re.IGNORECASE)
        if hm:
            lvl = int(hm.group(1))
            if 1 <= lvl <= 4:
                heading_entries.append((lvl, p))
                heading_lvl_by_pid[id(p._p)] = lvl
            else:
                # Ultra-minimal 9-style sheet: demote Heading 5/6 to 正文 (Normal)
                p.style = doc.styles["Normal"]

    has_any_h1 = any(lvl == 1 for lvl, _ in heading_entries)
    _configure_heading_level_starts(doc, meta, rules, heading_entries)
    bm_id_counter = _next_bookmark_id(doc)
    used_bookmarks: set = set()
    sections, bm_id_counter = _register_sections(doc, bm_id_counter, used_bookmarks)
    syntax = Recognition(rules.get("recognition"))
    caption_registry: Dict[Tuple[str, str], Optional[Tuple[str, str]]] = {}
    figure_numbers: Dict[str, str] = {}
    standalone_figures = set()
    table_caption_paragraph_ids = set()
    pending_panels = []
    figure_groups = []
    explicit_group_cols: Optional[int] = None
    explicit_panels: List[Tuple[Any, Any]] = []
    pending_explicit_pic = None
    marker_paragraphs_to_remove = []

    bq_border = str(bq_cfg.get("border_color", "#6366F1"))
    bq_bg = str(bq_cfg.get("bg", "#F8FAFC"))
    bq_text = _rgb_or_none(bq_cfg.get("text_color", "#475569"))
    bq_italic = bool(bq_cfg.get("italic", False))

    for p in doc.paragraphs:
        sname = p.style.name if p.style else "Normal"

        # Explicit non-panel figure-group markers emitted by md_preprocess
        raw_marker_text = p.text.strip()
        if (
            raw_marker_text.startswith(FIGURE_GROUP_START_PREFIX)
            and raw_marker_text.endswith("END")
            and p._p.find(f".//{qn('w:drawing')}") is None
        ):
            cols_str = raw_marker_text[len(FIGURE_GROUP_START_PREFIX) : -3]
            if cols_str.isdigit():
                explicit_group_cols = max(1, min(6, int(cols_str)))
                explicit_panels = []
                pending_explicit_pic = None
                marker_paragraphs_to_remove.append(p._p)
                continue
        if (
            raw_marker_text == FIGURE_GROUP_END_MARKER
            and p._p.find(f".//{qn('w:drawing')}") is None
        ):
            if pending_explicit_pic is not None:
                explicit_panels.append((pending_explicit_pic, None))
                pending_explicit_pic = None
            if explicit_group_cols is not None and len(explicit_panels) >= 2:
                figure_groups.append((explicit_panels, None, explicit_group_cols))
            explicit_group_cols = None
            explicit_panels = []
            marker_paragraphs_to_remove.append(p._p)
            continue

        # Explicit extra/trailing blank line placeholder emitted by md_preprocess
        if p.text.strip() == "MDTBLANKLINE" and p._p.find(f".//{qn('w:drawing')}") is None:
            for r_el in list(p._p.findall(qn("w:r"))):
                p._p.remove(r_el)
            p.style = doc.styles["Normal"]
            _clear_paragraph_direct_formatting(p)
            _set_first_line_indent_chars(p, 0)
            continue

        # Headings 1..4 — strictly style-driven (zero redundant direct paragraph/run overrides)
        lvl = heading_lvl_by_pid.get(id(p._p))
        if lvl is not None:
            if strip_export_spaces:
                _clean_cjk_spaces_in_paragraph(p)

            target_h_style = f"Heading {lvl}"
            if target_h_style in doc.styles:
                p.style = doc.styles[target_h_style]

            # Skip manual prefix only when the generated/attached Word style numbering is real.
            has_native_num = _style_has_native_numbering(p.style)
            if auto_number and not has_native_num and 1 <= lvl <= 4:
                counters[lvl - 1] += 1
                for j in range(lvl, 6):
                    counters[j] = 0
                active_slice = counters[:lvl]
                first_nz = next((idx for idx, v in enumerate(active_slice) if v > 0), 0)
                num_prefix = ".".join(str(v) for v in active_slice[first_nz:]) + " "
                if p.runs:
                    p.runs[0].text = num_prefix + p.runs[0].text
                else:
                    p.add_run(num_prefix)

            _clear_paragraph_direct_formatting(p)
            for r in p.runs:
                _clear_run_direct_formatting(r)
            continue

        # Blockquotes — map onto Normal with minimal local left-bar/shading (no extra style)
        if sname in ("Block Text", "Quote"):
            if strip_export_spaces:
                _clean_cjk_spaces_in_paragraph(p)
            p.style = doc.styles["Normal"]
            _clear_paragraph_direct_formatting(p)
            p.paragraph_format.left_indent = Cm(0.5)
            p.paragraph_format.right_indent = Cm(0.3)
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(6)
            _set_first_line_indent_chars(p, 0)
            _set_p_shading(p, bq_bg)
            _set_p_borders(p, left=("single", 18, bq_border), space=8)
            for r in p.runs:
                _clear_run_direct_formatting(r, keep_bold=True)
                if bq_text is not None:
                    r.font.color.rgb = bq_text
                if bq_italic:
                    r.font.italic = True
            continue

        # Table & Figure captions matched via regex (e.g. "表 2-2 参数汇总", "图 2-1 ...")
        # Rebuilt strictly on 表格题注 / 图片题注 with Bookmark + STYLEREF 1 + SEQ field codes
        stripped_text = p.text.strip()
        has_drawing = p._p.find(f".//{qn('w:drawing')}") is not None
        cap_match = None if has_drawing else syntax.caption(stripped_text)
        if cap_match is not None:
            is_group_caption = stripped_text.startswith(GROUP_CAP)
            marker = GROUP_CAP if is_group_caption else CAP
            p.runs[0].text = p.runs[0].text[len(marker):]
            fam, kind, seq_name = syntax.family(cap_match.group(1))
            norm_num = re.sub(r"[—–]", "-", cap_match.group(3))
            is_tbl_cap = kind == "tbl"
            raw_panel = cap_match["panel"] if not is_tbl_cap else None
            panel = figure_panels(raw_panel)[0] if raw_panel else ""
            if panel:
                pending_panels.append((p._p.getprevious(), p._p))
            elif is_group_caption:
                if pending_panels and all(picture is not None and picture.find(f".//{qn('w:drawing')}") is not None
                                          for picture, _ in pending_panels):
                    figure_groups.append((pending_panels, p._p, None))
                pending_panels = []
            elif explicit_group_cols is not None and not is_tbl_cap and pending_explicit_pic is not None:
                explicit_panels.append((pending_explicit_pic, p._p))
                pending_explicit_pic = None
            bm_name = _deterministic_bookmark_name(kind, norm_num + panel, used_bookmarks)
            bm_id = bm_id_counter
            bm_id_counter += 1
            group_bookmark = None
            existing_number = None
            if not is_tbl_cap and not panel:
                existing_number = figure_numbers.get(norm_num)
                if existing_number is None:
                    figure_numbers[norm_num] = bm_name
                elif norm_num in standalone_figures:
                    existing_number = None
            display_label_num = _rewrite_caption_with_seq_bookmark(
                doc=doc,
                p=p,
                match=cap_match,
                bookmark_id=bm_id,
                bookmark_name=bm_name,
                seq_name=seq_name,
                cap_size=cap_size if is_tbl_cap else fcap_size,
                cap_color=cap_color if is_tbl_cap else fcap_color,
                cap_cn=cap_cn if is_tbl_cap else fcap_cn,
                cap_en=cap_en if is_tbl_cap else fcap_en,
                cap_align=cap_align if is_tbl_cap else fcap_align,
                cap_before=cap_before if is_tbl_cap else fcap_before,
                cap_after=cap_after if is_tbl_cap else fcap_after,
                is_table_caption=is_tbl_cap,
                strip_export_spaces=strip_export_spaces,
                cap_before_unit=cap_before_unit if is_tbl_cap else fcap_before_unit,
                cap_before_lines=cap_before_lines if is_tbl_cap else fcap_before_lines,
                cap_after_unit=cap_after_unit if is_tbl_cap else fcap_after_unit,
                cap_after_lines=cap_after_lines if is_tbl_cap else fcap_after_lines,
                existing_number_bookmark=existing_number,
                group_bookmark=group_bookmark,
            )
            key = (fam, norm_num + panel)
            if not is_tbl_cap and not panel and norm_num not in standalone_figures:
                standalone_figures.add(norm_num)
                caption_registry[key] = (bm_name, display_label_num)
            else:
                caption_registry[key] = None if key in caption_registry else (bm_name, display_label_num)
            if group_bookmark:
                caption_registry[(fam, norm_num)] = (group_bookmark[1], display_label_num.rsplit(" ", 1)[0])
            if is_tbl_cap:
                table_caption_paragraph_ids.add(id(p._p))
            continue

        # Pandoc-emitted figure/table captions not caught by regex
        if sname in (TABLE_CAPTION_STYLE, "Table Caption"):
            if TABLE_CAPTION_STYLE in doc.styles:
                p.style = doc.styles[TABLE_CAPTION_STYLE]
            _clear_paragraph_direct_formatting(p)
            for r in p.runs:
                _clear_run_direct_formatting(r)
            continue
        if sname in (FIGURE_CAPTION_STYLE, "Image Caption", "Caption"):
            if FIGURE_CAPTION_STYLE in doc.styles:
                p.style = doc.styles[FIGURE_CAPTION_STYLE]
            _clear_paragraph_direct_formatting(p)
            for r in p.runs:
                _clear_run_direct_formatting(r)
            if explicit_group_cols is not None and pending_explicit_pic is not None:
                explicit_panels.append((pending_explicit_pic, p._p))
                pending_explicit_pic = None
            continue

        if explicit_group_cols is not None and has_drawing:
            if pending_explicit_pic is not None:
                explicit_panels.append((pending_explicit_pic, None))
            pending_explicit_pic = p._p

        # Body & list paragraphs — unify strictly onto 正文 (Normal) with zero redundant direct formatting
        is_list = sname.startswith("List") or p._p.find(f".//{qn('w:numPr')}") is not None
        if strip_export_spaces:
            _clean_cjk_spaces_in_paragraph(p)

        p.style = doc.styles["Normal"]
        _clear_paragraph_direct_formatting(p, keep_numpr=is_list)
        if is_list or (not stripped_text and not has_drawing):
            # Lists and blank spacer paragraphs must not inherit Normal's 2-char first-line indent
            _set_first_line_indent_chars(p, 0)

        for r in p.runs:
            r_style = r.style.name if r.style else ""
            if "Verbatim" in r_style or "Code" in r_style:
                _clear_run_direct_formatting(r, keep_bold=True)
                _set_rfonts(r._r.get_or_add_rPr(), cn_font, mono_font)
                r.font.size = Pt(max(8.0, body_size - 1.0))
                shd = parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="F1F5F9"/>')
                r._r.get_or_add_rPr().append(shd)
            else:
                _clear_run_direct_formatting(r, keep_bold=True, keep_italic=True)

    # 1a. Wrap display equations that carried \tag{...} in borderless right-numbered Word tables
    eq_registry, eq_table_ids, bm_id_counter = _rewrite_numbered_display_equations(
        doc=doc,
        meta=meta,
        rules=rules,
        content_width_twips=content_width_twips,
        bm_id_counter=bm_id_counter,
        body_size=body_size,
        used_bookmarks=used_bookmarks,
    )

    _resolve_marked_references(doc, caption_registry, eq_registry, sections, auto_number)
    _resolve_marked_bibliography_definitions(doc)
    if has_any_h1 and auto_number and (caption_registry or eq_registry or sections):
        _enable_update_fields_on_open(doc)

    # 2. Format standard tables (skipping borderless numbered-equation layout tables)
    table_colwidths = meta.get("table_colwidths") or []
    data_table_idx = 0
    for table in doc.tables:
        if table._tbl in eq_table_ids:
            continue
        col_pct = table_colwidths[data_table_idx] if data_table_idx < len(table_colwidths) else None
        data_table_idx += 1
        _format_table(table, rules, content_width_twips, col_widths_pct=col_pct)
        _restore_table_structure(table)

    for marker_p in marker_paragraphs_to_remove:
        parent = marker_p.getparent()
        if parent is not None:
            parent.remove(marker_p)

    # 3. Scale & align images + captions, and embed native original .svg vectors alongside PNG fallbacks
    _scale_images(
        doc,
        rules,
        content_width_emu,
        table_caption_paragraph_ids=table_caption_paragraph_ids,
    )
    _place_figure_groups(
        doc,
        figure_groups,
        content_width_twips,
        figure_group_cols=meta.get("figure_group_cols"),
    )
    _set_picture_aspect_locks(doc, bool((rules.get("image") or {}).get("lock_aspect_ratio", True)))
    _attach_native_svg_blips(doc, meta)

    # 4. Style native Word OMML equations (<m:oMath> / <m:oMathPara>) & document mathPr font
    _apply_omml_math_styles(doc, rules, content_width_twips, eq_table_ids)

    # 4a. Apply inline text color mask / highlight shading and ordered list numbering styles
    _apply_highlight_markers(doc)
    _configure_ordered_list_styles(doc, rules, body_cfg, cn_font, en_font)

    # 5. Final pass: enforce strictly 9 program-owned paragraph styles and prune all extra Pandoc/Word styles
    _curate_quick_style_gallery(doc, rules, prune_extra_styles=True)
    _separate_adjacent_tables(doc)

    doc.save(str(docx_path))
    return docx_path
