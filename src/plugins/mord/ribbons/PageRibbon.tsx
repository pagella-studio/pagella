import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { NumberStepper } from "../../../components/NumberStepper";
import { MiniToggle, RibbonGroup } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import { useI18n } from "../../../i18n";
import type { MdToWordRules, RibbonTabContext } from "../../../types";

export function PageRibbon({ activeMdPreset, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
  const { t } = useI18n();
  return (
    <>
      <RibbonGroup
        groupKey="md_paper"
        label={t("mord.ribbon.paper")}
        minWidth={144}
        customWidth={groupWidths["md_paper"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-2">
          <SelectMenu
            value={activeMdPreset.page.size}
            options={[
              { value: "A4", label: "A4" },
              { value: "Letter", label: "Letter" },
              { value: "B5", label: "B5" },
            ]}
            onChange={(next) =>
              onUpdateMdPreset({
                ...activeMdPreset,
                page: {
                  ...activeMdPreset.page,
                  size: next as MdToWordRules["page"]["size"],
                },
              })
            }
            ariaLabel={t("mord.ribbon.paperSizeAria")}
            className="h-8 flex-1 min-w-[64px] rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-2 text-[12.5px] text-(--text-primary) focus:outline-none focus-visible:border-(--pagella-accent)"
          />
          <MiniToggle
            stretch
            label={activeMdPreset.page.orientation === "portrait" ? t("mord.ribbon.portrait") : t("mord.ribbon.landscape")}
            active={activeMdPreset.page.orientation === "landscape"}
            onClick={() =>
              onUpdateMdPreset({
                ...activeMdPreset,
                page: {
                  ...activeMdPreset.page,
                  orientation:
                    activeMdPreset.page.orientation === "portrait"
                      ? "landscape"
                      : "portrait",
                },
              })
            }
          />
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_margins"
        label={t("mord.ribbon.marginsGroup")}
        minWidth={268}
        maxWidth={380}
        grow
        customWidth={groupWidths["md_margins"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-2">
          {([
            ["margin_top_cm", t("mord.ribbon.marginTop")],
            ["margin_bottom_cm", t("mord.ribbon.marginBottom")],
            ["margin_left_cm", t("mord.ribbon.marginLeft")],
            ["margin_right_cm", t("mord.ribbon.marginRight")],
          ] as const).map(([field, label]) => (
            <div key={field} className="flex flex-1 min-w-[56px] flex-col gap-1">
              <span className="text-[11px] leading-none text-(--text-secondary)">{label}</span>
              <NumberStepper
                value={activeMdPreset.page[field]}
                min={0.5}
                max={6}
                step={0.1}
                widthClass="w-full"
                onChange={(v) =>
                  onUpdateMdPreset({
                    ...activeMdPreset,
                    page: { ...activeMdPreset.page, [field]: v },
                  })
                }
              />
            </div>
          ))}
        </div>
      </RibbonGroup>

      <RibbonGroup
        groupKey="md_hf"
        label={t("mord.ribbon.headerFooterGroup")}
        minWidth={
          activeMdPreset.header_footer.show_header ||
          activeMdPreset.header_footer.show_page_number
            ? 240
            : 196
        }
        grow={
          activeMdPreset.header_footer.show_header ||
          activeMdPreset.header_footer.show_page_number
        }
        customWidth={groupWidths["md_hf"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5">
          <MiniToggle
            stretch={
              !activeMdPreset.header_footer.show_header &&
              !activeMdPreset.header_footer.show_page_number
            }
            label={t("mord.ribbon.header")}
            active={activeMdPreset.header_footer.show_header}
            onClick={() => {
              resizeGroupWidth("md_hf", undefined);
              onUpdateMdPreset({
                ...activeMdPreset,
                header_footer: {
                  ...activeMdPreset.header_footer,
                  show_header: !activeMdPreset.header_footer.show_header,
                },
              });
            }}
          />
          {activeMdPreset.header_footer.show_header && (
            <>
              <input
                type="text"
                aria-label={t("mord.ribbon.headerTextAria")}
                value={activeMdPreset.header_footer.header_text}
                onChange={(e) =>
                  onUpdateMdPreset({
                    ...activeMdPreset,
                    header_footer: {
                      ...activeMdPreset.header_footer,
                      header_text: e.target.value,
                    },
                  })
                }
                placeholder="{title} {date}"
                className="h-8 flex-1 min-w-[78px] rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-2 text-[12px]"
              />
              <div role="group" aria-label={t("mord.ribbon.headerAlignAria")} className="flex rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) p-0.5 h-8 items-center shrink-0">
                {([
                  ["left", t("mord.ribbon.headerAlignLeft"), AlignLeft],
                  ["center", t("mord.ribbon.headerAlignCenter"), AlignCenter],
                  ["right", t("mord.ribbon.headerAlignRight"), AlignRight],
                ] as const).map(([val, title, Icon]) => {
                  const curAlign = activeMdPreset.header_footer.header_align || "right";
                  const pressed = curAlign === val;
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
                          header_footer: {
                            ...activeMdPreset.header_footer,
                            header_align: val,
                          },
                        })
                      }
                      className={`w-6 h-full rounded-(--pagella-radius-sm) cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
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
            </>
          )}
          <MiniToggle
            stretch={
              !activeMdPreset.header_footer.show_header &&
              !activeMdPreset.header_footer.show_page_number
            }
            label={t("mord.ribbon.pageNumber")}
            active={activeMdPreset.header_footer.show_page_number}
            onClick={() => {
              resizeGroupWidth("md_hf", undefined);
              onUpdateMdPreset({
                ...activeMdPreset,
                header_footer: {
                  ...activeMdPreset.header_footer,
                  show_page_number: !activeMdPreset.header_footer.show_page_number,
                },
              });
            }}
          />
          {activeMdPreset.header_footer.show_page_number && (
            <>
              <SelectMenu
                value={activeMdPreset.header_footer.page_number_format}
                options={[
                  { value: "of_total", label: t("mord.ribbon.pageNumberOfTotal") },
                  { value: "dash", label: "— 1 —" },
                  { value: "simple", label: "1" },
                ]}
                onChange={(next) =>
                  onUpdateMdPreset({
                    ...activeMdPreset,
                    header_footer: {
                      ...activeMdPreset.header_footer,
                      page_number_format: next as "simple" | "of_total" | "dash",
                    },
                  })
                }
                ariaLabel={t("mord.ribbon.pageNumberFormatAria")}
                className="h-8 flex-1 min-w-[78px] rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-2 text-[12px] text-(--text-primary) focus:outline-none focus-visible:border-(--pagella-accent)"
              />
              <div role="group" aria-label={t("mord.ribbon.pageNumberAlignAria")} className="flex rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) p-0.5 h-8 items-center shrink-0">
                {([
                  ["left", t("mord.ribbon.pageNumberAlignLeft"), AlignLeft],
                  ["center", t("mord.ribbon.pageNumberAlignCenter"), AlignCenter],
                  ["right", t("mord.ribbon.pageNumberAlignRight"), AlignRight],
                ] as const).map(([val, title, Icon]) => {
                  const curAlign = activeMdPreset.header_footer.page_number_align || "center";
                  const pressed = curAlign === val;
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
                          header_footer: {
                            ...activeMdPreset.header_footer,
                            page_number_align: val,
                          },
                        })
                      }
                      className={`w-6 h-full rounded-(--pagella-radius-sm) cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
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
            </>
          )}
          <MiniToggle
            stretch={
              !activeMdPreset.header_footer.show_header &&
              !activeMdPreset.header_footer.show_page_number
            }
            label={t("mord.ribbon.differentFirstPage")}
            title={t("mord.ribbon.differentFirstPageTitle")}
            active={activeMdPreset.header_footer.different_first_page}
            onClick={() =>
              onUpdateMdPreset({
                ...activeMdPreset,
                header_footer: {
                  ...activeMdPreset.header_footer,
                  different_first_page: !activeMdPreset.header_footer.different_first_page,
                },
              })
            }
          />
        </div>
      </RibbonGroup>
    </>
  );
}
