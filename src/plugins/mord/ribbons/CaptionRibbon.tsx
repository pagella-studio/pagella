import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { WordFontSizePicker } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { RibbonGroup, SpacingField } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import type { RibbonTabContext, TableCaptionStyle } from "../../../types";

export type CaptionKind = "figure" | "table";

interface CaptionRibbonProps extends RibbonTabContext {
  selectedKind: CaptionKind;
  onSelectKind: (kind: CaptionKind) => void;
}

export function CaptionRibbon({
  activeMdPreset,
  fonts,
  groupWidths,
  onUpdateMdPreset,
  resizeGroupWidth,
  selectedKind,
  onSelectKind,
}: CaptionRibbonProps) {
  const isFigure = selectedKind === "figure";
  const caption: TableCaptionStyle = isFigure
    ? activeMdPreset.figure_caption || {
        cn_font: activeMdPreset.fonts.cn_font,
        en_font: activeMdPreset.fonts.en_font,
        font_size_pt: 10.5,
        color: "#000000",
        align: "center",
        space_before_pt: 4,
        space_before_unit: "lines",
        space_before_lines: 0.5,
        space_after_pt: 8,
        space_after_unit: "lines",
        space_after_lines: 0.5,
      }
    : activeMdPreset.table_caption || {
        cn_font: activeMdPreset.fonts.cn_font,
        en_font: activeMdPreset.fonts.en_font,
        font_size_pt: 10.5,
        color: "#000000",
        align: "center",
        space_before_pt: 6,
        space_before_unit: "lines",
        space_before_lines: 0.5,
        space_after_pt: 4,
        space_after_unit: "lines",
        space_after_lines: 0.5,
      };

  const updateCaption = (patch: Partial<TableCaptionStyle>) => {
    const key = isFigure ? "figure_caption" : "table_caption";
    onUpdateMdPreset({
      ...activeMdPreset,
      [key]: { ...caption, ...patch },
    });
  };

  const kindLabel = isFigure ? "图题注" : "表题注";

  return (
    <>
      <RibbonGroup
        groupKey="md_caption_kind"
        label="题注对象"
        minWidth={128}
        customWidth={groupWidths["md_caption_kind"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div role="group" aria-label="题注对象" className="flex w-full items-center gap-1">
          {([
            ["figure", "图注"],
            ["table", "表注"],
          ] as const).map(([kind, label]) => {
            const pressed = selectedKind === kind;
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={pressed}
                onClick={() => onSelectKind(kind)}
                className={`flex-1 min-w-[46px] h-8 rounded-md text-[12px] font-medium border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
                  pressed
                    ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517]"
                    : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_caption_font"
        label={`${kindLabel}字体`}
        minWidth={264}
        maxWidth={440}
        grow
        customWidth={groupWidths["md_caption_font"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          {([
            ["cn_font", "中文"],
            ["en_font", "西文"],
          ] as const).map(([field, label]) => {
            const val = caption[field] || activeMdPreset.fonts[field];
            return (
              <div key={field} className="flex flex-1 min-w-0 flex-col gap-1">
                <span className="text-[11px] leading-none text-zinc-400">{label}</span>
                <SelectMenu
                  value={val}
                  options={[
                    ...(!fonts.includes(val) ? [{ value: val, label: val }] : []),
                    ...fonts.map((f) => ({ value: f, label: f })),
                  ]}
                  onChange={(next) => updateCaption({ [field]: next })}
                  ariaLabel={`${kindLabel}${label}字体`}
                  className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
                />
              </div>
            );
          })}
          <div className="flex flex-1 min-w-[78px] flex-col gap-1">
            <span className="text-[11px] leading-none text-zinc-400">字号</span>
            <WordFontSizePicker
              value={caption.font_size_pt}
              showStepButtons={false}
              onChange={(pt) => updateCaption({ font_size_pt: pt })}
            />
          </div>
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_caption_style"
        label={`${kindLabel}间距与对齐`}
        minWidth={308}
        maxWidth={460}
        grow
        customWidth={groupWidths["md_caption_style"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <SpacingField
            label="段前"
            ptValue={caption.space_before_pt ?? (isFigure ? 4 : 6)}
            unit={caption.space_before_unit || "lines"}
            linesValue={caption.space_before_lines ?? 0.5}
            maxPt={72}
            ptStep={0.5}
            onChangePt={(pt) => updateCaption({ space_before_pt: pt })}
            onChangeLines={(lines) => updateCaption({ space_before_lines: lines })}
            onChangeUnit={(unit) => updateCaption({ space_before_unit: unit })}
          />
          <SpacingField
            label="段后"
            ptValue={caption.space_after_pt ?? (isFigure ? 8 : 4)}
            unit={caption.space_after_unit || "lines"}
            linesValue={caption.space_after_lines ?? 0.5}
            maxPt={72}
            ptStep={0.5}
            onChangePt={(pt) => updateCaption({ space_after_pt: pt })}
            onChangeLines={(lines) => updateCaption({ space_after_lines: lines })}
            onChangeUnit={(unit) => updateCaption({ space_after_unit: unit })}
          />
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">字色</span>
            <RgbColorPicker
              title={`${kindLabel}颜色`}
              sizeClass="w-7.5 h-8"
              value={caption.color}
              onChange={(hex) => updateCaption({ color: hex })}
            />
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">对齐</span>
            <div role="group" aria-label={`${kindLabel}对齐`} className="flex rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center">
              {([
                ["left", "左对齐", AlignLeft],
                ["center", "居中", AlignCenter],
                ["right", "右对齐", AlignRight],
              ] as const).map(([val, title, Icon]) => {
                const pressed = caption.align === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-label={`${kindLabel}${title}`}
                    aria-pressed={pressed}
                    title={title}
                    onClick={() => updateCaption({ align: val })}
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
    </>
  );
}
