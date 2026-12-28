import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { BookMarked, X } from "lucide-react";
import { SelectMenu } from "../../components/SelectMenu";
import { useI18n, type MessageKey } from "../../i18n";
import {
  searchReferenceTargets,
  type EmptyReferenceTemplate,
  type ReferencePickerMode,
  type ReferenceTarget,
} from "../../utils/crossReferences";
import type { WorkspaceReferenceTarget } from "./useWorkspaceReferenceTargets";

interface CrossReferencePickerProps {
  ownerDocument: Document;
  targets: ReferenceTarget[];
  currentDocPath?: string;
  workspaceTargets: WorkspaceReferenceTarget[];
  indexing: boolean;
  mode: ReferencePickerMode;
  placeholderTemplate: EmptyReferenceTemplate;
  shortcutLabel?: string;
  onModeChange: (mode: ReferencePickerMode) => void;
  onInsert: (reference: string, cursorOffset?: number) => void;
  onClose: () => void;
}

interface PickerTarget extends ReferenceTarget {
  pickerKey: string;
  groupLabel: string;
  isCurrent: boolean;
}

interface PlaceholderPickerTarget {
  pickerKey: "new-placeholder";
  isPlaceholder: true;
  groupLabel: string;
  reference: string;
  cursorOffset: number;
}

type PickerEntry = PickerTarget | PlaceholderPickerTarget;

function isPlaceholderEntry(entry: PickerEntry): entry is PlaceholderPickerTarget {
  return "isPlaceholder" in entry && entry.isPlaceholder;
}

const KIND_BADGE_KEY: Record<ReferenceTarget["kind"], MessageKey> = {
  figure: "editor.crossRef.kind.figure",
  table: "editor.crossRef.kind.table",
  equation: "editor.crossRef.kind.equation",
  section: "editor.crossRef.kind.section",
  bibliography: "editor.crossRef.kind.bibliography",
};

/**
 * Keyboard-first quick picker for existing captions, equations and numbered
 * sections. It always starts with the active document, then lazily adds
 * targets from other workspace Markdown files for cross-file references.
 */
export const CrossReferencePicker: React.FC<CrossReferencePickerProps> = ({
  ownerDocument,
  targets,
  currentDocPath = "",
  workspaceTargets,
  indexing,
  mode,
  placeholderTemplate,
  shortcutLabel,
  onModeChange,
  onInsert,
  onClose,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(targets.length > 0 ? 1 : 0);
  const label = mode === "bibliography" ? t("editor.crossRef.labelBib") : t("editor.crossRef.labelCaption");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    inputRef.current?.focus();
  }, [ownerDocument, mode]);

  useEffect(() => {
    setQuery("");
  }, [mode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key !== "Escape") return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      const relevant =
        target?.closest("[data-crossref-picker]") ||
        target?.closest(".cm-editor") ||
        target === ownerDocument.body ||
        target === ownerDocument.documentElement;
      if (!relevant) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    ownerDocument.defaultView?.addEventListener("keydown", onKeyDown, true);
    return () => ownerDocument.defaultView?.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, ownerDocument]);

  const currentName = currentDocPath.split(/[\\/]/).pop() || "";
  const currentGroupLabel = `${t("editor.crossRef.currentDoc")}${currentName ? ` · ${currentName}` : ""}`;
  const currentTargets = useMemo<PickerTarget[]>(
    () =>
      targets.filter(target => (target.kind === "bibliography") === (mode === "bibliography")).map((target) => ({
        ...target,
        pickerKey: `current:${target.id}`,
        groupLabel: currentGroupLabel,
        isCurrent: true,
      })),
    [currentGroupLabel, mode, targets]
  );
  const externalTargets = useMemo<PickerTarget[]>(
    () =>
      workspaceTargets.filter(target => (target.kind === "bibliography") === (mode === "bibliography")).map((target) => ({
        ...target,
        pickerKey: `workspace:${target.sourcePath}:${target.id}`,
        groupLabel: target.groupLabel,
        isCurrent: false,
      })),
    [mode, workspaceTargets]
  );
  const allTargets = useMemo(
    () => [...currentTargets, ...externalTargets],
    [currentTargets, externalTargets]
  );
  const placeholderEntry = useMemo<PlaceholderPickerTarget>(
    () => ({
      pickerKey: "new-placeholder",
      isPlaceholder: true,
      groupLabel: t("editor.crossRef.newGroup"),
      reference: placeholderTemplate.text,
      cursorOffset: placeholderTemplate.cursorOffset,
    }),
    [placeholderTemplate, t]
  );

  const realFiltered = useMemo(
    () => searchReferenceTargets(allTargets, query),
    [allTargets, query]
  );
  const entries = useMemo<PickerEntry[]>(
    () => [placeholderEntry, ...realFiltered],
    [placeholderEntry, realFiltered]
  );

  useEffect(() => {
    setSelectedIndex(realFiltered.length > 0 ? 1 : 0);
    // Only reset when the search/context changes, not while workspace targets
    // stream in incrementally.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, targets, currentDocPath]);

  useEffect(() => {
    if (selectedIndex >= entries.length) {
      setSelectedIndex(Math.max(0, entries.length - 1));
    }
  }, [entries.length, selectedIndex]);

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-crossref-index="${selectedIndex}"]`
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, entries.length]);

  return (
    <motion.div
      id="crossref-quick-picker"
      data-crossref-picker="true"
      role="dialog"
      aria-label={t("editor.crossRef.dialogAria", { label })}
      initial={{ opacity: 0, y: -8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98, pointerEvents: "none" }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      style={{ transformOrigin: "top right" }}
      className="absolute right-3 top-3 z-30 w-[min(26rem,calc(100%-1.5rem))] overflow-hidden rounded-lg border border-zinc-200/90 bg-white text-zinc-700 shadow-[0_10px_28px_rgba(24,24,27,0.14),0_2px_5px_rgba(24,24,27,0.08)] dark:border-[#3a3b3f] dark:bg-[#222224] dark:text-zinc-200 dark:shadow-[0_12px_32px_rgba(0,0,0,0.46)]"
    >
      <div className="flex h-9 items-center gap-1.5 border-b border-zinc-200/80 pl-2.5 pr-1 dark:border-[#343538]">
        <BookMarked className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
        <div className="relative shrink-0">
          <SelectMenu
            ariaLabel={t("editor.crossRef.typeAria")}
            value={mode}
            options={[
              { value: "caption", label: t("editor.crossRef.typeCaption") },
              { value: "bibliography", label: t("editor.crossRef.typeBib") },
            ]}
            onChange={(next) => onModeChange(next === "bibliography" ? "bibliography" : "caption")}
            className="h-6.5 rounded-md bg-transparent pl-2 pr-1.5 text-[11.5px] font-medium text-zinc-700 outline-none hover:bg-zinc-100 focus-visible:ring-1 focus-visible:ring-zinc-400 dark:text-zinc-200 dark:hover:bg-[#2d2d2e]"
          />
        </div>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (entries.length > 0) {
                setSelectedIndex((index) => Math.min(entries.length - 1, index + 1));
              }
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setSelectedIndex((index) => Math.max(0, index - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              const chosen = entries[selectedIndex];
              if (chosen) {
                if ("isPlaceholder" in chosen && chosen.isPlaceholder) {
                  onInsert(chosen.reference, chosen.cursorOffset);
                } else {
                  onInsert(chosen.reference);
                }
              }
            } else if (event.key === "Tab" && !event.shiftKey && entries.length > 0) {
              event.preventDefault();
              setSelectedIndex((index) => (index + 1) % entries.length);
            }
          }}
          placeholder={t("editor.crossRef.filterPlaceholder")}
          title={t("editor.crossRef.filterTitle")}
          aria-label={t("editor.crossRef.filterAria", { label })}
          aria-controls="crossref-quick-list"
          aria-activedescendant={
            entries[selectedIndex] ? `crossref-option-${selectedIndex}` : undefined
          }
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          className="h-full min-w-0 flex-1 bg-transparent px-1 text-[12.5px] leading-none text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />
        <span className="shrink-0 px-1 text-[10.5px] tabular-nums text-zinc-400 dark:text-zinc-500">
          {entries.length}/{allTargets.length + 1}
        </span>
        <button
          type="button"
          onClick={onClose}
          title={t("editor.search.closeTitle")}
          aria-label={t("editor.crossRef.closeAria", { label })}
          className="flex h-6.5 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-[#2d2d2e] dark:hover:text-zinc-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        ref={listRef}
        id="crossref-quick-list"
        role="listbox"
        aria-label={t("editor.crossRef.listAria", { label })}
        className="max-h-[284px] overflow-y-auto scroll-py-1.5 p-1"
      >
        {entries.map((entry, index) => {
          const selected = index === selectedIndex;
          const previous = entries[index - 1];
          const showGroup = !previous || previous.groupLabel !== entry.groupLabel;
          const badge = isPlaceholderEntry(entry) ? "+" : t(KIND_BADGE_KEY[entry.kind]);
          const numberText = isPlaceholderEntry(entry) ? t("editor.crossRef.placeholderBadge") : entry.number;
          const titleText = isPlaceholderEntry(entry)
            ? t("editor.crossRef.placeholderTitle")
            : entry.title;
          return (
            <React.Fragment key={entry.pickerKey}>
              {showGroup && (
                <div
                  title={entry.groupLabel}
                  className={`truncate px-2 pb-0.5 text-[10px] font-medium text-zinc-400 dark:text-zinc-500 ${
                    index === 0 ? "pt-0.5" : "pt-1.5"
                  }`}
                >
                  {entry.groupLabel}
                </div>
              )}
              <button
                id={`crossref-option-${index}`}
                data-crossref-index={index}
                type="button"
                role="option"
                aria-selected={selected}
                title={`${titleText} · ${entry.reference}`}
                onClick={() => {
                  if (isPlaceholderEntry(entry)) {
                    onInsert(entry.reference, entry.cursorOffset);
                  } else {
                    onInsert(entry.reference);
                  }
                }}
                className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                  selected
                    ? "bg-zinc-100 text-zinc-900 dark:bg-[#303033] dark:text-zinc-50"
                    : "text-zinc-600 hover:bg-zinc-100/70 dark:text-zinc-400 dark:hover:bg-[#28282b]"
                }`}
              >
                <span
                  className={`flex h-5 min-w-6 px-1 shrink-0 items-center justify-center rounded text-[10px] font-semibold ${
                    selected
                      ? "bg-white text-zinc-800 shadow-[0_0_0_1px_rgba(24,24,27,0.10)] dark:bg-[#3a3b3f] dark:text-zinc-100 dark:shadow-none"
                      : "bg-zinc-100 text-zinc-500 dark:bg-[#2d2d2e] dark:text-zinc-400"
                  }`}
                >
                  {badge}
                </span>
                <span className="w-[72px] shrink-0 truncate font-mono text-[11.5px] text-zinc-700 dark:text-zinc-200">
                  {numberText}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px]">
                  {titleText}
                </span>
                <span className="ml-1 max-w-[112px] shrink-0 truncate font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500">
                  {entry.reference}
                </span>
              </button>
            </React.Fragment>
          );
        })}

        {realFiltered.length === 0 && (
          <div className="px-3 py-3 text-center text-[11.5px] text-zinc-400 dark:text-zinc-500">
            {indexing
              ? t("editor.search.readingWorkspace")
              : query
                ? t("editor.crossRef.noMatch")
                : allTargets.length === 0
                  ? t("editor.crossRef.noTargets")
                  : t("editor.crossRef.empty")}
          </div>
        )}
      </div>

      <div className="flex h-7 items-center justify-between gap-2 border-t border-zinc-200/80 px-3 text-[10.5px] text-zinc-400 dark:border-[#343538] dark:text-zinc-500">
        <span className="truncate">{t("editor.crossRef.footerHints")}</span>
        {shortcutLabel ? (
          <span className="shrink-0 font-mono">{shortcutLabel}</span>
        ) : null}
      </div>
    </motion.div>
  );
};
