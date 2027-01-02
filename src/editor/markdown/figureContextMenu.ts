import type { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { t } from "../../i18n";
import type { WorkspaceMenuItem } from "../../plugins/workspaceTabs";
import {
  buildDirectionalFigureInsertion,
  buildFigureDeletion,
  dirnameFsPath,
  ensureFileExtension,
  extensionFromImageFile,
  formatFigureCaption,
  formatMarkdownImagePath,
  getLastFigureSaveDir,
  nextFigureCaptionNumber,
  parseStandaloneImageLine,
  replaceCaptionTitleInLine,
  setLastFigureSaveDir,
  stemFromFsPath,
  type FigureInsertDirection,
} from "../../utils/figureLayout";
import type { Recognition } from "../../utils/recognition";
import { clearMissingImageCache } from "../../utils/workspaceImages";
import { computeFigureRenamePatch, figureRenameSyncAnnotation } from "./figureRename";
import { selectFigureEffect } from "./figureSelection";

const PICKER_IMAGE_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "avif",
  "tif",
  "tiff",
];

export interface FigureActionOptions {
  docPath: string;
  workspaceFolders: string[];
  recognition?: Recognition;
  notify?: (msg: string) => void;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

export async function bindLocalImageToLine(
  view: EditorView,
  lineNumber: number,
  options: FigureActionOptions,
): Promise<void> {
  if (!view.dom.isConnected || lineNumber < 1 || lineNumber > view.state.doc.lines) return;
  const line = view.state.doc.line(lineNumber);
  const parsed = parseStandaloneImageLine(line.text);
  if (!parsed) return;

  const defaultDir = getLastFigureSaveDir(options.docPath, options.workspaceFolders);
  const picked = await openDialog({
    directory: false,
    multiple: false,
    title: t("editor.figure.pickImageTitle"),
    defaultPath: defaultDir || undefined,
    filters: [{ name: t("editor.figure.imageFilter"), extensions: PICKER_IMAGE_EXTENSIONS }],
  });
  if (typeof picked !== "string" || !picked.trim()) return;
  if (!view.dom.isConnected || lineNumber > view.state.doc.lines) return;

  const chosenPath = picked.trim();
  const chosenDir = dirnameFsPath(chosenPath);
  if (chosenDir) setLastFigureSaveDir(chosenDir);

  const mdPath = formatMarkdownImagePath(chosenPath, options.docPath, options.workspaceFolders);
  clearMissingImageCache(parsed.rawPath);
  clearMissingImageCache(mdPath);
  clearMissingImageCache(chosenPath);

  const latestLine = view.state.doc.line(lineNumber);
  const latestParsed = parseStandaloneImageLine(latestLine.text);
  if (!latestParsed) return;

  const withPath =
    latestLine.text.slice(0, latestParsed.destFrom) +
    mdPath +
    latestLine.text.slice(latestParsed.destTo);
  const stem = stemFromFsPath(chosenPath);
  const updatedLine =
    !latestParsed.rawPath && stem
      ? replaceCaptionTitleInLine(withPath, stem, options.recognition)
      : withPath;

  view.dispatch({
    changes: { from: latestLine.from, to: latestLine.to, insert: updatedLine },
    selection: { anchor: latestLine.from },
    effects: selectFigureEffect.of(lineNumber),
    scrollIntoView: false,
    annotations: [figureRenameSyncAnnotation.of(true)],
    userEvent: "input",
  });
  view.contentDOM.focus({ preventScroll: true });
}

export async function changeFigureLocalPath(
  view: EditorView,
  lineNumber: number,
  options: FigureActionOptions,
): Promise<void> {
  if (!view.dom.isConnected || lineNumber < 1 || lineNumber > view.state.doc.lines) return;
  const line = view.state.doc.line(lineNumber);
  const parsed = parseStandaloneImageLine(line.text);
  if (!parsed) return;

  // Empty placeholder or remote image: pick a local file to bind.
  if (!parsed.rawPath || /^(?:https?:\/\/|data:)/i.test(parsed.rawPath)) {
    await bindLocalImageToLine(view, lineNumber, options);
    return;
  }

  let resolvedPath: string | null = null;
  try {
    resolvedPath = await invoke<string | null>("resolve_workspace_image", {
      rawPath: parsed.rawPath,
      docPath: options.docPath || null,
      workspaceFolders: options.workspaceFolders,
    });
  } catch {
    resolvedPath = null;
  }

  // Missing local file: let user pick an existing local image to re-bind.
  if (!resolvedPath) {
    await bindLocalImageToLine(view, lineNumber, options);
    return;
  }

  const ext = extensionFromImageFile(resolvedPath, "");
  const picked = await saveDialog({
    title: t("editor.figure.moveDialogTitle"),
    defaultPath: resolvedPath,
    filters: [{ name: `${t("editor.figure.imageFilter")} (*.${ext})`, extensions: [ext] }],
  });
  if (typeof picked !== "string" || !picked.trim()) return;

  const destPath = ensureFileExtension(picked.trim(), ext);
  const destDir = dirnameFsPath(destPath);
  if (destDir) setLastFigureSaveDir(destDir);

  try {
    const movedAbsPath = await invoke<string>("move_figure_image", {
      oldPath: resolvedPath,
      destPath,
    });
    const newMdPath = formatMarkdownImagePath(
      movedAbsPath,
      options.docPath,
      options.workspaceFolders,
    );
    clearMissingImageCache(parsed.rawPath);
    clearMissingImageCache(newMdPath);
    clearMissingImageCache(movedAbsPath);

    if (!view.dom.isConnected) return;
    const doc = view.state.doc;
    const changes: Array<{ from: number; to: number; insert: string }> = [];
    for (let ln = 1; ln <= doc.lines; ln++) {
      const curLine = doc.line(ln);
      const curParsed = parseStandaloneImageLine(curLine.text);
      if (!curParsed || curParsed.rawPath !== parsed.rawPath) continue;
      const patch = computeFigureRenamePatch(curLine.text, newMdPath);
      if (patch) {
        changes.push({
          from: curLine.from + patch.from,
          to: curLine.from + patch.to,
          insert: patch.insert,
        });
      }
    }
    if (changes.length) {
      view.dispatch({
        changes,
        annotations: [figureRenameSyncAnnotation.of(true)],
        userEvent: "input",
      });
    }
    const baseName = movedAbsPath.split(/[\\/]/).pop() || movedAbsPath;
    options.notify?.(t("editor.figure.moveSuccess", { name: baseName }));
  } catch (error) {
    options.notify?.(t("editor.figure.moveFailed", { error: formatError(error) }));
  }
}

export function insertPlaceholderAroundFigure(
  view: EditorView,
  lineNumber: number,
  direction: FigureInsertDirection,
  options: FigureActionOptions,
): void {
  if (!view.dom.isConnected || lineNumber < 1 || lineNumber > view.state.doc.lines) return;
  const docText = view.state.doc.toString();
  const nextNum = nextFigureCaptionNumber(docText, options.docPath, options.recognition);
  const caption = formatFigureCaption(nextNum, t("editor.figure.defaultTitle"), options.recognition);
  const insertion = buildDirectionalFigureInsertion(
    view.state.doc,
    lineNumber,
    direction,
    caption,
    options.recognition,
  );
  if (!insertion) return;

  const nextState = view.state.update({ changes: insertion.changes }).state;
  const insertedLine = nextState.doc.line(
    Math.min(nextState.doc.lines, Math.max(1, insertion.insertedLineNumber)),
  );

  view.dispatch({
    changes: insertion.changes,
    selection: { anchor: insertedLine.from },
    effects: selectFigureEffect.of(insertion.insertedLineNumber),
    scrollIntoView: false,
    annotations: [figureRenameSyncAnnotation.of(true)],
    userEvent: "input",
  });
  view.contentDOM.focus({ preventScroll: true });
}

export function deleteFigureLine(view: EditorView, lineNumber: number): void {
  if (!view.dom.isConnected || lineNumber < 1 || lineNumber > view.state.doc.lines) return;
  const changes = buildFigureDeletion(view.state.doc, lineNumber);
  if (!changes) return;

  const nextDoc = view.state.update({ changes }).state.doc;
  const anchor = Math.min(nextDoc.length, Math.max(0, changes[changes.length - 1].from));

  view.dispatch({
    changes,
    selection: { anchor },
    effects: selectFigureEffect.of(null),
    scrollIntoView: false,
    annotations: [figureRenameSyncAnnotation.of(true)],
    userEvent: "delete",
  });
  view.contentDOM.focus({ preventScroll: true });
}

export function buildFigureContextMenu(
  view: EditorView,
  lineNumber: number,
  options: FigureActionOptions,
): WorkspaceMenuItem[] {
  return [
    {
      id: "figure-change-local-path",
      label: t("editor.figure.menuChangePath"),
      onClick: () => {
        void changeFigureLocalPath(view, lineNumber, options);
      },
    },
    {
      id: "figure-insert-submenu",
      label: t("editor.figure.menuInsert"),
      children: [
        {
          id: "figure-insert-right",
          label: t("editor.figure.menuInsertRight"),
          onClick: () => insertPlaceholderAroundFigure(view, lineNumber, "right", options),
        },
        {
          id: "figure-insert-left",
          label: t("editor.figure.menuInsertLeft"),
          onClick: () => insertPlaceholderAroundFigure(view, lineNumber, "left", options),
        },
        {
          id: "figure-insert-below",
          label: t("editor.figure.menuInsertBelow"),
          onClick: () => insertPlaceholderAroundFigure(view, lineNumber, "below", options),
        },
        {
          id: "figure-insert-above",
          label: t("editor.figure.menuInsertAbove"),
          onClick: () => insertPlaceholderAroundFigure(view, lineNumber, "above", options),
        },
      ],
    },
    {
      id: "figure-delete",
      label: t("editor.figure.menuDelete"),
      onClick: () => deleteFigureLine(view, lineNumber),
    },
  ];
}
