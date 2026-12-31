"""Recognize explicit source spans before Markdown formatting is removed."""
import json
import re
from pathlib import Path

DEFAULTS = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
CAP = "MDTCAPTIONSTART"
GROUP_CAP = "MDTGROUPCAPSTART"
BIB_DEF = "MDTBIBDEFSTART"
REF = re.compile(r"MDTXREF([0-9a-f]+)ENDMDT")
SECTION = re.compile(r"MDTSECTION(\d+(?:X\d+)+)ENDMDT")
FIGURE_PANEL = r"[（(][a-z][）)]"
STANDALONE_IMAGE = re.compile(r"!\[((?:\\.|[^\]\\])*)\](\((?:[^()\r\n]|\([^()\r\n]*\))+\)(?:\{[^{}]*\})?)")
PROTECTED = re.compile(
    r"\\.|!\[\[.*?\]\]|!?\[(?:[^\[\]]|\[[^\]]*\])*\](?:\((?:[^()]|\([^)]*\))*\)|\[[^\]]*\])"
    r"|!\[[^\]]*\]|<[^>]+>|https?://\S+|\[\^[^\]]+\]|\[@[^\s\]][^\]]*\]"
)


def literal(s):
    return re.sub(r"(?:\\ )+", lambda _: r"[ \t]+", re.escape(s))


def figure_panels(text):
    return [f"({letter.lower()})" for letter in re.findall(r"[（(]([a-z])[）)]", text, re.I)]


def section_marker(num):
    return "MDTSECTION" + num.replace(".", "X") + "ENDMDT"


def file_section(path):
    return re.match(r"^(\d+\.\d+)[_ \-]+(.+)$", path.stem)


def unpack_reference(m):
    try:
        data = json.loads(bytes.fromhex(m[1]).decode())
        if len(data) == 5 and all(isinstance(x, str) for x in data):
            return data
    except (ValueError, TypeError):
        pass
    return None


class Recognition:
    def __init__(self, config=None, source=""):
        cfg = {**DEFAULTS, **(config or {})}
        self.enabled = cfg.get("enabled", True) is not False
        if not self.enabled:
            self.figures = set()
            self.definitions = set()
            self.caption_re = None
            self.figure_captions = []
            self.table_captions = []
            self.refs = []
            self.bib_ref = None
            self.bib_def = None
            return
        def words(key):
            return re.split(r"[\s,，]+", cfg[key].strip(" ,，"))
        def labels(key):
            return "|".join(map(re.escape, sorted(words(key), key=len, reverse=True)))
        self.figures = {w.lower() for w in words("figures")}
        self.definitions = {x.casefold() for x in re.findall(r"(?m)^ {0,3}\[([^\]]+)\]:", source)}
        fig, tbl, eq = labels("figures"), labels("tables"), labels("equations")
        num = r"\d+(?:[" + re.escape(cfg["separators"]) + r"]\d+)*"
        self.caption_re = re.compile(rf"({fig}|{tbl})([ \t]*)({num})([ \t]*(?P<panel>{FIGURE_PANEL})?.*)", re.I)

        def captions(key, slot, names, panel):
            legacy = f"**{slot} {{标题}}**"
            result = []
            for template in cfg[key]:
                if template == legacy:
                    template = DEFAULTS[key][0]
                elif key == "tableCaptions" and not template.startswith("!["):
                    template = f"![{template}]"
                pattern = literal(template).replace(re.escape(slot), rf"({names})[ \t]*({num})({panel})")
                result.append(re.compile(pattern.replace(re.escape("{标题}"), r"(\S(?:.*\S)?)"), re.I))
            return result

        self.figure_captions = captions("figureCaptions", "{图号}", fig, rf"(?:[ \t]*{FIGURE_PANEL})?")
        self.table_captions = captions("tableCaptions", "{表号}", tbl, "")
        core = (rf"(?:(?P<label>{fig}|{tbl})[ \t]*(?P<num>{num})(?P<sub>(?:[ \t]*{FIGURE_PANEL})*)"
                rf"|(?P<eq>{eq})[ \t]*(?:\((?P<en>{num})\)|（(?P<cn>{num})）)"
                r"|节[ \t]*(?P<sec>\d+(?:\.\d+)+))")
        self.refs = [re.compile(literal(t).replace(re.escape("{引用}"), core), re.I)
                     for t in cfg["references"]]
        bib_ref_tpl = str(cfg.get("bibliographyReference") or DEFAULTS["bibliographyReference"])
        bib_ref_pat = literal(bib_ref_tpl).replace(re.escape("{参考文献序号}"), r"([ \t]*[0-9]+[ \t]*)")
        self.bib_ref = re.compile(bib_ref_pat, re.I)
        bib_def_tpl = str(cfg.get("bibliographyDefinition") or DEFAULTS["bibliographyDefinition"]).strip().replace(r"\:", ":")
        bib_def_pat = (
            literal(bib_def_tpl)
            .replace(":", r"\\?:")
            .replace(re.escape("{序号}"), r"([0-9]+)")
            .replace(re.escape("{引用内容}"), r"(.+?)")
        )
        self.bib_def = re.compile(r"^" + bib_def_pat + r"$", re.I)

    def bibliography_definition(self, line):
        if not self.enabled or self.bib_def is None or line.startswith(("    ", "\t")):
            return None
        match = self.bib_def.fullmatch(line.strip())
        if not match:
            return None
        content = match[2].strip()
        return (match[1], content) if content else None

    def family(self, label):
        return ("图", "fig", "图") if label.lower() in self.figures else ("表", "tbl", "表")

    def caption(self, text):
        if not self.enabled or self.caption_re is None:
            return None
        for marker in (CAP, GROUP_CAP):
            if text.startswith(marker):
                return self.caption_re.fullmatch(text[len(marker):])
        return None

    def _match_caption(self, text, patterns):
        for pattern in patterns:
            match = pattern.fullmatch(text)
            if match and not re.search(r"\*\*.+\*\*", match[4]):
                return match
        return None

    def expand_lines(self, lines, show_image_caption=True):
        if not self.enabled:
            return lines

        result = []
        group = None
        for line in lines:
            text = line.strip()
            if not text:
                result.append(line)
                continue
            indented = line.startswith(("    ", "\t"))
            image = STANDALONE_IMAGE.fullmatch(text) if not indented else None
            panel = self._match_caption(image[1], self.figure_captions) if image else None
            panel_number = re.sub(r"[—–]", "-", panel[2]) if panel and panel[3] else None
            if group and panel_number != group[0]:
                marker = re.fullmatch(r"!\[(.+)\]", text) if not indented and not image else None
                title = self._match_caption(marker[1], self.figure_captions) if marker else None
                if title and not title[3] and re.sub(r"[—–]", "-", title[2]) == group[0]:
                    if show_image_caption:
                        result.append(f"\n{GROUP_CAP}{title[1]} {title[2]} {title[4]}\n")
                    group = None
                    continue
                if show_image_caption:
                    result.append(f"\n{GROUP_CAP}{group[1]} {group[2]}\n")
                group = None
            if panel_number:
                group = (panel_number, panel[1], panel[2])
            result.append(self.expand(line, show_image_caption))
        if group and show_image_caption:
            result.append(f"\n{GROUP_CAP}{group[1]} {group[2]}\n")
        return result

    def is_link(self, token):
        return token.startswith("[") and token.endswith("]") and token[1:-1].casefold() in self.definitions

    def expand(self, line, show_image_caption=True):
        if not self.enabled:
            return line
        stripped = line.strip()
        if line.startswith(("    ", "\t")):
            return line
        bib_entry = self.bibliography_definition(line)
        if bib_entry:
            num, content = bib_entry
            return f"{BIB_DEF}[{num}] {content}"
        if re.match(r"^(?:#{1,6}\s|\[[^]]+\]:)", stripped):
            return line
        image = STANDALONE_IMAGE.fullmatch(stripped)
        m = self._match_caption(image[1], self.figure_captions) if image else self._match_caption(stripped, self.table_captions)
        if m:
            marker = f"{CAP}{m[1]}{m[2]}{(' ' + m[3].strip()) if m[3] else ''} {m[4]}"
            if image and not show_image_caption:
                return line
            image_line = f"![]{image[2]}\n\n" if image else ""
            return f"\n{image_line}{marker}\n"
        def replace(m):
            if self.is_link(m[0]):
                return m[0]
            if m["sec"]:
                kind, num, label = "sec", m["sec"], "节"
            elif m["eq"]:
                kind, num, label = "eq", m["en"] or m["cn"], m["eq"]
            else:
                kind, num, label = self.family(m["label"])[1], m["num"], m["label"]
            if m["sub"] and kind != "fig":
                return m[0]
            data = [kind, num, label, "".join(figure_panels(m["sub"] or "")), m[0]]
            return "MDTXREF" + json.dumps(data, ensure_ascii=False).encode().hex() + "ENDMDT"
        def replace_bib(m):
            raw = m[0]
            if not raw.startswith("[^") and self.is_link(raw):
                return raw
            num = m[1].strip()
            if not num:
                return raw
            data = ["bib", num, f"[{num}]", "", raw]
            return "MDTXREF" + json.dumps(data, ensure_ascii=False).encode().hex() + "ENDMDT"
        def prose(text):
            for pattern in self.refs:
                text = pattern.sub(replace, text)
            if self.bib_ref is not None:
                text = self.bib_ref.sub(replace_bib, text)
            return text
        start, parts = 0, []
        for m in PROTECTED.finditer(line):
            parts.append(prose(line[start:m.start()]))
            token = m[0]
            if token.startswith("[^") and self.bib_ref is not None and self.bib_ref.fullmatch(token):
                parts.append(self.bib_ref.sub(replace_bib, token))
            else:
                pair = re.fullmatch(r"\[([^\]]*)\]\[([^\]]*)\]", token)
                if pair and self.bib_ref is not None and (pair[1].startswith("^") or pair[2].startswith("^")):
                    parts.append(self.bib_ref.sub(replace_bib, token))
                else:
                    parts.append(token)
            start = m.end()
        return "".join(parts) + prose(line[start:])
