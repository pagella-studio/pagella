<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/assets/app-icon.svg" />
  <source media="(prefers-color-scheme: light)" srcset="src/assets/app-icon-light.svg" />
  <img src="src/assets/app-icon-light.svg" alt="Pagella" width="64" height="64" />
</picture>

# Pagella

在 Windows 上按 Word 版式实时编辑 Markdown。

[English](README.md) · [简体中文](README.zh-CN.md) · [发行版](https://github.com/pagella-studio/pagella/releases) · [插件开发文档](PLUGIN_DEV.md)

</div>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pagella-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/pagella-light.png" />
  <img alt="Pagella" src="docs/assets/pagella-light.png" width="100%" />
</picture>

<br />

Pagella 是一款本地优先的 Windows Markdown 桌面程序，面向需要输出规范 Word（`.docx`）版式的学术论文与长文写作。

Markdown 源文件是唯一的事实来源。纸张尺寸、中西文字体、标题层级、题注、公式与页眉页脚均由结构化母版参数生成，不依赖正文内的手工格式，也无需外部 Word 模板文件。

---

## 功能

- **实时排版** — 直接在按 Word 母版分页的纸张上编辑 Markdown，跨页选择文字、编辑表格，查看页眉页脚和组合图。光标进入格式化内容时显示 Markdown 标记，也可切换到源码模式。正文中的 HTML 注释显示为纸张左侧或右侧的批注，卡片按注释在正文中的位置自动选边，可直接编辑内容、拖动位置或删除；卡片宽度随所在侧留白自适应并保留最小宽度，超长批注可在卡片内滚动。按 `Ctrl+/` 或在「插入」菜单中选择「插入注释」，可直接在批注卡片中输入。跨页表格会重复表头。未显示的区域会先估算版式，字体替换、公式和图片也可能影响 Word 的最终分页。
- **排版与导出** — 中西文字体分离写入、行距与页边距、三线表、两列子图与页眉页码均以参数预设保存；行内与独立公式导出为可编辑的 Word 原生公式（OMML）并自动对齐编号。行内加粗导出为 Word 原生格式。单篇无标题文档仅在图表或公式编号需要章节域时补充章标题。导出成功后在状态栏显示文件，保存对话框记住上次成功导出的目录。
- **合并导出** — 勾选排序多篇章节文档并插入分章标题，合并输出为单一 `.docx`，跨文件的图、表、公式编号与交叉引用保持联动。
- **表格排版** — 实时预览和 Word 导出支持管道表格里的 `<br>` 换行与表格上方 `table-spans` 注释描述的合并单元格。每项依次填写左上格行号、列号、跨行数和跨列数，行列号从 0 开始。
- **交叉引用** — 支持跨文件补全、行内灰色写作建议（Tab 采纳）、缺失目标提示与 `Ctrl + 左键` 双向跳转。
- **Markdown 链接** — 悬停显示链接目标，按住 Ctrl 点击可打开网页、文档、PDF 和图片。
- **插图与题注** — 粘贴图片时弹出系统保存对话框按原格式存盘（记住上次保存目录）并自动插入题注，修改单图题注标题后防抖重命名本地图片文件；实时预览支持单击选中图片并拖动边框按比例缩放、单击题注以原 Markdown 语法编辑，右键支持更改本地路径及在左/右/上/下插入虚线占位图并自动维护横向多列布局（`figure-cols`）。
- **语法检查与内容统计** — 内置「语法检查」插件检查通用 Markdown、Pagella 专用语法与设置页自定义违禁词，并以红色遮罩与悬停提示标出错误；「内容统计」新增错误统计，支持点击各项统计值向上展开列表并跳转高亮（字数统计除外）。
- **工作区** — 支持多目录工作区、动态标签分栏与独立窗口停靠、资源管理器中的 PDF 文件浏览、内置 `PDFView` 阅读器、实时文档统计、带提交图的 Git 面板，以及浅色/深色模式与经典黑白、灰绿、Folio、Indigo 四套界面配色。
- **运行时** — 安装包内嵌隔离的 Pandoc 与便携版 Python 3.12 运行环境，无需额外配置本机依赖。

---

## 技术栈

| 层级 | 组件 |
| --- | --- |
| 桌面宿主 | Tauri 2、Rust（`tokio`、`serde`、`walkdir`、`winreg`） |
| 前端界面 | React 19、TypeScript、Vite、Tailwind CSS 4、Motion、dnd-kit |
| 编辑与阅读 | CodeMirror 6、Lezer、KaTeX、PDF.js（`pdfjs-dist`） |
| 排版与导出 | 便携版 Python 3.12、Pandoc 3.14、`python-docx`、`lxml`、`PyYAML`、`Pillow` |

---

## 外部扩展

核心功能内置于主程序；可选扩展分别托管在独立仓库中，通过 GitHub Releases 免令牌独立检查更新。

| 扩展 | 说明 | 仓库 | 协议 |
| --- | --- | --- | --- |
| **Columbia** | 基于本机 ACP 后端的工作区写作助手，支持引用编辑器中的选区或当前行。 | [`pagella-studio/columbia`](https://github.com/pagella-studio/columbia) | GPL-3.0 |
| **PDFdown** | 将文字型 PDF 离线转换为结构化 Markdown。 | [`pagella-studio/pdfdown`](https://github.com/pagella-studio/pdfdown) | AGPL-3.0 |
| **Canvas** | 可平移缩放的自由画布，摆放图片与文本片段。 | [`pagella-studio/canvas`](https://github.com/pagella-studio/canvas) | GPL-3.0 |

在 **「设置 → 插件 → 外部插件」** 中可安装官方扩展，或输入任意第三方插件的 `owner/repo` 仓库地址安装。所有更新包在解压前均经 SHA-256 校验。

---

## 安装

**系统要求**：Windows 10 / 11（x64）

1. 前往 [GitHub Releases](https://github.com/pagella-studio/pagella/releases/latest) 下载 `Pagella_<version>_x64-setup.exe`。
2. 运行安装程序，文档转换依赖已随包内置。
3. 打开 Markdown 文档，在编辑器工具栏调整排版，按需导出单篇或合并导出 `.docx`。

程序与外部插件默认直连 GitHub Releases 检查更新（运行时版本兼容时优先下载增量包 `win64-app.zip`，否则回退至静默 NSIS 安装包）；如需加速，可在 **「设置 → 关于 → 更新源」** 填写可选下载镜像前缀。

---

## 开发与构建

**前置环境（Windows x64）**：

- **Node.js** 22+ 与 **pnpm** 10+
- **Rust** 1.77+（`stable-x86_64-pc-windows-msvc`）及 Visual Studio C++ 生成工具
- **Microsoft Edge WebView2 Runtime**（Windows 11 及更新后的 Windows 10 已内置）
- **Python** 3.12（用于本机 Word 导出与引擎测试；发行包会内嵌便携版 Python 3.12）
- **Pandoc** 3.x（已验证版本 3.14；需加入 `PATH` 或位于 Windows 默认安装路径）

安装依赖并启动开发环境：

```powershell
pnpm install
python -m venv .venv
.\.venv\Scripts\pip install -r engine\requirements.txt
pnpm dev:app
```

修改 `src-tauri/` 下的 Rust 代码时可使用 `pnpm dev:app:watch`。

校验与打包：

```powershell
pnpm check
pnpm test:engine
.\build.ps1
```

插件开发接口见 [PLUGIN_DEV.md](PLUGIN_DEV.md)，贡献说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

---

## 协议与声明

基于 **GNU General Public License v3.0**（[LICENSE](LICENSE)）开源。

内置与依赖的第三方组件许可（含内置 Pandoc 的 GPL-2.0 全文 [PANDOC-GPL-2.0.txt](PANDOC-GPL-2.0.txt) 及对应源码链接、便携版 Python 等）见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

*Microsoft 与 Word 为微软公司的注册商标。Pagella 为独立开源项目，与微软及扩展生态中涉及的第三方工具无官方隶属关系。*
