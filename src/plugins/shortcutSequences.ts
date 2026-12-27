import type { PluginEditorCommand } from "../types";
import { commandShortcuts, eventToShortcut, shortcutChords, SHORTCUT_SEQUENCE_DELAY_MS } from "./shortcuts";

interface SequenceCommand {
  command: PluginEditorCommand;
  chords: string[];
}

const OPTIMISTIC_SEQUENCE_COMMANDS = new Set(["core.markdown-editor:inline-math"]);

export function createShortcutSequenceHandler(
  getCommands: () => readonly PluginEditorCommand[],
  run: (command: PluginEditorCommand) => void,
) {
  let pending: {
    matches: SequenceCommand[];
    index: number;
    fallback?: PluginEditorCommand;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  function cancel() {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending = null;
  }

  function runIfRegistered(command?: PluginEditorCommand) {
    if (command && getCommands().includes(command)) run(command);
  }

  function defer(matches: SequenceCommand[], index: number, fallback?: PluginEditorCommand) {
    pending = {
      matches,
      index,
      fallback,
      timer: setTimeout(() => {
        const command = pending?.fallback;
        pending = null;
        runIfRegistered(command);
      }, SHORTCUT_SEQUENCE_DELAY_MS),
    };
  }

  function handle(event: KeyboardEvent) {
    if (event.isComposing || event.getModifierState("AltGraph")) return false;
    if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return false;
    const chord = eventToShortcut(event);
    const previous = pending;
    if (previous) {
      if (event.repeat) return true;
      const matches = previous.matches.filter(({ chords }) => chords[previous.index] === chord);
      cancel();
      if (matches.length > 0) {
        const index = previous.index + 1;
        const exact = matches.find(({ chords }) => chords.length === index)?.command;
        const longer = matches.filter(({ chords }) => chords.length > index);
        if (longer.length > 0) defer(longer, index, exact ?? previous.fallback);
        else runIfRegistered(exact);
        return true;
      }
      runIfRegistered(previous.fallback);
    }

    if (!chord) return false;
    const matches = getCommands()
      .flatMap((command) => commandShortcuts(command).map((shortcut) => ({ command, chords: shortcutChords(shortcut) })))
      .filter(({ chords }) => chords[0] === chord);
    const longer = matches.filter(({ chords }) => chords.length > 1);
    if (longer.length === 0) return false;
    if (!event.repeat) {
      const immediate = matches.find(({ chords }) => chords.length === 1)?.command;
      if (immediate && OPTIMISTIC_SEQUENCE_COMMANDS.has(immediate.id)) {
        // Execute inline math immediately (0ms) and still keep the double-tap
        // window open so a second Ctrl+M upgrades it in-place to block math.
        runIfRegistered(immediate);
        defer(longer, 1, undefined);
      } else {
        defer(longer, 1, immediate);
      }
    }
    return true;
  }

  return { handle, cancel };
}
