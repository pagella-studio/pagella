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
    version: "1.1.0",
    date: "2026-12-28",
    summary: "长文编辑与预览性能大幅优化、PDF 超链接交互升级及界面动效打磨",
    items: [
      { tag: "perf", text: "优化长文档 Markdown 键入流畅度：合并编辑器状态同步、可视区公式高亮、缓存定界上下文并防抖写作建议与交叉引用跳转" },
      { tag: "perf", text: "优化 mord 实时预览与缩放帧率：按块缓存实测高度与行内 HTML、按页隔离光标重渲染，侧边栏/分栏缩放改为单层 GPU 合成" },
      { tag: "perf", text: "将文件 I/O、目录扫描与状态读写移至后台，二进制传输本地图片并按需加载设置页与 Python 转换依赖" },
      { tag: "feat", text: "PDFView 支持超链接悬停浮层 Tooltip（显示目标 URL 或解析后的内部页码）及 Ctrl/Cmd + 左键跳转，默认不干扰划词选择" },
      { tag: "feat", text: "外部插件 API 新增 api.ui.renderMath 与 api.ui.openExternalUrl" },
      { tag: "ui", text: "为编辑区搜索栏、交叉引用选择器与上下分屏补充统一平滑展开/收起动效，优化插件单卡更新提示、收起平滑度及设置页间距" },
    ],
  },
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
