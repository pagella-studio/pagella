import { useEffect, useRef } from "react";
import { FileDiff } from "lucide-react";
import { t, useI18n } from "../../i18n";
import { buildInlineColumbiaDiff } from "../../utils/markdownDiff";
import type { EditorToolContext } from "../workspaceTabs";
import type { CorePluginApi } from "../pluginManager";
import { applyInlineDiff, clearInlineDiff } from "./inlineDiffExtension";

export const EDITOR_DIFF_PLUGIN_ID = "core.editor-diff";
const DIFF_TOOL_ID = "diff";

const TOOL_BUTTON_CLASS =
  "relative flex h-6.5 w-7 cursor-pointer items-center justify-center rounded-md border transition-colors disabled:cursor-default disabled:opacity-35";
const TOOL_BUTTON_IDLE =
  "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800";
const TOOL_BUTTON_ACTIVE =
  "border-zinc-400 bg-zinc-200/80 text-zinc-900 dark:border-[#52545a] dark:bg-[#2d2d2e] dark:text-[#f9fafb]";

function DiffButton({ document, expanded, toggle }: EditorToolContext) {
  const { t: tr } = useI18n();
  const baseline = document.diffBaseContent ?? document.savedContent;
  const hasChanges = baseline !== document.content;
  const disabled = !hasChanges && !expanded;
  const label = expanded ? tr("editor.diff.close") : tr("editor.diff.open");
  return (
    <button
      type="button"
      data-editor-diff-tool="true"
      disabled={disabled}
      onClick={toggle}
      aria-label={label}
      aria-expanded={expanded}
      title={disabled
        ? tr("editor.diff.noChanges")
        : expanded
          ? tr("editor.diff.closeEsc")
          : tr("editor.diff.open")}
      className={`${TOOL_BUTTON_CLASS} ${expanded ? TOOL_BUTTON_ACTIVE : TOOL_BUTTON_IDLE}`}
    >
      <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />
      {hasChanges && !expanded && (
        <span
          aria-hidden="true"
          className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500 ring-2 ring-white dark:ring-zinc-900"
        />
      )}
    </button>
  );
}

/**
 * Mounted only while the toolbar tool is active. It decorates the edited
 * lines of the existing CodeMirror document with Columbia diff blocks; there
 * is no overlay, modal, header or panel covering the editor.
 */
function InlineDiffController({ context }: { context: EditorToolContext }) {
  const { document, viewRef, ownerDocument } = context;
  const closeRef = useRef(context.close);
  closeRef.current = context.close;

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const baseline = document.diffBaseContent ?? document.savedContent;
    const diff = buildInlineColumbiaDiff(baseline, document.content);
    if (diff.unchanged) {
      clearInlineDiff(view);
      closeRef.current();
      return;
    }

    applyInlineDiff(view, diff.blocks);
    const rafId = ownerDocument.defaultView?.requestAnimationFrame(() => {
      const first = view.dom.querySelector<HTMLElement>(".cm-columbia-inline-diff");
      first?.scrollIntoView({ block: "center", behavior: "smooth" });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    ownerDocument.addEventListener("keydown", onKeyDown, true);

    return () => {
      if (rafId !== undefined) ownerDocument.defaultView?.cancelAnimationFrame(rafId);
      ownerDocument.removeEventListener("keydown", onKeyDown, true);
      try {
        if (viewRef.current === view) clearInlineDiff(view);
      } catch {}
    };
  }, [document.content, document.diffBaseContent, document.savedContent, ownerDocument, viewRef]);

  return null;
}

export function activateEditorDiff(api: CorePluginApi) {
  api.registerEditorTool({
    id: DIFF_TOOL_ID,
    renderButton: (context) => <DiffButton {...context} />,
    renderOverlay: (context) => <InlineDiffController context={context} />,
  });
  api.registerCommand({
    id: DIFF_TOOL_ID,
    get label() { return t("editor.diff.cmd"); },
    get category() { return t("editor.category"); },
    run: () => api.requestEditorTool(DIFF_TOOL_ID),
  });
}
