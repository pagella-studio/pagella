export type ChangelogTag = "feat" | "ui" | "perf" | "fix";

export interface ChangelogItem {
  tag: ChangelogTag;
  text: string;
}

export interface ReleaseNoteEntry {
  version: string;
  date: string;
  summary?: string;
  items: ChangelogItem[];
}

export const APP_CHANGELOG: ReleaseNoteEntry[] = [
  {
    version: "1.0.0",
    date: "2026-12-27",
    summary: "首个开源发行版",
    items: [
      { tag: "feat", text: "面向科研与长文写作的 Markdown 桌面工作台，支持多目录工作区、三栏布局、上下分屏与独立窗口" },
      { tag: "feat", text: "内置 mord 排版引擎：实时分页预览、程序生成母版、原生 Word 公式与跨章节合并导出（.docx）" },
      { tag: "feat", text: "内置交叉引用、写作建议、内嵌 Diff、文档大纲、内容统计、Git 版本管理与 PDFView 阅读器" },
      { tag: "feat", text: "开放外部插件架构与官方插件目录，支持免令牌 GitHub Releases 独立检查更新与 SHA256 校验安装" },
    ],
  },
];
