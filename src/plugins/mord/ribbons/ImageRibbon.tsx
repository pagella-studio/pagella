import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { NumberStepper } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { MiniToggle, RibbonGroup, SpacingField } from "../../../components/RibbonControls";
import { useI18n } from "../../../i18n";
import type { MdToWordRules, RibbonTabContext } from "../../../types";

export function ImageRibbon({ activeMdPreset, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
  const { t } = useI18n();
  const rawImg = activeMdPreset.image;
  const activeImage: MdToWordRules["image"] = {
    max_width_pct: rawImg?.max_width_pct ?? 85,
    respect_md_width: rawImg?.respect_md_width ?? true,
    lock_aspect_ratio: rawImg?.lock_aspect_ratio ?? true,
    align: rawImg?.align ?? "center",
    space_before_pt: rawImg?.space_before_pt ?? 6,
    space_before_unit: rawImg?.space_before_unit ?? "lines",
    space_before_lines: rawImg?.space_before_lines ?? 0.5,
    space_after_pt: rawImg?.space_after_pt ?? 4,
    space_after_unit: rawImg?.space_after_unit ?? "lines",
    space_after_lines: rawImg?.space_after_lines ?? 0.5,
    border_enabled: rawImg?.border_enabled ?? false,
    border_color: rawImg?.border_color ?? "#CBD5E1",
    show_caption: rawImg?.show_caption ?? true,
  };

  const updateImage = (patch: Partial<MdToWordRules["image"]>) => {
    onUpdateMdPreset({
      ...activeMdPreset,
      image: { ...activeImage, ...patch },
    });
  };

  return (
    <>
      <RibbonGroup
        groupKey="md_img_size"
        label={t("mord.ribbon.imgSizeWidth")}
        minWidth={232}
        maxWidth={340}
        grow
        customWidth={groupWidths["md_img_size"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex-1 min-w-[82px] flex flex-col gap-1">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.maxWidthPct")}</span>
            <NumberStepper
              value={activeImage.max_width_pct}
              min={10}
              max={100}
              step={5}
              widthClass="w-full"
              onChange={(v) => updateImage({ max_width_pct: Math.round(v) })}
            />
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.inlineWidth")}</span>
            <MiniToggle
              label={t("mord.ribbon.prefer")}
              title={t("mord.ribbon.preferMdWidth")}
              active={activeImage.respect_md_width !== false}
              onClick={() =>
                updateImage({ respect_md_width: !(activeImage.respect_md_width !== false) })
              }
            />
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.aspectRatio")}</span>
            <MiniToggle
              label={t("mord.ribbon.lock")}
              title={t("mord.ribbon.lockAspectRatio")}
              active={activeImage.lock_aspect_ratio !== false}
              onClick={() =>
                updateImage({ lock_aspect_ratio: activeImage.lock_aspect_ratio === false })
              }
            />
          </div>
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_img_layout"
        label={t("mord.ribbon.imgStyle")}
        minWidth={248}
        maxWidth={380}
        grow
        customWidth={groupWidths["md_img_layout"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.align")}</span>
            <div role="group" aria-label={t("mord.ribbon.imgAlignAria")} className="flex rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) p-0.5 h-8 items-center">
              {([
                ["left", t("mord.ribbon.alignLeft"), AlignLeft],
                ["center", t("mord.ribbon.alignCenterShort"), AlignCenter],
                ["right", t("mord.ribbon.alignRight"), AlignRight],
              ] as const).map(([val, title, Icon]) => {
                const pressed = activeImage.align === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-label={t("mord.ribbon.imgAlignOptionAria", { align: title })}
                    aria-pressed={pressed}
                    title={title}
                    onClick={() => updateImage({ align: val })}
                    className={`w-6.5 h-full rounded-(--pagella-radius-sm) cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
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
          <SpacingField
            label={t("mord.ribbon.spaceBefore")}
            ptValue={activeImage.space_before_pt ?? 6}
            unit={activeImage.space_before_unit || "lines"}
            linesValue={activeImage.space_before_lines ?? 0.5}
            maxPt={36}
            onChangePt={(v) => updateImage({ space_before_pt: v })}
            onChangeLines={(v) => updateImage({ space_before_lines: v })}
            onChangeUnit={(u) => updateImage({ space_before_unit: u })}
          />
          <SpacingField
            label={t("mord.ribbon.spaceAfter")}
            ptValue={activeImage.space_after_pt ?? 4}
            unit={activeImage.space_after_unit || "lines"}
            linesValue={activeImage.space_after_lines ?? 0.5}
            maxPt={36}
            onChangePt={(v) => updateImage({ space_after_pt: v })}
            onChangeLines={(v) => updateImage({ space_after_lines: v })}
            onChangeUnit={(u) => updateImage({ space_after_unit: u })}
          />
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_img_border"
        label={t("mord.ribbon.imgBorderCaption")}
        minWidth={176}
        customWidth={groupWidths["md_img_border"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.border")}</span>
            <MiniToggle
              label={t("mord.ribbon.border")}
              title={t("mord.ribbon.imgBorderTitle")}
              active={Boolean(activeImage.border_enabled)}
              onClick={() => updateImage({ border_enabled: !activeImage.border_enabled })}
            />
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.borderColor")}</span>
            <RgbColorPicker
              title={t("mord.ribbon.imgBorderColorTitle")}
              sizeClass="w-7.5 h-8"
              value={activeImage.border_color || "#CBD5E1"}
              onChange={(hex) => updateImage({ border_color: hex, border_enabled: true })}
            />
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-(--text-secondary)">{t("mord.ribbon.display")}</span>
            <MiniToggle
              label={t("mord.ribbon.figureCaptionShort")}
              title={t("mord.ribbon.showCaptionTitle")}
              active={activeImage.show_caption}
              onClick={() => updateImage({ show_caption: !activeImage.show_caption })}
            />
          </div>
        </div>
      </RibbonGroup>
    </>
  );
}
