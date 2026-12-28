import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { WordFontSizePicker } from "../../../components/NumberStepper";
import { MiniToggle, RibbonGroup } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import { useI18n } from "../../../i18n";
import type { RibbonTabContext, WordMathRules } from "../../../types";

export function MathRibbon({ activeMdPreset, groupWidths, onUpdateMdPreset, resizeGroupWidth, availableMathFonts }: RibbonTabContext) {
  const { t } = useI18n();
  const activeMath: WordMathRules = {
    inline_enabled: true,
    block_enabled: true,
    font: "Cambria Math",
    block_follow_body_size: true,
    block_size_pt: activeMdPreset.body.font_size_pt,
    block_align: "center",
    ...(activeMdPreset.math || {}),
  };

  // Only real Math fonts usable by Word's native Equation Editor (OMML)
  const mathFonts = Array.from(
    new Set(
      availableMathFonts.length > 0 ? availableMathFonts : ["Cambria Math"]
    )
  );
  const selectedMathFont = mathFonts.includes(activeMath.font)
    ? activeMath.font
    : mathFonts[0];

  const updateMath = (patch: Partial<WordMathRules>) => {
    onUpdateMdPreset({
      ...activeMdPreset,
      math: { ...activeMath, ...patch },
    });
  };

  return (
    <>
      <RibbonGroup
        groupKey="md_math_switch"
        label={t("mord.ribbon.mathConvert")}
        minWidth={136}
        customWidth={groupWidths["md_math_switch"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-1.5">
          <MiniToggle
            stretch
            label={t("mord.ribbon.mathInline")}
            title={t("mord.ribbon.mathInlineTitle")}
            active={activeMath.inline_enabled}
            onClick={() => updateMath({ inline_enabled: !activeMath.inline_enabled })}
          />
          <MiniToggle
            stretch
            label={t("mord.ribbon.mathBlock")}
            title={t("mord.ribbon.mathBlockTitle")}
            active={activeMath.block_enabled}
            onClick={() => updateMath({ block_enabled: !activeMath.block_enabled })}
          />
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_math_font"
        label={t("mord.ribbon.mathFontGroup")}
        minWidth={172}
        maxWidth={280}
        grow
        customWidth={groupWidths["md_math_font"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 flex-col gap-1">
          <span className="text-[11px] leading-none text-zinc-400">{t("mord.ribbon.mathFont")}</span>
          <SelectMenu
            value={selectedMathFont}
            options={mathFonts.map((f) => ({ value: f, label: f }))}
            onChange={(next) => updateMath({ font: next })}
            ariaLabel={t("mord.ribbon.mathFont")}
            className="h-8 w-full min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
          />
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_math_block"
        label={t("mord.ribbon.blockMathGroup")}
        minWidth={activeMath.block_follow_body_size ? 182 : 274}
        maxWidth={340}
        grow={!activeMath.block_follow_body_size}
        customWidth={groupWidths["md_math_block"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <MiniToggle
            label={t("mord.ribbon.followBodyShort")}
            title={t("mord.ribbon.followBodySize")}
            active={activeMath.block_follow_body_size}
            onClick={() => {
              resizeGroupWidth("md_math_block", undefined);
              updateMath({
                block_follow_body_size: !activeMath.block_follow_body_size,
              });
            }}
          />
          {!activeMath.block_follow_body_size && (
            <div className="flex-1 min-w-[92px]">
              <WordFontSizePicker
                value={activeMath.block_size_pt}
                showStepButtons={false}
                onChange={(pt) => updateMath({ block_size_pt: pt })}
              />
            </div>
          )}
          <div role="group" aria-label={t("mord.ribbon.blockMathAlignAria")} className="flex rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center shrink-0">
            {([
              ["left", t("mord.ribbon.alignLeft"), AlignLeft],
              ["center", t("mord.ribbon.alignCenterShort"), AlignCenter],
              ["right", t("mord.ribbon.alignRight"), AlignRight],
            ] as const).map(([val, title, Icon]) => {
              const pressed = activeMath.block_align === val;
              return (
                <button
                  key={val}
                  type="button"
                  aria-label={t("mord.ribbon.blockMathAlignOptionAria", { align: title })}
                  aria-pressed={pressed}
                  title={title}
                  onClick={() => updateMath({ block_align: val })}
                  className={`w-6.5 h-full rounded cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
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
      </RibbonGroup>
    </>
  );
}
