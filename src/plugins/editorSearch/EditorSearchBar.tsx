import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { closeSearchPanel, SearchQuery } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { AnimatePresence, motion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Search,
  X,
} from "lucide-react";
import { SelectMenu } from "../../components/SelectMenu";
import { useI18n } from "../../i18n";
import type { EditorTab, WorkspaceNode } from "../../types";
import {
  collectWorkspaceMarkdownFiles,
  searchWorkspaceDocuments,
  type WorkspaceSearchResult,
} from "../../utils/workspaceSearch";

import { matchesShortcutEvent } from "../shortcuts";
import { setFindHighlightQuery } from "./searchHighlights";

type SearchScope = "document" | "workspace";

interface EditorSearchBarProps {
  viewRef: React.MutableRefObject<EditorView | null>;
  viewKey: string;
  ownerDocument: Document;
  shortcut?: string;
  readFile: (path: string) => Promise<string>;
  sourceMarkdown: string;
  tabs: EditorTab[];
  workspaceTrees: WorkspaceNode[];
  onOpenWorkspaceResult: (result: WorkspaceSearchResult) => void;
  onClose: () => void;
}

interface SearchMatch {
  from: number;
  to: number;
}

function buildSearchQuery(text: string, caseSensitive: boolean): SearchQuery {
  return new SearchQuery({ search: text, caseSensitive, literal: true });
}

function collectSearchMatches(
  view: EditorView,
  text: string,
  caseSensitive: boolean
): SearchMatch[] {
  if (!text) return [];
  const query = buildSearchQuery(text, caseSensitive);
  const matches: SearchMatch[] = [];
  const cursor = query.getCursor(view.state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    matches.push({ from: next.value.from, to: next.value.to });
  }
  return matches;
}

function revealMatch(view: EditorView, match: SearchMatch) {
  view.dispatch({
    selection: { anchor: match.from, head: match.to },
    effects: EditorView.scrollIntoView(match.from, { y: "center" }),
    userEvent: "select.search",
  });
}

function normalizePath(path: string): string {
  return path.replace(/\//g, "\\").toLowerCase();
}

function renderSnippet(result: WorkspaceSearchResult) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  result.ranges.forEach(([from, to], index) => {
    if (from > cursor) parts.push(result.preview.slice(cursor, from));
    parts.push(
      <mark
        key={index}
        className="rounded-[2px] bg-blue-500/15 px-0 text-inherit dark:bg-[#e8c870]/20"
      >
        {result.preview.slice(from, to)}
      </mark>
    );
    cursor = to;
  });
  if (cursor < result.preview.length) parts.push(result.preview.slice(cursor));
  return parts;
}

/**
 * Minimal upper-right find widget with two scopes: the active document
 * (highlighted in CodeMirror) and all Markdown files in the workspace.
 */
export const EditorSearchBar: React.FC<EditorSearchBarProps> = ({
  viewRef,
  viewKey,
  ownerDocument,
  shortcut,
  readFile,
  sourceMarkdown,
  tabs,
  workspaceTrees,
  onOpenWorkspaceResult,
  onClose,
}) => {
  const { t } = useI18n();
  const bootRef = useRef<{ query: string; anchor: number } | null>(null);
  if (!bootRef.current) {
    const view = viewRef.current;
    let initialQuery = "";
    let initialAnchor = 0;
    if (view) {
      const selection = view.state.selection.main;
      initialAnchor = selection.from;
      if (!selection.empty && selection.to - selection.from <= 120) {
        const selected = view.state.sliceDoc(selection.from, selection.to);
        if (!/[\r\n]/.test(selected)) initialQuery = selected;
      }
    }
    bootRef.current = { query: initialQuery, anchor: initialAnchor };
  }

  const [scope, setScope] = useState<SearchScope>("document");
  const [query, setQuery] = useState(bootRef.current.query);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [status, setStatus] = useState<{ index: number; total: number }>({
    index: -1,
    total: 0,
  });
  const [workspaceSelectedIndex, setWorkspaceSelectedIndex] = useState(0);
  const [diskContents, setDiskContents] = useState<Record<string, string>>({});
  const [workspaceIndexing, setWorkspaceIndexing] = useState(false);
  const [workspaceProgress, setWorkspaceProgress] = useState({ done: 0, total: 0 });
  const [workspaceLoadError, setWorkspaceLoadError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const workspaceListRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef(bootRef.current.anchor);
  const lastSearchKeyRef = useRef<string | null>(null);
  const workspaceCacheRef = useRef<Record<string, string>>({});

  // Focus and select any prefilled text as soon as the widget appears.
  useEffect(() => {
    const ownerWindow = ownerDocument.defaultView;
    const rafId = ownerWindow?.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => { if (rafId !== undefined) ownerWindow?.cancelAnimationFrame(rafId); };
  }, [ownerDocument]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    closeSearchPanel(view);
    lastSearchKeyRef.current = null;
    anchorRef.current = view.state.selection.main.from;
    return () => {
      view.dispatch({ effects: setFindHighlightQuery.of(null) });
    };
  }, [viewKey, viewRef]);

  // Current-document search: highlight all hits and move to the first/next
  // match from the caret that existed when the widget opened.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (scope !== "document") {
      if (lastSearchKeyRef.current !== null) {
        view.dispatch({
          effects: setFindHighlightQuery.of(null),
        });
        lastSearchKeyRef.current = null;
      }
      setStatus((prev) =>
        prev.index === -1 && prev.total === 0 ? prev : { index: -1, total: 0 }
      );
      return;
    }

    const searchKey = `${viewKey}\u0000${caseSensitive ? "1" : "0"}\u0000${query}`;
    const searchChanged = lastSearchKeyRef.current !== searchKey;
    lastSearchKeyRef.current = searchKey;
    view.dispatch({
      effects: setFindHighlightQuery.of(buildSearchQuery(query, caseSensitive)),
    });

    const matches = collectSearchMatches(view, query, caseSensitive);
    if (matches.length === 0) {
      setStatus((prev) =>
        prev.index === -1 && prev.total === 0 ? prev : { index: -1, total: 0 }
      );
      return;
    }

    const selection = view.state.selection.main;
    let index = matches.findIndex(
      (match) => match.from === selection.from && match.to === selection.to
    );
    if (index < 0 && searchChanged) {
      index = matches.findIndex((match) => match.from >= anchorRef.current);
      if (index < 0) index = 0;
      revealMatch(view, matches[index]);
    } else if (index < 0) {
      // Document edits or a click in the editor must never pull the caret back
      // to a match. Only refresh the counter without moving the selection.
      index = matches.findIndex((match) => match.from >= selection.from);
      if (index < 0) index = matches.length - 1;
    }
    setStatus((prev) =>
      prev.index === index && prev.total === matches.length
        ? prev
        : { index, total: matches.length }
    );
  }, [scope, query, caseSensitive, sourceMarkdown, viewKey, viewRef]);

  const workspaceFiles = useMemo(
    () => collectWorkspaceMarkdownFiles(workspaceTrees),
    [workspaceTrees]
  );
  const openPathsKey = useMemo(
    () =>
      Array.from(
        new Set(
          tabs
            .filter((tab) => tab.path && !tab.isVirtual)
            .map((tab) => normalizePath(tab.path))
        )
      )
        .sort()
        .join("\n"),
    [tabs]
  );
  const openTabsByPath = useMemo(() => {
    const map = new Map<string, EditorTab>();
    for (const tab of tabs) {
      if (tab.path && !tab.isVirtual) map.set(normalizePath(tab.path), tab);
    }
    return map;
  }, [tabs]);

  // Lazily load closed workspace files. Open tabs (including unsaved edits)
  // are read straight from the editor state instead of disk.
  useEffect(() => {
    if (scope !== "workspace") {
      setWorkspaceIndexing(false);
      setWorkspaceLoadError("");
      return;
    }
    if (workspaceFiles.length === 0) {
      setDiskContents({});
      setWorkspaceIndexing(false);
      setWorkspaceLoadError("");
      setWorkspaceProgress({ done: 0, total: 0 });
      return;
    }
    const cache = workspaceCacheRef.current;
    const openSet = new Set(openPathsKey.split("\n").filter(Boolean));
    const pending = workspaceFiles.filter(
      (file) => !openSet.has(normalizePath(file.path)) && cache[file.path] === undefined
    );
    setDiskContents({ ...cache });
    if (pending.length === 0) {
      setWorkspaceIndexing(false);
      setWorkspaceLoadError("");
      setWorkspaceProgress({ done: 0, total: 0 });
      return;
    }

    let cancelled = false;
    let nextIndex = 0;
    let completed = 0;
    let failed = 0;
    let nextCache = { ...cache };
    setWorkspaceIndexing(true);
    setWorkspaceLoadError("");
    setWorkspaceProgress({ done: 0, total: pending.length });

    const worker = async () => {
      while (!cancelled) {
        const current = nextIndex++;
        if (current >= pending.length) break;
        const file = pending[current];
        try {
          const text = await readFile(file.path);
          if (cancelled) return;
          nextCache = { ...nextCache, [file.path]: text };
          workspaceCacheRef.current[file.path] = text;
        } catch {
          failed++;
        }
        completed++;
        if (!cancelled) {
          setDiskContents({ ...nextCache });
          setWorkspaceProgress({ done: completed, total: pending.length });
          if (failed > 0) setWorkspaceLoadError(t("editor.search.failedFiles", { count: failed }));
        }
      }
    };

    void Promise.all(
      Array.from({ length: Math.min(6, pending.length) }, () => worker())
    ).then(() => {
      if (cancelled) return;
      workspaceCacheRef.current = nextCache;
      setDiskContents(nextCache);
      setWorkspaceIndexing(false);
      setWorkspaceLoadError(failed > 0 ? t("editor.search.failedFiles", { count: failed }) : "");
    });
    return () => {
      cancelled = true;
    };
  }, [scope, workspaceFiles, openPathsKey, readFile]);

  const searchableDocs = useMemo(() => {
    if (scope !== "workspace") return [];
    const docs: Array<{ file: (typeof workspaceFiles)[number]; content: string }> = [];
    for (const file of workspaceFiles) {
      const openTab = openTabsByPath.get(normalizePath(file.path));
      const content = openTab ? openTab.content : diskContents[file.path];
      if (content !== undefined) docs.push({ file, content });
    }
    return docs;
  }, [scope, workspaceFiles, openTabsByPath, diskContents]);

  const workspaceSearch = useMemo(
    () =>
      scope === "workspace" && query
        ? searchWorkspaceDocuments(searchableDocs, query, caseSensitive, 200)
        : { results: [] as WorkspaceSearchResult[], truncated: false },
    [scope, query, caseSensitive, searchableDocs]
  );
  const workspaceResults = workspaceSearch.results;

  useEffect(() => {
    setWorkspaceSelectedIndex(0);
  }, [scope, query, caseSensitive]);

  useEffect(() => {
    if (workspaceSelectedIndex >= workspaceResults.length) {
      setWorkspaceSelectedIndex(Math.max(0, workspaceResults.length - 1));
    }
  }, [workspaceResults.length, workspaceSelectedIndex]);

  useEffect(() => {
    if (scope !== "workspace") return;
    const row = workspaceListRef.current?.querySelector<HTMLElement>(
      `[data-workspace-index="${workspaceSelectedIndex}"]`
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [scope, workspaceSelectedIndex, workspaceResults.length]);

  const stepDocumentMatch = useCallback(
    (step: number) => {
      const view = viewRef.current;
      if (!view || !query) return;
      const matches = collectSearchMatches(view, query, caseSensitive);
      if (matches.length === 0) {
        setStatus({ index: -1, total: 0 });
        return;
      }
      const selection = view.state.selection.main;
      let index = matches.findIndex(
        (match) => match.from === selection.from && match.to === selection.to
      );
      if (index < 0) index = step > 0 ? -1 : 0;
      index = (index + step + matches.length) % matches.length;
      revealMatch(view, matches[index]);
      setStatus({ index, total: matches.length });
    },
    [query, caseSensitive, viewRef]
  );

  const stepWorkspaceResult = useCallback(
    (step: number) => {
      const total = workspaceResults.length;
      if (total === 0) return;
      setWorkspaceSelectedIndex((index) => (index + step + total) % total);
    },
    [workspaceResults.length]
  );

  const openWorkspaceResult = useCallback(
    (result: WorkspaceSearchResult) => {
      onOpenWorkspaceResult(result);
    },
    [onOpenWorkspaceResult]
  );

  const openSelectedWorkspaceResult = useCallback(() => {
    const chosen = workspaceResults[workspaceSelectedIndex];
    if (chosen) openWorkspaceResult(chosen);
  }, [workspaceResults, workspaceSelectedIndex, openWorkspaceResult]);

  const stepActive = useCallback(
    (step: number) => {
      if (scope === "workspace") stepWorkspaceResult(step);
      else stepDocumentMatch(step);
    },
    [scope, stepWorkspaceResult, stepDocumentMatch]
  );

  const closeSearch = useCallback(() => {
    const view = viewRef.current;
    if (view) {
      view.dispatch({
        effects: setFindHighlightQuery.of(null),
      });
      view.focus();
    }
    onClose();
  }, [onClose, viewRef]);

  // Global keys work whether focus is in the input, on a widget button, or
  // back in the editor after jumping through matches.
  useEffect(() => {
    const ownerWindow = ownerDocument.defaultView;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const target = event.target as HTMLElement | null;
      const inSearch = Boolean(target?.closest("[data-editor-search]"));
      const inEditor = Boolean(target && viewRef.current?.dom.contains(target));
      const onBody = target === ownerDocument.body || target === ownerDocument.documentElement;
      const mod = event.ctrlKey || event.metaKey;
      const relevant = inSearch || inEditor || onBody;

      if (relevant && matchesShortcutEvent(event, shortcut)) {
        event.preventDefault();
        event.stopPropagation();
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }

      if (relevant && event.key === "Escape" && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
        return;
      }

      if (relevant && event.key === "F3" && !mod && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        stepActive(event.shiftKey ? -1 : 1);
      }
    };

    ownerWindow?.addEventListener("keydown", onKeyDown, true);
    return () => ownerWindow?.removeEventListener("keydown", onKeyDown, true);
  }, [closeSearch, ownerDocument, shortcut, stepActive, viewRef]);

  const documentHasMatches = status.total > 0 && status.index >= 0;
  const workspaceHasResults = workspaceResults.length > 0;
  const hasMatches =
    scope === "document" ? Boolean(query) && documentHasMatches : workspaceHasResults;

  let counterLabel: string;
  if (scope === "document") {
    if (!query) counterLabel = "0/0";
    else if (documentHasMatches) counterLabel = `${status.index + 1}/${status.total}`;
    else counterLabel = t("editor.search.noResults");
  } else if (!query) {
    counterLabel = "0/0";
  } else if (workspaceIndexing && workspaceResults.length === 0) {
    counterLabel = "…";
  } else if (workspaceHasResults) {
    counterLabel = `${workspaceSelectedIndex + 1}/${workspaceResults.length}${
      workspaceSearch.truncated ? "+" : ""
    }`;
  } else {
    counterLabel = t("editor.search.noResults");
  }

  const showWorkspacePanel =
    scope === "workspace" &&
    (query.length > 0 ||
      workspaceTrees.length === 0 ||
      (!workspaceIndexing && workspaceFiles.length === 0));
  const showWorkspaceFooter = workspaceResults.length > 0 && !workspaceIndexing;
  const navTitlePrev = t("editor.search.prevTitle");
  const navTitleNext = t("editor.search.nextTitle");

  return (
    <motion.div
      id="editor-search-panel"
      data-editor-search="true"
      role="search"
      aria-label={scope === "document" ? t("editor.search.ariaDocument") : t("editor.search.ariaWorkspace")}
      initial={{ opacity: 0, y: -8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98, pointerEvents: "none" }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      style={{ transformOrigin: "top right" }}
      className="absolute right-3 top-3 z-30 w-[min(26rem,calc(100%-1.5rem))] overflow-hidden rounded-lg border border-zinc-200/90 bg-white text-zinc-700 shadow-[0_8px_24px_rgba(24,24,27,0.12),0_1px_3px_rgba(24,24,27,0.08)] dark:border-[#3a3b3f] dark:bg-[#222224] dark:text-zinc-200 dark:shadow-[0_10px_28px_rgba(0,0,0,0.42)]"
    >
      <div className="flex h-9 items-center gap-0.5 py-1 pl-2 pr-1">
        <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
        <div className="relative ml-0.5 shrink-0">
          <SelectMenu
            value={scope}
            onChange={(next) => {
              setScope(next as SearchScope);
              requestAnimationFrame(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
              });
            }}
            options={[
              { value: "document", label: t("editor.search.scopeDocument") },
              { value: "workspace", label: t("editor.search.scopeWorkspace") },
            ]}
            ariaLabel={t("editor.search.scopeAria")}
            title={t("editor.search.scopeAria")}
            className="h-6.5 max-w-[108px] rounded-md bg-transparent pl-2 pr-1.5 text-[11.5px] font-medium text-zinc-600 outline-none transition-colors hover:bg-zinc-100 hover:text-zinc-900 focus-visible:ring-1 focus-visible:ring-zinc-400 dark:text-zinc-300 dark:hover:bg-[#2d2d2e] dark:hover:text-zinc-100"
          />
        </div>
        <span className="mx-0.5 h-4 w-px shrink-0 bg-zinc-200 dark:bg-zinc-700" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (scope === "workspace") {
                if (event.shiftKey) stepWorkspaceResult(-1);
                else openSelectedWorkspaceResult();
              } else {
                stepDocumentMatch(event.shiftKey ? -1 : 1);
              }
            } else if (scope === "workspace" && event.key === "ArrowDown") {
              event.preventDefault();
              stepWorkspaceResult(1);
            } else if (scope === "workspace" && event.key === "ArrowUp") {
              event.preventDefault();
              stepWorkspaceResult(-1);
            }
          }}
          placeholder={
            scope === "document" ? t("editor.search.placeholderDocument") : t("editor.search.placeholderWorkspace")
          }
          aria-label={t("editor.search.inputAria")}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-[12.5px] leading-none text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />
        <button
          type="button"
          onClick={() => setCaseSensitive((value) => !value)}
          title={caseSensitive ? t("editor.search.caseOn") : t("editor.search.caseOff")}
          aria-label={t("editor.search.caseAria")}
          aria-pressed={caseSensitive}
          className={`h-6.5 w-6 shrink-0 cursor-pointer rounded-md text-[11px] font-semibold leading-none tracking-tight transition-colors ${
            caseSensitive
              ? "bg-zinc-200/80 text-zinc-900 dark:bg-[#353638] dark:text-zinc-50"
              : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-[#2d2d2e] dark:hover:text-zinc-200"
          }`}
        >
          Aa
        </button>
        <span
          aria-live="polite"
          aria-atomic="true"
          className={`min-w-[46px] shrink-0 px-1 text-center text-[11px] tabular-nums leading-none ${
            query && !hasMatches && counterLabel !== "…"
              ? "text-zinc-400 dark:text-zinc-500"
              : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          {counterLabel}
        </span>
        <span className="mx-0.5 h-4 w-px shrink-0 bg-zinc-200 dark:bg-zinc-700" />
        <button
          type="button"
          onClick={() => stepActive(-1)}
          disabled={!hasMatches}
          title={navTitlePrev}
          aria-label={scope === "workspace" ? t("editor.search.prevResult") : t("editor.search.prevMatch")}
          className="flex h-6.5 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-500 dark:text-zinc-400 dark:hover:bg-[#2d2d2e] dark:hover:text-zinc-100 dark:disabled:hover:bg-transparent dark:disabled:hover:text-zinc-400"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => stepActive(1)}
          disabled={!hasMatches}
          title={navTitleNext}
          aria-label={scope === "workspace" ? t("editor.search.nextResult") : t("editor.search.nextMatch")}
          className="flex h-6.5 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-500 dark:text-zinc-400 dark:hover:bg-[#2d2d2e] dark:hover:text-zinc-100 dark:disabled:hover:bg-transparent dark:disabled:hover:text-zinc-400"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={closeSearch}
          title={t("editor.search.closeTitle")}
          aria-label={t("editor.search.close")}
          className="flex h-6.5 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-[#2d2d2e] dark:hover:text-zinc-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {showWorkspacePanel && (
          <motion.div
            key="workspace-search-results"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-t border-zinc-200/80 dark:border-[#343538]"
          >
          {workspaceIndexing && (
            <div className="flex h-7 items-center gap-1.5 border-b border-zinc-200/70 px-3 text-[10.5px] text-zinc-400 dark:border-[#343538] dark:text-zinc-500">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>
                {t("editor.search.readingProgress", { done: workspaceProgress.done, total: workspaceProgress.total })}
              </span>
            </div>
          )}

          {query.length === 0 ? (
            workspaceTrees.length === 0 || (!workspaceIndexing && workspaceFiles.length === 0) ? (
              <div className="px-3 py-6 text-center text-[12px] text-zinc-400 dark:text-zinc-500">
                {workspaceTrees.length === 0
                  ? t("editor.search.noWorkspaceFolder")
                  : t("editor.search.noMarkdownFiles")}
              </div>
            ) : null
          ) : workspaceResults.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12px] text-zinc-400 dark:text-zinc-500">
              {workspaceIndexing ? t("editor.search.readingWorkspace") : t("editor.search.noWorkspaceMatches")}
            </div>
          ) : (
            <div
              ref={workspaceListRef}
              role="listbox"
              aria-label={t("editor.search.resultsAria")}
              className="max-h-[292px] overflow-y-auto scroll-py-1.5 p-1"
            >
              {workspaceResults.map((result, index) => {
                const selected = index === workspaceSelectedIndex;
                return (
                  <button
                    key={result.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-workspace-index={index}
                    title={`${result.path}:${result.lineNumber}`}
                    onMouseEnter={() => setWorkspaceSelectedIndex(index)}
                    onClick={() => openWorkspaceResult(result)}
                    className={`flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                      selected
                        ? "bg-zinc-100 text-zinc-900 dark:bg-[#303033] dark:text-zinc-50"
                        : "text-zinc-600 hover:bg-zinc-100/70 dark:text-zinc-400 dark:hover:bg-[#28282b]"
                    }`}
                  >
                    <FileText
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        selected ? "text-zinc-600 dark:text-zinc-300" : "text-zinc-400"
                      }`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-medium">
                          {result.fileName}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[10.5px] font-normal text-zinc-400 dark:text-zinc-500">
                          {result.relativeDir}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] font-normal tabular-nums text-zinc-400 dark:text-zinc-500">
                          {result.lineNumber}:{result.column + 1}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11.5px] font-normal text-zinc-500 dark:text-zinc-400">
                        {renderSnippet(result)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {workspaceLoadError && (
            <div className="border-t border-zinc-200/70 px-3 py-1.5 text-[10.5px] text-amber-600 dark:border-[#343538] dark:text-amber-400">
              {workspaceLoadError}
            </div>
          )}

          {showWorkspaceFooter && (
            <div className="flex h-7 items-center justify-between gap-2 border-t border-zinc-200/80 px-3 text-[10.5px] text-zinc-400 dark:border-[#343538] dark:text-zinc-500">
              <span className="truncate">{t("editor.search.footerHints")}</span>
              <span className="shrink-0">
                {workspaceSearch.truncated
                  ? t("editor.search.truncatedMatches")
                  : t("editor.search.matchCount", { count: workspaceResults.length })}
              </span>
            </div>
          )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
