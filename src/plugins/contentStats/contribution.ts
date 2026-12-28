import { getLocale, subscribeLocale, t, type MessageKey } from "../../i18n";
import type { PreviewContentStats } from "../../types";
import type { CorePluginApi } from "../pluginManager";
import "./contentStats.css";

export const CONTENT_STATS_PLUGIN_ID = "core.content-stats";

const METRICS: ReadonlyArray<{
  key: keyof Pick<PreviewContentStats, "pages" | "words" | "images" | "tables" | "formulas">;
  fullKey: MessageKey;
  shortKey: MessageKey;
}> = [
  { key: "pages", fullKey: "stats.pages.full", shortKey: "stats.pages.short" },
  { key: "words", fullKey: "stats.words.full", shortKey: "stats.words.short" },
  { key: "images", fullKey: "stats.images.full", shortKey: "stats.images.short" },
  { key: "tables", fullKey: "stats.tables.full", shortKey: "stats.tables.short" },
  { key: "formulas", fullKey: "stats.formulas.full", shortKey: "stats.formulas.short" },
];

export function activateContentStats(api: CorePluginApi): void {
  function formatNumber(value: number): string {
    const n = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    return new Intl.NumberFormat(getLocale()).format(n);
  }

  api.registerPreviewToolbarItem({
    id: "content-stats",
    order: 50,
    render(container) {
      const root = document.createElement("div");
      root.className = "mdx-content-stats";
      root.setAttribute("role", "group");
      root.dataset.empty = "true";
      container.appendChild(root);

      let lastSignature = "";

      function renderStats(stats: PreviewContentStats) {
        const locale = getLocale();
        const signature = [
          locale,
          Boolean(stats.hasDocument),
          stats.pages,
          stats.words,
          stats.images,
          stats.tables,
          stats.formulas,
        ].join("|");
        if (signature === lastSignature) return;
        lastSignature = signature;
        root.replaceChildren();

        if (!stats.hasDocument || stats.pages <= 0) {
          root.dataset.empty = "true";
          const empty = document.createElement("span");
          empty.className = "mdx-empty";
          empty.textContent = t("stats.noDocument");
          root.appendChild(empty);
          root.title = t("stats.title");
          root.setAttribute("aria-label", root.title);
          return;
        }

        root.dataset.empty = "false";
        const list = document.createElement("div");
        list.className = "mdx-items";

        for (const metric of METRICS) {
          const item = document.createElement("span");
          item.className = "mdx-stat";
          item.dataset.metric = metric.key;

          const label = document.createElement("span");
          label.className = "mdx-stat-label";

          const labelFull = document.createElement("span");
          labelFull.className = "mdx-label-full";
          labelFull.textContent = t(metric.fullKey);

          const labelShort = document.createElement("span");
          labelShort.className = "mdx-label-short";
          labelShort.textContent = t(metric.shortKey);
          labelShort.setAttribute("aria-hidden", "true");

          label.append(labelFull, labelShort);

          const value = document.createElement("b");
          value.className = "mdx-stat-value";
          value.dataset.stat = metric.key;
          value.textContent = formatNumber(stats[metric.key]);

          item.append(label, value);
          list.appendChild(item);
        }

        root.appendChild(list);
        root.title = t("stats.summary", {
          pages: formatNumber(stats.pages),
          words: formatNumber(stats.words),
          images: formatNumber(stats.images),
          formulas: formatNumber(stats.formulas),
          tables: formatNumber(stats.tables),
        });
        root.setAttribute("aria-label", root.title);
      }

      renderStats(api.preview.getStats());
      const unsubscribe = api.preview.subscribeStats(renderStats);
      const unsubscribeLocale = subscribeLocale(() => renderStats(api.preview.getStats()));

      return function cleanup() {
        unsubscribe();
        unsubscribeLocale();
        root.remove();
      };
    },
  });
}
