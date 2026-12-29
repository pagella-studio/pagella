import { useDeferredValue, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type PointerEvent } from "react";
import { AnimatePresence, motion, useMotionValue } from "motion/react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useI18n } from "../../i18n";
import { extractMarkdownHeadings, getCurrentHeading } from "../../utils/markdownHeadings";
import type { CorePluginApi } from "../pluginManager";
import type { EditorPanelContext } from "../workspaceTabs";

let expanded = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getExpanded() {
  return expanded;
}

function setShowOutline(next: boolean) {
  if (expanded === next) return;
  expanded = next;
  for (const listener of listeners) listener();
}

const MIN_OUTLINE_WIDTH = 140;
const MAX_OUTLINE_WIDTH = 360;

function clampOutlineWidth(width: number) {
  return Math.min(MAX_OUTLINE_WIDTH, Math.max(MIN_OUTLINE_WIDTH, Math.round(width)));
}

function OutlineToggle({ active }: EditorPanelContext) {
  const { t } = useI18n();
  const showOutline = useSyncExternalStore(subscribe, getExpanded);
  if (!active) return null;
  return (
    <button
      type="button"
      title={t("editor.outline.title")}
      aria-expanded={showOutline}
      onClick={() => setShowOutline(!showOutline)}
      className={`w-7 h-6.5 shrink-0 rounded-(--pagella-radius-sm) border flex items-center justify-center transition-colors cursor-pointer ${
        showOutline
          ? "border-(--border-subtle) bg-(--surface-2) text-(--text-primary)"
          : "border-(--border-subtle) bg-(--surface-0) text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill)"
      }`}
    >
      {showOutline ? (
        <PanelLeftClose className="w-3.5 h-3.5" />
      ) : (
        <PanelLeftOpen className="w-3.5 h-3.5" />
      )}
    </button>
  );
}

function DocumentOutline({ document, active, activeSourceLine, width, onResize, onNavigate }: EditorPanelContext) {
  const { t } = useI18n();
  const showOutline = useSyncExternalStore(subscribe, getExpanded);
  const deferredContent = useDeferredValue(document.content);
  const outlineHeadings = useMemo(
    () => active && showOutline ? extractMarkdownHeadings(deferredContent) : [],
    [active, showOutline, deferredContent],
  );
  const activeOutlineId = getCurrentHeading(outlineHeadings, activeSourceLine)?.id;
  const outlinePanelWidth = useMotionValue(clampOutlineWidth(width));
  const outlinePanelStyle = {
    "--outline-width": outlinePanelWidth,
    width: "calc(var(--outline-width) * var(--outline-open, 0) * 1px)",
  };
  const outlineResizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  useLayoutEffect(() => {
    outlinePanelWidth.set(clampOutlineWidth(width));
  }, [outlinePanelWidth, width]);

  const handleOutlineResizePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || outlineResizeRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    outlineResizeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: outlinePanelWidth.get(),
    };
  };

  const handleOutlineResizePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = outlineResizeRef.current;
    if (drag?.pointerId !== e.pointerId) return;
    outlinePanelWidth.set(clampOutlineWidth(drag.startWidth + (e.clientX - drag.startX)));
  };

  const handleOutlineResizeEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (outlineResizeRef.current?.pointerId !== e.pointerId) return;
    if (e.type === "pointerup") handleOutlineResizePointerMove(e);
    outlineResizeRef.current = null;
    onResize(outlinePanelWidth.get());
  };

  return (
    <>
      <AnimatePresence initial={false}>
        {active && showOutline && (
          <motion.aside
            key="outline-panel"
            aria-label={t("editor.outline.aria")}
            initial={{ "--outline-open": 0, opacity: 0 }}
            animate={{ "--outline-open": 1, opacity: 1 }}
            exit={{ "--outline-open": 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            style={outlinePanelStyle}
            className="shrink-0 h-full bg-(--surface-1) border-r border-(--border-subtle) overflow-hidden select-none"
          >
            <div
              style={{ width: "calc(var(--outline-width) * 1px)" }}
              className="h-full flex flex-col"
            >
              <div className="h-8 px-2.5 border-b border-(--border-subtle) flex items-center justify-between text-[11.5px] font-medium text-(--text-secondary) shrink-0">
                <span className="truncate">
                  {t("editor.outline.title")}
                  {outlineHeadings.length > 0 && (
                    <span className="ml-1 text-[10.5px] font-mono text-(--text-secondary)">
                      {outlineHeadings.length}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  title={t("editor.outline.collapse")}
                  aria-label={t("editor.outline.collapseAria")}
                  onClick={() => setShowOutline(false)}
                  className="w-5 h-5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill) cursor-pointer"
                >
                  <PanelLeftClose className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
                {outlineHeadings.length === 0 ? (
                  <div className="py-8 text-center text-[11.5px] text-(--text-secondary)">
                    {t("editor.outline.empty")}
                  </div>
                ) : (
                  outlineHeadings.map((h) => {
                    const isCurrent = h.id === activeOutlineId;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        title={h.text}
                        aria-current={isCurrent ? "location" : undefined}
                        onClick={() => onNavigate(h.lineNumber)}
                        style={{ paddingLeft: `${(h.level - 1) * 10 + 8}px` }}
                        className={`w-full text-left py-1 pr-2 rounded-(--pagella-radius-sm) text-[12px] truncate transition-colors cursor-pointer ${
                          isCurrent
                            ? "bg-(--pagella-accent-fill) text-(--pagella-accent) font-medium"
                            : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
                        }`}
                      >
                        {h.text}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {active && showOutline && (
          <motion.div
            key="outline-resizer"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 1, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            onPointerDown={handleOutlineResizePointerDown}
            onPointerMove={handleOutlineResizePointerMove}
            onPointerUp={handleOutlineResizeEnd}
            onPointerCancel={handleOutlineResizeEnd}
            onLostPointerCapture={handleOutlineResizeEnd}
            title={t("editor.outline.resize")}
            className="relative z-10 shrink-0 touch-none cursor-col-resize bg-(--surface-2) transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-(--pagella-accent-fill) active:bg-(--pagella-accent-fill) before:content-[''] before:pointer-events-none before:absolute before:inset-y-0 before:-left-px before:-right-px before:bg-(--surface-2) before:opacity-0 before:transition-opacity before:duration-200 before:ease-[cubic-bezier(0.22,1,0.36,1)] hover:before:opacity-100 active:before:opacity-100 after:content-[''] after:absolute after:inset-y-0 after:-left-[5px] after:-right-[5px] after:z-20 after:cursor-col-resize"
          />
        )}
      </AnimatePresence>
    </>
  );
}

export function activateOutline(api: CorePluginApi) {
  api.registerEditorPanel({
    id: "outline",
    renderToggle: (context) => <OutlineToggle {...context} />,
    renderPanel: (context) => <DocumentOutline {...context} />,
  });
}
