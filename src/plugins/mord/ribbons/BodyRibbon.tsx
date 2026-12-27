import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from "lucide-react";
import { NumberStepper, WordFontSizePicker } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { RibbonGroup, SpacingField } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import type { RibbonTabContext } from "../../../types";

export function BodyRibbon({ activeMdPreset, fonts, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
  return (
    <>
      <RibbonGroup
        groupKey="md_font_family"
        label="字体"
        minWidth={196}
        maxWidth={340}
        grow
        customWidth={groupWidths["md_font_family"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-2">
          {([
            ["cn_font", "中文"],
            ["en_font", "西文"],
          ] as const).map(([field, label]) => (
            <div key={field} className="flex flex-1 min-w-0 flex-col gap-1">
              <span className="text-[11px] leading-none text-zinc-400">{label}</span>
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
                ariaLabel={`${label}字体`}
                className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
              />
            </div>
          ))}
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_font_size"
        label="正文字号"
        minWidth={172}
        maxWidth={220}
        customWidth={groupWidths["md_font_size"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full flex-col gap-1">
          <span className="text-[11px] leading-none text-zinc-400">字号</span>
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
        label="行距与缩进"
        minWidth={276}
        maxWidth={420}
        grow
        customWidth={groupWidths["md_spacing"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-1.5">
          <div className="flex flex-1 min-w-[54px] flex-col gap-1">
            <span className="text-[11px] leading-none text-zinc-400">行距</span>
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
            label="段前"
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
            label="段后"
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
            <span className="text-[11px] leading-none text-zinc-400">缩进</span>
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
        label="颜色与对齐"
        minWidth={168}
        customWidth={groupWidths["md_align"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-2">
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">字色</span>
            <RgbColorPicker
              title="正文字色"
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
            <span className="text-[11px] leading-none text-zinc-400">对齐</span>
            <div role="group" aria-label="正文对齐" className="flex w-full rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center">
              {([
                ["left", "左对齐", AlignLeft],
                ["center", "居中对齐", AlignCenter],
                ["right", "右对齐", AlignRight],
                ["justify", "两端对齐", AlignJustify],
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
                    className={`flex-1 h-full rounded cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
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
    </>
  );
}
