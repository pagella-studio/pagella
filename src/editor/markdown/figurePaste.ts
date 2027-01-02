import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { t } from "../../i18n";
import {
  buildPastedFigureLine,
  dirnameFsPath,
  ensureFileExtension,
  extensionFromImageFile,
  formatFigureCaption,
  formatMarkdownImagePath,
  getLastFigureSaveDir,
  joinFsPath,
  nextFigureCaptionNumber,
  parseStandaloneImageLine,
  replaceCaptionTitleInLine,
  sanitizeFigureFileStem,
  setLastFigureSaveDir,
  stemFromFsPath,
} from "../../utils/figureLayout";
import type { Recognition } from "../../utils/recognition";
import { clearMissingImageCache } from "../../utils/workspaceImages";
import { figureRenameSyncAnnotation } from "./figureRename";
import { getSelectedFigureLine, selectFigureEffect } from "./figureSelection";

export interface FigurePasteOptions {
  docPath: string;
  workspaceFolders: string[];
  recognition?: Recognition;
  notify?: (msg: string) => void;
}

const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|svg|avif|tiff?)$/i;
const GENERIC_CLIPBOARD_NAME_RE =
  /^(?:image|img|picture|photo|clipboard|paste|pasted|screenshot|snip|capture|untitled)(?:[\s_-]*\d+)*$/i;

export function derivePastedFigureTitle(fileName: string, fallbackTitle: string): string {
  const base = (fileName || "").split(/[\\/]/).pop()?.trim() ?? "";
  if (!base) return fallbackTitle;
  const dot = base.lastIndexOf(".");
  const rawStem = dot > 0 ? base.slice(0, dot) : base;
  const cleaned = rawStem.replace(/\s+/g, " ").trim();
  if (!cleaned || GENERIC_CLIPBOARD_NAME_RE.test(cleaned)) {
    return fallbackTitle;
  }
  return cleaned;
}

function isImageFile(file: File): boolean {
  if (file.type && file.type.toLowerCase().startsWith("image/")) return true;
  return IMAGE_FILE_EXT_RE.test(file.name || "");
}

function extractImageFiles(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return [];
  const files: File[] = [];
  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file && isImageFile(file)) {
        files.push(file);
      }
    }
  }
  if (files.length > 0) return files;
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i++) {
      const file = dataTransfer.files[i];
      if (file && isImageFile(file)) {
        files.push(file);
      }
    }
  }
  return files;
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? "");
}

type PendingImageSource =
  | { kind: "bytes"; name: string; ext: string; bytes: number[] }
  | { kind: "path"; name: string; ext: string; sourcePath: string };

async function promptSaveImageDestination(
  defaultStem: string,
  ext: string,
  docPath: string,
  workspaceFolders: string[],
): Promise<string | null> {
  const defaultDir = getLastFigureSaveDir(docPath, workspaceFolders);
  const cleanStem = sanitizeFigureFileStem(defaultStem) || "image";
  const fileName = `${cleanStem}.${ext}`;
  const defaultPath = defaultDir ? joinFsPath(defaultDir, fileName) : fileName;

  const picked = await saveDialog({
    title: t("editor.figure.saveDialogTitle"),
    defaultPath,
    filters: [
      {
        name: `${t("editor.figure.imageFilter")} (*.${ext})`,
        extensions: [ext],
      },
    ],
  });
  if (typeof picked !== "string" || !picked.trim()) return null;
  const destPath = ensureFileExtension(picked.trim(), ext);
  const savedDir = dirnameFsPath(destPath);
  if (savedDir) setLastFigureSaveDir(savedDir);
  return destPath;
}

export function createFigurePasteExtension(options: FigurePasteOptions): Extension {
  const processSources = (
    view: EditorView,
    sources: PendingImageSource[],
    dropPos?: number | null,
    targetPlaceholderLine?: number | null,
  ): void => {
    if (!sources.length) return;
    const fallbackTitle = t("editor.figure.defaultTitle");

    void (async () => {
      const savedEntries: Array<{ savedAbsPath: string; mdPath: string; stem: string }> = [];

      for (const source of sources) {
        try {
          const defaultStem = derivePastedFigureTitle(source.name, fallbackTitle);
          const destPath = await promptSaveImageDestination(
            defaultStem,
            source.ext,
            options.docPath,
            options.workspaceFolders,
          );
          if (!destPath) continue;

          const savedAbsPath =
            source.kind === "bytes"
              ? await invoke<string>("save_figure_image_to_path", {
                  destPath,
                  bytes: source.bytes,
                })
              : await invoke<string>("copy_figure_image_to_path", {
                  sourcePath: source.sourcePath,
                  destPath,
                });

          const mdPath = formatMarkdownImagePath(
            savedAbsPath,
            options.docPath,
            options.workspaceFolders,
          );
          clearMissingImageCache(mdPath);
          clearMissingImageCache(savedAbsPath);
          const stem = stemFromFsPath(savedAbsPath) || defaultStem;
          savedEntries.push({ savedAbsPath, mdPath, stem });
        } catch (error) {
          options.notify?.(t("editor.figure.pasteFailed", { error: formatErrorMessage(error) }));
        }
      }

      if (!savedEntries.length || !view.dom.isConnected) return;
      if (!view.state.facet(EditorView.editable) || view.state.readOnly) return;

      // If a dashed placeholder image line is selected and a single image was saved,
      // fill that placeholder in place instead of inserting a new block.
      if (
        savedEntries.length === 1 &&
        typeof targetPlaceholderLine === "number" &&
        targetPlaceholderLine >= 1 &&
        targetPlaceholderLine <= view.state.doc.lines
      ) {
        const line = view.state.doc.line(targetPlaceholderLine);
        const parsed = parseStandaloneImageLine(line.text);
        if (parsed && !parsed.rawPath) {
          const entry = savedEntries[0];
          const withPath =
            line.text.slice(0, parsed.destFrom) +
            entry.mdPath +
            line.text.slice(parsed.destTo);
          const updatedLine = replaceCaptionTitleInLine(
            withPath,
            entry.stem,
            options.recognition,
          );
          view.dispatch({
            changes: { from: line.from, to: line.to, insert: updatedLine },
            effects: selectFigureEffect.of(targetPlaceholderLine),
            annotations: [figureRenameSyncAnnotation.of(true)],
            userEvent: "input.paste",
          });
          view.focus();
          const baseName = entry.savedAbsPath.split(/[\\/]/).pop() || entry.stem;
          options.notify?.(t("editor.figure.pasteSaved", { name: baseName }));
          return;
        }
      }

      const initialDoc = view.state.doc.toString();
      let simulatedDoc = initialDoc;
      const insertedLines: string[] = [];
      let lastSavedName = "";

      for (const entry of savedEntries) {
        const nextNum = nextFigureCaptionNumber(
          simulatedDoc,
          options.docPath,
          options.recognition,
        );
        const caption = formatFigureCaption(nextNum, entry.stem, options.recognition);
        const line = buildPastedFigureLine({ caption, imagePath: entry.mdPath });
        insertedLines.push(line);
        simulatedDoc = `${simulatedDoc}\n${line}`;
        lastSavedName = entry.savedAbsPath.split(/[\\/]/).pop() || entry.stem;
      }

      const { state } = view;
      const sel = state.selection.main;
      const from =
        typeof dropPos === "number" && dropPos >= 0 && dropPos <= state.doc.length
          ? dropPos
          : sel.from;
      const to =
        typeof dropPos === "number" && dropPos >= 0 && dropPos <= state.doc.length
          ? dropPos
          : sel.to;

      const startLine = state.doc.lineAt(from);
      const endLine = state.doc.lineAt(to);
      const hasBefore = state.doc.sliceString(startLine.from, from).trim().length > 0;
      const hasAfter = state.doc.sliceString(to, endLine.to).trim().length > 0;
      const blockBody = insertedLines.join("\n\n");
      const prefix = hasBefore ? "\n\n" : "";
      const suffix = hasAfter ? "\n\n" : "";
      const insertText = `${prefix}${blockBody}${suffix}`;
      const caretPos = from + prefix.length + blockBody.length;

      view.dispatch({
        changes: { from, to, insert: insertText },
        selection: { anchor: caretPos },
        scrollIntoView: true,
        annotations: [figureRenameSyncAnnotation.of(true)],
        userEvent: "input.paste",
      });
      view.focus();

      if (lastSavedName) {
        options.notify?.(t("editor.figure.pasteSaved", { name: lastSavedName }));
      }
    })();
  };

  const handleImageFiles = (
    view: EditorView,
    files: File[],
    dropPos?: number | null,
    placeholderLine?: number | null,
  ): void => {
    void (async () => {
      const sources: PendingImageSource[] = [];
      for (const file of files) {
        try {
          const ext = extensionFromImageFile(file.name || "", file.type || "");
          const buffer = await file.arrayBuffer();
          sources.push({
            kind: "bytes",
            name: file.name || "",
            ext,
            bytes: Array.from(new Uint8Array(buffer)),
          });
        } catch (error) {
          options.notify?.(t("editor.figure.pasteFailed", { error: formatErrorMessage(error) }));
        }
      }
      processSources(view, sources, dropPos, placeholderLine);
    })();
  };

  const resolveSelectedPlaceholderLine = (view: EditorView): number | null => {
    const selectedLine = getSelectedFigureLine(view);
    if (!selectedLine || selectedLine > view.state.doc.lines) return null;
    const parsed = parseStandaloneImageLine(view.state.doc.line(selectedLine).text);
    return parsed && !parsed.rawPath ? selectedLine : null;
  };

  return EditorView.domEventHandlers({
    paste(event, view) {
      if (!view.state.facet(EditorView.editable) || view.state.readOnly) return false;
      const placeholderLine = resolveSelectedPlaceholderLine(view);
      const files = extractImageFiles(event.clipboardData);
      if (files.length) {
        event.preventDefault();
        handleImageFiles(view, files, null, placeholderLine);
        return true;
      }
      // Fallback for Windows Explorer Ctrl+C image files where WebView2 may
      // omit clipboardData.files while OS clipboard holds CF_HDROP paths.
      const hasPlainText = Boolean(event.clipboardData?.getData("text/plain"));
      if (!hasPlainText) {
        void invoke<string[]>("read_clipboard_image_paths")
          .then((paths) => {
            if (!paths || paths.length === 0) return;
            const sources: PendingImageSource[] = paths.map((sourcePath) => {
              const baseName = sourcePath.split(/[\\/]/).pop() || "";
              return {
                kind: "path",
                name: baseName,
                ext: extensionFromImageFile(baseName, ""),
                sourcePath,
              };
            });
            processSources(view, sources, null, placeholderLine);
          })
          .catch(() => {});
      }
      return false;
    },
    drop(event, view) {
      if (!view.state.facet(EditorView.editable) || view.state.readOnly) return false;
      const files = extractImageFiles(event.dataTransfer);
      if (!files.length) return false;
      event.preventDefault();
      event.stopPropagation();
      const targetEl = event.target instanceof Element ? event.target : null;
      const figureEl = targetEl?.closest<HTMLElement>(".pg-figure[data-figure-line]");
      let placeholderLine: number | null = null;
      if (figureEl) {
        const ln = Number(figureEl.dataset.figureLine);
        if (Number.isInteger(ln) && ln >= 1 && ln <= view.state.doc.lines) {
          const parsed = parseStandaloneImageLine(view.state.doc.line(ln).text);
          if (parsed && !parsed.rawPath) placeholderLine = ln;
        }
      }
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      handleImageFiles(view, files, pos, placeholderLine);
      return true;
    },
  });
}
