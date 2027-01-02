from __future__ import annotations

import copy
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn


ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "engine"
if str(ENGINE) not in sys.path:
    sys.path.insert(0, str(ENGINE))

from cli import convert_md_to_docx, find_pandoc  # noqa: E402
from docx_builder import build_reference_docx  # noqa: E402
from md_preprocess import strip_html_comments_preserve_layout  # noqa: E402
from rules import default_md_to_word_rules, deep_merge  # noqa: E402


def _has_bottom_border(p_el) -> bool:
    for p_bdr in p_el.findall(f"./{{{p_el.nsmap['w']}}}pPr/{{{p_el.nsmap['w']}}}pBdr"):
        for bottom in p_bdr.findall(qn("w:bottom")):
            if (bottom.get(qn("w:val")) or "none").lower() not in ("none", "nil"):
                return True
    return False


def _spacing_val(p_el, attr: str):
    pPr = p_el.find(qn("w:pPr"))
    spacing = pPr.find(qn("w:spacing")) if pPr is not None else None
    return spacing.get(qn(f"w:{attr}")) if spacing is not None else None


class EngineTemplateTests(unittest.TestCase):
    def test_plain_note_does_not_gain_a_heading_but_chapter_fields_keep_their_anchor(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for index, (body, needs_heading) in enumerate([
                ("正文第一段。\r\n\r\n第二段。", False),
                (r"$$x=1 \tag{1-1}$$", True),
                ("![表 1-1 参数]\n\n| 列名 |\n| --- |\n| 数值 |", True),
            ]):
                source = root / f"note{index}.md"
                source.write_text(body, encoding="utf-8")
                out = source.with_suffix(".docx")
                convert_md_to_docx(source, out, default_md_to_word_rules(), find_pandoc())
                doc = Document(out)
                self.assertEqual(any(p.style.name == "Heading 1" for p in doc.paragraphs), needs_heading)
                if not needs_heading:
                    self.assertEqual([p.text for p in doc.paragraphs], ["正文第一段。", "第二段。"])

    def test_display_equations_use_available_width_and_preserve_aligned_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "equations.md"
            medium = "+".join(f"x_{{{i}}}" for i in range(1, 15))
            wide = "+".join(rf"\frac{{x_{{{i}}}}}{{y_{{{i}}}^2}}" for i in range(1, 21))
            source.write_text(
                "$$x=1 \\tag{1}$$\n\n"
                f"$$y={medium} \\tag{{2}}$$\n\n"
                rf"$$\begin{{aligned}} z &= {wide} \\ &\qquad + \frac{{42}}{{99}} \end{{aligned}} \tag{{3}}$$"
                "\n\n见[@ 式（3）]。\n",
                encoding="utf-8",
            )
            out = source.with_suffix(".docx")
            convert_md_to_docx(source, out, default_md_to_word_rules(), find_pandoc())

            doc = Document(out)
            short, medium, aligned = doc.tables
            self.assertEqual([len(table.columns) for table in doc.tables], [3, 2, 2])
            self.assertEqual(short.cell(0, 2).text, "(1)")
            self.assertEqual({node.get(qn("w:val")) for node in medium._tbl.iter(qn("w:sz"))}, {"24"})
            for table, number in ((medium, "2"), (aligned, "3")):
                self.assertEqual(table.cell(0, 1).text, f"({number})")
                self.assertEqual(_spacing_val(table.cell(0, 0).paragraphs[0]._p, "lineRule"), "auto")
            array = next(aligned._tbl.iter(qn("m:eqArr")))
            self.assertEqual(len(array.findall(qn("m:e"))), 2)
            self.assertIn("99", [node.text for node in array.iter(qn("m:t"))])
            sizes = {int(node.get(qn("w:val"))) for node in array.iter(qn("w:sz"))}
            self.assertEqual(len(sizes), 1)
            self.assertLess(next(iter(sizes)), 24)
            self.assertIn("REF _Ref_eq_3", doc.element.xml)

    def test_export_sets_word_aspect_lock_for_standalone_and_grouped_pictures(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            image = root / "pic.png"
            Image.new("RGB", (160, 80), "white").save(image)
            source = root / "pictures.md"
            source.write_text(
                "![图 1-1 单图](pic.png)\n\n"
                "![图 1-2 (a) 子图甲](pic.png)\n\n![图 1-2 (b) 子图乙](pic.png)\n\n"
                "![图 1-2 组合图]\n",
                encoding="utf-8",
            )
            out = source.with_suffix(".docx")
            for locked in (True, False):
                with self.subTest(locked=locked):
                    rules = default_md_to_word_rules()
                    if not locked:
                        rules["image"]["lock_aspect_ratio"] = False
                    convert_md_to_docx(source, out, rules, find_pandoc())
                    doc = Document(out)
                    expected = "1" if locked else "0"
                    self.assertEqual(len(doc.inline_shapes), 3)
                    for shape in doc.inline_shapes:
                        for tag in ("a:graphicFrameLocks", "a:picLocks"):
                            self.assertEqual(shape._inline.find(f".//{qn(tag)}").get("noChangeAspect"), expected)
                        self.assertAlmostEqual(shape.width / shape.height, 2.0, places=3)

    def test_export_separates_data_table_and_adjacent_figure_groups(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            Image.new("RGB", (160, 80), "white").save(root / "pic.png")
            source = root / "tables.md"
            source.write_text(
                "![表 1-1 参数表]\n\n| 参数 | 值 |\n| --- | --- |\n| 甲 | 1 |\n\n"
                "![图 1-1 (a) 子图甲](pic.png){width=48%}\n\n"
                "![图 1-1 (b) 子图乙](pic.png){width=48%}\n\n![图 1-1 第一组]\n\n"
                "![图 1-2 (a) 子图丙](pic.png)\n\n"
                "![图 1-2 (b) 子图丁](pic.png)\n\n![图 1-2 第二组]\n\n正文。\n",
                encoding="utf-8",
            )
            out = source.with_suffix(".docx")
            convert_md_to_docx(source, out, default_md_to_word_rules(), find_pandoc())

            data, first_group, second_group = Document(out).tables
            self.assertEqual(len(data.rows), 2)
            for preceding, group, title in (
                (data, first_group, "第一组"), (first_group, second_group, "第二组")
            ):
                separator = group._tbl.getprevious()
                self.assertEqual(separator.tag, qn("w:p"))
                self.assertEqual(separator.getprevious(), preceding._tbl)
                self.assertEqual(_spacing_val(separator, "lineRule"), "exact")
                self.assertEqual(_spacing_val(separator, "line"), "20")
                self.assertEqual(len(list(group._tbl.iter(qn("w:drawing")))), 2)
                self.assertIn(title, group.rows[-1].cells[0].text)

    def test_structured_references_and_word_targets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            one, two = root / "2.1_方法.md", root / "2.2_结果.md"
            Image.new("RGB", (160, 80), "white").save(root / "pic.png")
            odd_group = "\n\n".join(f"![图 2-3 ({letter}) 子图 {letter}](pic.png)" for letter in "abcde")
            one.write_text("### 2.1.1 原理\n\n![图 2-1 (a) 轴向网格](pic.png)\n\n![图 2-1 (b) 径向网格](pic.png)\n\n"
                           "![图 2-1 离散参数对温压的影响]\n\n"
                           f"![图 2-2 合成图](pic.png)\n\n{odd_group}\n\n![图 2-3 五张子图]\n\n"
                           "![表 2-1 参数]\n\n| 名称 | 值 |\n| --- | --- |\n| 甲 | 1 |\n\n"
                           "$$\nx=1\n\\tag{2-1}\n$$\n", encoding="utf-8")
            two.write_text("见[@ 图 2-1]、[@ 图 2-1(a)(b)]、[@ 图 2-1 （b）]、[@ 表 2-1]、"
                           "[@ 图 2-2(c)]、[@ 式（2-1）]、[@ 节 2.1]、[@ 节 2.1.1]。\n\n"
                           "普通图2-1 和 **图 2-1**、[图 2-1](https://example.org) 与 \x60[@ 图 2-1]\x60。\n\n"
                           "文献 [@smith2020]，另见[@ 图 8-8]。\n\n"
                           "~~~\n[@ 图 2-1]\n~~~\n", encoding="utf-8")
            for auto in (True, False):
                out = root / "fields.docx"
                rules = default_md_to_word_rules()
                rules["heading_auto_number"] = auto
                convert_md_to_docx(one, out, rules, find_pandoc(),
                    merge_inputs=[{"path": str(one)}, {"path": str(two)}])
                doc = Document(out)
                text = "\n".join(p.text for p in doc.paragraphs)
                self.assertIn("(a)(b)", text)
                self.assertIn("图8-8", text)
                self.assertIn("[@smith2020]", text)
                self.assertNotIn("MDT", text)
                self.assertEqual(text.count("[@ 图 2-1]"), 1)
                refs = [n.text.strip() for n in doc.element.iter(qn("w:instrText")) if n.text.strip().startswith("REF ")]
                for kind in ("fig","tbl","eq"):
                    self.assertTrue(any(f"REF _Ref_{kind}_2_1 " in r for r in refs))
                bookmark_names = {n.get(qn("w:name")) for n in doc.element.iter(qn("w:bookmarkStart"))}
                for panel in ("a", "b"):
                    bookmark = next(name for name in bookmark_names if name.startswith(f"_Ref_fig_2_1_{panel}"))
                    self.assertTrue(any(r.startswith(f"REF {bookmark} ") for r in refs))
                self.assertEqual(doc.element.xml.count("SEQ 图"), 3)
                self.assertTrue(any(r.startswith("REF _Ref_fig_2_2 ") for r in refs))
                if auto:
                    self.assertIn("方法", text)
                    self.assertTrue(any(r.startswith("REF _Ref_sec_2_1 ") and "\\w" in r for r in refs))
                else:
                    self.assertIn('w:anchor="_Ref_sec_2_1"',doc.element.xml)
                layouts = [table for table in doc.tables if next(table._tbl.iter(qn("w:drawing")), None) is not None]
                self.assertEqual([(len(table.columns), len(table.rows)) for table in layouts], [(2, 3), (2, 7)])
                for table, title in zip(layouts, ("离散参数对温压的影响", "五张子图")):
                    borders = table._tbl.tblPr.find(qn("w:tblBorders"))
                    self.assertEqual([edge.get(qn("w:val")) for edge in borders], ["nil"] * 6)
                    total = table.rows[-1].cells[0]
                    self.assertEqual(total._tc.grid_span, len(table.columns))
                    self.assertIn(title, total.text)
                    self.assertEqual(total.paragraphs[0].alignment, WD_ALIGN_PARAGRAPH.CENTER)
                self.assertEqual("".join(layouts[0].cell(1, 0).text.split()), "(a)轴向网格")
                self.assertNotIn("图2-1", layouts[0].cell(1, 0).text)
                self.assertIn("(e)", "".join(layouts[1].cell(5, 0).text.split()))
                self.assertNotIn("图2-3", layouts[1].cell(5, 0).text)
                odd = layouts[1]
                for row in (4, 5):
                    cell = odd.cell(row, 0)
                    self.assertEqual(cell._tc.grid_span, 2)
                    self.assertEqual(cell.paragraphs[0].alignment, WD_ALIGN_PARAGRAPH.CENTER)
                final_picture = next(odd.cell(4, 0)._tc.iter(qn("wp:extent")))
                first_picture = next(odd.cell(0, 0)._tc.iter(qn("wp:extent")))
                self.assertEqual(final_picture.get("cx"), first_picture.get("cx"))
                total_bookmark = next(layouts[0].cell(2, 0)._tc.iter(qn("w:bookmarkStart"))).get(qn("w:name"))
                self.assertTrue(any(r.startswith(f"REF {total_bookmark} ") for r in refs))

    def test_custom_syntax_and_ambiguous_references(self):
        from recognition import Recognition, REF
        syntax = Recognition(dict(references=["[{引用}]","**{引用}**"]), "[图 1-1]: https://a")
        for line in ("[图 1-1]", "![图 1-2](x)", "[图 1-2](url)", "[图 1-2][id]",
                     "普通图1-2", "**图1-2所示**", "\\[图 1-2]", "[@smith2020]"):
            self.assertNotIn("MDTXREF",syntax.expand(line),line)
        self.assertEqual(len(REF.findall(syntax.expand("见[表 1-2]和**图 1-2**"))),2)
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "example.md"
            Image.new("RGB", (160, 80), "white").save(src.parent / "pic.png")
            src.write_text("![【插图1·2 甲】](pic.png)\n\n![【插图1·2 乙】](pic.png)\n\n图1-3 不是题注\n\n"
                           "见【插图1·2】。\n\n[图片占位：图1-4 普通文字]\n",encoding="utf8")
            out = src.with_suffix(".docx")
            rules = default_md_to_word_rules()
            rules["recognition"] = dict(figures="图 插图",separators="-·",
                figureCaptions=["【{图号} {标题}】"],references=["【{引用}】"])
            convert_md_to_docx(src,out,rules,find_pandoc())
            doc = Document(out)
            self.assertEqual(doc.element.xml.count("SEQ 图"),2)
            self.assertIn("【插图1·2】",doc.element.xml)
            self.assertNotIn("REF _Ref_fig",doc.element.xml)
            self.assertIn("图片占位",doc.element.xml)

    def test_default_master_is_program_owned(self) -> None:
        rules = default_md_to_word_rules()
        self.assertEqual(rules["preset_id"], "default_master")
        self.assertTrue(rules["heading_auto_number"])
        self.assertEqual(rules["body"]["font_size_pt"], 12, "默认正文应为小四（12 pt）")
        self.assertNotIn("reference_docx", rules)
        for heading in rules["headings"]:
            self.assertNotIn("bottom_border", heading)
            self.assertEqual(heading["space_before_unit"], "lines")
            self.assertEqual(heading["space_after_unit"], "lines")
        for key in ("table_caption", "figure_caption"):
            self.assertIn("space_before_pt", rules[key])
            self.assertIn("space_after_pt", rules[key])
            self.assertEqual(rules[key]["space_before_unit"], "lines")
            self.assertEqual(rules[key]["space_after_unit"], "lines")
            self.assertIn("space_before_lines", rules[key])
            self.assertIn("space_after_lines", rules[key])
            self.assertIn(rules[key]["align"], ("left", "center", "right", "justify"))
        for key in ("body", "image"):
            self.assertEqual(rules[key]["space_before_unit"], "lines")
            self.assertEqual(rules[key]["space_after_unit"], "lines")

    def test_generated_master_ignores_existing_legacy_docx(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            foreign = tmp_path / "foreign-master.docx"
            decoy = Document()
            decoy.styles["Normal"].font.name = "Arial Black"
            decoy.sections[0].header.paragraphs[0].text = "FOREIGN MASTER SHOULD NEVER BE USED"
            decoy.styles["Heading 1"].paragraph_format.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            decoy.save(foreign)

            rules = default_md_to_word_rules()
            rules["reference_docx"] = str(foreign)
            rules["template_has_native_numbering"] = True
            rules["headings"][0]["bottom_border"] = True
            rules["table_caption"].update(
                align="left",
                space_before_unit="pt",
                space_before_pt=17,
                space_after_unit="pt",
                space_after_pt=11,
            )
            rules["figure_caption"].update(
                align="right",
                space_before_unit="pt",
                space_before_pt=13,
                space_after_unit="pt",
                space_after_pt=9,
            )

            out = tmp_path / "generated-master.docx"
            build_reference_docx(rules, out, {"title": "t"}, "sample")
            generated = Document(out)

            header_text = " ".join(p.text for p in generated.sections[0].header.paragraphs)
            self.assertNotIn("FOREIGN MASTER", header_text)
            normal = generated.styles["Normal"]
            self.assertEqual(normal.font.name, "Times New Roman")
            self.assertEqual(normal.element.rPr.rFonts.get(qn("w:eastAsia")), "宋体")
            heading = generated.styles["Heading 1"]
            self.assertEqual(heading.paragraph_format.alignment, WD_ALIGN_PARAGRAPH.JUSTIFY)
            self.assertFalse(_has_bottom_border(heading.element))
            self.assertIsNotNone(
                heading.element.find(f"./{{{heading.element.nsmap['w']}}}pPr/{{{heading.element.nsmap['w']}}}outlineLvl")
            )

            table_caption = generated.styles["表格题注"]
            figure_caption = generated.styles["图片题注"]
            self.assertEqual(table_caption.paragraph_format.alignment, WD_ALIGN_PARAGRAPH.LEFT)
            self.assertEqual(table_caption.paragraph_format.space_before.pt, 17)
            self.assertEqual(table_caption.paragraph_format.space_after.pt, 11)
            self.assertEqual(figure_caption.paragraph_format.alignment, WD_ALIGN_PARAGRAPH.RIGHT)
            self.assertEqual(figure_caption.paragraph_format.space_before.pt, 13)
            self.assertEqual(figure_caption.paragraph_format.space_after.pt, 9)

            # Master stylesheet must strictly contain only the 9 fixed paragraph styles
            para_styles = [
                (
                    int(st.find(qn("w:uiPriority")).get(qn("w:val"))),
                    st.find(qn("w:name")).get(qn("w:val")),
                )
                for st in generated.styles.element.findall(qn("w:style"))
                if (st.get(qn("w:type")) or "paragraph").lower() == "paragraph"
            ]
            para_styles.sort(key=lambda item: item[0])
            self.assertEqual(
                [name for _, name in para_styles],
                [
                    "Normal",
                    "heading 1",
                    "heading 2",
                    "heading 3",
                    "heading 4",
                    "表格内容",
                    "表格题注",
                    "图片",
                    "图片题注",
                ],
            )

    def test_export_uses_generated_master_and_applies_caption_settings(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            foreign = tmp_path / "foreign.docx"
            decoy = Document()
            decoy.sections[0].header.paragraphs[0].text = "FOREIGN HEADER"
            decoy.save(foreign)

            image_path = tmp_path / "pic.png"
            Image.new("RGB", (160, 80), "white").save(image_path)
            md_path = tmp_path / "sample.md"
            md_path.write_text(
                "\n".join(
                    [
                        "# 第1章 演示",
                        "",
                        "正文包含 $x$ 与 **强调**。",
                        "",
                        "## 小节",
                        "",
                        "![表1-1 参数表]",
                        "",
                        "| 参数 | 值 |",
                        "| --- | --- |",
                        "| a | 1 |",
                        "",
                        "![图1-1 示意图](pic.png){width=40%}",
                        "",
                    ]
                ),
                encoding="utf-8",
            )

            rules = default_md_to_word_rules()
            rules["reference_docx"] = str(foreign)
            rules["template_has_native_numbering"] = True
            for heading in rules["headings"]:
                heading["bottom_border"] = True
            rules["table_caption"].update(
                align="left",
                space_before_unit="pt",
                space_before_pt=17,
                space_after_unit="pt",
                space_after_pt=11,
            )
            rules["figure_caption"].update(
                align="right",
                space_before_unit="pt",
                space_before_pt=13,
                space_after_unit="pt",
                space_after_pt=9,
            )

            out = tmp_path / "sample.docx"
            pandoc = find_pandoc()
            self.assertTrue(pandoc, "Pandoc must be available for the end-to-end export test")
            convert_md_to_docx(md_path, out, rules, pandoc, workspace_folders=[str(tmp_path)])

            doc = Document(out)
            all_text = "\n".join(p.text for p in doc.paragraphs)
            self.assertNotIn("FOREIGN HEADER", all_text)

            par_by_text = {p.text.strip(): p for p in doc.paragraphs}
            table_caption = next(p for text, p in par_by_text.items() if text.startswith("表1-1"))
            figure_caption = next(p for text, p in par_by_text.items() if text.startswith("图1-1"))
            body_para = next(p for text, p in par_by_text.items() if "正文包含" in text)
            img_para = next(
                p for p in doc.paragraphs if p._p.find(f".//{qn('w:drawing')}") is not None
            )

            # Style-driven verification: formatting lives on the 9 master styles, not redundant paragraph overrides
            self.assertEqual(body_para.style.name, "Normal")
            self.assertIsNone(body_para._p.pPr.find(qn("w:spacing")))
            self.assertIsNone(body_para._p.pPr.find(qn("w:jc")))
            self.assertIsNone(body_para._p.pPr.find(qn("w:ind")))

            self.assertEqual(img_para.style.name, "图片")
            self.assertIsNone(img_para._p.pPr.find(qn("w:spacing")))
            self.assertIsNone(img_para._p.pPr.find(qn("w:jc")))

            self.assertEqual(table_caption.style.name, "表格题注")
            self.assertIsNone(table_caption._p.pPr.find(qn("w:spacing")))
            self.assertIsNone(table_caption._p.pPr.find(qn("w:jc")))
            tcap_st = doc.styles["表格题注"]
            self.assertEqual(tcap_st.paragraph_format.alignment, WD_ALIGN_PARAGRAPH.LEFT)
            self.assertEqual(tcap_st.paragraph_format.space_before.pt, 17)
            self.assertEqual(tcap_st.paragraph_format.space_after.pt, 11)
            self.assertEqual(tcap_st.paragraph_format.keep_with_next, True)
            table_spacing = tcap_st.element.find(f"{qn('w:pPr')}/{qn('w:spacing')}")
            self.assertEqual(table_spacing.get(qn("w:before")), "340")
            self.assertEqual(table_spacing.get(qn("w:after")), "220")
            self.assertIsNone(table_spacing.get(qn("w:beforeLines")))
            self.assertIsNone(table_spacing.get(qn("w:afterLines")))

            self.assertEqual(figure_caption.style.name, "图片题注")
            self.assertIsNone(figure_caption._p.pPr.find(qn("w:spacing")))
            self.assertIsNone(figure_caption._p.pPr.find(qn("w:jc")))
            fcap_st = doc.styles["图片题注"]
            self.assertEqual(fcap_st.paragraph_format.alignment, WD_ALIGN_PARAGRAPH.RIGHT)
            self.assertEqual(fcap_st.paragraph_format.space_before.pt, 13)
            self.assertEqual(fcap_st.paragraph_format.space_after.pt, 9)
            figure_spacing = fcap_st.element.find(f"{qn('w:pPr')}/{qn('w:spacing')}")
            self.assertEqual(figure_spacing.get(qn("w:before")), "260")
            self.assertEqual(figure_spacing.get(qn("w:after")), "180")
            self.assertIsNone(figure_spacing.get(qn("w:beforeLines")))
            self.assertIsNone(figure_spacing.get(qn("w:afterLines")))

            # Every table cell paragraph must bind strictly to 表格内容 with zero redundant overrides
            self.assertEqual(len(doc.tables), 1)
            for row in doc.tables[0].rows:
                for cell in row.cells:
                    for cp in cell.paragraphs:
                        self.assertEqual(cp.style.name, "表格内容")
                        self.assertIsNone(cp._p.pPr.find(qn("w:spacing")))
                        self.assertIsNone(cp._p.pPr.find(qn("w:jc")))

            headings = [p for p in doc.paragraphs if (p.style and p.style.name in ("Heading 1", "Heading 2"))]
            self.assertEqual(len(headings), 2)
            for heading in headings:
                self.assertFalse(_has_bottom_border(heading._p))
                self.assertIsNone(heading._p.pPr.find(qn("w:spacing")))
                self.assertIsNone(heading._p.pPr.find(qn("w:jc")))
            for style_name in ("Heading 1", "Heading 2"):
                ppr = doc.styles[style_name].element.find(qn("w:pPr"))
                self.assertIsNotNone(ppr.find(qn("w:numPr")), f"{style_name} should have native word numbering")

    def test_caption_spacing_supports_line_units_in_master_and_export(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            md_path = tmp_path / "caption-line-units.md"
            Image.new("RGB", (160, 80), "white").save(tmp_path / "pic.png")
            md_path.write_text(
                "\n".join(
                    [
                        "# 第1章 演示",
                        "",
                        "正文段落。",
                        "",
                        "![表1-1 参数表]",
                        "",
                        "| 参数 | 值 |",
                        "| --- | --- |",
                        "| a | 1 |",
                        "",
                        "![图1-1 示意图](pic.png)",
                        "",
                        "后续正文。",
                        "",
                    ]
                ),
                encoding="utf-8",
            )

            rules = default_md_to_word_rules()
            rules["table_caption"].update(
                align="center",
                space_before_pt=99,
                space_before_unit="lines",
                space_before_lines=1.5,
                space_after_pt=9,
                space_after_unit="pt",
                space_after_lines=4,
            )
            rules["figure_caption"].update(
                align="right",
                space_before_pt=12,
                space_before_unit="pt",
                space_before_lines=3,
                space_after_pt=99,
                space_after_unit="lines",
                space_after_lines=2.0,
            )

            ref_path = tmp_path / "caption-units-reference.docx"
            build_reference_docx(rules, ref_path, {}, "sample")
            ref_doc = Document(ref_path)
            table_style = ref_doc.styles["表格题注"].element
            figure_style = ref_doc.styles["图片题注"].element
            self.assertEqual(_spacing_val(table_style, "beforeLines"), "150")
            self.assertIsNone(_spacing_val(table_style, "before"))
            self.assertEqual(_spacing_val(table_style, "after"), "180")
            self.assertIsNone(_spacing_val(table_style, "afterLines"))
            self.assertEqual(_spacing_val(figure_style, "before"), "240")
            self.assertIsNone(_spacing_val(figure_style, "beforeLines"))
            self.assertEqual(_spacing_val(figure_style, "afterLines"), "200")
            self.assertIsNone(_spacing_val(figure_style, "after"))

            out = tmp_path / "caption-line-units.docx"
            pandoc = find_pandoc()
            self.assertTrue(pandoc, "Pandoc must be available for the end-to-end export test")
            convert_md_to_docx(md_path, out, rules, pandoc, workspace_folders=[str(tmp_path)])

            doc = Document(out)
            par_by_text = {p.text.strip(): p for p in doc.paragraphs}
            table_caption = next(p for text, p in par_by_text.items() if text.startswith("表1-1"))
            figure_caption = next(p for text, p in par_by_text.items() if text.startswith("图1-1"))

            self.assertEqual(table_caption.style.name, "表格题注")
            self.assertEqual(doc.styles["表格题注"].paragraph_format.alignment, WD_ALIGN_PARAGRAPH.CENTER)
            self.assertEqual(_spacing_val(doc.styles["表格题注"].element, "beforeLines"), "150")
            self.assertIsNone(_spacing_val(doc.styles["表格题注"].element, "before"))
            self.assertEqual(_spacing_val(doc.styles["表格题注"].element, "after"), "180")
            self.assertIsNone(_spacing_val(doc.styles["表格题注"].element, "afterLines"))

            self.assertEqual(figure_caption.style.name, "图片题注")
            self.assertEqual(doc.styles["图片题注"].paragraph_format.alignment, WD_ALIGN_PARAGRAPH.RIGHT)
            self.assertEqual(_spacing_val(doc.styles["图片题注"].element, "before"), "240")
            self.assertIsNone(_spacing_val(doc.styles["图片题注"].element, "beforeLines"))
            self.assertEqual(_spacing_val(doc.styles["图片题注"].element, "afterLines"), "200")
            self.assertIsNone(_spacing_val(doc.styles["图片题注"].element, "after"))

    def test_legacy_merge_does_not_reenable_deleted_border(self) -> None:
        rules = deep_merge(
            default_md_to_word_rules(),
            {"headings": [{"level": 1, "bottom_border": True}], "reference_docx": "missing.docx"},
        )
        # The current schema owns heading rendering; a legacy field is simply not consumed.
        self.assertNotIn("bottom_border", default_md_to_word_rules()["headings"][0])
        self.assertEqual(rules["preset_id"], "default_master")

    def test_native_multilevel_heading_numbering_ooxml_and_toggle(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            f1 = tmp_path / "2.1_flow.md"
            f2 = tmp_path / "2.2_eq.md"
            f1.write_text(
                "### 2.1.1 纯气生产工况特征分析\n\n正文段落。\n\n### 2.1.2 井筒-地层耦合传热机理\n\n正文段落。\n",
                encoding="utf-8",
            )
            f2.write_text(
                "### 2.2.1 基本假设条件\n\n#### 2.2.1.1 稳态边界\n\n正文段落。\n",
                encoding="utf-8",
            )

            pandoc = find_pandoc()
            self.assertTrue(pandoc, "Pandoc must be available for the end-to-end export test")

            # 1) heading_auto_number = True -> ECMA-376 valid multilevel numbering bound to Heading1..Heading6
            rules_on = default_md_to_word_rules()
            out_on = tmp_path / "merged_on.docx"
            convert_md_to_docx(
                f1,
                out_on,
                rules_on,
                pandoc,
                merge_inputs=[{"path": str(f1)}, {"path": str(f2)}],
            )
            doc_on = Document(out_on)
            num_root = doc_on.part.numbering_part._element
            target_abs = None
            for abs_el in num_root.findall(qn("w:abstractNum")):
                nsid = abs_el.find(qn("w:nsid"))
                if nsid is not None and nsid.get(qn("w:val")) == "4D445401":
                    target_abs = abs_el
                    break
            self.assertIsNotNone(target_abs, "Expected program-generated multilevel abstractNum")
            self.assertTrue(any(n.get(qn("w:val")) == "2" for n in num_root.iter(qn("w:startOverride"))))

            lvls = target_abs.findall(qn("w:lvl"))
            self.assertEqual(len(lvls), 9)
            for idx, lvl_el in enumerate(lvls):
                local_tags = [child.tag.split("}", 1)[-1] for child in list(lvl_el)]
                expected_tags = (
                    ["start", "numFmt", "pStyle", "suff", "lvlText", "lvlJc", "pPr", "rPr"]
                    if idx < 4
                    else ["start", "numFmt", "suff", "lvlText", "lvlJc", "pPr", "rPr"]
                )
                self.assertEqual(local_tags, expected_tags)
                if idx < 4:
                    self.assertEqual(lvl_el.find(qn("w:pStyle")).get(qn("w:val")), f"Heading{idx + 1}")
                self.assertEqual(lvl_el.find(qn("w:suff")).get(qn("w:val")), "space")
                self.assertEqual(
                    lvl_el.find(qn("w:lvlText")).get(qn("w:val")),
                    ".".join(f"%{j + 1}" for j in range(idx + 1)),
                )
                if idx == 0:
                    self.assertEqual(lvl_el.find(qn("w:start")).get(qn("w:val")), "1")

            # Verify styles.xml & Quick Style Gallery strictly contain ONLY the 9 fixed program master styles
            para_styles_ordered = sorted(
                (
                    int(st_el.find(qn("w:uiPriority")).get(qn("w:val"))),
                    (st_el.find(qn("w:name")).get(qn("w:val")) or "").strip().lower(),
                    st_el.find(qn("w:qFormat")) is not None,
                )
                for st_el in doc_on.styles.element.findall(qn("w:style"))
                if (st_el.get(qn("w:type")) or "paragraph").lower() == "paragraph"
            )
            self.assertEqual(
                para_styles_ordered,
                [
                    (1, "normal", True),
                    (2, "heading 1", True),
                    (3, "heading 2", True),
                    (4, "heading 3", True),
                    (5, "heading 4", True),
                    (6, "表格内容", True),
                    (7, "表格题注", True),
                    (8, "图片", True),
                    (9, "图片题注", True),
                ],
            )

            for lvl in range(1, 5):
                st = doc_on.styles[f"Heading {lvl}"]
                ppr = st.element.find(qn("w:pPr"))
                self.assertIsNotNone(ppr)
                ppr_tags = [child.tag.split("}", 1)[-1] for child in list(ppr)]
                self.assertIn("numPr", ppr_tags)
                if "spacing" in ppr_tags:
                    self.assertLess(ppr_tags.index("numPr"), ppr_tags.index("spacing"))
                if "outlineLvl" in ppr_tags:
                    self.assertLess(ppr_tags.index("numPr"), ppr_tags.index("outlineLvl"))
                ilvl_el = ppr.find(f"{qn('w:numPr')}/{qn('w:ilvl')}")
                if lvl == 1:
                    self.assertIsNone(ilvl_el)
                else:
                    self.assertEqual(ilvl_el.get(qn("w:val")), str(lvl - 1))
                # Ensure Heading 1..4 (especially Heading 4) never inherit Word's default italic
                rpr = st.element.find(qn("w:rPr"))
                if rpr is not None:
                    self.assertIsNone(rpr.find(qn("w:i")))
                    self.assertIsNone(rpr.find(qn("w:iCs")))

            # Ensure docDefaults neutralizes python-docx's phantom 10pt after-spacing
            dd_sp = doc_on.styles.element.find(
                f"{qn('w:docDefaults')}/{qn('w:pPrDefault')}/{qn('w:pPr')}/{qn('w:spacing')}"
            )
            self.assertIsNotNone(dd_sp)
            self.assertEqual(dd_sp.get(qn("w:before")), "0")
            self.assertEqual(dd_sp.get(qn("w:after")), "0")

            # 2) heading_auto_number = False -> zero heading numPr, no synthetic 标题1/标题2, original prefixes kept
            rules_off = copy.deepcopy(rules_on)
            rules_off["heading_auto_number"] = False
            rules_off["strip_export_spaces"] = False
            out_off = tmp_path / "single_off.docx"
            convert_md_to_docx(f1, out_off, rules_off, pandoc)
            doc_off = Document(out_off)
            for lvl in range(1, 7):
                name = f"Heading {lvl}"
                if name in doc_off.styles:
                    ppr = doc_off.styles[name].element.find(qn("w:pPr"))
                    if ppr is not None:
                        self.assertIsNone(ppr.find(qn("w:numPr")))
            heading_texts = [
                (p.style.name, p.text.strip())
                for p in doc_off.paragraphs
                if p.style and p.style.name.startswith("Heading ")
            ]
            self.assertEqual(
                heading_texts,
                [
                    ("Heading 3", "2.1.1 纯气生产工况特征分析"),
                    ("Heading 3", "2.1.2 井筒-地层耦合传热机理"),
                ],
            )

    def test_pipe_table_spans_and_cell_breaks_survive_export(self) -> None:
        from cli import convert_md_to_docx, find_pandoc
        from docx import Document
        from rules import default_md_to_word_rules

        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "merged.md"
            target = source.with_suffix(".docx")
            source.write_text(
                "# Sample\n\n<!-- table-spans: 0,1,1,2;1,0,2,1 -->\n"
                "| Group | Measurements | |\n| --- | --- | --- |\n"
                "| Grade A | First<br>Second | 11 |\n| | Third | 13 |\n\n"
                "<!-- table-spans: 1,0,1,2 -->\n"
                "| A | B |\n| --- | --- |\n| Keep | Both |\n",
                encoding="utf-8",
            )
            rules = default_md_to_word_rules()
            rules["heading_auto_number"] = True
            convert_md_to_docx(source, target, rules, find_pandoc())
            table, invalid = Document(target).tables
            self.assertEqual(table.cell(0, 1)._tc.grid_span, 2)
            self.assertIs(table.cell(1, 0)._tc, table.cell(2, 0)._tc)
            self.assertEqual(table.cell(1, 1).text, "First\nSecond")
            self.assertEqual(table.cell(2, 2).text, "13")
            self.assertEqual([cell.text for cell in invalid.rows[1].cells], ["Keep", "Both"])
            self.assertEqual(invalid.cell(0, 0).text, "A")

    def test_merge_export_svg_isolation_and_no_default_page_break(self) -> None:
        import base64
        import io
        from PIL import Image
        from docx import Document
        from docx.oxml.ns import qn

        def _make_solid_png(rgb: tuple) -> bytes:
            buf = io.BytesIO()
            Image.new("RGB", (64, 48), rgb).save(buf, format="PNG")
            return buf.getvalue()

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "Manuscript"
            ch2_content = root / "Chapter_02" / "Content"
            ch2_figs = root / "Chapter_02" / "Figures"
            ch3_content = root / "Chapter_03" / "Content"
            ch3_figs = root / "Chapter_03" / "Figures"
            for d in (ch2_content, ch2_figs, ch3_content, ch3_figs):
                d.mkdir(parents=True, exist_ok=True)

            # Use the SAME filename ("fig_main.svg") in two chapters to also verify
            # chapter-local image resolution + collision-free SVG materialization.
            svg_ch2 = ch2_figs / "fig_main.svg"
            svg_ch3 = ch3_figs / "fig_main.svg"
            svg_ch2_bytes = b'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect fill="#ff0000" width="64" height="48"/></svg>'
            svg_ch3_bytes = b'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect fill="#0000ff" width="64" height="48"/></svg>'
            svg_ch2.write_bytes(svg_ch2_bytes)
            svg_ch3.write_bytes(svg_ch3_bytes)

            png_ch2 = _make_solid_png((255, 0, 0))
            png_ch3 = _make_solid_png((0, 0, 255))

            f1 = ch2_content / "2.1_wellbore.md"
            f2 = ch3_content / "3.3_ebm.md"
            f1.write_text(
                "### 2.1.1 传热机理\n\n![](fig_main.svg)\n\n图 2-1 井筒径向多层结构\n",
                encoding="utf-8",
            )
            f2.write_text(
                "### 3.3.1 特征贡献\n\n![](fig_main.svg)\n\n图 3-1 特征排序对比\n",
                encoding="utf-8",
            )

            pandoc = find_pandoc()
            self.assertTrue(pandoc, "Pandoc must be available for the end-to-end export test")

            svg_png_map = {
                str(svg_ch2.resolve()): "data:image/png;base64," + base64.b64encode(png_ch2).decode("ascii"),
                str(svg_ch3.resolve()): "data:image/png;base64," + base64.b64encode(png_ch3).decode("ascii"),
            }

            out_docx = Path(tmp) / "merged_images.docx"
            convert_md_to_docx(
                f1,
                out_docx,
                default_md_to_word_rules(),
                pandoc,
                workspace_folders=[str(root)],
                svg_png_map=svg_png_map,
                merge_inputs=[{"path": str(f1)}, {"path": str(f2)}],
            )

            doc = Document(out_docx)
            # 1) Default page_break_between_files must be False (no explicit page break inserted)
            page_breaks = [
                br
                for br in doc.element.body.findall(f".//{qn('w:br')}")
                if br.get(qn("w:type")) == "page"
            ]
            self.assertEqual(len(page_breaks), 0, "Expected no page breaks between merged files by default")

            # 2) Both images must be embedded in exact order with distinct PNG & native SVG blobs
            a_ns = "http://schemas.openxmlformats.org/drawingml/2006/main"
            r_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            asvg_ns = "http://schemas.microsoft.com/office/drawing/2016/SVG/main"

            blips = doc.element.body.findall(f".//{{{a_ns}}}blip")
            self.assertEqual(len(blips), 2, "Expected 2 embedded images in merged document")

            png_blobs = [doc.part.rels[b.get(f"{{{r_ns}}}embed")].target_part.blob for b in blips]
            self.assertEqual(png_blobs[0], png_ch2, "First image must be Chapter 2 PNG, not overwritten by Chapter 3")
            self.assertEqual(png_blobs[1], png_ch3, "Second image must be Chapter 3 PNG")

            svg_blobs = []
            for b in blips:
                svg_blip = b.find(f".//{{{asvg_ns}}}svgBlip")
                self.assertIsNotNone(svg_blip, "Expected native Office SVG vector blip")
                svg_rid = svg_blip.get(f"{{{r_ns}}}embed")
                svg_blobs.append(doc.part.rels[svg_rid].target_part.blob)
            self.assertEqual(svg_blobs[0], svg_ch2_bytes, "First native SVG must match Chapter 2 SVG")
            self.assertEqual(svg_blobs[1], svg_ch3_bytes, "Second native SVG must match Chapter 3 SVG")

    def test_merge_chapter_cards_control_heading_levels_and_page_breaks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f1 = root / "2.1_方法.md"
            f2 = root / "2.2_结果.md"
            f1.write_text("### 2.1.1 原理\n\n方法正文。\n", encoding="utf-8")
            f2.write_text("## 结果分析\n\n### 2.2.1 数据\n\n结果正文。\n", encoding="utf-8")
            pandoc = find_pandoc()
            self.assertTrue(pandoc)
            merge_inputs = [
                {
                    "path": "",
                    "kind": "chapter",
                    "title": "绪论",
                    "heading_level": 1,
                    "override_markdown": "# 绪论",
                },
                {"path": str(f1), "kind": "file"},
                {
                    "path": "",
                    "kind": "chapter",
                    "title": "结果小节",
                    "heading_level": 2,
                    "override_markdown": "## 结果小节",
                },
                {"path": str(f2), "kind": "file"},
                {
                    "path": "",
                    "kind": "chapter",
                    "title": "尾声",
                    "heading_level": 3,
                    "override_markdown": "### 尾声",
                },
            ]

            for auto in (True, False):
                rules = default_md_to_word_rules()
                rules["heading_auto_number"] = auto
                out = root / f"chapter-cards-{auto}.docx"
                convert_md_to_docx(
                    f1,
                    out,
                    rules,
                    pandoc,
                    merge_inputs=merge_inputs,
                    page_break_between_files=True,
                )
                doc = Document(out)
                headings = [
                    (p.style.name, p.text.replace(" ", ""))
                    for p in doc.paragraphs
                    if p.style and p.style.name.startswith("Heading ")
                ]
                self.assertIn(("Heading 1", "绪论"), headings, auto)
                self.assertIn(("Heading 2", "结果小节"), headings, auto)
                self.assertIn(("Heading 3", "尾声"), headings, auto)
                all_text = "\n".join(p.text for p in doc.paragraphs)
                self.assertNotIn("标题1", all_text)
                self.assertNotIn("标题2", all_text)
                page_breaks = [
                    br
                    for br in doc.element.body.findall(f".//{qn('w:br')}")
                    if br.get(qn("w:type")) == "page"
                ]
                self.assertEqual(len(page_breaks), 2, f"auto_number={auto}")
                if auto:
                    start_values = [
                        n.get(qn("w:val"))
                        for n in doc.part.numbering_part._element.iter(qn("w:startOverride"))
                    ]
                    self.assertIn("2", start_values)

    def test_inline_bold_exports_as_native_word_formatting(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "2.1_方法.md"
            Image.new("RGB", (160, 80), "white").save(root / "pic.png")
            src.write_text(
                "## 2.1 方法\n\n"
                "**（1）流动特征**\n\n"
                "普通 **重点** 和 __强调__。\n\n"
                "> 普通 **引文**。\n\n"
                "- 普通 ***bold italic***。\n\n"
                "内联 `**代码**`，转义 \\*\\*字面\\*\\*。\n\n"
                "![图 2-1 示意图](pic.png)\n\n"
                "![表 2-1 参数]\n\n"
                "| 名称 | 值 |\n| --- | --- |\n| before **bold** after | 1 |\n",
                encoding="utf-8",
            )
            rules = default_md_to_word_rules()
            rules["heading_auto_number"] = False
            out = root / "bold-check.docx"
            convert_md_to_docx(src, out, rules, find_pandoc())
            doc = Document(out)
            paragraphs = [(p, "".join(p.text.split())) for p in doc.paragraphs]
            all_text = "\n".join(p.text for p, _ in paragraphs)
            self.assertIn("**代码**", all_text)
            self.assertIn("**字面**", all_text)
            self.assertNotIn("__", all_text)

            bold_runs = [r for p, _ in paragraphs for r in p.runs if r.bold]
            self.assertEqual(
                [r.text for r in bold_runs],
                ["（1）流动特征", "重点", "强调", "引文", "bold italic"],
            )
            self.assertTrue(bold_runs[-1].italic)

            heading = [
                p
                for p, compact in paragraphs
                if p.style.name.startswith("Heading ") and "方法" in compact
            ]
            self.assertTrue(heading)
            self.assertTrue(bool(doc.styles[heading[0].style.name].font.bold))

            compact_all = "\n".join(compact for _, compact in paragraphs)
            self.assertIn("图2-1示意图", compact_all)
            self.assertIn("表2-1参数", compact_all)
            table_text = next(
                p for table in doc.tables for row in table.rows
                for cell in row.cells for p in cell.paragraphs
                if "before" in p.text
            )
            self.assertEqual(table_text.text, "before bold after")
            self.assertEqual([r.text for r in table_text.runs if r.bold], ["bold"])

    def test_strikeout_and_task_lists_are_not_rendered(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "features.md"
            src.write_text(
                "# 功能\n\n普通~~删除线~~文本。\n\n- [x] 已完成任务\n- [ ] 未完成任务\n",
                encoding="utf-8",
            )
            rules = default_md_to_word_rules()
            rules["heading_auto_number"] = False
            out = root / "features.docx"
            convert_md_to_docx(src, out, rules, find_pandoc())
            doc = Document(out)
            text = "\n".join(p.text for p in doc.paragraphs)
            for symbol in ("☒", "☑", "☐", "✓", "✔"):
                self.assertNotIn(symbol, text)
            self.assertFalse(any(bool(r.font.strike) for p in doc.paragraphs for r in p.runs))
            self.assertIn("~~删除线~~", text)
            self.assertIn("[x]已完成任务", text)
            self.assertIn("[ ]未完成任务", text)

    def test_html_comments_are_removed_outside_code_and_math_with_layout_preserved(self) -> None:
        md = "\n".join(
            [
                "A<!-- hidden inline -->B",
                "<!--",
                "HIDDEN MULTILINE",
                "-->",
                "```html",
                "<!-- keep fence -->",
                "```",
                "`<!-- keep inline code -->`",
                "$$",
                "<!-- keep math -->",
                "x+y",
                "$$",
                "<!-- unclosed",
                "HIDDEN TAIL",
            ]
        )
        out = strip_html_comments_preserve_layout(md)
        self.assertEqual(out.count("\n"), md.count("\n"))
        self.assertIn("AB", out)
        self.assertIn("<!-- keep fence -->", out)
        self.assertIn("`<!-- keep inline code -->`", out)
        self.assertIn("<!-- keep math -->", out)
        self.assertNotIn("hidden inline", out.lower())
        self.assertNotIn("HIDDEN MULTILINE", out)
        self.assertNotIn("HIDDEN TAIL", out)

    def test_html_comments_are_not_exported_to_word(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            md_path = tmp_path / "comments.md"
            md_path.write_text(
                "\n".join(
                    [
                        "# 注释过滤",
                        "",
                        "正文<!-- HIDDEN_INLINE_COMMENT -->继续。",
                        "",
                        "<!-- HIDDEN_BLOCK_COMMENT -->",
                        "",
                        "```html",
                        "<!-- KEEP_CODE_COMMENT -->",
                        "```",
                        "",
                        "<!--",
                        "HIDDEN_MULTILINE_COMMENT",
                        "-->",
                        "",
                        "可见结尾。",
                        "",
                    ]
                ),
                encoding="utf-8",
            )
            out = tmp_path / "comments.docx"
            convert_md_to_docx(
                md_path,
                out,
                default_md_to_word_rules(),
                find_pandoc(),
                workspace_folders=[str(tmp_path)],
            )
            doc = Document(out)
            all_text = "\n".join(p.text for p in doc.paragraphs)
            self.assertIn("正文继续。", all_text)
            self.assertIn("可见结尾。", all_text)
            # Fenced code blocks are unsupported: former fence content is
            # ordinary prose, so HTML comments inside it are removed too.
            self.assertNotIn("KEEP_CODE_COMMENT", all_text)
            self.assertNotIn("HIDDEN_INLINE_COMMENT", all_text)
            self.assertNotIn("HIDDEN_BLOCK_COMMENT", all_text)
            self.assertNotIn("HIDDEN_MULTILINE_COMMENT", all_text)

    def test_export_preserves_authored_blanks_and_native_degree_math(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "units.md"
            source.write_text(
                "# Units\n\n"
                r"Temperature $\mathrm{^\circ C}$; coefficient $\mathrm{^\circ C^{-1}}$; angle $x^\circ$."
                "\n\n<!-- note -->\n\n## Results\n\n"
                "First paragraph.\n\n\nSecond paragraph.\n",
                encoding="utf-8",
            )
            out = root / "units.docx"
            rules = default_md_to_word_rules()
            rules["heading_auto_number"] = True
            for merged in (False, True):
                with self.subTest(merged=merged):
                    merge_inputs = [{"path": str(source)}] if merged else None
                    convert_md_to_docx(source, out, rules, find_pandoc(), merge_inputs=merge_inputs)

                    doc = Document(out)
                    self.assertEqual(
                        [p.text for p in doc.paragraphs[2:]],
                        ["Results", "First paragraph.", "", "Second paragraph."],
                    )
                    math_ns = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
                    equations = list(doc.element.iter(math_ns + "oMath"))
                    self.assertEqual(
                        ["".join(el.text or "" for el in eq.iter(math_ns + "t")) for eq in equations],
                        ["°C", "°C−1", "x∘"],
                    )
                    self.assertIsNone(equations[0].find(math_ns + "sSup"))
                    self.assertIsNotNone(equations[1].find(math_ns + "sSup"))
                    self.assertIsNotNone(equations[2].find(math_ns + "sSup"))

    def test_extra_and_trailing_blank_lines_are_preserved_in_word(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            md_path = tmp_path / "blanks.md"
            # Standard single blank line between A and B -> 0 extra blanks
            # Two blank lines between B and C -> 1 extra blank paragraph
            # Trailing double newline at EOF -> 1 trailing blank paragraph
            md_path.write_text("第一段。\n\n第二段。\n\n\n第三段。\n\n", encoding="utf-8")
            out = tmp_path / "blanks.docx"
            convert_md_to_docx(md_path, out, default_md_to_word_rules(), find_pandoc())
            doc = Document(out)
            self.assertEqual([p.text for p in doc.paragraphs], ["第一段。", "第二段。", "", "第三段。", ""])

    def test_table_colwidths_comment_applies_word_grid_and_is_not_exported_as_text(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            md_path = tmp_path / "colwidths.md"
            md_path.write_text(
                "<!-- colwidths: 20%, 50%, 30% -->\n"
                "| 甲 | 乙 | 丙 |\n"
                "| --- | --- | --- |\n"
                "| 1 | 2 | 3 |\n",
                encoding="utf-8",
            )
            out = tmp_path / "colwidths.docx"
            convert_md_to_docx(md_path, out, default_md_to_word_rules(), find_pandoc())
            doc = Document(out)
            all_text = "\n".join(p.text for p in doc.paragraphs)
            self.assertNotIn("colwidths", all_text)
            self.assertEqual(len(doc.tables), 1)
            tbl = doc.tables[0]._tbl
            grid_cols = [int(el.get(qn("w:w"))) for el in tbl.findall(f"./{qn('w:tblGrid')}/{qn('w:gridCol')}")]
            self.assertEqual(len(grid_cols), 3)
            total = sum(grid_cols)
            self.assertAlmostEqual(grid_cols[0] / total, 0.2, places=2)
            self.assertAlmostEqual(grid_cols[1] / total, 0.5, places=2)
            self.assertAlmostEqual(grid_cols[2] / total, 0.3, places=2)

    def test_bibliography_citations_export_superscript_and_end_list(self) -> None:
        from docx import Document
        from docx.oxml.ns import qn

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            md_path = tmp_path / "bib.md"
            md_path.write_text(
                "\n".join(
                    [
                        "模拟结果[^3][^4]。",
                        "",
                        "接口说明[^5]。",
                        "",
                        "## 参考文献",
                        "",
                        "[^3]: Author A. Paper Three.",
                        "[^4]: Author B. Paper Four.",
                        "[^5]: Author C. Paper Five.",
                        "",
                    ]
                ),
                encoding="utf-8",
            )
            out = tmp_path / "bib.docx"
            convert_md_to_docx(
                md_path,
                out,
                default_md_to_word_rules(),
                find_pandoc(),
                workspace_folders=[str(tmp_path)],
            )
            doc = Document(out)
            all_text = "\n".join(p.text for p in doc.paragraphs)
            self.assertIn("模拟结果[3][4]。", all_text)
            self.assertIn("[3] Author A. Paper Three.", all_text)
            self.assertIn("[4] Author B. Paper Four.", all_text)
            self.assertIn("[5] Author C. Paper Five.", all_text)
            self.assertNotIn("[^3]", all_text)
            self.assertNotIn("MDTXREF", all_text)
            self.assertNotIn("MDTBIBDEFSTART", all_text)
            # Confirm superscript formatting on [3] and [4] runs.
            sup_texts = [
                run.text
                for p in doc.paragraphs
                for run in p.runs
                if run._r.find(qn("w:rPr")) is not None
                and run._r.find(qn("w:rPr")).find(qn("w:vertAlign")) is not None
                and run._r.find(qn("w:rPr")).find(qn("w:vertAlign")).get(qn("w:val")) == "superscript"
            ]
            self.assertIn("[3]", sup_texts)
            self.assertIn("[4]", sup_texts)
            self.assertIn("[5]", sup_texts)

    def test_figure_cols_comment_supports_three_columns_and_centered_partial_rows(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            Image.new("RGB", (180, 90), "white").save(tmp_path / "pic.png")
            five_panels = "\n\n".join(
                f"![图 1-1 ({letter}) 子图 {letter}](pic.png)" for letter in "abcde"
            )
            four_panels = "\n\n".join(
                f"![图 1-2 ({letter}) 子图 {letter}](pic.png)" for letter in "abcd"
            )
            md_path = tmp_path / "figure_cols.md"
            md_path.write_text(
                f"<!-- figure-cols: 3 -->\n{five_panels}\n\n![图 1-1 五张三列组合图]\n\n"
                f"<!-- figure-cols: 3 -->\n{four_panels}\n\n![图 1-2 四张三列组合图]\n",
                encoding="utf-8",
            )
            out = tmp_path / "figure_cols.docx"
            convert_md_to_docx(md_path, out, default_md_to_word_rules(), find_pandoc())

            doc = Document(out)
            all_text = "\n".join(p.text for p in doc.paragraphs)
            self.assertNotIn("figure-cols", all_text)

            layouts = [
                table for table in doc.tables if next(table._tbl.iter(qn("w:drawing")), None) is not None
            ]
            self.assertEqual(len(layouts), 2)

            # Group 1: 5 panels in 3 columns -> 2 panel rows (3 + 2 centered) + 1 total caption row
            g5, g4 = layouts
            self.assertEqual((len(g5.columns), len(g5.rows)), (3, 5))
            # First row has 3 distinct pictures
            for col in range(3):
                self.assertIsNotNone(next(g5.cell(0, col)._tc.iter(qn("w:drawing")), None))
            # Partial last row (2 panels in 3 cols): merged full-width row containing centered 2-col inner table
            self.assertEqual(g5.cell(2, 0)._tc.grid_span, 3)
            self.assertEqual(g5.cell(3, 0)._tc.grid_span, 3)
            inner_pic_tables = g5.cell(2, 0).tables
            inner_cap_tables = g5.cell(3, 0).tables
            self.assertEqual(len(inner_pic_tables), 1)
            self.assertEqual(len(inner_cap_tables), 1)
            self.assertEqual(len(inner_pic_tables[0].columns), 2)
            self.assertEqual(inner_pic_tables[0].alignment, WD_TABLE_ALIGNMENT.CENTER)
            self.assertEqual(len(list(inner_pic_tables[0]._tbl.iter(qn("w:drawing")))), 2)
            self.assertIn("(d)", "".join(inner_cap_tables[0].cell(0, 0).text.split()))
            self.assertIn("(e)", "".join(inner_cap_tables[0].cell(0, 1).text.split()))
            # Total caption spans all 3 columns
            self.assertEqual(g5.cell(4, 0)._tc.grid_span, 3)
            self.assertIn("五张三列组合图", g5.cell(4, 0).text)

            # Group 2: 4 panels in 3 columns -> 2 panel rows (3 + 1 centered) + 1 total caption row
            self.assertEqual((len(g4.columns), len(g4.rows)), (3, 5))
            self.assertEqual(g4.cell(2, 0)._tc.grid_span, 3)
            self.assertEqual(g4.cell(3, 0)._tc.grid_span, 3)
            self.assertEqual(g4.cell(2, 0).paragraphs[0].alignment, WD_ALIGN_PARAGRAPH.CENTER)
            self.assertIn("(d)", "".join(g4.cell(3, 0).text.split()))
            # Centered single panel width matches first row panel width
            first_cx = next(g4.cell(0, 0)._tc.iter(qn("wp:extent"))).get("cx")
            last_cx = next(g4.cell(2, 0)._tc.iter(qn("wp:extent"))).get("cx")
            self.assertEqual(last_cx, first_cx)

    def test_italic_highlight_mask_and_ordered_list_styles_export_to_word(self) -> None:
        cases = {
            "decimal": ("decimal", "%1."),
            "circled": ("decimalEnclosedCircle", "%1"),
            "paren": ("decimal", "(%1)"),
            "full_paren": ("decimal", "（%1）"),
            "bracket": ("decimal", "[%1]"),
            "lower_alpha": ("lowerLetter", "%1."),
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "styles.md"
            src.write_text(
                "# 样式测试\n\n"
                "正文含 *斜体文字* 与 ==默认遮罩== 以及 <mark style=\"background-color: #BBF7D0\">绿色遮罩</mark>。\n\n"
                "1. 第一项\n2. 第二项\n\n"
                "- 无序项一\n- 无序项二\n",
                encoding="utf-8",
            )
            pandoc = find_pandoc()
            for style_key, (expected_fmt, expected_lvl) in cases.items():
                rules = default_md_to_word_rules()
                rules["heading_auto_number"] = False
                rules["list"] = {"ordered_style": style_key}
                out = root / f"styles-{style_key}.docx"
                convert_md_to_docx(src, out, rules, pandoc)
                doc = Document(out)

                if style_key == "decimal":
                    italic_runs = [r for p in doc.paragraphs for r in p.runs if r.italic]
                    self.assertIn("斜体文字", [r.text for r in italic_runs])

                    shd_fills = {}
                    for p in doc.paragraphs:
                        for r in p.runs:
                            shd = r._r.find(f"./{qn('w:rPr')}/{qn('w:shd')}")
                            if shd is not None:
                                shd_fills[r.text] = shd.get(qn("w:fill"))
                    self.assertEqual(shd_fills.get("默认遮罩"), "FEF08A")
                    self.assertEqual(shd_fills.get("绿色遮罩"), "BBF7D0")
                    all_text = "\n".join(p.text for p in doc.paragraphs)
                    self.assertNotIn("PGHLSTART", all_text)
                    self.assertNotIn("PGHLEND", all_text)

                num_root = doc.part.numbering_part._element
                matched_ordered = False
                found_bullet = False
                for abs_el in num_root.findall(qn("w:abstractNum")):
                    for lvl_el in abs_el.findall(qn("w:lvl")):
                        if lvl_el.get(qn("w:ilvl")) != "0":
                            continue
                        nf = lvl_el.find(qn("w:numFmt"))
                        lt = lvl_el.find(qn("w:lvlText"))
                        if nf is None:
                            continue
                        if nf.get(qn("w:val")) == "bullet":
                            found_bullet = True
                        elif nf.get(qn("w:val")) == expected_fmt and lt is not None and lt.get(qn("w:val")) == expected_lvl:
                            matched_ordered = True
                self.assertTrue(matched_ordered, f"Missing ordered numbering {expected_fmt}/{expected_lvl} for {style_key}")
                self.assertTrue(found_bullet, "Bullet list should remain untouched")


if __name__ == "__main__":
    unittest.main(verbosity=2)
