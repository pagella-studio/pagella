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
    version: "1.7.4",
    date: "2027-01-02",
    summary: "有序编号样式、斜体、颜色填充、纸张阴影与主题配色优化，以及多项编辑与设置修复",
    items: [
      { tag: "feat", text: "支持有序编号实时预览渲染与样式选择（1.、①、(1)、（1）、[1]、a.），应用格式栏、右键菜单「编号」二级菜单及正文格式设定同步支持，导出 Word 时写入对应原生编号样式。" },
      { tag: "feat", text: "应用格式栏新增斜体按钮与 Ctrl+I 快捷键，实时预览渲染原生斜体（*text*、_text_、***text***）并在导出 Word 时保留斜体。" },
      { tag: "feat", text: "新增颜色填充功能，格式栏与右键菜单提供图形化色块（含「无填充」与 6 种预设色，格式栏另含自定义取色），支持跨行与局部选区清除；实时预览隐藏标签，源码模式高亮标签与色值，导出 Word 时转为底纹。" },
      { tag: "feat", text: "插入栏新增「插入单行公式」并将「插入交叉引用」移入插入栏；有可用更新时在底部状态栏版本号左侧显示更新按钮。" },
      { tag: "ui", text: "优化编辑器与 PDF 阅读器纸张投影为柔和多层真实阴影，并调整灰绿、暖棕、靛蓝三套配色的浅色与深色纸张底色。" },
      { tag: "ui", text: "页面格式设定将页眉与页码拆分为独立分组常驻显示；移除公式「行内 / 单行」开关、工作区「添加文件夹」按钮及部分冗余快捷键条目；适应窗口按钮改为宽度对齐窗口。" },
      { tag: "fix", text: "修复新建文档多出空行、段尾回车连跳两行及首行缩进失效问题（正文 Enter 新起独立段落，Shift+Enter 段内换行，分隔空行纳入原子边界管理）。" },
      { tag: "fix", text: "修复设置页搜索异常（keywords 为数组）、侧边栏选中字重跳动、工作区叠加滚动条残留及底部状态栏内容统计基线未对齐问题。" },
    ],
  },
  {
    version: "1.7.3",
    date: "2027-01-02",
    summary: "表格合并、图片交互编辑与自动重命名、内置语法检查、内容统计升级及选区高亮优化",
    items: [
      { tag: "feat", text: "实时预览和 Word 导出保留表格的跨行、跨列合并与单元格内换行。" },
      { tag: "feat", text: "粘贴图片时弹出系统保存对话框（记住上次目录，默认预填纯文件名并保留原格式），自动插入题注并在修改单图题注标题后防抖同步重命名本地文件。" },
      { tag: "feat", text: "图片支持选中与拖拽边框按比例缩放，单击题注以原 Markdown 语法编辑，右键菜单提供更改本地路径、删除图片及上/下/左/右插入虚线占位图片（左右插入自动维护多列并排并同步导出 Word）。" },
      { tag: "feat", text: "新增内置「语法检查」插件，检查通用 Markdown 与 Pagella 专用语法，支持在设置页管理违禁词卡片并在编辑器中以红色遮罩与悬停提示标注错误。" },
      { tag: "ui", text: "升级「内容统计」插件，新增错误统计；点击页数、图数、表数、公式数与错误数可向上展开明细列表并跳转闪烁高亮。" },
      { tag: "ui", text: "优化所有主题与配色预设（默认、鼠尾草绿、暖棕、靛青的浅色与深色模式）下的文字框选、查找匹配与表格选区高亮，统一跟随配色强调色并区分失焦选区。" },
      { tag: "fix", text: "修复多图并排大图无显式宽度时折叠为空白、非题注编辑误触发单图重命名、子图上方/下方插入拆散组图及右键插图后页面跳回顶部的问题。" },
      { tag: "fix", text: "Markdown 网页、PDF 和图片链接支持悬停提示和 Ctrl + 点击打开；图题与组图总题在预览中渲染行内公式。" },
    ],
  },
  {
    version: "1.7.2",
    date: "2027-01-01",
    summary: "独立窗口提示、设置页与 Word 导出修复，优化大纲跳转",
    items: [
      { tag: "fix", text: "修复拆分到独立窗口后，全局悬浮提示因跨文档事件目标判断失效而退回系统原生样式的问题；独立窗口中的按钮与菜单提示现与主窗口一致。" },
      { tag: "fix", text: "修复设置页切换动画结束后文字仍可能模糊的问题。" },
      { tag: "fix", text: "Word 实时预览的表头默认使用常规字重，跨页时保留表头的公式和格式。" },
      { tag: "fix", text: "Word 导出成功后在底部状态栏显示结果，并记住上次成功导出的目录。" },
      { tag: "fix", text: "Word 导出不再为度数单位生成空白公式输入框，也不再将注释行导出为空白段落。" },
      { tag: "perf", text: "减少长文档的大纲跳转卡顿，滚动完成后校准标题位置。" },
    ],
  },
  {
    version: "1.7.1",
    date: "2026-12-31",
    summary: "HTML 注释批注、插入注释与工作区边框修复",
    items: [
      { tag: "feat", text: "实时预览将 HTML 注释显示为纸张左侧或右侧的批注，卡片支持直接编辑、拖动、删除、超长内容滚动，宽度随侧边留白自适应。" },
      { tag: "feat", text: "「插入」菜单新增「插入注释」；Ctrl+/ 改为插入空白注释块并自动聚焦批注卡片。" },
      { tag: "fix", text: "修复工作区面板顶部边框被裁切、不显示的问题。" },
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-31",
    summary: "Word 母版分页编辑、跨页表格与长文档性能优化",
    items: [
      { tag: "feat", text: "按 Word 母版分页编辑 Markdown，支持跨页选择、续表编辑、重复表头和页眉页脚。可随时切换源码模式。" },
      { tag: "feat", text: "支持拖动表格列宽、原位编辑图注和预览公式。导出 Word 时保留列宽比例、参考文献上标和文末列表。" },
      { tag: "ui", text: "工具栏可自动收起或固定，支持按需展开格式面板。上下分屏可独立缩放，拖动分割条至边缘可收起分屏。" },
      { tag: "ui", text: "支持切换多个工作区，Canvas 和 Columbia 默认在右侧打开。页数、字数及图表统计移至底部状态栏。" },
      { tag: "perf", text: "优化长文档打开、标签切换、滚动和连续缩放，减少图片、表格加载时的分页跳动。" },
      { tag: "fix", text: "修复分栏合并后残留空白、缩放后大纲跳转偏移及滚动位置回弹的问题。" },
      { tag: "fix", text: "修复中文输入焦点、连续空行、跨页表格光标和题注编辑时图片闪烁的问题。" },
      { tag: "fix", text: "隔离 Windows 开发版及管理员进程的 WebView2 数据，避免不同权限的实例相互干扰。" },
    ],
  },
  {
    version: "1.6.1",
    date: "2026-12-29",
    summary: "新增 Indigo 配色，修复 mord 长文档分页预览",
    items: [
      { tag: "feat", text: "新增 Indigo 配色方案，支持浅色与深色。" },
      { tag: "fix", text: "修复 mord 预览截断长文档、长段落和跨页表格的问题，使预览统计覆盖完整文档。" },
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-29",
    summary: "精简工作区布局、自动隐藏工具栏、PDF 纸张配色同步与无边框独立窗口",
    items: [
      { tag: "ui", text: "默认收起左侧活动栏与侧边栏，可通过标题栏左侧按钮展开或收起；Canvas 与 Columbia 图标移至底部状态栏，Columbia 图标颜色随当前主题变化" },
      { tag: "ui", text: "移除标题栏搜索框（保留 Ctrl+P）；底部状态栏显示当前文档相对路径，右侧新增明暗模式切换与设置入口并增加底部留白" },
      { tag: "ui", text: "工作区编辑区、mord 预览与 PDF 阅读器统一为圆角面板，增大间距，移除分栏条悬停高亮" },
      { tag: "ui", text: "编辑区、mord 预览与 PDF 阅读器顶部工具栏改为默认隐藏、悬停顶部边缘显示；编辑区与 mord 工具栏按钮改为纯图标或无边框图标，移除 mord 尾页底部摘要文字" },
      { tag: "ui", text: "PDF 阅读器纸张底色随当前主题配色同步，页面阴影与 mord 预览一致；全局滚动条颜色随当前配色同步" },
      { tag: "ui", text: "设置页面增加打开与关闭过渡效果及左上角「返回」按钮" },
      { tag: "ui", text: "独立窗口改为无边框自绘标题栏，移除分栏切换按钮并统一面板、间距与拖放吸附预览样式" },
      { tag: "fix", text: "修复深色模式下独立窗口中 Markdown 编辑区行号栏显示为浅色背景的问题" },
    ],
  },
  {
    version: "1.5.1",
    date: "2026-12-29",
    summary: "修复独立窗口原生标题栏配色、滚动条、提示框与原生窗口焦点移交",
    items: [
      { tag: "fix", text: "独立窗口的原生标题栏随当前配色方案同步更新背景色与文字色（Windows 11）" },
      { tag: "fix", text: "为独立窗口挂载自定义滚动条与提示框（Tooltip），与主窗口样式保持一致" },
      { tag: "fix", text: "切换或聚焦独立窗口标签时通过原生窗口命令置前并移交键盘焦点，修复主窗口调用 Ask Columbia 后独立窗口未获得焦点的问题" },
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-29",
    summary: "新增 Folio 配色方案，优化主题与编辑区显示，并修复改写审查与右键菜单遮挡",
    items: [
      { tag: "feat", text: "新增 Folio 配色方案，支持浅色与深色，应用于界面、编辑区和 mord 预览" },
      { tag: "ui", text: "配色方案显示选中勾号和键盘焦点轮廓" },
      { tag: "ui", text: "提亮 Folio 深色编辑区，加强浅色灰绿配色" },
      { tag: "ui", text: "增强编辑区当前行边框与行号提示，减轻 mord 预览的高亮底色" },
      { tag: "fix", text: "切换浅色和深色时，mord 纸张与界面同步更新" },
      { tag: "fix", text: "打开编辑区右键菜单时，滚动条不会遮挡菜单" },
      { tag: "fix", text: "从插件打开改写审查时，自动显示目标文档，并在编辑器中显示表格差异" },
    ],
  },
  {
    version: "1.4.1",
    date: "2026-12-29",
    summary: "修复保存时 mord 预览高亮框闪烁与编辑器交叉引用悬停误触发",
    items: [
      { tag: "fix", text: "修复手动或自动保存 Markdown 时，mord 预览因文档对象引用变化而短暂清空当前行高亮框导致闪烁的问题" },
      { tag: "fix", text: "修复编辑器交叉引用悬停提示在无标题文件的首行正文任意位置误触发，以及悬停行末空白处仍弹出提示的问题" },
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-29",
    summary: "独立切换浅色/深色与配色方案、插件主题接口、底部全局状态栏与窄分屏修复",
    items: [
      { tag: "feat", text: "支持独立切换浅色/深色模式与配色方案（经典黑白、灰绿），默认为经典黑白，并在启动前恢复上次选择以减少闪烁" },
      { tag: "feat", text: "新增 api.theme.get()、api.theme.getToken(name) 及统一状态色 CSS 变量，扩展 theme:change 事件并同步至独立窗口" },
      { tag: "ui", text: "设置页「外观」增加浅色/深色预览色块配色卡片；统一四套主题组合的表面层级、面板边框、阴影、开关与选中态" },
      { tag: "ui", text: "CodeMirror 语法高亮统一为经典浅色/深色色板，编辑区底色与 mord 预览纸张随当前配色方案变化，PDF 深色纸张底色为中性灰" },
      { tag: "ui", text: "新增窗口底部全局状态栏（环境状态、插件状态栏项与版本号），移除工作区内重复状态栏条" },
      { tag: "ui", text: "标题栏收紧至 40px 并显示 Ctrl P 提示；移除设置侧栏重复版本号、重复「关于」分组标题及活动栏齿轮状态点" },
      { tag: "ui", text: "切换主题与配色方案时临时禁用 CSS 过渡，避免卡片与输入框闪烁；将散落的界面状态色收敛至统一变量" },
      { tag: "fix", text: "修复窄分屏下编辑器工具栏按钮重叠与裁切、mord 页脚信息断字、排版抽屉标签遮挡与底行截断及行距数值裁切" },
      { tag: "fix", text: "修复普通浏览器环境下未判空调用 getCurrentWebview().onDragDropEvent 导致启动白屏" },
    ],
  },
  {
    version: "1.3.3",
    date: "2026-12-29",
    summary: "mord 预览无需选中文字即可调用 Ask Columbia",
    items: [
      { tag: "feat", text: "mord 实时预览无选区时，右键菜单与 Ctrl+L 会像 Markdown 编辑区一样自动引用点击所在块、光标行或当前活动行（空行引用整篇文件）" },
    ],
  },
  {
    version: "1.3.2",
    date: "2026-12-29",
    summary: "修复 Windows 提权目录下应用内更新关闭后未重启的问题（v1.3.0/v1.3.1 用户需手动覆盖安装一次）",
    items: [
      { tag: "fix", text: "修复 Windows 安装在 Program Files 等需要管理员权限目录时，应用内更新（增量更新与静默 NSIS 回退）因 -File 参数使用单引号导致提权脚本未执行、程序关闭后未更新且未重启的问题" },
      { tag: "fix", text: "更新辅助脚本使用 UTF-8 BOM 写入以可靠支持非 ASCII 路径，并在授权取消或启动失败时返回错误" },
      { tag: "fix", text: "替换主程序失败时保留真实异常信息，避免误报程序仍在运行" },
      { tag: "fix", text: "提示：已在 Program Files 安装 v1.3.0 / v1.3.1 的用户请手动下载运行一次 Pagella_1.3.2_x64-setup.exe，后续版本即可恢复自动更新" },
    ],
  },
  {
    version: "1.3.1",
    date: "2026-12-29",
    summary: "统一工作区与预览界面，修复交叉引用退场和排版工具栏高度",
    items: [
      { tag: "fix", text: "修复切换编辑分栏时交叉引用面板直接消失的问题，统一关闭动效" },
      { tag: "fix", text: "修复 mord 排版工具栏切换选项卡时高度变化、推挤 Word 预览的问题" },
      { tag: "fix", text: "Windows 自动检测 Codex CLI 时支持 Codex 桌面应用的版本化安装目录" },
      { tag: "fix", text: "宿主报告插件子进程的终止失败，并保留进程记录以便重试" },
      { tag: "feat", text: "mord 预览选区支持通过右键菜单和快捷键调用 Columbia 的 Ask Columbia，引用渲染后的选中文本" },
      { tag: "ui", text: "统一浅色与深色主题的中性灰绿配色、工作区圆角、分栏边界和内置工具栏交互反馈" },
      { tag: "ui", text: "标题栏新增快速打开入口；「导出 Word」与「合并导出」并排显示在 mord 预览工具栏右侧，窄栏保留图标入口" },
      { tag: "ui", text: "Word 实时预览的文档统计与缩放操作移到上方工具栏；窄分栏使用顶部第二行并精简统计摘要" },
      { tag: "ui", text: "内置工具栏样式显式限定于应用自身控件，不覆盖第三方插件插入的按钮样式" },
      { tag: "ui", text: "设置页使用与工作区一致的浅色与深色配色、圆角面板和选中状态" },
      { tag: "ui", text: "统一主窗口、独立窗口和内置插件的工具栏、菜单、弹窗及选中状态，PDF 预览使用与 Word 预览一致的画布色" },
      { tag: "ui", text: "增加交叉引用题注列表的条目间距" },
      { tag: "ui", text: "为文件树、搜索结果、引用位置、Git 文件列表、设置项及应用菜单增加条目间距" },
    ],
  },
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
    version: "1.7.4",
    date: "2027-01-02",
    summary: "Ordered list styles, italic, color fill, refined paper shadows and theme paper colors, plus editing and settings fixes",
    items: [
      { tag: "feat", text: "Add live preview rendering and style selection for ordered lists (1., ①, (1), （1）, [1], a.) in the toolbar, context menu, and Body settings, exporting matching native Word numbering styles." },
      { tag: "feat", text: "Add italic toolbar button and Ctrl+I shortcut, with live rendering for native Markdown italics (*text*, _text_, ***text***) preserved on Word export." },
      { tag: "feat", text: "Add Color Fill with graphical swatches (including transparent No Fill and 6 presets, plus custom color in the toolbar), supporting multi-line and partial clear; tags stay hidden in live preview, highlighted in source mode, and export as Word shading." },
      { tag: "feat", text: "Add Insert Block Math and move Cross-Reference to the Insert bar; show an update button left of the status bar version when an update is available." },
      { tag: "ui", text: "Replace hard paper borders with layered soft shadows across the editor and PDF viewer, and retune light/dark paper colors for Sage, Folio, and Indigo themes." },
      { tag: "ui", text: "Split Header and Page Number settings into independent groups; remove the math inline/block switch, workspace Add Folder button, and redundant shortcut entries; align Fit Window to viewport width." },
      { tag: "fix", text: "Fix extra leading blank line in new documents, double-line jumps on Enter, and lost first-line indent (Enter creates a new indented paragraph, Shift+Enter inserts a soft break, and separator lines act as atomic boundaries)." },
      { tag: "fix", text: "Fix settings search crash with array keywords, sidebar font-weight jump, lingering overlay scrollbar in Settings, and Content Stats baseline alignment." },
    ],
  },
  {
    version: "1.7.3",
    date: "2027-01-02",
    summary: "Merged tables, interactive image editing and renaming, built-in Grammar Check, Content Stats upgrade, and themed selection highlights",
    items: [
      { tag: "feat", text: "Preserve merged table cells (rowspan/colspan) and line breaks in cells across live preview and Word export." },
      { tag: "feat", text: "Open the system Save dialog when pasting images (remembering the last folder, prefilling the plain filename, and keeping the original format), insert captions automatically, and debounce-rename single-figure local files when their caption title changes." },
      { tag: "feat", text: "Support Word-style image selection and proportional border dragging, raw Markdown caption editing on click, and context menu actions to change local path, delete image, or insert dashed placeholders above/below/left/right (left/right maintains multi-column layout in preview and Word export)." },
      { tag: "feat", text: "Add built-in Grammar Check plugin covering standard Markdown and Pagella syntax, with forbidden-word card management in Settings and red overlay tooltips in the editor." },
      { tag: "ui", text: "Upgrade Content Stats with an error count; click pages, figures, tables, equations, or errors to expand an upward list and jump with flash highlighting." },
      { tag: "ui", text: "Refine text selection, search match, and table selection highlights across all color schemes (Neutral, Sage, Folio, Indigo) in light and dark modes, deriving them from each scheme's accent with muted unfocused states." },
      { tag: "fix", text: "Fix collapsed large images in multi-column groups without explicit widths, unintended disk renames from non-caption edits, splitting subfigure groups on above/below insert, and jumping to the top after figure context menu actions." },
      { tag: "fix", text: "Support hover tooltips and Ctrl + Click for Markdown web, PDF, and image links, and render inline math in figure captions and group titles." },
    ],
  },
  {
    version: "1.7.2",
    date: "2027-01-01",
    summary: "Detached-window tooltip, settings and Word export fixes; faster outline navigation",
    items: [
      { tag: "fix", text: "Fixed custom tooltips falling back to native browser tooltips in detached windows because event target checks failed across document realms; buttons and menus in detached windows now match the main window." },
      { tag: "fix", text: "Fixed text remaining blurry after the settings page transition animation ends." },
      { tag: "fix", text: "Table headers in Word live preview now use regular font weight by default and keep formulas and formatting across pages." },
      { tag: "fix", text: "Word export now shows its result in the bottom status bar and remembers the last successful export folder." },
      { tag: "fix", text: "Word export no longer creates empty formula input boxes for degree units or exports comment lines as blank paragraphs." },
      { tag: "perf", text: "Reduced outline jump lag in long documents and recalibrated heading positions after scrolling completes." },
    ],
  },
  {
    version: "1.7.1",
    date: "2026-12-31",
    summary: "Markdown annotations, comment insertion and workspace border fix",
    items: [
      { tag: "feat", text: "Render HTML comments in the live preview as annotations on the left or right side of the paper, with editable, draggable and deletable cards, scrolling for long notes, and widths that follow the available margin." },
      { tag: "feat", text: "Added Insert Comment to the Insert menu; Ctrl+/ now inserts an empty comment block and focuses its card." },
      { tag: "fix", text: "Fixed the missing top border on workspace panels." },
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-31",
    summary: "Paginated Markdown editing, continued tables and faster navigation",
    items: [
      { tag: "feat", text: "Edit Markdown on pages laid out from a Word template. Select across pages, edit continued tables, repeat headers and switch to source mode." },
      { tag: "feat", text: "Resize columns, edit captions in place and preview equations. Word export preserves column proportions, superscript citations and bibliography entries." },
      { tag: "ui", text: "Pin or auto-hide the toolbar and expand formatting controls on demand. Zoom stacked panes independently or drag a divider to the edge to collapse a pane." },
      { tag: "ui", text: "Switch workspaces and open Canvas and Columbia on the right by default. Document statistics now appear in the status bar." },
      { tag: "perf", text: "Improved long document loading, tab switching, scrolling and continuous zoom. Reduced pagination shifts as images and tables load." },
      { tag: "fix", text: "Fixed gaps after merging panes, inaccurate outline jumps after zooming and scroll position resets." },
      { tag: "fix", text: "Fixed Chinese input focus, consecutive blank lines, cursor placement in continued tables and image flicker while editing captions." },
      { tag: "fix", text: "Separated WebView2 data for development and elevated Windows instances to avoid permission conflicts." },
    ],
  },
  {
    version: "1.6.1",
    date: "2026-12-29",
    summary: "Indigo color scheme and pagination fixes for long documents in mord",
    items: [
      { tag: "feat", text: "Add the Indigo color scheme in light and dark modes." },
      { tag: "fix", text: "Fix clipped content in long documents, paragraphs, and multi-page tables in mord, and count the full document in preview statistics." },
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-29",
    summary: "Streamlined workspace layout, auto-hide toolbars, themed PDF paper, and frameless detached windows",
    items: [
      { tag: "ui", text: "Collapse the activity bar and sidebar by default with a toggle in the title bar; move Canvas and Columbia icons to the bottom status bar and theme the Columbia icon" },
      { tag: "ui", text: "Remove the title bar quick-open input (Ctrl+P remains); show the active document relative path on the left of the status bar and move theme and settings buttons to the right with extra bottom spacing" },
      { tag: "ui", text: "Unify editor, mord preview, and PDF viewer into rounded panels with wider spacing and no divider hover highlight" },
      { tag: "ui", text: "Auto-hide editor, mord preview, and PDF viewer toolbars at the top edge; switch editor and mord toolbar actions to borderless or icon-only buttons and remove the mord footer summary line" },
      { tag: "ui", text: "Sync PDF reader paper background with the active color scheme and match page shadows to mord preview; align global scrollbar colors with the active scheme" },
      { tag: "ui", text: "Add open/close transitions and a Back button to the Settings view" },
      { tag: "ui", text: "Switch detached windows to frameless custom title bars, remove the split button, and unify panel spacing and drop preview styling" },
      { tag: "fix", text: "Fix the Markdown editor line-number gutter rendering with a light background in detached dark windows" },
    ],
  },
  {
    version: "1.5.1",
    date: "2026-12-29",
    summary: "Fix detached window title bar theming, overlay scrollbars, tooltips, and native focus handoff",
    items: [
      { tag: "fix", text: "Sync detached native window title bar background and text colors with the active color scheme on Windows 11" },
      { tag: "fix", text: "Mount custom overlay scrollbars and themed tooltips in detached windows so they match the main window" },
      { tag: "fix", text: "Use a native window focus command when activating detached tabs so Ask Columbia from the main window reliably hands keyboard focus to the detached window" },
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-29",
    summary: "Add the Folio color scheme, refine theme and editor visuals, and fix review and context menu issues",
    items: [
      { tag: "feat", text: "Add the Folio color scheme with light and dark modes for the app chrome, editor, and mord preview" },
      { tag: "ui", text: "Show a selected checkmark and keyboard focus outline on color scheme cards" },
      { tag: "ui", text: "Brighten the Folio dark editor surface and strengthen the light Sage palette" },
      { tag: "ui", text: "Strengthen the editor active-line border and gutter indicator while softening the mord preview highlight fill" },
      { tag: "fix", text: "Keep mord preview paper synchronized with the interface when switching between light and dark modes" },
      { tag: "fix", text: "Prevent overlay scrollbars from covering the editor context menu" },
      { tag: "fix", text: "Reveal the target document automatically when opening a rewrite review from a plugin and show table diffs in the editor" },
    ],
  },
  {
    version: "1.4.1",
    date: "2026-12-29",
    summary: "Fix mord active-line highlight flicker on save and cross-reference hover hit testing",
    items: [
      { tag: "fix", text: "Prevent mord preview active-line highlight flicker when saving Markdown changes only document metadata without altering content" },
      { tag: "fix", text: "Restrict editor cross-reference hover tooltips to actual target text and ignore filename-synthesized section targets on line 1" },
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-29",
    summary: "Independent color schemes, plugin theme API, global status bar, and narrow split layout fixes",
    items: [
      { tag: "feat", text: "Support independent light/dark mode and color schemes (Neutral, Sage), defaulting to Neutral and restoring the previous selection before first paint to reduce flicker" },
      { tag: "feat", text: "Add api.theme.get(), api.theme.getToken(name), and shared semantic status CSS tokens; enrich theme:change events and sync themes to detached windows" },
      { tag: "ui", text: "Add light/dark preview swatch cards in Settings > Appearance and align surface elevation, panel borders, shadows, switches, and selection states across all four theme combinations" },
      { tag: "ui", text: "Unify CodeMirror syntax highlighting to classic light/dark palettes while letting editor surfaces and mord preview paper follow the active color scheme; use neutral gray for dark PDF paper" },
      { tag: "ui", text: "Add a global bottom status bar (environment status, plugin items, and app version) and remove the duplicate workspace status strip" },
      { tag: "ui", text: "Tighten the title bar to 40px with a Ctrl P hint; remove the duplicate Settings sidebar version, duplicate About heading, and activity rail gear status dot" },
      { tag: "ui", text: "Pause CSS transitions briefly during theme and scheme switches to avoid flashing; consolidate scattered UI status colors into shared tokens" },
      { tag: "fix", text: "Fix editor toolbar overlap and clipping in narrow splits, mord footer wrapping, Typeset drawer label overlap and bottom row truncation, and line-spacing value clipping" },
      { tag: "fix", text: "Guard getCurrentWebview().onDragDropEvent in plain browser mode to prevent a blank screen on startup" },
    ],
  },
  {
    version: "1.3.3",
    date: "2026-12-29",
    summary: "Allow Ask Columbia in Mord preview without selecting text",
    items: [
      { tag: "feat", text: "Match the Markdown editor when invoking Ask Columbia from Mord preview without a selection: right-click and Ctrl+L fall back to the clicked block, caret line, or active preview line (or the full file on blank lines)" },
    ],
  },
  {
    version: "1.3.2",
    date: "2026-12-29",
    summary: "Fix Windows in-app updates failing to apply and restart in elevated directories (manual install once from v1.3.0/v1.3.1)",
    items: [
      { tag: "fix", text: "Fix elevated Windows updates (incremental patch and silent NSIS fallback) failing to run because PowerShell -File received a single-quoted path, causing the app to close without updating or restarting" },
      { tag: "fix", text: "Write updater helper scripts with UTF-8 BOM for non-ASCII paths and stop on Start-Process errors when elevation is canceled or fails" },
      { tag: "fix", text: "Preserve the underlying exception message when replacing the executable fails instead of always reporting that Pagella is running" },
      { tag: "fix", text: "Note: users on v1.3.0 or v1.3.1 installed under Program Files need to manually run Pagella_1.3.2_x64-setup.exe once; subsequent updates will work automatically" },
    ],
  },
  {
    version: "1.3.1",
    date: "2026-12-29",
    summary: "Consistent workspace and preview controls, with fixes for cross-reference dismissal and toolbar height",
    items: [
      { tag: "fix", text: "Keep the cross-reference picker visible through its exit animation when switching editor panes" },
      { tag: "fix", text: "Keep the Mord typesetting toolbar at a stable height across tabs so the Word preview stays in place" },
      { tag: "fix", text: "Detect the Codex CLI in versioned Codex desktop installation directories on Windows" },
      { tag: "fix", text: "Report plugin subprocess termination failures and retain the process record for retry" },
      { tag: "feat", text: "Send selected Word preview text to Columbia through Ask Columbia from the context menu or keyboard shortcut" },
      { tag: "ui", text: "Unify light and dark workspace colors, rounded corners, pane boundaries, and toolbar feedback" },
      { tag: "ui", text: "Add Quick Open to the title bar and place Word export next to merge export in the preview toolbar" },
      { tag: "ui", text: "Move document statistics and zoom to the top of Word preview, with a compact second row in narrow panes" },
      { tag: "ui", text: "Scope built-in toolbar styles to host controls and align the Settings page with the workspace" },
      { tag: "ui", text: "Align toolbars, menus, dialogs, and selection states in main and detached windows and match the PDF and Word preview canvas colors" },
      { tag: "ui", text: "Add spacing between caption references, file and Git rows, search results, reference usages, settings, and menus" },
    ],
  },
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
