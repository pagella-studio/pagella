# Pagella 插件与二次开发指南

`Pagella` 内置双端插件机制：将插件文件夹放入 `%APPDATA%\Pagella\plugins\`（开发模式为仓库根目录 `plugins/`）下，并在 **「设置 → 插件 → 外部插件」** 中开启即可生效，无需重新编译主程序。

### 独立仓库发布与自动更新

Pagella 推荐每个外部插件以独立的 GitHub 公开仓库发布，并支持零令牌自动检查更新：

1. 在 `manifest.json` 中声明 `"repository": "owner/repo"`（或自定义 `"updateUrl"`）。
2. 发布新版本时，在 GitHub Release 上传两个资产：
   - `<plugin-id>-v<version>.zip`（压缩包内根目录包含 `manifest.json` 与插件运行时文件）
   - `plugin-manifest.json`（含 `id`、`name`、`version`、`repository`、`changelog` 与 `package: { filename, url, sha256, size }`）
3. 用户可在 **「设置 → 插件 → 外部插件」** 直接输入 `owner/repo` 一键安装；安装后 Pagella 会自动通过 `https://github.com/<owner>/<repo>/releases/latest/download/plugin-manifest.json` 独立检查该插件更新，并在解压前执行 SHA-256 完整性校验。
4. 官方参考仓库：`pagella-studio/canvas`、`pagella-studio/columbia`、`pagella-studio/pdfdown`。

## 1. 插件目录结构

每个插件为 `plugins/<plugin-id>/` 下的独立文件夹：

```text
plugins/
└─ my-plugin/
   ├─ manifest.json   # 必填：插件元数据、入口声明与可视化设置表单
   ├─ main.js         # 可选：前端扩展脚本（按钮、侧边栏页面、编辑器命令、预览钩子）
   ├─ styles.css      # 可选：自定义样式表（启用注入、停用移除，可用于界面换肤）
   └─ hook.py         # 可选：Python 转换钩子（修改 Markdown 与 Word OOXML）
```

在设置页点击 **新建模板** 可自动生成上述完整文件；修改文件后点击 **重载** 即可热生效。

## 2. `manifest.json` 规范

```json
{
  "id": "my-plugin",
  "name": "我的插件",
  "version": "1.0.0",
  "author": "YourName",
  "repository": "your-name/my-plugin",
  "description": "一句话说明插件用途",
  "main": "main.js",
  "style": "styles.css",
  "python": "hook.py",
  "settingsSchema": [
    {
      "key": "enableFeature",
      "label": "启用某项功能",
      "description": "可选补充说明",
      "type": "boolean",
      "default": true
    },
    {
      "key": "accentColor",
      "label": "主题颜色",
      "type": "color",
      "default": "#4F46E5"
    },
    {
      "key": "mode",
      "label": "模式",
      "type": "select",
      "default": "a",
      "options": [
        { "label": "模式 A", "value": "a" },
        { "label": "模式 B", "value": "b" }
      ]
    }
  ]
}
```

`settingsSchema` 支持字段类型：`boolean`（开关）、`text`（文本）、`number`（数字，支持 `min`/`max`/`step`）、`select`（下拉，需提供 `options`）、`color`（统一 RGB 颜色选择器）。所有配置值自动持久化保存在 `data/app_state.json`。

## 3. 前端脚本 `main.js` 接口说明

`main.js` 需导出 `exports.activate = function (api) { ... }`（可额外导出 `exports.deactivate` 或返回清理函数）。

### 可调用接口（`api`）

| 方法 | 说明 |
| --- | --- |
| `api.registerRibbonButton({ id, label, title, onClick })` | 在工作台顶部工具栏右侧添加一个自定义按钮 |
| `api.registerSidebarTab({ id, label, icon?, render(container), placement? })` | 在最左侧活动栏注册一个图标；点击后向右展开对应侧栏面板，再次点击同一图标收起。`placement` 为兼容旧插件保留，当前均按侧栏面板呈现。`render` 接收容器 DOM 节点并可返回卸载清理函数 |
| `api.registerPreviewToolbarItem({ id, order, render(container) })` | 在 mord 工具栏中部（预览/排版控制与导出操作之间）挂载一个组件，`render` 接收容器 DOM 节点并可返回卸载清理函数 |
| `api.registerEditorCommand({ id, label, shortcut, run })` | 注册 CodeMirror 6 快捷键命令（如 `Ctrl-Alt-k`） |
| `api.registerEditorCommand({ …, runOnPreviewSelection(snapshot) })` | 可选回调。选中 mord 预览文字时，同一命令可通过预览右键菜单和单段快捷键调用。`snapshot.selection.text` 是渲染后的选中文字，`from` / `to` 指向对应的 Markdown 源码范围。 |
| `api.registerPreviewHook({ transformMarkdown(md) })` | 在 mord 预览前对文本做非破坏性变换 |
| `api.getMarkdown()` / `api.setMarkdown(next)` | 读取或修改当前编辑器的 Markdown 全文 |
| `api.getSelection()` / `api.replaceSelection(text)` | 读取当前编辑器选中文本或替换选区 |
| `api.getActiveDoc()` | 获取当前打开文件信息（`path`、`name`、`stem`、`ext`、`direction`） |
| `api.getPluginDir()` | 返回当前插件所在目录的绝对路径，可用于读取随插件附带的只读配置文件 |
| `api.editor.getSnapshot()` | 返回当前文档 ID、路径、Markdown、`dirty`/`isVirtual` 状态、选区范围/文本与光标行号；无活动编辑器时返回 `null` |
| `api.editor.applyRangeEdit({ docId?, from, to, expectedText, text })` | 校验文档、范围和原始文本未变化后执行单次可撤销替换；返回 `{ ok, reason? }` |
| `api.editor.startReview({ docId?, from, to, expectedText, proposed, label?, diffHtml?, onDecision? })` | 在 Markdown 编辑器中打开内嵌改动审查块：编辑器进入只读预览，由宿主提供「拒绝 / 接受修改」操作；接受后通过一次可撤销事务替换指定范围，拒绝或切换文档会取消预览。`diffHtml` 为插件提供的可信差异视图 HTML。`onDecision` 签名为 `(accepted: boolean) => void`（注意：预览会隐藏 `from..to` 所在的完整行，调用方应传入整行范围及对应 `expectedText`/`proposed`，避免预览与提交结果不一致）。 |
| `api.ui.openWorkspaceTab(tabId)` | 聚焦当前插件注册的工作区标签，例如 `api.ui.openWorkspaceTab("assistant")` |
| `api.ui.openSettings(pageId?)` | 打开宿主的设置视图并定位到当前插件注册的 `pageId` 设置页 |
| `api.ui.openSelectMenu({ anchor, options, value, onSelect, align?, prefer?, ariaLabel? })` | 打开全程序统一的自绘下拉列表（不使用系统原生 `<select>` 弹窗）；`anchor` 为触发按钮，选项支持 `{ value, label, hint?, disabled? }` |
| `api.registerSettingsPage({ id, label, keywords?, before? / after?, render(container) })` | 外部插件也可注册独立的 DOM 设置页，在宿主的设置侧栏中拥有单独入口；`before`/`after` 指定相对宿主设置项的插入位置（例如 `after: "plugins"` 归入「扩展」分组） |
| `api.process.spawn({ file, args?, cwd?, env?, onEvent })` | 启动外部 CLI 子进程；返回 `{ write, writeLine, closeStdin, kill }`，`onEvent` 接收 `stdout`、`stderr`、`exit`、`error` 事件 |
| `api.process.resolveExecutable(candidates)` | 在 PATH、PATHEXT、常见位置及 `%VAR%`/`$VAR` 展开后解析可执行文件；返回首个存在的绝对路径或 `null`，适合 GUI 应用补全 CLI 检测 |
| `api.storage.get/set/delete/list(key)` | 插件专属持久化 JSON 存储，保存在应用数据目录的 `plugin-data/<pluginId>/storage.json` |
| `api.getRules()` / `api.updateRules(patch)` | 读取或局部更新当前 Markdown → Word 规则预设 |
| `api.getSettings()` / `api.setSettings(patch)` | 读取或修改当前插件在设置页中的配置值 |
| `api.theme.get()` | 返回当前外观状态 `{ theme, mode, colorScheme, dark }`（`theme` 为兼容旧版保留的 `mode` 别名） |
| `api.theme.getToken(name)` | 读取当前生效的 CSS 语义变量值（如 `api.theme.getToken("--pagella-accent")`，可省略前导 `--`），适合 `<canvas>` 与图表绘制 |
| `api.on("theme:change", listener)` | 监听明暗模式或配色方案变化，回调接收 `{ theme, mode, colorScheme, dark }`，返回取消订阅函数 |
| `api.notify(message)` | 在窗口右下角弹出一条轻量提示 |
| `api.onUnload(fn)` | 注册插件停用或重载时的清理回调 |

主窗口同时暴露全局对象 `window.pagella`（同时保留 `window.mdTransformer` 兼容别名），方便在控制台调试。

### 工作区标签页与 CLI 进程

- `api.registerWorkspaceTab({ id, label, render(container), defaultSide? })` 会在主编辑区标签栏注册单例标签，可与文档一起拖动、分屏或拖出为独立窗口。外部插件的标签 ID 为 `<pluginId>:<id>`；`defaultSide` 省略时默认停靠右面板，插件异步加载或新启用后的首个停靠位置也遵循该默认值，只有新文档标签跟随当前聚焦组。
- 通过 `api.process.spawn` 启动的进程由宿主统一管理：`stdout/stderr` 按 UTF-8 行推送，`cwd` 必须为已存在的目录；插件停用或重载时自动终止子进程。
- 一次性 stdin CLI（如 Codex `exec -`、`dsh --profile headless -`）应调用 `write(prompt)` 后 `closeStdin()`；常驻逐行协议（如 Antigravity `--input-format stream-json`）使用 `writeLine(...)`。
- Windows 下 `.cmd/.bat` 包装器会由 `cmd.exe` 执行，因此不要把不可信输入拼进命令行参数，应通过 stdin 传递提示词。
- 外部 CLI 的登录、工作区读取/写入权限和审批策略由各 CLI 自身配置，插件应在界面中明确展示当前采用的非交互权限参数。
- `api.on(event, listener)` 返回取消订阅函数；可用事件包括 `workspace:change`、`workspace:refresh`、`tab:change`、`doc:open`、`doc:save`。工作区变化时插件应即时解析当前目录，不要长期缓存过期的路径。

### 工作区与 Git 接口

- `api.workspace.getFolders()` 返回当前工作区的目录列表。切换工作区或增减目录时会触发 `workspace:change`，文件树刷新后会触发 `workspace:refresh`。用 `api.on(event, listener)` 订阅，返回值可取消订阅。
- `api.workspace.snapshotMarkdown(root)` 返回 `{files, skippedCount}`。文件表以绝对路径为键。扫描不完整时禁止按目录差集删除文件。
- `api.workspace.restoreFiles({ root, changes: [{ path, before, after }] })` 仅恢复当前根目录内核对过版本的 Markdown，返回备份路径。`before` 为目标原文，`after` 为当前磁盘预期内容，`null` 表示文件不存在。调用方须提供文件归属证明和用户确认。旧版无范围的 `write/remove` 调用已停用。
- `api.process.agentCatalog(provider, root)` 返回当前提供方可用的本地技能和命令条目，含名称、说明、来源、类型和路径。
- `api.workspace.saveDirtyDocs()` 保存所有已落盘但仍有未保存修改的打开标签，返回 `{ saved, failed }`；用于在外部 CLI 编辑工作区前把编辑器缓冲区同步到磁盘。
- `api.git.run(folder, { operation: "status" })` 读取 Git 状态、分支、上游计数和远程名称。差异查询和写操作可传入该次状态的 `revision`，仓库状态变化时需刷新。`resolve` 接收已确认解决冲突的 `path`，`show` 接收提交 `hash`。其余操作包括 `init`、`stage`、`unstage`、`stageAll`、`unstageAll`、`commit`、`diff`、`history`、`graph`、`addRemote`、`switchBranch`、`createBranch`。每次调用须指定当前工作区的目录，已有仓库须选择其根目录。Git 由本机的 `git` 命令执行。
- `fetch` 按 `remote` 抓取。`remoteInfo` 返回脱敏地址、远程分支、提交预览和地址校验值 `token`。`publish`、`setUpstream`、`pull`、`push`、`sync` 需要传入最新 `revision`、`remote`、远程分支名 `target` 和 `token`。`pull` 还需传入 `merge`，设为 true 时分叉可合并并停在提交前。`sync` 仅快进并推送当前分支。
- 内置 `src/plugins/git/` 演示了侧栏面板、工作区订阅及 Git 接口的用法。Git 切换分支后调用 `api.git.refreshWorkspace()` 刷新文件树。

### 预览内容统计接口

预览工具栏插件可直接订阅当前渲染文档的统计结果，无需自行解析 Markdown：

```js
exports.activate = function (api) {
  api.registerPreviewToolbarItem({
    id: "my-preview-stats",
    order: 50,
    render(container) {
      const el = document.createElement("span");
      container.appendChild(el);
      const paint = (stats) => {
        el.textContent = `${stats.pages} 页 · ${stats.words} 字 · ${stats.images} 图 · ${stats.formulas} 式 · ${stats.tables} 表`;
      };
      paint(api.preview.getStats());
      return api.preview.subscribeStats(paint);
    },
  });
};
```

- `api.preview.getStats()` 返回 `{ pages, words, images, tables, formulas, hasDocument }`。
- `api.preview.subscribeStats(listener)` 在分页测量完成或文档切换后推送新结果，返回取消订阅函数。
- 页数来自当前 Word 分页预览的实际测量结果；字数只统计可见文字（含图题注与表题注，忽略 Markdown 标记、链接地址、裸 URL、Pandoc 属性、脚注标记、行内与块级公式）；图数、表数按预览块计数，跨页拆分的同一张表不会重复计数。
- `formulas` 仅统计单行/块级公式（`math_block`）：每个非空块级公式计 1 个，块级公式内的多行环境整体计 1 个；行内 `$...$` 公式不计入。跨页拆分不会重复计数。
- 内置 `src/plugins/contentStats/` 展示了完整用法，并在预览工具栏显示当前文档的总页数、字数、图数、公式数和表数。

## 4. 自定义样式与统一配色契约 `styles.css`

Pagella 使用「明暗模式（`system` / `light` / `dark`）+ 配色方案（`neutral` 经典黑白 / `sage` 灰绿 / `folio` Folio / `indigo` Indigo）」两维正交的配色架构：

- `<html>` 始终根据解析后的明暗状态切换 `.dark`（兼容 Tailwind `dark:` 与既有插件选择器），同时写入 `data-color-scheme="<id>"` 与 `data-theme-mode="<mode>"`。独立弹出窗口也会自动同步上述属性。
- 所有基础配色 Token 均定义在 `@layer base` 内，因此插件注入的无层 `styles.css` 可以直接覆盖实现换肤；仅做界面适配时，请优先消费下列语义变量，不要硬编码具体色值。

### 核心语义 CSS Token

| 分类 | 变量 | 用途 |
| --- | --- | --- |
| 表面与画布 | `--surface-0`、`--surface-1`、`--surface-2`、`--pagella-canvas` | 主内容区、侧栏/面板、次级填充、画布底色 |
| 预览纸张 | `--pagella-paper-light`、`--pagella-paper-dark`、`--pagella-paper-ring-light`、`--pagella-paper-ring-dark` | `mord` 浅色/深色纸张底色与描边，随当前配色方案变化 |
| 边框与文本 | `--border-subtle`、`--text-primary`、`--text-secondary`、`--text-muted` | 分割线与三级文字 |
| 品牌与交互 | `--pagella-accent`、`--pagella-accent-fill`、`--pagella-primary`、`--pagella-on-primary` | 强调色、悬浮/选中浅底、主按钮背景与前景（**注意**：`neutral` 深色下 `--pagella-accent` 为浅白，实心底色+文字请始终配对使用 `--pagella-primary` / `--pagella-on-primary`） |
| 拖拽高亮 | `--drag-highlight`、`--drag-highlight-fill` | 拖放提示框与选框 |
| 语义状态 | `--pagella-ok`、`--pagella-ok-fill`、`--pagella-warn`、`--pagella-warn-fill`、`--pagella-danger`、`--pagella-danger-fill`、`--pagella-on-danger` | 成功、警告、危险的前景/浅底/实心前景 |
| 圆角与间距 | `--pagella-radius-sm`、`--pagella-radius-md`、`--pagella-radius-lg`、`--pagella-list-gap` | 统一圆角与列表项间距 |

### 在 `<canvas>` 或 JS 动态绘图插件中对接

```js
exports.activate = function (api) {
  function readColor(name, fallback) {
    return api.theme?.getToken?.(name) ||
      getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
      fallback;
  }
  const redraw = () => {
    const accent = readColor("--pagella-accent", "#71717a");
    // 使用 accent 绘制 canvas...
  };
  redraw();
  const off = api.on("theme:change", redraw);
  api.onUnload(off);
};
```

### 覆盖换肤示例

启用插件后，程序自动将 `styles.css` 注入 `<head>`；停用或重载时自动卸载。可通过覆盖上述 CSS 变量或 `--cm-*` 实现换肤，例如：

```css
:root {
  --surface-0: #fafaf9;
  --cm-heading: #1d4ed8;
  --cm-math-cmd: #0f766e;
}
.dark {
  --surface-0: #0b0d12;
  --cm-heading: #93c5fd;
  --cm-math-cmd: #5eead4;
}
```

## 5. Python 转换钩子 `hook.py`

在执行文档导出时，后端会按启用顺序自动加载并执行插件中的 `hook.py`（无需安装额外依赖，直接复用项目 `.venv` 中的 `python-docx`、`lxml` 等库）。按需定义以下任意函数即可：

```python
# 1. Markdown 预处理之前（MD -> Word）
def before_md_preprocess(markdown: str, rules: dict, ctx: dict) -> str:
    return markdown

# 2. Markdown 预处理之后、Pandoc 转换之前（MD -> Word）
def after_md_preprocess(markdown: str, rules: dict, ctx: dict) -> str:
    return markdown

# 3. Word 文档生成及默认后处理完成之后（MD -> Word）
# doc 为 python-docx 的 Document 对象，可直接修改段落、表格、页眉页脚与底层 OOXML
def after_docx_build(doc, rules: dict, ctx: dict) -> None:
    pass
```

`ctx` 字典包含以下字段：
- `plugin_id`：当前插件 ID
- `plugin_dir`：当前插件绝对目录路径
- `plugin_settings`：用户在设置页为该插件填写的配置字典
- `direction`：固定为 `md_to_docx`
- `input_path` / `output_path`：输入与输出文件路径
- `meta`：文档 Frontmatter 等元数据

## 6. 借助 AI 快速编写插件

如果不熟悉前端或 Python 细节，可以直接把本文件（`PLUGIN_DEV.md`）提供给 AI 助手，并按如下方式描述需求：

> 请根据 `PLUGIN_DEV.md` 的规范，为 `Pagella` 编写一个独立插件 `<插件名称>`，功能如下：<描述你的需求>。请完整生成 `manifest.json`、所需的前端 `main.js` / `styles.css` 或后端 `hook.py`。
