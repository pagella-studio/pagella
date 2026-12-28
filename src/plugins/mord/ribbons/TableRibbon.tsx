import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { WordFontSizePicker } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { RibbonGroup } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import { useI18n } from "../../../i18n";
import type { MdToWordRules, RibbonTabContext } from "../../../types";

export function TableRibbon({ activeMdPreset, fonts, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
  const { t } = useI18n();
  return (
    <>
      <RibbonGroup
        groupKey="md_tbl"
        label={t("mord.ribbon.tableStyleGroup")}
        minWidth={164}
        customWidth={groupWidths["md_tbl"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex flex-1 min-w-0 flex-col gap-1">
            <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.style")}</span>
            <SelectMenu
              value={activeMdPreset.table.style === "grid" ? "grid" : "three_line"}
              options={[
                { value: "three_line", label: t("mord.ribbon.threeLine") },
                { value: "grid", label: t("mord.ribbon.grid") },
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
              ariaLabel={t("mord.ribbon.tableStyleAria")}
              className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
            />
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.tableHeader")}</span>
            <RgbColorPicker
              title={t("mord.ribbon.tableHeaderBgTitle")}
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
            <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.border")}</span>
            <RgbColorPicker
              title={t("mord.ribbon.tableBorderColorTitle")}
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
        label={t("mord.ribbon.tableContentGroup")}
        minWidth={304}
        maxWidth={500}
        grow
        customWidth={groupWidths["md_tbl_font"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          {([
            ["cn_font", t("mord.ribbon.cn"), activeMdPreset.fonts.cn_font],
            ["en_font", t("mord.ribbon.en"), activeMdPreset.fonts.en_font],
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
                  ariaLabel={t("mord.ribbon.fontAria", { lang: label })}
                  className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
                />
              </div>
            );
          })}
          <div className="flex flex-1 min-w-[78px] flex-col gap-1">
            <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.fontSize")}</span>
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
            <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.align")}</span>
            <div role="group" aria-label={t("mord.ribbon.tableAlignAria")} className="flex rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center">
              {([
                ["left", t("mord.ribbon.alignLeft"), AlignLeft],
                ["center", t("mord.ribbon.alignCenterShort"), AlignCenter],
                ["right", t("mord.ribbon.alignRight"), AlignRight],
              ] as const).map(([val, title, Icon]) => {
                const curAlign = activeMdPreset.table.align || "center";
                const pressed = curAlign === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-label={t("mord.ribbon.tableAlignOptionAria", { align: title })}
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
        label={t("mord.ribbon.quoteGroup")}
        minWidth={102}
        customWidth={groupWidths["md_quote"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center justify-center gap-1.5">
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.quoteBar")}</span>
            <RgbColorPicker
              title={t("mord.ribbon.quoteBarTitle")}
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
            <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.quoteBg")}</span>
            <RgbColorPicker
              title={t("mord.ribbon.quoteBgTitle")}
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
