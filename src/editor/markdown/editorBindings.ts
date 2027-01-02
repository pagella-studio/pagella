import { Prec, type Extension } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";
import { t } from "../../i18n";
import type { EditorTab, PluginContextMenuItem, PluginEditorCommand } from "../../types";
import { commandShortcuts, eventToShortcut, shortcutChords, applyTextHighlight, toggleOrderedList } from "../../plugins/shortcuts";
import { HIGHLIGHT_PRESETS } from "../../utils/markdownHighlight";
import { ORDERED_LIST_STYLES, type OrderedListStyle } from "../../utils/orderedList";
import { createShortcutSequenceHandler } from "../../plugins/shortcutSequences";
import type { WorkspaceMenuItem } from "../../plugins/workspaceTabs";

const extensionsByCommands = new WeakMap<PluginEditorCommand[], { input: Extension[]; result: Extension[] }>();

export function buildMarkdownExtensions(pluginEditorCommands: PluginEditorCommand[], pluginEditorExtensions: Extension[]): Extension[] {
  const previous = extensionsByCommands.get(pluginEditorCommands);
  if (previous?.input === pluginEditorExtensions) return previous.result;

  const singleCommands = new Map<string, PluginEditorCommand>();
  for (const command of pluginEditorCommands) {
    for (const shortcut of commandShortcuts(command)) {
      const chords = shortcutChords(shortcut);
      if (chords.length === 1 && !singleCommands.has(chords[0])) singleCommands.set(chords[0], command);
    }
  }

  const exts: Extension[] = [];
  if (pluginEditorCommands.some(({ shortcut }) => shortcut)) {
    const shortcutPlugin = ViewPlugin.fromClass(class {
      readonly sequences;

      constructor(view: EditorView) {
        this.sequences = createShortcutSequenceHandler(() => pluginEditorCommands, (command) => command.run(view));
      }

      destroy() {
        this.sequences.cancel();
      }
    }, {
      eventHandlers: {
        keydown(event, view) {
          if (view.composing || event.isComposing || event.keyCode === 229 || event.getModifierState("AltGraph")) return false;
          if (this.sequences.handle(event)) return true;
          const shortcut = eventToShortcut(event);
          const command = shortcut ? singleCommands.get(shortcut) : undefined;
          if (!command) return false;
          command.run(view);
          return true;
        },
        blur() {
          this.sequences.cancel();
        },
        pointerdown() {
          this.sequences.cancel();
        },
      },
    });
    exts.push(Prec.high(shortcutPlugin));
  }
  if (pluginEditorExtensions.length > 0) exts.push(...pluginEditorExtensions);
  extensionsByCommands.set(pluginEditorCommands, { input: pluginEditorExtensions, result: exts });
  return exts;
}

const INSERT_MENU_COMMAND_IDS = new Set([
  "core.markdown-editor:comment",
  "core.markdown-editor:table",
  "core.markdown-editor:image",
  "core.markdown-editor:figure-caption",
  "core.markdown-editor:table-caption",
  "core.markdown-editor:inline-math",
  "core.markdown-editor:block-math",
]);

function isInsertMenuItem(item: { id: string; label: string }) {
  return (
    INSERT_MENU_COMMAND_IDS.has(item.id) ||
    item.id.toLowerCase().includes("insert") ||
    item.label.startsWith("插入") ||
    /^Insert\b/i.test(item.label)
  );
}

const HIDDEN_MENU_COMMAND_IDS = new Set([
  "core.markdown-editor:bold",
  "core.markdown-editor:italic",
]);

export interface MarkdownContextMenuOptions {
  orderedListStyle?: OrderedListStyle;
  onSelectOrderedListStyle?: (style: OrderedListStyle) => void;
}

export function markdownContextMenu(
  view: EditorView,
  tab: EditorTab,
  commands: PluginEditorCommand[],
  plugins: PluginContextMenuItem[],
  options?: MarkdownContextMenuOptions,
): WorkspaceMenuItem[] {
  const state = view.state;
  const clipboard = view.dom.ownerDocument.defaultView?.navigator.clipboard;
  const selected = state.selection.ranges.map((range) => state.sliceDoc(range.from, range.to)).join("\n");

  async function editFromClipboard(cut: boolean) {
    if (!clipboard) return;
    if (cut) await clipboard.writeText(selected);
    const text = cut ? "" : await clipboard.readText();
    if (!view.dom.isConnected || view.state.doc !== state.doc || !view.state.selection.eq(state.selection)) return;
    view.dispatch({ ...state.replaceSelection(text), userEvent: cut ? "delete.cut" : "input.paste" });
    view.focus();
  }

  const commandItems: WorkspaceMenuItem[] = commands
    .filter((command) => command.showInEditorMenu && !HIDDEN_MENU_COMMAND_IDS.has(command.id))
    .map(({ id, label, shortcut, run }) => ({
      id, label, shortcut, onClick: () => run(view),
    }));
  const pluginItems: WorkspaceMenuItem[] = plugins.map(({ id, label, shortcut, onClick }) => ({
    id, label, shortcut, onClick: () => onClick({ path: tab.path || "", name: tab.name }),
  }));
  const insertChildren = [...commandItems, ...pluginItems].filter(isInsertMenuItem);
  const regularCommands = commandItems.filter((item) => !isInsertMenuItem(item));
  const regularPlugins = pluginItems.filter((item) => !isInsertMenuItem(item));
  const highlightPresetLabelKeys = {
    yellow: "editor.highlight.yellow",
    green: "editor.highlight.green",
    blue: "editor.highlight.blue",
    pink: "editor.highlight.pink",
    orange: "editor.highlight.orange",
    purple: "editor.highlight.purple",
  } as const;
  const highlightMenu: WorkspaceMenuItem = {
    id: "highlight-submenu",
    label: t("editor.cmd.highlight"),
    children: [
      { id: "highlight-clear", label: t("editor.cmd.highlightClear"), swatch: "transparent", onClick: () => { applyTextHighlight(view, null); } },
      ...HIGHLIGHT_PRESETS.map((preset) => ({
        id: `highlight-${preset.id}`,
        label: t(highlightPresetLabelKeys[preset.id]),
        swatch: preset.color,
        onClick: () => { applyTextHighlight(view, preset.color); },
      })),
    ],
  };

  const orderedListMenu: WorkspaceMenuItem = {
    id: "ordered-list-submenu",
    label: t("editor.cmd.orderedList"),
    children: ORDERED_LIST_STYLES.map((item) => ({
      id: `ordered-list-${item.value}`,
      label: item.label,
      shortcut: options?.orderedListStyle === item.value ? "✓" : undefined,
      onClick: () => {
        options?.onSelectOrderedListStyle?.(item.value);
        const sel = view.state.selection.main;
        const startLine = view.state.doc.lineAt(sel.from).number;
        const endLine = view.state.doc.lineAt(sel.to).number;
        const allOrdered = Array.from(
          { length: endLine - startLine + 1 },
          (_, i) => view.state.doc.line(startLine + i),
        ).every((line) => /^\s*\d+[.)]\s+/.test(line.text));
        if (!allOrdered) toggleOrderedList(view);
      },
    })),
  };

  return [
    { id: "cut", label: t("editor.menu.cut"), shortcut: "Ctrl+X", disabled: !selected, onClick: () => editFromClipboard(true) },
    { id: "copy", label: t("editor.menu.copy"), shortcut: "Ctrl+C", disabled: !selected, onClick: () => clipboard?.writeText(selected) },
    { id: "paste", label: t("editor.menu.paste"), shortcut: "Ctrl+V", onClick: () => editFromClipboard(false) },
    highlightMenu,
    orderedListMenu,
    ...regularCommands,
    ...(insertChildren.length > 0 ? [{ id: "insert-submenu", label: t("editor.menu.insert"), children: insertChildren }] : []),
    ...regularPlugins,
  ];
}
