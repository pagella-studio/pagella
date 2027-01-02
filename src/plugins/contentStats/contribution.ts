import { jumpToEditorTarget } from "../../editor/markdown/jumpHighlight";
import { getLocale, subscribeLocale, t, type MessageKey } from "../../i18n";
import type { ContentStatItem, PreviewContentStats, PreviewStatItems } from "../../types";
import type { CorePluginApi } from "../pluginManager";
import "./contentStats.css";

export const CONTENT_STATS_PLUGIN_ID = "core.content-stats";

type ExpandableMetricKey = keyof PreviewStatItems;
type MetricKey = keyof Pick<
  PreviewContentStats,
  "pages" | "words" | "images" | "tables" | "formulas" | "errors"
>;

const METRICS: ReadonlyArray<{
  key: MetricKey;
  fullKey: MessageKey;
  shortKey: MessageKey;
  expandable: boolean;
}> = [
  { key: "pages", fullKey: "stats.pages.full", shortKey: "stats.pages.short", expandable: true },
  { key: "words", fullKey: "stats.words.full", shortKey: "stats.words.short", expandable: false },
  { key: "images", fullKey: "stats.images.full", shortKey: "stats.images.short", expandable: true },
  { key: "tables", fullKey: "stats.tables.full", shortKey: "stats.tables.short", expandable: true },
  { key: "formulas", fullKey: "stats.formulas.full", shortKey: "stats.formulas.short", expandable: true },
  { key: "errors", fullKey: "stats.errors.full", shortKey: "stats.errors.short", expandable: true },
];

function isExpandableMetric(key: MetricKey): key is ExpandableMetricKey {
  return key !== "words";
}

function resolveItemLabel(metric: ExpandableMetricKey, item: ContentStatItem): string {
  if (metric === "pages") {
    const match = /^page:(\d+)$/.exec(item.id);
    if (match) return t("stats.pageItem", { page: Number(match[1]) });
  }
  return item.label;
}

export function activateContentStats(api: CorePluginApi): void {
  function formatNumber(value: number): string {
    const n = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    return new Intl.NumberFormat(getLocale()).format(n);
  }

  api.registerPreviewToolbarItem({
    id: "content-stats",
    order: 50,
    render(container) {
      const ownerDoc = container.ownerDocument;
      const win = ownerDoc.defaultView ?? window;
      const root = ownerDoc.createElement("div");
      root.className = "mdx-content-stats";
      root.setAttribute("role", "group");
      root.dataset.empty = "true";
      container.appendChild(root);

      let latestStats: PreviewContentStats = api.preview.getStats();
      let openMetric: ExpandableMetricKey | null = null;
      let anchorButton: HTMLButtonElement | null = null;
      let popoverEl: HTMLDivElement | null = null;
      let lastBarSignature = "";
      const buttonByMetric = new Map<ExpandableMetricKey, HTMLButtonElement>();

      function positionPopover() {
        if (!popoverEl || !anchorButton || !anchorButton.isConnected) return;
        const rect = anchorButton.getBoundingClientRect();
        const width = Math.min(340, Math.max(240, win.innerWidth - 16));
        popoverEl.style.width = `${width}px`;

        const preferredLeft = rect.left + rect.width / 2 - width / 2;
        const left = Math.max(8, Math.min(preferredLeft, win.innerWidth - width - 8));
        popoverEl.style.left = `${Math.round(left)}px`;

        const spaceAbove = rect.top - 12;
        const spaceBelow = win.innerHeight - rect.bottom - 12;
        if (spaceAbove >= 140 || spaceAbove >= spaceBelow) {
          popoverEl.style.top = "";
          popoverEl.style.bottom = `${Math.max(8, Math.round(win.innerHeight - rect.top + 6))}px`;
          popoverEl.style.maxHeight = `${Math.min(320, Math.max(120, Math.floor(spaceAbove)))}px`;
          popoverEl.dataset.placement = "top";
        } else {
          popoverEl.style.bottom = "";
          popoverEl.style.top = `${Math.max(8, Math.round(rect.bottom + 6))}px`;
          popoverEl.style.maxHeight = `${Math.min(320, Math.max(120, Math.floor(spaceBelow)))}px`;
          popoverEl.dataset.placement = "bottom";
        }
      }

      function syncActiveButtonState() {
        for (const [metricKey, btn] of buttonByMetric) {
          const expanded = openMetric === metricKey;
          btn.setAttribute("aria-expanded", expanded ? "true" : "false");
          btn.classList.toggle("is-active", expanded);
        }
      }

      function closePopover() {
        if (!openMetric && !popoverEl) return;
        openMetric = null;
        anchorButton = null;
        if (popoverEl) {
          popoverEl.remove();
          popoverEl = null;
        }
        ownerDoc.removeEventListener("mousedown", onDocumentMouseDown, true);
        ownerDoc.removeEventListener("keydown", onDocumentKeyDown, true);
        win.removeEventListener("resize", onWindowResize);
        syncActiveButtonState();
      }

      function renderPopoverContent(metric: ExpandableMetricKey, stats: PreviewContentStats) {
        if (!popoverEl) return;
        const meta = METRICS.find((m) => m.key === metric)!;
        const items = stats.items?.[metric] ?? [];

        popoverEl.replaceChildren();
        popoverEl.dataset.metric = metric;

        const header = ownerDoc.createElement("div");
        header.className = "mdx-stats-popover-header";

        const title = ownerDoc.createElement("span");
        title.className = "mdx-stats-popover-title";
        title.textContent = t(meta.fullKey);

        const count = ownerDoc.createElement("span");
        count.className =
          metric === "errors" && items.length > 0
            ? "mdx-stats-popover-count is-danger"
            : "mdx-stats-popover-count";
        count.textContent = formatNumber(items.length);

        header.append(title, count);
        popoverEl.appendChild(header);

        const list = ownerDoc.createElement("div");
        list.className = "mdx-stats-popover-list";
        list.setAttribute("role", "listbox");
        list.setAttribute("aria-label", t(meta.fullKey));

        if (items.length === 0) {
          const empty = ownerDoc.createElement("div");
          empty.className = "mdx-stats-popover-empty";
          empty.textContent = t("stats.popoverEmpty");
          list.appendChild(empty);
        } else {
          for (const item of items) {
            const btn = ownerDoc.createElement("button");
            btn.type = "button";
            btn.className = "mdx-stats-popover-item";
            btn.setAttribute("role", "option");

            const topRow = ownerDoc.createElement("div");
            topRow.className = "mdx-stats-popover-item-row";

            const main = ownerDoc.createElement("div");
            main.className = "mdx-stats-popover-item-main";

            if (metric === "errors" && item.kind) {
              const badge = ownerDoc.createElement("span");
              badge.className = "mdx-stats-popover-badge";
              badge.dataset.kind = item.kind;
              badge.textContent =
                item.kind === "forbidden"
                  ? t("grammar.badgeForbidden")
                  : t("grammar.badgeSyntax");
              main.appendChild(badge);
            }

            const labelEl = ownerDoc.createElement("span");
            labelEl.className = "mdx-stats-popover-item-label";
            labelEl.textContent = resolveItemLabel(metric, item);
            main.appendChild(labelEl);

            const lineBadge = ownerDoc.createElement("span");
            lineBadge.className = "mdx-stats-popover-item-line";
            lineBadge.textContent = t("stats.popoverLine", { line: item.line });

            topRow.append(main, lineBadge);
            btn.appendChild(topRow);

            if (item.detail) {
              const detailEl = ownerDoc.createElement("div");
              detailEl.className = "mdx-stats-popover-item-detail";
              detailEl.textContent = item.detail;
              btn.appendChild(detailEl);
            }

            btn.addEventListener("click", () => {
              const view = api.editor.getView();
              if (view) {
                jumpToEditorTarget(view, {
                  line: item.line,
                  from: item.from,
                  to: item.to,
                });
              }
              closePopover();
            });

            list.appendChild(btn);
          }
        }

        popoverEl.appendChild(list);
        positionPopover();
      }

      function openPopover(metric: ExpandableMetricKey, button: HTMLButtonElement) {
        if (openMetric === metric) {
          closePopover();
          return;
        }
        openMetric = metric;
        anchorButton = button;
        if (!popoverEl) {
          popoverEl = ownerDoc.createElement("div");
          popoverEl.className = "mdx-stats-popover";
          popoverEl.setAttribute("role", "dialog");
          ownerDoc.body.appendChild(popoverEl);
          ownerDoc.addEventListener("mousedown", onDocumentMouseDown, true);
          ownerDoc.addEventListener("keydown", onDocumentKeyDown, true);
          win.addEventListener("resize", onWindowResize);
        }
        renderPopoverContent(metric, latestStats);
        syncActiveButtonState();
      }

      function onDocumentMouseDown(event: MouseEvent) {
        const target = event.target as Node | null;
        if (!target) return;
        if (popoverEl?.contains(target)) return;
        if (root.contains(target)) return;
        closePopover();
      }

      function onDocumentKeyDown(event: KeyboardEvent) {
        if (event.key === "Escape") {
          closePopover();
        }
      }

      function onWindowResize() {
        closePopover();
      }

      function renderStats(stats: PreviewContentStats) {
        latestStats = stats;
        const locale = getLocale();
        const barSignature = [
          locale,
          Boolean(stats.hasDocument),
          stats.pages,
          stats.words,
          stats.images,
          stats.tables,
          stats.formulas,
          stats.errors,
        ].join("|");

        if (!stats.hasDocument || stats.pages <= 0) {
          closePopover();
        }

        if (barSignature !== lastBarSignature) {
          lastBarSignature = barSignature;
          root.replaceChildren();
          buttonByMetric.clear();

          if (!stats.hasDocument || stats.pages <= 0) {
            root.dataset.empty = "true";
            const empty = ownerDoc.createElement("span");
            empty.className = "mdx-empty";
            empty.textContent = t("stats.noDocument");
            root.appendChild(empty);
            root.title = t("stats.title");
            root.setAttribute("aria-label", root.title);
            return;
          }

          root.dataset.empty = "false";
          const list = ownerDoc.createElement("div");
          list.className = "mdx-items";

          for (const metric of METRICS) {
            const metricLabel = t(metric.fullKey);
            const itemEl = metric.expandable
              ? ownerDoc.createElement("button")
              : ownerDoc.createElement("span");

            itemEl.className = metric.expandable ? "mdx-stat mdx-stat-button" : "mdx-stat";
            itemEl.dataset.metric = metric.key;

            if (metric.key === "errors" && stats.errors > 0) {
              itemEl.classList.add("mdx-stat-danger");
            }

            const label = ownerDoc.createElement("span");
            label.className = "mdx-stat-label";

            const labelFull = ownerDoc.createElement("span");
            labelFull.className = "mdx-label-full";
            labelFull.textContent = metricLabel;

            const labelShort = ownerDoc.createElement("span");
            labelShort.className = "mdx-label-short";
            labelShort.textContent = t(metric.shortKey);
            labelShort.setAttribute("aria-hidden", "true");

            label.append(labelFull, labelShort);

            const value = ownerDoc.createElement("b");
            value.className = "mdx-stat-value";
            value.dataset.stat = metric.key;
            value.textContent = formatNumber(stats[metric.key]);

            itemEl.append(label, value);

            if (metric.expandable && isExpandableMetric(metric.key)) {
              const btn = itemEl as HTMLButtonElement;
              const metricKey = metric.key;
              btn.type = "button";
              btn.setAttribute("aria-haspopup", "listbox");
              btn.setAttribute("aria-expanded", openMetric === metricKey ? "true" : "false");
              btn.title = t("stats.clickToExpand", { label: metricLabel });
              if (openMetric === metricKey) {
                btn.classList.add("is-active");
                anchorButton = btn;
              }
              btn.addEventListener("click", (event) => {
                event.stopPropagation();
                openPopover(metricKey, btn);
              });
              buttonByMetric.set(metricKey, btn);
            }

            list.appendChild(itemEl);
          }

          root.appendChild(list);
          root.title = t("stats.summary", {
            pages: formatNumber(stats.pages),
            words: formatNumber(stats.words),
            images: formatNumber(stats.images),
            formulas: formatNumber(stats.formulas),
            tables: formatNumber(stats.tables),
            errors: formatNumber(stats.errors),
          });
          root.setAttribute("aria-label", root.title);
        }

        if (openMetric && popoverEl) {
          const currentBtn = buttonByMetric.get(openMetric);
          if (currentBtn) anchorButton = currentBtn;
          renderPopoverContent(openMetric, stats);
        }
      }

      renderStats(api.preview.getStats());
      const unsubscribe = api.preview.subscribeStats(renderStats);
      const unsubscribeLocale = subscribeLocale(() => {
        lastBarSignature = "";
        renderStats(api.preview.getStats());
      });

      return function cleanup() {
        closePopover();
        unsubscribe();
        unsubscribeLocale();
        root.remove();
      };
    },
  });
}
