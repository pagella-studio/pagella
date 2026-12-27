# Changelog

All notable changes to Pagella are documented in this file.

## [Unreleased]

### 性能

- 将文本读写、工作区目录扫描、应用状态读写和本地图片查找移到后台，保持应用状态保存顺序。
- Word 预览以二进制方式读取本地图片，减少 IPC 传输和 Base64 编解码开销。
- 按需加载设置页和 Python 的 Word 转换依赖，降低启动及健康检查开销。

## [1.0.0] - 2026-12-27

### 新增
- 首个开源发行版（GPL-3.0），面向科研与长文写作的 Windows Markdown 桌面工作台。
- 支持多目录工作区、三栏布局、上下分屏、独立窗口及统一标签拖拽停靠。
- 内置 `mord` 排版引擎：程序生成母版、实时分页预览、原生可编辑 Word 公式与跨章节合并导出（`.docx`）。
- 内置 `PDFView` 阅读器、`内容统计`、`Git` 版本管理、交叉引用、写作建议、内嵌 Diff 与文档大纲。
- 开放外部插件架构与官方扩展目录，支持免令牌 GitHub Releases 独立检查更新、SHA-256 校验安装与可选镜像前缀。
