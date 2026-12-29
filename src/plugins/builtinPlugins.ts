import type { CorePluginInfo } from "../types";
import type { ResolvedLocale } from "../i18n";
import type { ReleaseNoteEntry } from "../changelog";
import type { CorePluginApi } from "./pluginManager";
import { activateMarkdownEditor } from "./markdownEditor/markdownEditorContribution";
import { MARKDOWN_EDITOR_PLUGIN_ID } from "./markdownEditor/markdownEditorCommands";
import { activateWorkspaceExplorer, WORKSPACE_EXPLORER_PLUGIN_ID } from "./workspaceExplorer/workspaceExplorerContribution";
import { activatePdfView, PDF_VIEW_ID } from "./pdfView/contribution";
import { activateMord, MORD_PLUGIN_ID } from "./mord/mordContribution";
import { activateEditorSearch, EDITOR_SEARCH_PLUGIN_ID } from "./editorSearch/editorSearchContribution";
import { activateEditorDiff, EDITOR_DIFF_PLUGIN_ID } from "./editorDiff/editorDiffContribution";
import { activateOutline } from "./outline/DocumentOutline";
import { activateQuickOpen, QUICK_OPEN_COMMAND_ID } from "./quickOpen/QuickOpenModal";
import { activateCrossReference } from "./crossReference/crossReferenceContribution";
import { CROSS_REFERENCE_PLUGIN_ID } from "./crossReference/commandIds";
import { activateWritingSuggestions, WRITING_SUGGESTIONS_PLUGIN_ID } from "./writingSuggestions/writingSuggestionsContribution";
import { activateContentStats, CONTENT_STATS_PLUGIN_ID } from "./contentStats/contribution";
import { activateGit, GIT_PLUGIN_ID } from "./git/contribution";

export interface CorePluginDefinition extends CorePluginInfo {
  activate: (api: CorePluginApi) => void | (() => void);
}

export const CORE_PLUGIN_IDS = {
  MARKDOWN_EDITOR: MARKDOWN_EDITOR_PLUGIN_ID,
  WORKSPACE_EXPLORER: WORKSPACE_EXPLORER_PLUGIN_ID,
  OUTLINE: "core.outline",
  EDITOR_SEARCH: EDITOR_SEARCH_PLUGIN_ID,
  EDITOR_DIFF: EDITOR_DIFF_PLUGIN_ID,
  QUICK_OPEN: "core.quick-open",
  CROSS_REFERENCE: CROSS_REFERENCE_PLUGIN_ID,
  WRITING_SUGGESTIONS: WRITING_SUGGESTIONS_PLUGIN_ID,
  PDF_VIEW: PDF_VIEW_ID,
  MORD: MORD_PLUGIN_ID,
  CONTENT_STATS: CONTENT_STATS_PLUGIN_ID,
  GIT: GIT_PLUGIN_ID,
} as const;

void QUICK_OPEN_COMMAND_ID;

export const CORE_PLUGINS: CorePluginDefinition[] = [
  {
    id: CORE_PLUGIN_IDS.MARKDOWN_EDITOR,
    name: "Markdown 编辑器",
    version: "1.1.1",
    category: "编辑",
    description: "分栏编辑，支持独立窗口、语法高亮和公式补全",
    capabilities: ["源码编辑", "编辑快捷键", "公式补全", "上下分屏", "独立窗口"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "统一编辑器工具栏、标签和分栏样式",
        items: [
          { tag: "ui", text: "统一编辑器工具栏、标签和分栏样式" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "长文键入性能优化与分屏动效",
        items: [
          { tag: "perf", text: "合并状态同步、将公式高亮限定至可视区域并缓存公式/代码定界上下文，显著降低长文键入延迟" },
          { tag: "ui", text: "为上下分屏补充平滑展开与收起动效" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持三栏布局、上下分屏、独立窗口与公式语法高亮及补全" },
        ],
      },
    ],
    required: true,
    activate: activateMarkdownEditor,
  },
  {
    id: CORE_PLUGIN_IDS.WORKSPACE_EXPLORER,
    name: "工作区资源管理器",
    version: "1.0.1",
    category: "工作区",
    description: "管理工作区文件夹与文档",
    capabilities: ["多目录树", "工作区切换", "文件管理"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "统一文件树、工作区切换器和菜单样式与间距",
        items: [
          { tag: "ui", text: "统一文件树、工作区切换器和菜单样式与间距" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持多目录工作区切换、文件筛选与文稿管理" },
        ],
      },
    ],
    activate: activateWorkspaceExplorer,
  },
  {
    id: CORE_PLUGIN_IDS.OUTLINE,
    name: "文档大纲",
    version: "1.0.1",
    category: "编辑",
    description: "按标题定位章节",
    capabilities: ["层级大纲", "即时定位"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "统一大纲工具栏和条目样式",
        items: [
          { tag: "ui", text: "统一大纲工具栏和条目样式" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持按标题层级折叠展开并平滑滚动定位章节" },
        ],
      },
    ],
    activate: activateOutline,
  },
  {
    id: CORE_PLUGIN_IDS.EDITOR_SEARCH,
    name: "搜索与替换",
    version: "1.1.1",
    category: "编辑",
    description: "在文档或工作区查找与替换",
    capabilities: ["文内查找替换", "工作区检索", "自定义快捷键"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "统一搜索栏样式并增加工作区搜索结果间距",
        items: [
          { tag: "ui", text: "统一搜索栏样式并增加工作区搜索结果间距" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "面板展开与收起动效",
        items: [
          { tag: "ui", text: "为搜索栏与工作区结果抽屉补充平滑展开和收起过渡动效" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持文内查找替换与跨文件工作区检索" },
        ],
      },
    ],
    activate: activateEditorSearch,
  },
  {
    id: CORE_PLUGIN_IDS.EDITOR_DIFF,
    name: "改动对比",
    version: "1.0.1",
    category: "编辑",
    description: "查看当前内容与基线的差异",
    capabilities: ["基线对比", "逐行与逐词差异"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "统一差异按钮和工具提示样式",
        items: [
          { tag: "ui", text: "统一差异按钮和工具提示样式" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持当前文稿与基线版本的行级、词级差异展示" },
        ],
      },
    ],
    activate: activateEditorDiff,
  },
  {
    id: CORE_PLUGIN_IDS.QUICK_OPEN,
    name: "快速跳转",
    version: "1.0.1",
    category: "工作区",
    description: "按文件名打开工作区文档",
    capabilities: ["模糊检索", "快捷切换"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "在标题栏提供快速打开入口并增加搜索结果间距",
        items: [
          { tag: "ui", text: "在标题栏提供快速打开入口并增加搜索结果间距" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持按文件名模糊检索并快速切换工作区文档" },
        ],
      },
    ],
    activate: activateQuickOpen,
  },
  {
    id: CORE_PLUGIN_IDS.CROSS_REFERENCE,
    name: "交叉引用",
    version: "1.1.1",
    category: "编辑",
    description: "跨文档查找、补全和校验图表、公式及文献引用",
    capabilities: ["题注与文献引用", "跨文件检索", "双向跳转", "引用校验"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "统一关闭动效并增加题注和引用位置的列表间距",
        items: [
          { tag: "fix", text: "统一关闭动效并增加题注和引用位置的列表间距" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "击键性能优化与选择器动效",
        items: [
          { tag: "perf", text: "避免击键期间重复重建跳转处理器与重扫跨文件目标" },
          { tag: "ui", text: "为交叉引用选择器与反向引用列表补充平滑展开和收起动效" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持跨文件引用补全、缺失校验及 Ctrl+左键双向跳转" },
        ],
      },
    ],
    activate: activateCrossReference,
  },
  {
    id: CORE_PLUGIN_IDS.WRITING_SUGGESTIONS,
    name: "写作建议",
    version: "1.1.0",
    category: "编辑",
    description: "补全题注、引用和公式编号，按 Tab 采纳",
    capabilities: ["题注编号建议", "交叉引用建议", "文献引用建议", "公式编号建议"],
    changelog: [
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "击键性能优化",
        items: [
          { tag: "perf", text: "优先匹配单行触发符并防抖计算建议，避免连续键入时同步全文扫描" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持题注、交叉引用、文献引用与公式 \\tag 编号行内建议" },
        ],
      },
    ],
    activate: activateWritingSuggestions,
  },
  {
    id: CORE_PLUGIN_IDS.PDF_VIEW,
    name: "PDFView",
    version: "1.1.1",
    category: "阅读",
    description: "在工作区标签页阅读本地 PDF",
    capabilities: ["明暗切换", "无级缩放", "自动排布", "页数统计", "缩略图大纲", "文字选择与复制", "超链接跳转"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "统一 PDF 工具栏与 Word 预览的画布底色",
        items: [
          { tag: "ui", text: "统一 PDF 工具栏与 Word 预览的画布底色" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "超链接悬停提示与跳转",
        items: [
          { tag: "feat", text: "支持超链接悬停浮层 Tooltip（显示目标 URL 或解析后的内部页码）与 Ctrl/Cmd + 左键跳转，默认不干扰划词" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持分页阅读、缩略图大纲、Ctrl+滚轮无级缩放、文字复制与纸张明暗切换" },
        ],
      },
    ],
    activate: activatePdfView,
  },
  {
    id: CORE_PLUGIN_IDS.MORD,
    name: "mord",
    version: "1.1.2",
    category: "排版与导出",
    description: "Word 排版、分页预览和合并导出",
    capabilities: ["实时分页预览", "内嵌排版栏", "程序生成母版", "单篇导出", "合并导出"],
    changelog: [
      {
        version: "1.1.2",
        date: "2026-12-29",
        summary: "修复长文档分页预览",
        items: [
          { tag: "fix", text: "修复 mord 预览截断长文档、长段落和跨页表格的问题，使预览统计覆盖完整文档。" },
        ],
      },
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "重排导出、文档统计和缩放入口，固定排版标签切换时的工具栏高度",
        items: [
          { tag: "ui", text: "重排导出、文档统计和缩放入口，固定排版标签切换时的工具栏高度" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "分页缓存与高帧率缩放",
        items: [
          { tag: "perf", text: "缓存行内渲染 HTML、块级实测高度与跨页分段高度，按页隔离光标高亮重渲染" },
          { tag: "perf", text: "侧边栏与分栏缩放改为单层 GPU 合成缩放，显著提升缩放流畅度" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持实时分页预览、程序生成母版、原生 Word 公式与多章节合并导出" },
        ],
      },
    ],
    activate: activateMord,
  },
  {
    id: CORE_PLUGIN_IDS.CONTENT_STATS,
    name: "内容统计",
    version: "1.0.1",
    category: "排版与导出",
    description: "实时统计页数、字数、图表和公式",
    capabilities: ["实时统计", "窄栏紧凑显示"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "将文档统计移至 Word 预览上方并精简窄栏布局",
        items: [
          { tag: "ui", text: "将文档统计移至 Word 预览上方并精简窄栏布局" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "在 mord 工具栏实时统计当前文稿的页数、字数、图、表与公式数量" },
        ],
      },
    ],
    activate: activateContentStats,
  },
  {
    id: CORE_PLUGIN_IDS.GIT,
    name: "Git",
    version: "1.0.1",
    category: "工作区",
    description: "管理改动、提交、分支和远程仓库",
    capabilities: ["更改与差异", "提交图", "分支管理", "远程同步"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "统一 Git 文件列表和操作菜单的样式与间距",
        items: [
          { tag: "ui", text: "统一 Git 文件列表和操作菜单的样式与间距" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "初始版本",
        items: [
          { tag: "feat", text: "支持改动差异、提交图、分支切换与远程仓库拉取/推送/同步" },
        ],
      },
    ],
    activate: activateGit,
  },
];

type CorePluginLocaleOverride = {
  name: string;
  category: string;
  description: string;
  capabilities: string[];
  changelog?: ReleaseNoteEntry[];
};

const CORE_PLUGINS_EN: Record<string, CorePluginLocaleOverride> = {
  [CORE_PLUGIN_IDS.MARKDOWN_EDITOR]: {
    name: "Markdown Editor",
    category: "Editing",
    description: "Split editing, detached windows, syntax highlighting, and math completion",
    capabilities: ["Source Editing", "Editing Shortcuts", "Math Completions", "Split View", "Detached Windows"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "Aligned editor toolbars, tabs, and split pane styles",
        items: [
          { tag: "ui", text: "Aligned editor toolbars, tabs, and split pane styles" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "Long-document typing performance and split-view motion",
        items: [
          { tag: "perf", text: "Batched state sync, viewport-only math highlighting, and cached delimiter context to eliminate keystroke lag on long documents" },
          { tag: "ui", text: "Added smooth expand/collapse motion for stacked split editors" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Three-pane layouts, vertical split view, detached windows, math highlighting, and LaTeX completions" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.WORKSPACE_EXPLORER]: {
    name: "Workspace Explorer",
    category: "Workspace",
    description: "Manage workspace folders and documents",
    capabilities: ["Multi-Folder Tree", "Workspace Switcher", "File Management"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "Aligned file tree, workspace switcher, and context menu styles and spacing",
        items: [
          { tag: "ui", text: "Aligned file tree, workspace switcher, and context menu styles and spacing" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Multi-folder workspace switching, file filtering, and document management" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.OUTLINE]: {
    name: "Document Outline",
    category: "Editing",
    description: "Navigate sections by heading",
    capabilities: ["Heading Hierarchy", "Instant Navigation"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "Aligned outline toolbar and item styles",
        items: [
          { tag: "ui", text: "Aligned outline toolbar and item styles" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Collapsible heading outline with smooth scroll navigation" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.EDITOR_SEARCH]: {
    name: "Search & Replace",
    category: "Editing",
    description: "Find and replace in a document or workspace",
    capabilities: ["Find & Replace", "Workspace Search", "Custom Shortcuts"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "Aligned editor search styling and spaced workspace results",
        items: [
          { tag: "ui", text: "Aligned editor search styling and spaced workspace results" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "Panel expand/collapse motion",
        items: [
          { tag: "ui", text: "Added smooth expand and collapse animations for the search bar and workspace results drawer" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "In-document find/replace and cross-file workspace search" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.EDITOR_DIFF]: {
    name: "Inline Diff",
    category: "Editing",
    description: "Compare current content with the baseline",
    capabilities: ["Baseline Comparison", "Line & Word Diff"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "Aligned diff button and tooltip styles",
        items: [
          { tag: "ui", text: "Aligned diff button and tooltip styles" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Line- and word-level diff overlay against saved baseline" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.QUICK_OPEN]: {
    name: "Quick Open",
    category: "Workspace",
    description: "Open workspace documents by name",
    capabilities: ["Fuzzy Search", "Fast Switching"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "Added a title bar entry point and spaced Quick Open results",
        items: [
          { tag: "ui", text: "Added a title bar entry point and spaced Quick Open results" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Fuzzy filename search for instant workspace document switching" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.CROSS_REFERENCE]: {
    name: "Cross-References",
    category: "Editing",
    description: "Find, complete, and validate figure, table, equation, and bibliography references across files",
    capabilities: ["Captions & Citations", "Cross-File Lookup", "Two-Way Jump", "Validation"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "Preserved the exit animation and spaced caption and reference usage rows",
        items: [
          { tag: "fix", text: "Preserved the exit animation and spaced caption and reference usage rows" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "Typing performance and picker animations",
        items: [
          { tag: "perf", text: "Avoided rebuilding jump handlers and rescanning cross-file targets on every keystroke" },
          { tag: "ui", text: "Added smooth expand/collapse animations for the reference picker and backlink list" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Cross-file reference completion, missing-target diagnostics, and Ctrl+Click navigation" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.WRITING_SUGGESTIONS]: {
    name: "Writing Suggestions",
    category: "Editing",
    description: "Complete captions, references, and equation numbers. Press Tab to accept",
    capabilities: ["Caption Numbers", "Cross-References", "Citations", "Equation Tags"],
    changelog: [
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "Keystroke performance optimization",
        items: [
          { tag: "perf", text: "Fast single-line trigger matching and debounced suggestion computation without full-document scans while typing" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Inline suggestions for captions, cross-references, citations, and equation \\tag numbering" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.PDF_VIEW]: {
    name: "PDFView",
    category: "Reading",
    description: "Read local PDFs in a workspace tab",
    capabilities: ["Light/Dark Paper", "Smooth Zoom", "Multi-Column Layout", "Page Counter", "Thumbnail Outline", "Text Selection & Copy", "Hyperlink Navigation"],
    changelog: [
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "Aligned PDF toolbar styling and matched the Word preview canvas color",
        items: [
          { tag: "ui", text: "Aligned PDF toolbar styling and matched the Word preview canvas color" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "Hyperlink hover tooltips and navigation",
        items: [
          { tag: "feat", text: "Hover tooltips showing destination URL or resolved page number, plus Ctrl/Cmd + Click navigation without disrupting text selection" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Paginated viewing, thumbnail sidebar, Ctrl+Wheel smooth zoom, text selection, and paper theme toggle" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.MORD]: {
    name: "mord",
    category: "Typesetting & Export",
    description: "Word formatting, paginated preview, and merged export",
    capabilities: ["Live Paginated Preview", "Embedded Format Bar", "Programmatic Template", "Single Export", "Merge Export"],
    changelog: [
      {
        version: "1.1.2",
        date: "2026-12-29",
        summary: "Fix pagination for long documents",
        items: [
          { tag: "fix", text: "Fix clipped content in long documents, paragraphs, and multi-page tables in mord, and count the full document in preview statistics." },
        ],
      },
      {
        version: "1.1.1",
        date: "2026-12-29",
        summary: "Reorganized export, statistics, and zoom controls and stabilized typesetting toolbar height across tabs",
        items: [
          { tag: "ui", text: "Reorganized export, statistics, and zoom controls and stabilized typesetting toolbar height across tabs" },
        ],
      },
      {
        version: "1.1.0",
        date: "2026-12-28",
        summary: "Pagination cache and smooth resize zoom",
        items: [
          { tag: "perf", text: "Cached inline HTML, block heights, and paragraph splits while isolating active-line re-renders per page" },
          { tag: "perf", text: "GPU-composited live zoom during sidebar and pane resizing" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Live paginated preview, programmatic Word templates, native equations, and multi-chapter merge export" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.CONTENT_STATS]: {
    name: "Content Stats",
    category: "Typesetting & Export",
    description: "Live counts for pages, words, figures, tables, and equations",
    capabilities: ["Live Metrics", "Compact Narrow Layout"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "Moved statistics above Word preview with a compact narrow-pane layout",
        items: [
          { tag: "ui", text: "Moved statistics above Word preview with a compact narrow-pane layout" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Live page, word, figure, table, and equation counters in the mord toolbar" },
        ],
      },
    ],
  },
  [CORE_PLUGIN_IDS.GIT]: {
    name: "Git",
    category: "Workspace",
    description: "Manage changes, commits, branches, and remotes",
    capabilities: ["Changes & Diff", "Commit Graph", "Branches", "Remote Sync"],
    changelog: [
      {
        version: "1.0.1",
        date: "2026-12-29",
        summary: "Aligned Git file list and action menu styling and spacing",
        items: [
          { tag: "ui", text: "Aligned Git file list and action menu styling and spacing" },
        ],
      },
      {
        version: "1.0.0",
        date: "2026-12-27",
        summary: "Initial release",
        items: [
          { tag: "feat", text: "Changes diff, commit graph, branch switching, and remote fetch/pull/push/sync" },
        ],
      },
    ],
  },
};

export function getLocalizedCorePlugin<T extends CorePluginInfo>(plugin: T, locale: ResolvedLocale): T {
  if (locale !== "en") return plugin;
  const override = CORE_PLUGINS_EN[plugin.id];
  if (!override) return plugin;
  return {
    ...plugin,
    name: override.name,
    category: override.category,
    description: override.description,
    capabilities: override.capabilities,
    changelog: override.changelog ?? plugin.changelog,
  };
}
