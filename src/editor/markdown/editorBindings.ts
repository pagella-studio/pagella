import { redo, redoDepth, selectAll, undo, undoDepth } from "@codemirror/commands";
import { Prec, type Extension } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";
import { t } from "../../i18n";
import type { EditorTab, PluginContextMenuItem, PluginEditorCommand } from "../../types";
import { commandShortcuts, eventToShortcut, shortcutChords } from "../../plugins/shortcuts";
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

export function markdownContextMenu(
  view: EditorView,
  tab: EditorTab,
  commands: PluginEditorCommand[],
  plugins: PluginContextMenuItem[],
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

  return [
    { id: "undo", label: t("editor.menu.undo"), shortcut: "Ctrl+Z", disabled: !undoDepth(state), onClick: () => { undo(view); } },
    { id: "redo", label: t("editor.menu.redo"), shortcut: "Ctrl+Y", disabled: !redoDepth(state), onClick: () => { redo(view); } },
    { id: "cut", label: t("editor.menu.cut"), shortcut: "Ctrl+X", disabled: !selected, onClick: () => editFromClipboard(true) },
    { id: "copy", label: t("editor.menu.copy"), shortcut: "Ctrl+C", disabled: !selected, onClick: () => clipboard?.writeText(selected) },
    { id: "paste", label: t("editor.menu.paste"), shortcut: "Ctrl+V", onClick: () => editFromClipboard(false) },
    { id: "select-all", label: t("editor.menu.selectAll"), shortcut: "Ctrl+A", onClick: () => { selectAll(view); } },
    ...commands.filter((command) => command.showInEditorMenu).map(({ id, label, shortcut, run }) => ({
      id, label, shortcut, onClick: () => run(view),
    })),
    ...plugins.map(({ id, label, shortcut, onClick }) => ({
      id, label, shortcut, onClick: () => onClick({ path: tab.path || "", name: tab.name }),
    })),
  ];
}
