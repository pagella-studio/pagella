import { Bold } from "lucide-react";
import { WordFontSizePicker } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { MiniToggle, RibbonGroup, SpacingField } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import type { HeadingStyle, RibbonTabContext } from "../../../types";

const HEADING_LEVELS = [1, 2, 3, 4] as const;

interface HeadingRibbonProps extends RibbonTabContext {
  selectedLevel: number;
  onSelectLevel: (level: number) => void;
}

export function HeadingRibbon({
  activeMdPreset, fonts, groupWidths, onUpdateMdPreset, resizeGroupWidth, selectedLevel, onSelectLevel,
}: HeadingRibbonProps) {
  const levels = HEADING_LEVELS.filter((level) => activeMdPreset.headings.some((item) => item.level === level));
  const currentLevel = levels.find((level) => level === selectedLevel) ?? levels[0];
  const activeHeading = activeMdPreset.headings.find(({ level }) => level === currentLevel);

  const updateHeading = (level: number, patch: Partial<HeadingStyle>) => {
    onUpdateMdPreset({
      ...activeMdPreset,
      headings: activeMdPreset.headings.map((h) =>
        h.level === level ? { ...h, ...patch } : h
      ),
    });
  };

  return (
    <>
      <RibbonGroup
        groupKey="md_h_num"
        label="编号"
        minWidth={92}
        customWidth={groupWidths["md_h_num"]}
        onResizeWidth={resizeGroupWidth}
      >
        <MiniToggle
          stretch
          label="自动编号"
          title="自动编号"
          active={activeMdPreset.heading_auto_number}
          onClick={() =>
            onUpdateMdPreset({
              ...activeMdPreset,
              heading_auto_number: !activeMdPreset.heading_auto_number,
            })
          }
        />
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_h_lvl"
        label="标题层级"
        minWidth={168}
        customWidth={groupWidths["md_h_lvl"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div role="group" aria-label="标题层级" className="flex w-full items-center gap-1">
          {levels.map((lvl) => (
            <button
              key={lvl}
              type="button"
              aria-pressed={activeHeading?.level === lvl}
              onClick={() => onSelectLevel(lvl)}
              className={`flex-1 min-w-[32px] h-8 rounded-md text-[12.5px] font-semibold border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
                activeHeading?.level === lvl
                  ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517]"
                  : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500"
              }`}
            >
              H{lvl}
            </button>
          ))}
        </div>
      </RibbonGroup>

      {activeHeading && (
        <RibbonGroup
          groupKey="md_h_fonts"
          label="标题字体"
          minWidth={184}
          maxWidth={320}
          grow
          customWidth={groupWidths.md_h_fonts}
          onResizeWidth={resizeGroupWidth}
        >
          <div className="flex w-full items-center gap-1.5">
            {([["cn_font", "中文"], ["en_font", "西文"]] as const).map(([field, label]) => {
              const current = activeHeading[field] || "";
              return (
                <label key={field} className="flex flex-1 min-w-0 flex-col gap-1">
                  <span className="text-[11px] leading-none text-zinc-400">{label}</span>
                  <SelectMenu
                    ariaLabel={`标题${label}字体`}
                    value={current}
                    options={[
                      { value: "", label: "跟随正文" },
                      ...(current && !fonts.includes(current) ? [{ value: current, label: current }] : []),
                      ...fonts.map((font) => ({ value: font, label: font })),
                    ]}
                    onChange={(next) => updateHeading(activeHeading.level, { [field]: next })}
                    className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
                  />
                </label>
              );
            })}
          </div>
        </RibbonGroup>
      )}

      {activeHeading && (
        <RibbonGroup
          groupKey="md_h_style"
          label={`标题 ${activeHeading.level}`}
          minWidth={376}
          maxWidth={540}
          grow
          customWidth={groupWidths["md_h_style"]}
          onResizeWidth={resizeGroupWidth}
        >
          <div className="flex w-full items-center gap-1.5">
            <div className="flex flex-1 min-w-[84px] flex-col gap-1">
              <span className="text-[11px] leading-none text-zinc-400">字号</span>
              <WordFontSizePicker
                value={activeHeading.size_pt}
                showStepButtons={false}
                onChange={(pt) => updateHeading(activeHeading.level, { size_pt: pt })}
              />
            </div>
            <SpacingField
              label="段前"
              ptValue={activeHeading.space_before_pt}
              unit={activeHeading.space_before_unit || "lines"}
              linesValue={activeHeading.space_before_lines ?? 0.5}
              maxPt={48}
              onChangePt={(v) =>
                updateHeading(activeHeading.level, { space_before_pt: v })
              }
              onChangeLines={(v) =>
                updateHeading(activeHeading.level, { space_before_lines: v })
              }
              onChangeUnit={(u) =>
                updateHeading(activeHeading.level, { space_before_unit: u })
              }
            />
            <SpacingField
              label="段后"
              ptValue={activeHeading.space_after_pt}
              unit={activeHeading.space_after_unit || "lines"}
              linesValue={activeHeading.space_after_lines ?? 0.5}
              maxPt={36}
              onChangePt={(v) =>
                updateHeading(activeHeading.level, { space_after_pt: v })
              }
              onChangeLines={(v) =>
                updateHeading(activeHeading.level, { space_after_lines: v })
              }
              onChangeUnit={(u) =>
                updateHeading(activeHeading.level, { space_after_unit: u })
              }
            />
            <div className="flex flex-col items-center gap-1 shrink-0">
              <span className="text-[11px] leading-none text-zinc-400">颜色</span>
              <RgbColorPicker
                title="标题颜色"
                value={activeHeading.color}
                onChange={(hex) =>
                  updateHeading(activeHeading.level, { color: hex })
                }
              />
            </div>
            <div className="flex items-center gap-1 pt-3.5 shrink-0">
              <button
                type="button"
                aria-label="加粗"
                aria-pressed={activeHeading.bold}
                title="加粗"
                onClick={() =>
                  updateHeading(activeHeading.level, { bold: !activeHeading.bold })
                }
                className={`w-8 h-8 rounded-md border flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
                  activeHeading.bold
                    ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517]"
                    : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500"
                }`}
              >
                <Bold aria-hidden="true" className="w-4 h-4" />
              </button>
              <MiniToggle
                label="分页"
                title="段前自动分页"
                active={activeHeading.page_break_before}
                onClick={() =>
                  updateHeading(activeHeading.level, {
                    page_break_before: !activeHeading.page_break_before,
                  })
                }
              />
            </div>
          </div>
        </RibbonGroup>
      )}
    </>
  );
}
