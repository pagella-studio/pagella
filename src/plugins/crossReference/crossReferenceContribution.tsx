import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { BookMarked, ArrowUpRight, X } from "lucide-react";
import { syntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { editorDocumentPath } from "../../documents/editorDocumentPath";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import { t, useI18n } from "../../i18n";
import type { ReferencePickerMode, ReferenceTarget, ReferenceTargetKind } from "../../utils/crossReferences";
import { figureGroupKey, recognition as createRecognition } from "../../utils/recognition";
import { collectWorkspaceMarkdownFiles } from "../../utils/workspaceSearch";
import { createCrossReferenceProvider } from "../crossReferenceProvider";
import type { CorePluginApi, ReferenceProvider } from "../pluginManager";
import type { EditorToolContext } from "../workspaceTabs";
import { BIBLIOGRAPHY_COMMAND_ID, CAPTION_REFERENCE_COMMAND_ID } from "./commandIds";
import { CrossReferencePicker } from "./CrossReferencePicker";
import { editorReferenceJump, setReferenceJumpHandler, triggerJumpFlash, type JumpHit } from "./editorReferenceJump";
import { createReferenceCompletionSource } from "./referenceCompletion";
import { createWorkspaceReferenceIndex, useWorkspaceReferenceTargets } from "./useWorkspaceReferenceTargets";

const TOOL_ID = "insert";

function ReferenceButton({ expanded, shortcut, toggle }: EditorToolContext) {
  const { t: tr } = useI18n();
  const label = expanded ? tr("editor.crossRef.closePicker") : tr("editor.crossRef.insert");
  const hint = expanded ? "Esc" : shortcut;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      aria-expanded={expanded}
      aria-controls={expanded ? "crossref-quick-picker" : undefined}
      title={hint ? `${label} (${hint})` : label}
      className={`pagella-toolbar-button w-7 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center transition-colors cursor-pointer ${
        expanded
          ? "bg-(--pagella-accent-fill) text-(--text-primary)"
          : "text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill)"
      }`}
    >
      <BookMarked className="w-3.5 h-3.5" />
    </button>
  );
}

const KIND_KEY_PREFIX: Record<ReferenceTargetKind, string> = {
  figure: "图",
  table: "表",
  equation: "式",
  section: "节",
  bibliography: "文献",
};

function targetLookupKey(target: Pick<ReferenceTarget, "kind" | "number">): string {
  return KIND_KEY_PREFIX[target.kind] + target.number.replace(/[—–]/g, "-");
}

function sameDocPath(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a.replaceAll("\\", "/").toLowerCase() === b.replaceAll("\\", "/").toLowerCase();
}

function jumpToLine(view: EditorView, lineNumber: number, col = 0) {
  const clamped = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
  const line = view.state.doc.line(clamped);
  const anchor = Math.min(line.to, line.from + Math.max(0, col));
  view.dispatch({
    selection: { anchor },
    effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    userEvent: "select.pointer",
  });
  triggerJumpFlash(view, clamped);
  view.focus();
}

function findHeadingLine(markdown: string, anchor: string): number | null {
  const target = anchor.trim().toLowerCase();
  if (!target) return null;
  const slugify = (s: string) =>
    s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s+/g, "-");
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (!match) continue;
    const raw = match[1].trim().toLowerCase();
    if (raw === target || slugify(raw) === target || slugify(raw) === slugify(target)) {
      return i + 1;
    }
  }
  return null;
}

function decodeLinkComponent(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
}

function resolveLocalLinkPath(currentPath: string, href: string): string | null {
  const fileUrl = /^file:\/\/([^/]*)(\/[^?#]*)/i.exec(href);
  const host = fileUrl?.[1];
  const localHref = fileUrl && host && host.toLowerCase() !== "localhost" ? `//${host}${fileUrl[2]}` : fileUrl?.[2];
  const decoded = decodeLinkComponent(localHref ?? href.split(/[?#]/, 1)[0]);
  if (!decoded || /[\x00-\x1f]/.test(decoded)) return null;
  const path = decoded.replaceAll("\\", "/").replace(/^\/([a-z]:\/)/i, "$1");
  if (/^[a-z]:\//i.test(path) || path.startsWith("/")) return path;
  if (!currentPath) return null;
  const baseDir = currentPath.replaceAll("\\", "/").replace(/\/[^/]*$/, "");
  const parts = `${baseDir}/${path}`.split("/");
  const resolved: string[] = [];
  const rootParts = baseDir.startsWith("//") ? 2 : /^[a-z]:/i.test(baseDir) ? 1 : 0;
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length <= rootParts) return null;
      resolved.pop();
    }
    else resolved.push(part);
  }
  const prefix = baseDir.startsWith("//") ? "//" : baseDir.startsWith("/") ? "/" : "";
  return prefix + resolved.join("/");
}

interface MarkdownLinkHit extends JumpHit {
  href: string;
  kind: "anchor" | "markdown" | "pdf" | "image" | "external";
  path?: string;
  anchor?: string;
}

function findMarkdownLinkAt(view: EditorView, lineText: string, lineFrom: number, pos: number, docPath: string): MarkdownLinkHit | null {
  const hitNode = syntaxTree(view.state).resolveInner(pos, -1);
  for (let node: typeof hitNode | null = hitNode; node; node = node.parent) {
    if (["InlineCode", "CodeBlock", "FencedCode"].includes(node.name)) return null;
  }
  const col = pos - lineFrom;
  for (const match of lineText.matchAll(/(?<![!\\])\[([^\]]+)\]\((?:<([^<>]+)>|((?:[^()\s]|\([^()\s]*\))+))(?:\s+"[^"]*")?\)|<(https?:\/\/[^<>\s]+|mailto:[^<>\s]+)>/gi)) {
    const index = match.index ?? 0;
    if (col < index || col > index + match[0].length) continue;
    const href = match[2] ?? match[3] ?? match[4];
    const hit = { from: lineFrom + index, to: lineFrom + index + match[0].length, href };
    if (/^(?:https?:\/\/|mailto:)/i.test(href)) return { ...hit, kind: "external" };
    const hash = href.indexOf("#");
    const anchor = decodeLinkComponent(hash < 0 ? "" : href.slice(hash + 1));
    if (anchor === null) return null;
    if (href.startsWith("#")) return anchor ? { ...hit, kind: "anchor", anchor } : null;
    if (/^(?!file:\/\/)[a-z][a-z\d+.-]+:/i.test(href) || href.startsWith("//")) return null;
    const path = resolveLocalLinkPath(docPath, href);
    if (!path) return null;
    if (/\.(?:md|markdown)$/i.test(path)) return { ...hit, kind: "markdown", path, anchor };
    if (/\.pdf$/i.test(path)) return { ...hit, kind: "pdf", path };
    if (/\.(?:png|jpe?g|gif|webp|bmp)$/i.test(path)) return { ...hit, kind: "image", path };
  }
  return null;
}

interface ReferenceUsage {
  path: string;
  label: string;
  line: number;
  col: number;
  snippet: string;
  isCurrent: boolean;
}

function ReferenceTool({ context, provider, index, notify, readFile }: {
  context: EditorToolContext;
  provider: ReferenceProvider;
  index: ReturnType<typeof createWorkspaceReferenceIndex>;
  notify: (message: string) => void;
  readFile: (path: string) => Promise<string>;
}) {
  const { t: tr, locale } = useI18n();
  const isPresent = useIsPresent();
  const { tabs, open: openDocument } = useWorkspaceDocuments();
  const { document: doc, editorViews, settings, viewRef } = context;
  const { recognition } = settings;
  const source = useDeferredValue(doc.content);
  const localTargets = useMemo(
    () => provider.extractTargets(source, recognition, doc.path || doc.name),
    [doc.name, doc.path, locale, provider, recognition, source],
  );
  const workspace = useWorkspaceReferenceTargets(
    context.workspaceTrees, tabs, doc.path, provider, index, recognition,
  );
  const documentViews = useMemo(
    () => editorViews.filter((view) => view.state.facet(editorDocumentPath) === doc.path),
    [doc.path, editorViews],
  );

  const [usagesMenu, setUsagesMenu] = useState<{
    x: number;
    y: number;
    title: string;
    sourceView: EditorView;
    usages: ReferenceUsage[];
  } | null>(null);
  const usagesMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!usagesMenu) return;
    const owner = context.ownerDocument;
    const onDown = (event: MouseEvent) => {
      if (usagesMenuRef.current && !usagesMenuRef.current.contains(event.target as Node)) {
        setUsagesMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setUsagesMenu(null);
    };
    owner.addEventListener("mousedown", onDown);
    owner.addEventListener("keydown", onKey);
    return () => {
      owner.removeEventListener("mousedown", onDown);
      owner.removeEventListener("keydown", onKey);
    };
  }, [context.ownerDocument, usagesMenu]);

  useEffect(() => () => {
    for (const view of documentViews) {
      view.dispatch({ effects: setReferenceJumpHandler.of(undefined) });
    }
  }, [documentViews]);

  const jumpDepsRef = useRef({
    context,
    doc,
    localTargets,
    notify,
    openDocument,
    readFile,
    recognition,
    tabs,
    workspaceTargets: workspace.targets,
  });
  jumpDepsRef.current = {
    context,
    doc,
    localTargets,
    notify,
    openDocument,
    readFile,
    recognition,
    tabs,
    workspaceTargets: workspace.targets,
  };

  useEffect(() => {
    const collectUsages = async (target: ReferenceTarget, sourceView: EditorView): Promise<ReferenceUsage[]> => {
      const { context: curContext, doc: curDoc, readFile: curReadFile, recognition: curRecognition, tabs: curTabs } = jumpDepsRef.current;
      const targetKey = targetLookupKey(target);
      const targetGroup = figureGroupKey(targetKey);
      const matchesKey = (tokenKey: string | null) => {
        if (!tokenKey) return false;
        const norm = tokenKey.replace(/[—–]/g, "-");
        return norm === targetKey || figureGroupKey(norm) === targetKey || (Boolean(targetGroup) && targetGroup === norm);
      };
      const scanText = (text: string, path: string, label: string, isCurrent: boolean): ReferenceUsage[] => {
        const syntax = createRecognition(curRecognition, text);
        const lines = text.split(/\r?\n/);
        const found: ReferenceUsage[] = [];
        for (let i = 0; i < lines.length; i++) {
          const lineNo = i + 1;
          if (isCurrent && lineNo === target.line) continue;
          const raw = lines[i];
          const seen = new Set<number>();
          for (const token of syntax.referenceTokens(raw)) {
            if (!matchesKey(token.key) || seen.has(token.from)) continue;
            seen.add(token.from);
            found.push({
              path,
              label,
              line: lineNo,
              col: token.from,
              snippet: raw.trim().slice(0, 96),
              isCurrent,
            });
          }
        }
        return found;
      };

      const usages: ReferenceUsage[] = [];
      const currentKey = curDoc.path.replaceAll("\\", "/").toLowerCase();
      usages.push(...scanText(sourceView.state.doc.toString(), curDoc.path, curDoc.name || t("editor.crossRef.currentDoc"), true));
      const scanned = new Set<string>([currentKey]);

      for (const tab of curTabs) {
        if (tab.loading || tab.isVirtual) continue;
        const k = tab.path.replaceAll("\\", "/").toLowerCase();
        if (scanned.has(k)) continue;
        scanned.add(k);
        usages.push(...scanText(tab.content, tab.path, tab.name, false));
      }

      const files = collectWorkspaceMarkdownFiles(curContext.workspaceTrees);
      await Promise.all(
        files.map(async (file) => {
          const k = file.path.replaceAll("\\", "/").toLowerCase();
          if (scanned.has(k)) return;
          scanned.add(k);
          try {
            const text = await curReadFile(file.path);
            const label = file.relativeDir ? `${file.relativeDir}/${file.name}` : file.name;
            usages.push(...scanText(text, file.path, label, false));
          } catch {
            // Skip unreadable files.
          }
        }),
      );
      return usages;
    };

    const resolveTargetForKey = (key: string): { path: string; line: number; label: string; title: string } | null => {
      const { doc: curDoc, localTargets: curLocalTargets, workspaceTargets: curWorkspaceTargets } = jumpDepsRef.current;
      const norm = key.replace(/[—–]/g, "-");
      const group = figureGroupKey(norm);
      const all: Array<{ target: ReferenceTarget; path: string; label: string }> = [
        ...curLocalTargets.map((target) => ({ target, path: curDoc.path, label: curDoc.name })),
        ...curWorkspaceTargets.map((target) => ({ target, path: target.sourcePath, label: target.groupLabel })),
      ];
      const exact = all.find(({ target }) => targetLookupKey(target) === norm);
      if (exact) return { path: exact.path, line: exact.target.line, label: exact.label, title: `${exact.target.kindLabel} ${exact.target.number}${exact.target.title ? ` · ${exact.target.title}` : ""}` };
      if (group) {
        const grouped = all.find(({ target }) => targetLookupKey(target) === group);
        if (grouped) return { path: grouped.path, line: grouped.target.line, label: grouped.label, title: `${grouped.target.kindLabel} ${grouped.target.number}${grouped.target.title ? ` · ${grouped.target.title}` : ""}` };
      }
      return null;
    };

    const openUsage = (usage: ReferenceUsage, sourceView: EditorView) => {
      const { context: curContext, doc: curDoc } = jumpDepsRef.current;
      setUsagesMenu(null);
      if (usage.isCurrent || sameDocPath(usage.path, curDoc.path)) {
        jumpToLine(sourceView, usage.line, usage.col);
        return;
      }
      curContext.openLocation(usage.path, (nextView) => {
        const lineNo = Math.max(1, Math.min(nextView.state.doc.lines, usage.line));
        const line = nextView.state.doc.line(lineNo);
        triggerJumpFlash(nextView, lineNo);
        return { anchor: Math.min(line.to, line.from + usage.col) };
      });
    };

    let cachedSyntax: { doc: EditorView["state"]["doc"]; recognition: typeof recognition; syntax: ReturnType<typeof createRecognition> } | null = null;
    const getSyntax = (view: EditorView) => {
      const curRecognition = jumpDepsRef.current.recognition;
      const currentDoc = view.state.doc;
      if (cachedSyntax && cachedSyntax.doc === currentDoc && cachedSyntax.recognition === curRecognition) {
        return cachedSyntax.syntax;
      }
      const syntax = createRecognition(curRecognition, currentDoc.toString());
      cachedSyntax = { doc: currentDoc, recognition: curRecognition, syntax };
      return syntax;
    };

    const handler = {
      findAt(view: EditorView, pos: number): JumpHit | null {
        const { doc: curDoc, localTargets: curLocalTargets } = jumpDepsRef.current;
        const line = view.state.doc.lineAt(pos);
        const col = pos - line.from;
        // 1. Cross-reference token
        const syntax = getSyntax(view);
        for (const token of syntax.referenceTokens(line.text)) {
          if (token.key && col >= token.from && col <= token.to) {
            const target = resolveTargetForKey(token.key);
            if (target) {
              const inCurrent = sameDocPath(target.path, curDoc.path);
              return {
                from: line.from + token.from,
                to: line.from + token.to,
                title: target.title,
                subtitle: t("editor.crossRef.ctrlClickSub", {
                  source: inCurrent ? t("editor.crossRef.currentDoc") : target.label,
                  line: target.line,
                }),
              };
            }
          }
        }
        // 2. Markdown link
        const mdLink = findMarkdownLinkAt(view, line.text, line.from, pos, curDoc.path);
        if (mdLink) {
          return {
            ...mdLink,
            title: mdLink.kind === "anchor"
              ? t("editor.crossRef.headingAnchor", { href: mdLink.href })
              : mdLink.path ?? mdLink.href,
            subtitle: t("editor.crossRef.ctrlClickJump"),
          };
        }
        // 3. Target definition line (backward jump)
        const def = curLocalTargets.find((target) => !target.implicit && target.line === line.number);
        if (def && line.text.trim().length > 0) {
          const leading = line.text.length - line.text.trimStart().length;
          const endCol = line.text.trimEnd().length;
          if (col >= leading && col <= endCol) {
            return {
              from: line.from + leading,
              to: line.from + endCol,
              title: `${def.kindLabel} ${def.number}${def.title ? ` · ${def.title}` : ""}`,
              subtitle: t("editor.crossRef.ctrlClickUsages"),
            };
          }
        }
        return null;
      },
      jumpAt(view: EditorView, pos: number, clientX: number, clientY: number): boolean {
        const { context: curContext, doc: curDoc, localTargets: curLocalTargets, notify: curNotify, openDocument: curOpen } = jumpDepsRef.current;
        const line = view.state.doc.lineAt(pos);
        const col = pos - line.from;

        // 1. Forward jump from cross-reference token
        const syntax = getSyntax(view);
        for (const token of syntax.referenceTokens(line.text)) {
          if (token.key && col >= token.from && col <= token.to) {
            const target = resolveTargetForKey(token.key);
            if (!target) {
              curNotify(t("editor.crossRef.targetNotFound", { raw: token.raw }));
              return true;
            }
            if (sameDocPath(target.path, curDoc.path)) {
              jumpToLine(view, target.line);
            } else {
              curContext.openLocation(target.path, (nextView) => {
                const lineNo = Math.max(1, Math.min(nextView.state.doc.lines, target.line));
                const targetLine = nextView.state.doc.line(lineNo);
                triggerJumpFlash(nextView, lineNo);
                return { anchor: targetLine.from };
              });
            }
            return true;
          }
        }

        // 2. Markdown links use the same hover and modifier-click interaction.
        const mdLink = findMarkdownLinkAt(view, line.text, line.from, pos, curDoc.path);
        if (mdLink) {
          const { anchor = "", path, kind } = mdLink;
          const onOpenError = () => curNotify(t("editor.crossRef.linkOpenFailed", { href: mdLink.href }));
          if (kind === "external") {
            void openUrl(mdLink.href).catch(onOpenError);
            return true;
          }
          if (kind === "pdf" && path) {
            void curOpen(path).catch(onOpenError);
            return true;
          }
          if (kind === "image" && path) {
            void invoke("open_path_in_system", { path, revealInFolder: false }).catch(onOpenError);
            return true;
          }
          if (kind === "anchor") {
            const headingLine = findHeadingLine(view.state.doc.toString(), anchor);
            if (headingLine) jumpToLine(view, headingLine);
            else curNotify(t("editor.crossRef.anchorNotFound", { anchor }));
            return true;
          }
          const targetPath = path;
          if (targetPath) {
            if (sameDocPath(targetPath, curDoc.path)) {
              const headingLine = anchor ? findHeadingLine(view.state.doc.toString(), anchor) : 1;
              if (headingLine) jumpToLine(view, headingLine);
              else curNotify(t("editor.crossRef.anchorNotFound", { anchor }));
            } else {
              curContext.openLocation(targetPath, (nextView) => {
                const targetLineNo = anchor ? findHeadingLine(nextView.state.doc.toString(), anchor) : 1;
                const lineNo = Math.max(1, Math.min(nextView.state.doc.lines, targetLineNo ?? 1));
                const targetLine = nextView.state.doc.line(lineNo);
                triggerJumpFlash(nextView, lineNo);
                return { anchor: targetLine.from };
              });
            }
            return true;
          }
        }

        // 3. Backward jump from target definition line
        const def = curLocalTargets.find((target) => !target.implicit && target.line === line.number);
        if (def && line.text.trim().length > 0) {
          const leading = line.text.length - line.text.trimStart().length;
          const endCol = line.text.trimEnd().length;
          if (col < leading || col > endCol) return false;
          void collectUsages(def, view).then((usages) => {
            if (!usages.length) {
              jumpDepsRef.current.notify(t("editor.crossRef.noUsages", { kind: def.kindLabel, number: def.number }));
              return;
            }
            if (usages.length === 1) {
              openUsage(usages[0], view);
              return;
            }
            setUsagesMenu({
              x: clientX,
              y: clientY,
              title: t("editor.crossRef.usagesTitle", { kind: def.kindLabel, number: def.number, count: usages.length }),
              sourceView: view,
              usages,
            });
          });
          return true;
        }

        return false;
      },
    };

    for (const view of documentViews) {
      view.dispatch({ effects: setReferenceJumpHandler.of(handler) });
    }
  }, [documentViews]);

  const win = context.ownerDocument.defaultView ?? window;
  const usagesPopover = createPortal(
    <AnimatePresence>
      {usagesMenu && (
        <motion.div
          key="crossref-usages-popover"
          ref={usagesMenuRef}
          role="dialog"
          aria-label={usagesMenu.title}
          initial={{ opacity: 0, y: -4, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.98, pointerEvents: "none" }}
          transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
          style={{
            left: `${Math.max(8, Math.min(usagesMenu.x, win.innerWidth - 340))}px`,
            top: `${Math.max(8, Math.min(usagesMenu.y + 8, win.innerHeight - 280))}px`,
            transformOrigin: "top left",
          }}
          className="fixed z-[9996] w-[332px] max-h-[268px] flex flex-col rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-xl text-[12px] text-(--text-primary) overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-(--border-subtle) text-[11.5px] font-medium text-(--text-secondary)">
            <span className="truncate">{usagesMenu.title}</span>
            <button
              type="button"
              onClick={() => setUsagesMenu(null)}
              aria-label={tr("common.close")}
              className="w-5 h-5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill) cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-(--pagella-list-gap) overflow-y-auto p-1">
            {usagesMenu.usages.map((usage, i) => (
              <button
                key={`${usage.path}:${usage.line}:${usage.col}:${i}`}
                type="button"
                onClick={() => {
                  const targetView = usagesMenu.sourceView;
                  setUsagesMenu(null);
                  if (usage.isCurrent || sameDocPath(usage.path, doc.path)) {
                    jumpToLine(targetView, usage.line, usage.col);
                    return;
                  }
                  context.openLocation(usage.path, (nextView) => {
                    const lineNo = Math.max(1, Math.min(nextView.state.doc.lines, usage.line));
                    const line = nextView.state.doc.line(lineNo);
                    triggerJumpFlash(nextView, lineNo);
                    return { anchor: Math.min(line.to, line.from + usage.col) };
                  });
                }}
                className="w-full px-2.5 py-1.5 rounded-(--pagella-radius-sm) text-left hover:bg-(--pagella-accent-fill) flex flex-col gap-0.5 cursor-pointer transition-colors"
              >
                <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-(--text-primary)">
                  <span className="truncate">{usage.label}:{usage.line}</span>
                  <ArrowUpRight className="w-3 h-3 text-(--text-secondary) shrink-0" />
                </span>
                <span className="truncate text-[11px] text-(--text-secondary)">{usage.snippet}</span>
              </button>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    context.ownerDocument.body,
  );

  const mode: ReferencePickerMode = context.variant === "bibliography" ? "bibliography" : "caption";
  const placeholder = provider.buildPlaceholder(recognition, mode);
  const shortcutLabel = context.shortcutsFor(mode === "bibliography" ? BIBLIOGRAPHY_COMMAND_ID : CAPTION_REFERENCE_COMMAND_ID).join(" / ");

  function close() {
    context.close();
    viewRef.current?.focus();
  }

  function insert(reference: string, cursorOffset = reference.length) {
    const view = viewRef.current;
    if (!view || view.state.facet(editorDocumentPath) !== doc.path) return;
    const selection = view.state.selection.main;
    const line = view.state.doc.lineAt(selection.from);
    const beforeCaret = line.text.slice(0, selection.from - line.from);
    const partial = provider.matchCompletionInput(beforeCaret, recognition, mode);
    const from = partial ? line.from + partial.startOffset : selection.from;
    const afterCaret = line.text.slice(selection.to - line.from);
    const suffix = selection.to <= line.to && partial?.suffix && afterCaret.startsWith(partial.suffix)
      ? partial.suffix.length : 0;
    view.dispatch({
      changes: { from, to: selection.to + suffix, insert: reference },
      selection: { anchor: from + cursorOffset },
      scrollIntoView: true,
      userEvent: "input.complete",
    });
    close();
  }

  return (
    <>
      {usagesPopover}
      <AnimatePresence propagate>
        {isPresent && context.expanded && (
          <CrossReferencePicker
            key="crossref-picker"
            ownerDocument={context.ownerDocument}
            targets={localTargets}
            currentDocPath={doc.path}
            workspaceTargets={workspace.targets}
            indexing={workspace.indexing}
            mode={mode}
            placeholderTemplate={placeholder}
            shortcutLabel={shortcutLabel}
            onModeChange={context.setVariant}
            onInsert={insert}
            onClose={close}
          />
        )}
      </AnimatePresence>
    </>
  );
}

export function activateCrossReference(api: CorePluginApi) {
  const provider = createCrossReferenceProvider();
  const index = createWorkspaceReferenceIndex(provider, api.workspace.readFile);
  api.onUnload(index.dispose);
  api.registerReferenceProvider(provider);
  api.registerEditorCompletionSource(createReferenceCompletionSource(provider, api));
  api.registerEditorExtension(editorReferenceJump);
  api.registerEditorTool({
    id: TOOL_ID,
    placement: "insert",
    keepMounted: true,
    renderButton: (context) => <ReferenceButton {...context} />,
    renderOverlay: (context) => (
      <ReferenceTool
        context={context}
        provider={provider}
        index={index}
        notify={api.notify}
        readFile={api.workspace.readFile}
      />
    ),
  });

  function open(mode: ReferencePickerMode) {
    if (api.getActiveDoc()) api.requestEditorTool(TOOL_ID, true, mode);
    else api.notify(t("editor.crossRef.openDocFirst"));
  }

  api.registerCommand({
    id: TOOL_ID,
    get label() { return t("editor.crossRef.insert"); },
    get category() { return t("editor.category"); },
    shortcut: "Ctrl+R",
    showInEditorMenu: true,
    run: () => open("caption"),
  });
  api.registerCommand({
    id: "insert-bibliography",
    get label() { return t("editor.crossRef.insertBib"); },
    get category() { return t("editor.category"); },
    shortcut: "Ctrl+Shift+R",
    fallbackShortcut: { when: "Alt+R", shortcut: "Alt+Shift+R" },
    showInEditorMenu: true,
    run: () => open("bibliography"),
  });
}
