import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from "lucide-react";
import { NumberStepper, WordFontSizePicker } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { RibbonGroup, SpacingField } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import { useI18n } from "../../../i18n";
import type { RibbonTabContext } from "../../../types";
import { ORDERED_LIST_STYLES, normalizeOrderedListStyle, type OrderedListStyle } from "../../../utils/orderedList";

export function BodyRibbon({ activeMdPreset, fonts, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
  const { t } = useI18n();
  return (
    <>
      <RibbonGroup
        groupKey="md_font_family"
        label={t("mord.ribbon.font")}
        minWidth={196}
        maxWidth={340}
        grow
        customWidth={groupWidths["md_font_family"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-2">
          {([
            ["cn_font", t("mord.ribbon.cn")],
            ["en_font", t("mord.ribbon.en")],
          ] as const).map(([field, label]) => (
            <div key={field} className="flex flex-1 min-w-0 flex-col gap-1">
              <span className="text-[11px] leading-none text-(--text-secondary)">{label}</span>
              <SelectMenu
                value={activeMdPreset.fonts[field]}
                options={[
                  ...(!fonts.includes(activeMdPreset.fonts[field])
                    ? [{ value: activeMdPreset.fonts[field], label: activeMdPreset.fonts[field] }]
                    : []),
                  ...fonts.map((f) => ({ value: f, label: f })),
                ]}
                onChange={(next) =>
                  onUpdateMdPreset({
                    ...activeMdPreset,
                    fonts: { ...activeMdPreset.fonts, [field]: next },
                  })
                }
                ariaLabel={t("mord.ribbon.fontAria", { lang: label })}
                className="h-8 w-full min-w-0 rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-2 text-[12px] text-(--text-primary) focus:outline-none focus-visible:border-(--pagella-accent)"
              />
            </div>
          ))}
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_font_size"
        label={t("mord.ribbon.bodyFontSize")}
        minWidth={172}
        maxWidth={220}
        customWidth={groupWidths["md_font_size"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full flex-col gap-1">
          <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.fontSize")}</span>
          <WordFontSizePicker
            value={activeMdPreset.body.font_size_pt}
            onChange={(pt) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                body: { ...activeMdPreset.body, font_size_pt: pt },
              })
            }
          />
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_spacing"
        label={t("mord.ribbon.spacingIndent")}
        minWidth={292}
        maxWidth={440}
        grow
        customWidth={groupWidths["md_spacing"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-1.5">
          <div className="flex flex-1 min-w-[68px] flex-col gap-1">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.lineSpacing")}</span>
            <NumberStepper
              value={activeMdPreset.body.line_spacing}
              min={1.0}
              max={3.0}
              step={0.05}
              widthClass="w-full"
              onChange={(v) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  body: { ...activeMdPreset.body, line_spacing: v },
                })
              }
            />
          </div>
          <SpacingField
            label={t("mord.ribbon.spaceBefore")}
            ptValue={activeMdPreset.body.space_before_pt ?? 0}
            unit={activeMdPreset.body.space_before_unit || "lines"}
            linesValue={activeMdPreset.body.space_before_lines ?? 0}
            maxPt={36}
            onChangePt={(v) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                body: { ...activeMdPreset.body, space_before_pt: v },
              })
            }
            onChangeLines={(v) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                body: { ...activeMdPreset.body, space_before_lines: v },
              })
            }
            onChangeUnit={(u) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                body: { ...activeMdPreset.body, space_before_unit: u },
              })
            }
          />
          <SpacingField
            label={t("mord.ribbon.spaceAfter")}
            ptValue={activeMdPreset.body.space_after_pt}
            unit={activeMdPreset.body.space_after_unit || "lines"}
            linesValue={activeMdPreset.body.space_after_lines ?? 0}
            maxPt={36}
            onChangePt={(v) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                body: { ...activeMdPreset.body, space_after_pt: v },
              })
            }
            onChangeLines={(v) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                body: { ...activeMdPreset.body, space_after_lines: v },
              })
            }
            onChangeUnit={(u) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                body: { ...activeMdPreset.body, space_after_unit: u },
              })
            }
          />
          <div className="flex flex-1 min-w-[52px] flex-col gap-1">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.indent")}</span>
            <NumberStepper
              value={activeMdPreset.body.first_line_indent_chars}
              min={0}
              max={4}
              step={1}
              widthClass="w-full"
              onChange={(v) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  body: { ...activeMdPreset.body, first_line_indent_chars: v },
                })
              }
            />
          </div>
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_align"
        label={t("mord.ribbon.colorAlign")}
        minWidth={168}
        customWidth={groupWidths["md_align"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-2">
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.textColor")}</span>
            <RgbColorPicker
              title={t("mord.ribbon.bodyColorTitle")}
              value={activeMdPreset.body.color}
              onChange={(hex) =>
                onUpdateMdPreset({
                  ...activeMdPreset,
                  body: { ...activeMdPreset.body, color: hex },
                })
              }
            />
          </div>
          <div className="flex flex-1 flex-col gap-1">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.align")}</span>
            <div role="group" aria-label={t("mord.ribbon.bodyAlignAria")} className="flex w-full rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) p-0.5 h-8 items-center">
              {([
                ["left", t("mord.ribbon.alignLeft"), AlignLeft],
                ["center", t("mord.ribbon.alignCenter"), AlignCenter],
                ["right", t("mord.ribbon.alignRight"), AlignRight],
                ["justify", t("mord.ribbon.alignJustify"), AlignJustify],
              ] as const).map(([val, title, Icon]) => {
                const pressed = activeMdPreset.body.align === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-label={title}
                    aria-pressed={pressed}
                    title={title}
                    onClick={() =>
                      onUpdateMdPreset({
                        ...activeMdPreset,
                        body: { ...activeMdPreset.body, align: val },
                      })
                    }
                    className={`flex-1 h-full rounded-(--pagella-radius-sm) cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                      pressed
                        ? "bg-(--pagella-accent-fill) text-(--pagella-accent)"
                        : "text-(--text-secondary) hover:text-(--text-primary)"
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
        groupKey="md_list"
        label={t("mord.ribbon.numbering")}
        minWidth={128}
        maxWidth={180}
        customWidth={groupWidths["md_list"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 flex-col gap-1">
          <span className="text-[11px] leading-none text-(--text-secondary)">{t("editor.cmd.orderedListStyle")}</span>
          <SelectMenu
            value={normalizeOrderedListStyle(activeMdPreset.list?.ordered_style)}
            options={ORDERED_LIST_STYLES.map((item) => ({ value: item.value, label: item.label }))}
            onChange={(next) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                list: { ...activeMdPreset.list, ordered_style: next as OrderedListStyle },
              })
            }
            ariaLabel={t("editor.cmd.orderedListStyle")}
            className="h-8 w-full min-w-0 rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-2 text-[12px] text-(--text-primary) focus:outline-none focus-visible:border-(--pagella-accent)"
          />
        </div>
      </RibbonGroup>
    </>
  );
}
