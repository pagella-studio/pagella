import type { PreviewContentStats } from "../../types";
import type { CorePluginApi } from "../pluginManager";
import "./contentStats.css";

export const CONTENT_STATS_PLUGIN_ID = "core.content-stats";

const METRICS: ReadonlyArray<{
  key: keyof Pick<PreviewContentStats, "pages" | "words" | "images" | "tables" | "formulas">;
  full: string;
  short: string;
}> = [
  { key: "pages", full: "总页数", short: "页" },
  { key: "words", full: "字数", short: "字" },
  { key: "images", full: "图数", short: "图" },
  { key: "tables", full: "表数", short: "表" },
  { key: "formulas", full: "公式数", short: "式" },
];

export function activateContentStats(api: CorePluginApi): void {
  const formatter = new Intl.NumberFormat("zh-CN");

  function formatNumber(value: number): string {
    const n = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    return formatter.format(n);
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
        const signature = [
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
          empty.textContent = "未打开文档";
          root.appendChild(empty);
          root.title = "文档统计";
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
          labelFull.textContent = metric.full;

          const labelShort = document.createElement("span");
          labelShort.className = "mdx-label-short";
          labelShort.textContent = metric.short;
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
        root.title =
          "总页数：" + formatNumber(stats.pages) +
          "　字数：" + formatNumber(stats.words) +
          "　图数：" + formatNumber(stats.images) +
          "　公式数：" + formatNumber(stats.formulas) +
          "　表数：" + formatNumber(stats.tables);
        root.setAttribute("aria-label", root.title);
      }

      renderStats(api.preview.getStats());
      const unsubscribe = api.preview.subscribeStats(renderStats);

      return function cleanup() {
        unsubscribe();
        root.remove();
      };
    },
  });
}
