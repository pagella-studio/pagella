<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/assets/app-icon.svg" />
  <source media="(prefers-color-scheme: light)" srcset="src/assets/app-icon-light.svg" />
  <img src="src/assets/app-icon-light.svg" alt="Pagella" width="64" height="64" />
</picture>

# Pagella

A Markdown editor for Windows with live Word formatting.

[English](README.md) · [简体中文](README.zh-CN.md) · [Releases](https://github.com/pagella-studio/pagella/releases) · [Plugin SDK](PLUGIN_DEV.md)

</div>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pagella-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/pagella-light.png" />
  <img alt="Pagella" src="docs/assets/pagella-light.png" width="100%" />
</picture>

<br />

Pagella is a local-first Markdown desktop environment for Windows, designed for academic manuscripts and long-form documents that need to be delivered as formatted Word (`.docx`) files.

Markdown remains the sole source of truth. Page dimensions, typography, headings, captions, equations, and headers are generated from structured presets rather than manual inline formatting or external `.docx` templates.

---

## Features

- **Live editing** — Edit Markdown directly on pages laid out with your Word preset. Select across pages, edit table cells, and see headers, footers, and grouped figures as you write. Move the caret into formatted text to reveal the Markdown or switch to Source. HTML comments in the body appear as annotations beside the page, with draggable cards, editable text and a delete button. Cards are placed on the left or right side of the page according to the comment's position in the text; their width adapts to the available margin on that side with a minimum, and long comments scroll within the card. Press Ctrl+/ or choose Insert › Insert Comment to add a note and type directly in its card. Continued tables repeat their header row. Offscreen layout is estimated, and font substitution, equations and images can affect final page breaks in Word.
- **Formatting and export** — Separate CJK and Latin font rules, line spacing, margins, three-line tables, figure grids, and running headers stored as reusable presets. Inline and display equations export as editable native Word math (OMML) with numbered `\tag` alignment. Inline bold exports as native Word formatting. A standalone note without headings exports without an extra chapter title unless a numbered caption or equation requires a chapter field. The status bar shows the exported file, and the save dialog remembers the last successful export folder.
- **Multi-chapter export** — Assemble multiple chapter files with optional section headings into a single `.docx`, keeping figure, table, equation, and citation numbering linked across files.
- **Table layout** — Live preview and Word export support `<br>` inside pipe-table cells and merged cells described by a `table-spans` comment above the table. Each merge lists the zero-based row and column of its top-left cell, then the row and column spans.
- **Cross-references** — Cross-file completion, inline ghost suggestions (`Tab` to accept), unresolved reference diagnostics, and `Ctrl+Click` bi-directional navigation.
- **Markdown links** — Hover to inspect the destination. Use `Ctrl+Click` to open web pages, documents, PDFs, and images.
- **Figures & captions** — Paste images via the native Save dialog in their original format (remembering the last save folder) with automatic caption numbering and debounced pure-title local file renaming; click any image in live preview to select and drag-resize like Word, click captions to edit their raw Markdown syntax, and right-click to change the local path or insert left/right/above/below image placeholders (`figure-cols`).
- **Grammar check & content stats** — Built-in Grammar Check plugin validates standard Markdown, Pagella syntax, and custom forbidden words with red error overlays and hover tooltips; Content Stats tracks pages, words, figures, tables, equations, and errors with upward expandable jump lists.
- **Workspace** — Multi-root folders, dynamic tab groups, detached windows, PDF browsing in the workspace explorer, built-in `PDFView` reader, live document statistics, an integrated Git panel with commit graph, and switchable light/dark modes with monochrome, sage, Folio, and Indigo color schemes.
- **Runtime** — The Windows installer bundles an isolated Pandoc and embeddable Python 3.12 runtime with required packages.

---

## Architecture & Stack

| Layer | Technologies |
| --- | --- |
| Desktop shell | Tauri 2, Rust (`tokio`, `serde`, `walkdir`, `winreg`) |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, Motion, dnd-kit |
| Editing & reading | CodeMirror 6, Lezer, KaTeX, PDF.js (`pdfjs-dist`) |
| Typesetting & export | Embeddable Python 3.12, Pandoc 3.14, `python-docx`, `lxml`, `PyYAML`, `Pillow` |

---

## Extensions

Core capabilities ship built-in. Optional extensions are maintained in separate repositories and update independently from GitHub Releases without access tokens.

| Extension | Description | Repository | License |
| --- | --- | --- | --- |
| **Columbia** | Workspace writing assistant via local ACP backends, supporting selection and line context from the editor. | [`pagella-studio/columbia`](https://github.com/pagella-studio/columbia) | GPL-3.0 |
| **PDFdown** | Offline text-layer PDF to structured Markdown conversion. | [`pagella-studio/pdfdown`](https://github.com/pagella-studio/pdfdown) | AGPL-3.0 |
| **Canvas** | Pan-and-zoom board for images and text fragments. | [`pagella-studio/canvas`](https://github.com/pagella-studio/canvas) | GPL-3.0 |

Official extensions—or any community plugin by `owner/repo`—can be installed under **Settings → Plugins → External Plugins**. Every package is verified by SHA-256 before extraction.

---

## Installation

**Requirements**: Windows 10 / 11 (x64)

1. Download `Pagella_<version>_x64-setup.exe` from [GitHub Releases](https://github.com/pagella-studio/pagella/releases/latest).
2. Run the installer. All conversion dependencies are included.
3. Open a Markdown file, adjust the preset from the editor toolbar, then export one or more files to `.docx`.

Updates are fetched directly from GitHub Releases (preferring the incremental `win64-app.zip` patch when the bundled runtime matches, with silent NSIS fallback). An optional download mirror prefix can be set in **Settings → About → Update Source**.

---

## Development

**Prerequisites (Windows x64)**:

- **Node.js** 22+ and **pnpm** 10+
- **Rust** 1.77+ (`stable-x86_64-pc-windows-msvc`) with Visual Studio C++ Build Tools
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11 and updated Windows 10)
- **Python** 3.12 (for Word export and engine tests; release builds bundle embeddable Python 3.12)
- **Pandoc** 3.x (tested with 3.14; available on `PATH` or default Windows install location)

Set up dependencies and launch in development mode:

```powershell
pnpm install
python -m venv .venv
.\.venv\Scripts\pip install -r engine\requirements.txt
pnpm dev:app
```

Use `pnpm dev:app:watch` when editing Rust sources under `src-tauri/`.

Checks and release build:

```powershell
pnpm check
pnpm test:engine
.\build.ps1
```

See [PLUGIN_DEV.md](PLUGIN_DEV.md) for the extension API and [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

---

## License

Released under the **GNU General Public License v3.0** ([LICENSE](LICENSE)).

Third-party licenses—including the bundled Pandoc binary (GPL-2.0, [PANDOC-GPL-2.0.txt](PANDOC-GPL-2.0.txt)) and embeddable Python runtime—are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

*Microsoft and Word are registered trademarks of Microsoft Corporation. Pagella is an independent open-source project and is not affiliated with Microsoft or any third-party tool referenced in its extension ecosystem.*
