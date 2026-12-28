import type { CorePluginInfo } from "../types";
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
    version: "1.1.0",
    category: "编辑",
    description: "纯文本写作空间。支持分栏、独立窗口、语法高亮与公式补全。",
    capabilities: ["源码编辑", "编辑快捷键", "公式补全", "上下分屏", "独立窗口"],
    changelog: [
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
    version: "1.0.0",
    category: "工作区",
    description: "浏览、切换并管理工作区中的目录与文稿。",
    capabilities: ["多目录树", "工作区切换", "文件管理"],
    changelog: [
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
    version: "1.0.0",
    category: "编辑",
    description: "按标题层级展开结构，快速定位章节。",
    capabilities: ["层级大纲", "即时定位"],
    changelog: [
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
    version: "1.1.0",
    category: "编辑",
    description: "在当前文档与工作区内检索、定位并替换文字。",
    capabilities: ["文内查找替换", "工作区检索", "自定义快捷键"],
    changelog: [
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
    version: "1.0.0",
    category: "编辑",
    description: "并置显示当前内容与基线版本的逐行差异。",
    capabilities: ["基线对比", "逐行与逐词差异"],
    changelog: [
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
    version: "1.0.0",
    category: "工作区",
    description: "按文件名检索并切换工作区文档。",
    capabilities: ["模糊检索", "快捷切换"],
    changelog: [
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
    version: "1.1.0",
    category: "编辑",
    description: "跨文件检索、补全并校验图、表、公式与文献引用。",
    capabilities: ["题注与文献引用", "跨文件检索", "双向跳转", "引用校验"],
    changelog: [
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
    description: "行内灰色补全建议，支持题注编号、交叉引用、文献引用与公式编号，按 Tab 采纳。",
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
    version: "1.1.0",
    category: "阅读",
    description: "在独立标签页中分页阅读本地 PDF。",
    capabilities: ["明暗切换", "无级缩放", "自动排布", "页数统计", "缩略图大纲", "文字选择与复制", "超链接跳转"],
    changelog: [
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
    version: "1.1.0",
    category: "排版与导出",
    description: "Markdown 到 Word 的排版、实时分页预览、单篇与合并导出。",
    capabilities: ["实时分页预览", "内嵌排版栏", "程序生成母版", "单篇导出", "合并导出"],
    changelog: [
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
    version: "1.0.0",
    category: "排版与导出",
    description: "在 mord 工具栏实时显示页数、字数、图、表与公式数量。",
    capabilities: ["实时统计", "窄栏紧凑显示"],
    changelog: [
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
    version: "1.0.0",
    category: "工作区",
    description: "查看改动与提交图、暂存提交、切换分支，抓取、拉取、推送并同步远程分支。",
    capabilities: ["更改与差异", "提交图", "分支管理", "远程同步"],
    changelog: [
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
