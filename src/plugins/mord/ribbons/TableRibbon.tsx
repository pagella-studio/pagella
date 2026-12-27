import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { WordFontSizePicker } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { RibbonGroup } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import type { MdToWordRules, RibbonTabContext } from "../../../types";

export function TableRibbon({ activeMdPreset, fonts, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
  return (
    <>
      <RibbonGroup
        groupKey="md_tbl"
        label="表格样式"
        minWidth={164}
        customWidth={groupWidths["md_tbl"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex flex-1 min-w-0 flex-col gap-1">
            <span className="text-[11px] leading-none text-zinc-400">风格</span>
            <SelectMenu
              value={activeMdPreset.table.style === "grid" ? "grid" : "three_line"}
              options={[
                { value: "three_line", label: "三线" },
                { value: "grid", label: "全框" },
              ]}
              onChange={(next) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  table: {
                    ...activeMdPreset.table,
                    style: next as MdToWordRules["table"]["style"],
                  },
                })
              }
              ariaLabel="表格风格"
              className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
            />
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">表头</span>
            <RgbColorPicker
              title="表头底色"
              sizeClass="w-7.5 h-8"
              value={activeMdPreset.table.header_bg}
              onChange={(hex) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  table: { ...activeMdPreset.table, header_bg: hex },
                })
              }
            />
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">边框</span>
            <RgbColorPicker
              title="表格边框色"
              sizeClass="w-7.5 h-8"
              value={activeMdPreset.table.border_color}
              onChange={(hex) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  table: { ...activeMdPreset.table, border_color: hex },
                })
              }
            />
          </div>
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_tbl_font"
        label="表格内容"
        minWidth={304}
        maxWidth={500}
        grow
        customWidth={groupWidths["md_tbl_font"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          {([
            ["cn_font", "中文", activeMdPreset.fonts.cn_font],
            ["en_font", "西文", activeMdPreset.fonts.en_font],
          ] as const).map(([field, label, fallback]) => {
            const val = activeMdPreset.table[field] || fallback;
            return (
              <div key={field} className="flex flex-1 min-w-0 flex-col gap-1">
                <span className="text-[11px] leading-none text-zinc-400">{label}</span>
                <SelectMenu
                  value={val}
                  options={[
                    ...(!fonts.includes(val) ? [{ value: val, label: val }] : []),
                    ...fonts.map((f) => ({ value: f, label: f })),
                  ]}
                  onChange={(next) =>
                    onUpdateMdPreset({
                      ...activeMdPreset,
                      table: { ...activeMdPreset.table, [field]: next },
                    })
                  }
                  ariaLabel={`${label}字体`}
                  className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
                />
              </div>
            );
          })}
          <div className="flex flex-1 min-w-[78px] flex-col gap-1">
            <span className="text-[11px] leading-none text-zinc-400">字号</span>
            <WordFontSizePicker
              value={activeMdPreset.table.font_size_pt}
              showStepButtons={false}
              onChange={(pt) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  table: { ...activeMdPreset.table, font_size_pt: pt },
                })
              }
            />
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">对齐</span>
            <div role="group" aria-label="表格对齐" className="flex rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center">
              {([
                ["left", "左对齐", AlignLeft],
                ["center", "居中", AlignCenter],
                ["right", "右对齐", AlignRight],
              ] as const).map(([val, title, Icon]) => {
                const curAlign = activeMdPreset.table.align || "center";
                const pressed = curAlign === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-label={`表格${title}`}
                    aria-pressed={pressed}
                    title={title}
                    onClick={() =>
                      onUpdateMdPreset({
                        ...activeMdPreset,
                        table: { ...activeMdPreset.table, align: val },
                      })
                    }
                    className={`w-6 h-full rounded cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
                      pressed
                        ? "bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517]"
                        : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                    }`}
                  >
                    <Icon aria-hidden="true" className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_quote"
        label="引用"
        minWidth={102}
        customWidth={groupWidths["md_quote"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center justify-center gap-1.5">
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">竖线</span>
            <RgbColorPicker
              title="引用竖线色"
              sizeClass="w-7.5 h-8"
              value={activeMdPreset.blockquote.border_color}
              onChange={(hex) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  blockquote: { ...activeMdPreset.blockquote, border_color: hex },
                })
              }
            />
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">底色</span>
            <RgbColorPicker
              title="引用底色"
              sizeClass="w-7.5 h-8"
              value={activeMdPreset.blockquote.bg}
              onChange={(hex) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  blockquote: { ...activeMdPreset.blockquote, bg: hex },
                })
              }
            />
          </div>
        </div>
      </RibbonGroup>
    </>
  );
}
