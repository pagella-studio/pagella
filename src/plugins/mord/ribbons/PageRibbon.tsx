import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { NumberStepper } from "../../../components/NumberStepper";
import { MiniToggle, RibbonGroup } from "../../../components/RibbonControls";
import { SelectMenu } from "../../../components/SelectMenu";
import type { MdToWordRules, RibbonTabContext } from "../../../types";

export function PageRibbon({ activeMdPreset, groupWidths, onUpdateMdPreset, resizeGroupWidth }: RibbonTabContext) {
  return (
    <>
      <RibbonGroup
        groupKey="md_paper"
        label="纸张"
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
            ariaLabel="纸张大小"
            className="h-8 flex-1 min-w-[64px] rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[12.5px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
          />
          <MiniToggle
            stretch
            label={activeMdPreset.page.orientation === "portrait" ? "纵向" : "横向"}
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
        label="页边距 (cm)"
        minWidth={268}
        maxWidth={380}
        grow
        customWidth={groupWidths["md_margins"]}
        onResizeWidth={resizeGroupWidth}
      >
        <div className="flex w-full items-center gap-2">
          {([
            ["margin_top_cm", "上"],
            ["margin_bottom_cm", "下"],
            ["margin_left_cm", "左"],
            ["margin_right_cm", "右"],
          ] as const).map(([field, label]) => (
            <div key={field} className="flex flex-1 min-w-[56px] flex-col gap-1">
              <span className="text-[11px] leading-none text-zinc-400">{label}</span>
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
        label="页眉与页码"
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
            label="页眉"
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
                aria-label="页眉文字"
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
                className="h-8 flex-1 min-w-[78px] rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[12px]"
              />
              <div role="group" aria-label="页眉对齐" className="flex rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center shrink-0">
                {([
                  ["left", "页眉左对齐", AlignLeft],
                  ["center", "页眉居中", AlignCenter],
                  ["right", "页眉右对齐", AlignRight],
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
            </>
          )}
          <MiniToggle
            stretch={
              !activeMdPreset.header_footer.show_header &&
              !activeMdPreset.header_footer.show_page_number
            }
            label="页码"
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
                  { value: "of_total", label: "第 1 页 / 共 N 页" },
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
                ariaLabel="页码格式"
                className="h-8 flex-1 min-w-[78px] rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
              />
              <div role="group" aria-label="页码对齐" className="flex rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 h-8 items-center shrink-0">
                {([
                  ["left", "页码左对齐", AlignLeft],
                  ["center", "页码居中", AlignCenter],
                  ["right", "页码右对齐", AlignRight],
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
            </>
          )}
          <MiniToggle
            stretch={
              !activeMdPreset.header_footer.show_header &&
              !activeMdPreset.header_footer.show_page_number
            }
            label="首页不同"
            title="首页隐藏页眉页码"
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
