import { Annotation, Transaction, type ChangeSet, type Extension, type Text } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { t } from "../../i18n";
import {
  extractPureFigureTitle,
  formatMarkdownImagePath,
  parseStandaloneImageLine,
  sanitizeFigureFileStem,
  stemFromFsPath,
} from "../../utils/figureLayout";
import type { Recognition } from "../../utils/recognition";
import { clearMissingImageCache } from "../../utils/workspaceImages";

export interface FigureRenameOptions {
  docPath: string;
  workspaceFolders: string[];
  recognition?: Recognition;
  notify?: (msg: string) => void;
  debounceMs?: number;
}

export const figureRenameSyncAnnotation = Annotation.define<boolean>();

const DEFAULT_DEBOUNCE_MS = 900;

export function computeFigureRenamePatch(
  lineText: string,
  newMdPath: string,
): { from: number; to: number; insert: string } | null {
  const parsed = parseStandaloneImageLine(lineText);
  if (!parsed) return null;
  if (parsed.destToken === newMdPath) return null;
  return { from: parsed.destFrom, to: parsed.destTo, insert: newMdPath };
}

function isRemoteImagePath(rawPath: string): boolean {
  return /^(?:https?:\/\/|data:)/i.test(rawPath.trim());
}

export interface FigureRenameCandidate {
  lineFrom: number;
  rawPath: string;
  initialCaption: string;
}

/**
 * Return standalone single-figure lines whose caption alt-text actually changed
 * in place during `changes`. Line shifts, insertions above, path changes,
 * `{width=...}` updates, new pasted lines, and subfigures are ignored so disk
 * files are never renamed unexpectedly.
 */
export function collectFigureRenameCandidates(
  oldDoc: Text,
  newDoc: Text,
  changes: ChangeSet,
  recognitionConfig?: Recognition,
): FigureRenameCandidate[] {
  const results: FigureRenameCandidate[] = [];
  const visitedLines = new Set<number>();
  const inverted = changes.invert(oldDoc);

  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    const startLine = newDoc.lineAt(Math.min(newDoc.length, Math.max(0, fromB))).number;
    const endLine = newDoc.lineAt(Math.min(newDoc.length, Math.max(0, toB))).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      if (visitedLines.has(ln)) continue;
      visitedLines.add(ln);

      const line = newDoc.line(ln);
      const parsed = parseStandaloneImageLine(line.text);
      if (!parsed || !parsed.rawPath || isRemoteImagePath(parsed.rawPath)) continue;

      const altStart = line.from + parsed.altFrom;
      const altEnd = line.from + parsed.altTo;
      // Ignore edits completely outside the caption alt-text (e.g., line
      // insertions above, `{width=...}` resizes, or path edits).
      if (toB < altStart || fromB > altEnd) continue;

      // Only auto-rename single figures using their pure title (without `图 X-Y`).
      // Subfigures with `(a)`/`（a）` return null so `<总标题>_a_<子标题>` is preserved.
      const pureTitle = extractPureFigureTitle(parsed.caption, recognitionConfig);
      if (!pureTitle || !sanitizeFigureFileStem(pureTitle)) continue;

      const oldAltStart = Math.min(oldDoc.length, Math.max(0, inverted.mapPos(altStart, 1)));
      const oldAltEnd = Math.min(oldDoc.length, Math.max(0, inverted.mapPos(altEnd, -1)));
      const oldLine = oldDoc.lineAt(oldAltStart);
      if (oldAltEnd > oldLine.to) continue;

      const oldParsed = parseStandaloneImageLine(oldLine.text);
      if (!oldParsed || oldParsed.rawPath !== parsed.rawPath) continue;
      if (oldParsed.caption === parsed.caption) continue;

      results.push({
        lineFrom: line.from,
        rawPath: parsed.rawPath,
        initialCaption: oldParsed.caption,
      });
    }
  });

  return results;
}

interface TrackedRenameJob {
  id: number;
  anchorPos: number;
  rawPath: string;
  initialCaption: string;
  timer: ReturnType<typeof setTimeout> | null;
  waitingForComposition: boolean;
}

export function createFigureCaptionRenameExtension(options: FigureRenameOptions): Extension {
  const debounceMs = Math.max(100, options.debounceMs ?? DEFAULT_DEBOUNCE_MS);

  const plugin = ViewPlugin.fromClass(
    class {
      private readonly view: EditorView;
      private readonly jobs = new Map<number, TrackedRenameJob>();
      private nextJobId = 1;
      private queue: Promise<void> = Promise.resolve();
      private destroyed = false;

      constructor(view: EditorView) {
        this.view = view;
        this.view.contentDOM.addEventListener("compositionend", this.onCompositionEnd);
      }

      update(update: ViewUpdate) {
        if (this.destroyed) return;
        if (!update.docChanged) return;

        // Always map tracked anchors through any document change so line shifts
        // from edits above never misalign a pending rename job.
        for (const job of this.jobs.values()) {
          job.anchorPos = update.changes.mapPos(job.anchorPos, 1);
        }

        if (!update.state.facet(EditorView.editable) || update.state.readOnly) return;

        // Only inspect direct user caption edits; ignore internal syncs,
        // programmatic inserts/resizes, undo, and redo.
        const isUserTextEdit = update.transactions.some(
          (tr) =>
            tr.docChanged &&
            !tr.annotation(figureRenameSyncAnnotation) &&
            !tr.isUserEvent("undo") &&
            !tr.isUserEvent("redo") &&
            (tr.isUserEvent("input") || tr.isUserEvent("delete")),
        );
        if (!isUserTextEdit) return;

        const candidates = collectFigureRenameCandidates(
          update.startState.doc,
          update.state.doc,
          update.changes,
          options.recognition,
        );
        for (const candidate of candidates) {
          this.scheduleLine(candidate);
        }
      }

      destroy() {
        this.destroyed = true;
        this.view.contentDOM.removeEventListener("compositionend", this.onCompositionEnd);
        for (const job of this.jobs.values()) {
          if (job.timer !== null) clearTimeout(job.timer);
        }
        this.jobs.clear();
      }

      private onCompositionEnd = () => {
        if (this.destroyed) return;
        for (const job of this.jobs.values()) {
          if (job.waitingForComposition) {
            job.waitingForComposition = false;
            this.armTimer(job);
          }
        }
      };

      private scheduleLine(candidate: FigureRenameCandidate) {
        let existing: TrackedRenameJob | undefined;
        for (const job of this.jobs.values()) {
          const trackedLine = this.view.state.doc.lineAt(
            Math.min(this.view.state.doc.length, Math.max(0, job.anchorPos)),
          );
          if (trackedLine.from === candidate.lineFrom) {
            existing = job;
            break;
          }
        }
        if (existing) {
          existing.anchorPos = candidate.lineFrom;
          existing.waitingForComposition = false;
          if (existing.rawPath !== candidate.rawPath) {
            existing.rawPath = candidate.rawPath;
            existing.initialCaption = candidate.initialCaption;
          }
          this.armTimer(existing);
          return;
        }
        const job: TrackedRenameJob = {
          id: this.nextJobId++,
          anchorPos: candidate.lineFrom,
          rawPath: candidate.rawPath,
          initialCaption: candidate.initialCaption,
          timer: null,
          waitingForComposition: false,
        };
        this.jobs.set(job.id, job);
        this.armTimer(job);
      }

      private armTimer(job: TrackedRenameJob) {
        if (job.timer !== null) clearTimeout(job.timer);
        job.timer = setTimeout(() => {
          job.timer = null;
          if (this.destroyed || !this.view.dom.isConnected) {
            this.jobs.delete(job.id);
            return;
          }
          if (this.view.composing) {
            job.waitingForComposition = true;
            return;
          }
          this.enqueue(job);
        }, debounceMs);
      }

      private enqueue(job: TrackedRenameJob) {
        this.queue = this.queue
          .then(() => this.executeJob(job))
          .catch(() => {})
          .finally(() => {
            if (job.timer === null && !job.waitingForComposition) {
              this.jobs.delete(job.id);
            }
          });
      }

      private async executeJob(job: TrackedRenameJob) {
        if (this.destroyed || !this.view.dom.isConnected) return;
        if (this.view.composing) {
          job.waitingForComposition = true;
          return;
        }
        const doc = this.view.state.doc;
        if (job.anchorPos < 0 || job.anchorPos > doc.length) return;

        const line = doc.lineAt(job.anchorPos);
        const parsed = parseStandaloneImageLine(line.text);
        if (!parsed || !parsed.rawPath || isRemoteImagePath(parsed.rawPath)) return;
        if (parsed.rawPath !== job.rawPath || parsed.caption === job.initialCaption) return;

        const pureTitle = extractPureFigureTitle(parsed.caption, options.recognition);
        if (!pureTitle) return;
        const desiredStem = sanitizeFigureFileStem(pureTitle);
        if (!desiredStem) return;

        let resolvedPath: string | null = null;
        try {
          resolvedPath = await invoke<string | null>("resolve_workspace_image", {
            rawPath: parsed.rawPath,
            docPath: options.docPath || null,
            workspaceFolders: options.workspaceFolders,
          });
        } catch {
          return;
        }
        if (!resolvedPath || this.destroyed || !this.view.dom.isConnected) return;

        const currentStem = stemFromFsPath(resolvedPath);
        if (currentStem === desiredStem) return;

        let renamedAbsPath: string;
        try {
          renamedAbsPath = await invoke<string>("rename_figure_image", {
            oldPath: resolvedPath,
            newStem: desiredStem,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error ?? "");
          options.notify?.(t("editor.figure.renameFailed", { error: message }));
          return;
        }

        const newMdPath = formatMarkdownImagePath(
          renamedAbsPath,
          options.docPath,
          options.workspaceFolders,
        );
        clearMissingImageCache(parsed.rawPath);
        clearMissingImageCache(newMdPath);
        clearMissingImageCache(renamedAbsPath);

        if (this.destroyed || !this.view.dom.isConnected) return;
        const latestDoc = this.view.state.doc;
        if (job.anchorPos < 0 || job.anchorPos > latestDoc.length) return;
        const latestLine = latestDoc.lineAt(job.anchorPos);
        const latestParsed = parseStandaloneImageLine(latestLine.text);
        if (!latestParsed || latestParsed.rawPath !== parsed.rawPath) return;

        // Update all standalone image lines in this document referencing the exact old rawPath.
        const changes: Array<{ from: number; to: number; insert: string }> = [];
        for (let ln = 1; ln <= latestDoc.lines; ln++) {
          const curLine = latestDoc.line(ln);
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
        if (!changes.length) return;

        this.view.dispatch({
          changes,
          annotations: [
            figureRenameSyncAnnotation.of(true),
            Transaction.addToHistory.of(false),
          ],
        });
      }
    },
  );

  return plugin;
}
