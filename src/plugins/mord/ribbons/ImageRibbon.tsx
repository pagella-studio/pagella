import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { NumberStepper } from "../../../components/NumberStepper";
import { RgbColorPicker } from "../../../components/RgbColorPicker";
import { MiniToggle, RibbonGroup, SpacingField } from "../../../components/RibbonControls";
import type { MdToWordRules, RibbonTabContext } from "../../../types";

export function ImageRibbon({ activeMdPreset, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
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
        label="尺寸与宽度"
        minWidth={232}
        maxWidth={340}
        grow
        customWidth={groupWidths["md_img_size"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex-1 min-w-[82px] flex flex-col gap-1">
            <span className="text-[11px] leading-none text-zinc-400">最大宽度(%)</span>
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
            <span className="text-[11px] leading-none text-zinc-400">文内宽</span>
            <MiniToggle
              label="优先"
              title="优先采用自带宽度"
              active={activeImage.respect_md_width !== false}
              onClick={() =>
                updateImage({ respect_md_width: !(activeImage.respect_md_width !== false) })
              }
            />
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">纵横比</span>
            <MiniToggle
              label="锁定"
              title="锁定纵横比"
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
        label="图片样式"
        minWidth={248}
        maxWidth={380}
        grow
        customWidth={groupWidths["md_img_layout"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">对齐</span>
            <div role="group" aria-label="图片对齐" className="flex rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center">
              {([
                ["left", "左对齐", AlignLeft],
                ["center", "居中", AlignCenter],
                ["right", "右对齐", AlignRight],
              ] as const).map(([val, title, Icon]) => {
                const pressed = activeImage.align === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-label={`图片${title}`}
                    aria-pressed={pressed}
                    title={title}
                    onClick={() => updateImage({ align: val })}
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
          <SpacingField
            label="段前"
            ptValue={activeImage.space_before_pt ?? 6}
            unit={activeImage.space_before_unit || "lines"}
            linesValue={activeImage.space_before_lines ?? 0.5}
            maxPt={36}
            onChangePt={(v) => updateImage({ space_before_pt: v })}
            onChangeLines={(v) => updateImage({ space_before_lines: v })}
            onChangeUnit={(u) => updateImage({ space_before_unit: u })}
          />
          <SpacingField
            label="段后"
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
        label="边框与图注"
        minWidth={176}
        customWidth={groupWidths["md_img_border"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">边框</span>
            <MiniToggle
              label="边框"
              title="图片边框"
              active={Boolean(activeImage.border_enabled)}
              onClick={() => updateImage({ border_enabled: !activeImage.border_enabled })}
            />
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">框色</span>
            <RgbColorPicker
              title="图片边框颜色"
              sizeClass="w-7.5 h-8"
              value={activeImage.border_color || "#CBD5E1"}
              onChange={(hex) => updateImage({ border_color: hex, border_enabled: true })}
            />
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <span className="text-[11px] leading-none text-zinc-400">显示</span>
            <MiniToggle
              label="图注"
              title="显示题注"
              active={activeImage.show_caption}
              onClick={() => updateImage({ show_caption: !activeImage.show_caption })}
            />
          </div>
        </div>
      </RibbonGroup>
    </>
  );
}
