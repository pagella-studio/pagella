import type { ResolvedLocale } from "./i18n";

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
    version: "1.3.0",
    date: "2026-12-28",
    summary: "App 与 Runtime 分层增量更新、子图题注精简及多项编辑器与预览性能优化",
    items: [
      { tag: "feat", text: "支持 App 与 Runtime 分层增量更新：日常仅下载约 3 MB 的 win64-app.zip 原地静默替换并自动重启（失败自动回滚 .bak），运行时升级或缺失补丁时自动回退静默 NSIS（/S）" },
      { tag: "feat", text: "build.ps1 支持 -PatchOnly 快速构建增量补丁，update.json 升级为 schemaVersion 2 并保留 installer 字段兼容旧版" },
      { tag: "ui", text: "子图题注在实时预览与 Word 导出中隐藏「图 x-x」前缀（如显示为 (a) 标题），总图题与正文交叉引用保持完整编号" },
      { tag: "ui", text: "移除设置中的「通用」页面、禁用 Ctrl+H 触发的 CodeMirror 原生查找/替换面板，并移除工具栏 Diff 图标右上角橙色圆点" },
      { tag: "perf", text: "外部文件轮询增加窗口隐藏跳过与 mtime/size 指纹门控，去掉应用状态 JSON 缩进格式化，并延后图片回退查找中的 canonicalize" },
      { tag: "perf", text: "预览右侧滚动同步与交叉引用悬停检测增加 rAF 节流，公式高亮缓存块公式范围并限定为视口扫描，收紧写作建议的块公式判定条件" },
      { tag: "fix", text: "Word 实时预览自动刷新同路径替换的本地图片" },
    ],
  },
  {
    version: "1.2.0",
    date: "2026-12-28",
    summary: "动态分栏与合成层舒展动效、编辑器撤销/重做按钮及跨面板拖拽性能优化",
    items: [
      { tag: "feat", text: "Markdown 编辑器顶部工具栏新增撤销（Ctrl+Z）与重做（Ctrl+Y）合并按钮组，实时同步历史可用状态" },
      { tag: "feat", text: "Word 导出保留 Markdown 行内加粗，资源管理器支持显示工作区中的 PDF 文件" },
      { tag: "ui", text: "工作区支持在任意栏右侧拖放插入新标签组，分栏吸附预览连续移动并在离开时淡出" },
      { tag: "ui", text: "分栏关闭与吸附新建时通过纯 GPU 合成层（transform + clip-path）平滑舒展与展开，避免 Mord 等重型面板掉帧" },
      { tag: "ui", text: "精简中英文设置、插件说明、空状态及操作提示" },
      { tag: "perf", text: "消除长标签跨面板拖拽停靠时的卡顿" },
      { tag: "fix", text: "在 Columbia 等输入框中撤销或重做时，避免同时修改 Markdown 文档" },
    ],
  },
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

const APP_CHANGELOG_EN: ReleaseNoteEntry[] = [
  {
    version: "1.2.0",
    date: "2026-12-28",
    summary: "Dynamic tab groups with GPU-composited split animations, editor undo/redo buttons, and drag performance polish",
    items: [
      { tag: "feat", text: "Added Undo (Ctrl+Z) and Redo (Ctrl+Y) toolbar buttons to the Markdown editor with live history state tracking" },
      { tag: "feat", text: "Preserved inline bold formatting in Word export and listed PDF files in the workspace explorer" },
      { tag: "ui", text: "Added dynamic tab groups on drag-and-drop with continuous drop previews that fade out when leaving targets" },
      { tag: "ui", text: "Animated closing and newly docked split groups using GPU-composited transform and clip-path transitions to keep heavy panes like mord smooth" },
      { tag: "ui", text: "Streamlined localized settings, plugin descriptions, empty states, and tooltips" },
      { tag: "perf", text: "Eliminated lag when dragging long tabs across panels" },
      { tag: "fix", text: "Scoped undo and redo to the focused text input so inputs like Columbia no longer modify the Markdown document" },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-28",
    summary: "Major long-document editing & preview performance gains, PDF link hover UX, and UI motion polish",
    items: [
      { tag: "perf", text: "Improved long-document Markdown typing responsiveness via batched state sync, viewport-only math highlighting, cached delimiter context, and debounced writing suggestions & reference jumps" },
      { tag: "perf", text: "Boosted mord live preview & zoom framerate by caching block heights and inline HTML, isolating active-line re-renders per page, and using single-layer GPU-composited resize zoom" },
      { tag: "perf", text: "Moved file I/O, directory scanning, and state persistence off the UI thread, streamed local images as binary, and lazy-loaded settings and Python conversion dependencies" },
      { tag: "feat", text: "Added hover link tooltips in PDFView (showing target URL or resolved page number) and Ctrl/Cmd + Click navigation without interfering with text selection" },
      { tag: "feat", text: "Added api.ui.renderMath and api.ui.openExternalUrl to the external Plugin API" },
      { tag: "ui", text: "Added smooth expand/collapse transitions for editor search, cross-reference picker, and split views, plus refined plugin update notices and settings spacing" },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-12-27",
    summary: "Initial open-source release",
    items: [
      { tag: "feat", text: "Desktop Markdown workbench for academic and long-form writing with multi-folder workspaces, 3-pane layout, split editors, and detached windows" },
      { tag: "feat", text: "Built-in mord typesetting engine with live paginated preview, programmatic templates, native Word equations, and multi-chapter merge export (.docx)" },
      { tag: "feat", text: "Built-in cross-references, writing suggestions, inline diff, document outline, content statistics, Git integration, and PDFView reader" },
      { tag: "feat", text: "Open external plugin architecture and official plugin directory with tokenless GitHub Releases updates and SHA256 verification" },
    ],
  },
];

export function getAppChangelog(locale: ResolvedLocale): ReleaseNoteEntry[] {
  return locale === "en" ? APP_CHANGELOG_EN : APP_CHANGELOG;
}
