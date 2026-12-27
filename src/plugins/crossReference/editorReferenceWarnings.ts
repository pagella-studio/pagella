import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { ReferenceWarning, ReferenceWarnings } from "../../utils/crossReferences";

const warningTitle = {
  placeholder: "引用占位尚未填写",
  missing: "未找到引用目标",
};

const lineDecoration = {
  placeholder: Decoration.line({ class: "cm-reference-warning", attributes: { title: warningTitle.placeholder } }),
  missing: Decoration.line({ class: "cm-reference-warning", attributes: { title: warningTitle.missing } }),
};

const textDecoration = {
  placeholder: Decoration.mark({ class: "cm-reference-warning-text", attributes: { title: warningTitle.placeholder } }),
  missing: Decoration.mark({ class: "cm-reference-warning-text", attributes: { title: warningTitle.missing } }),
};

type WarningLine = {
  number: number;
  from: number;
  kind: ReferenceWarning["kind"];
  ranges: ReferenceWarning[];
};

export const setReferenceWarnings = StateEffect.define<ReferenceWarnings | undefined>();

const referenceWarnings = StateField.define<ReferenceWarnings | undefined>({
  create: () => undefined,
  update(warnings, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setReferenceWarnings)) warnings = effect.value;
    }
    return warnings;
  },
});

function warningLines(state: EditorState): WarningLine[] {
  const lines: WarningLine[] = [];
  for (const [number, issues] of state.field(referenceWarnings) ?? []) {
    if (number < 1 || number > state.doc.lines) continue;
    const line = state.doc.line(number);
    const ranges = issues.filter(issue => line.text.slice(issue.from, issue.to) === issue.raw);
    if (ranges.length) {
      const kind = ranges.some(issue => issue.kind === "missing") ? "missing" : "placeholder";
      lines.push({ number, from: line.from, kind, ranges });
    }
  }
  return lines;
}

const currentWarningLines = StateField.define<WarningLine[]>({
  create: warningLines,
  update(lines, transaction) {
    return transaction.docChanged ||
      transaction.startState.field(referenceWarnings) !== transaction.state.field(referenceWarnings)
      ? warningLines(transaction.state)
      : lines;
  },
});

const warningDecorations = EditorView.decorations.compute([currentWarningLines], state =>
  Decoration.set(state.field(currentWarningLines).flatMap(line => [
    lineDecoration[line.kind].range(line.from),
    ...line.ranges.map(issue => textDecoration[issue.kind].range(line.from + issue.from, line.from + issue.to)),
  ]), true)
);

const warningOverview = ViewPlugin.fromClass(class {
  private readonly track: HTMLDivElement;
  private previousLayout = "";

  constructor(view: EditorView) {
    this.track = view.dom.ownerDocument.createElement("div");
    this.track.className = "cm-reference-overview";
    this.track.hidden = true;
    this.track.setAttribute("role", "group");
    this.track.setAttribute("aria-label", "引用问题定位");
    view.dom.appendChild(this.track);
    this.measure(view);
  }

  update(update: ViewUpdate) {
    if (update.geometryChanged || update.viewportChanged ||
        update.startState.field(currentWarningLines, false) !== update.state.field(currentWarningLines, false)) {
      this.measure(update.view);
    }
  }

  destroy() {
    this.track.remove();
  }

  private measure(view: EditorView) {
    view.requestMeasure({
      key: this,
      read: () => {
        const lines = view.state.field(currentWarningLines, false);
        const scroller = view.scrollDOM;
        const height = scroller.clientHeight;
        if (height < 3 || !lines?.length) return null;
        const frame = view.dom.getBoundingClientRect();
        const scrollFrame = scroller.getBoundingClientRect();
        const padding = view.documentPadding.top;
        const scale = Math.max(1, scroller.scrollHeight);
        const markers = new Map<number, WarningLine>();
        for (const line of lines) {
          const block = view.lineBlockAt(line.from);
          const y = Math.min(height - 3, Math.round((padding + block.top + block.height / 2) / scale * height));
          if (!markers.has(y)) markers.set(y, line);
        }
        return {
          top: scrollFrame.top - frame.top,
          right: Math.max(1, frame.right - scrollFrame.right + scroller.offsetWidth - scroller.clientWidth),
          height,
          markers,
        };
      },
      write: (layout) => {
        if (!this.track.isConnected) return;
        if (!layout) {
          this.track.replaceChildren();
          this.track.hidden = true;
          this.previousLayout = "";
          return;
        }
        const { top, right, height, markers } = layout;
        const signature = `${top}/${right}/${height}:${[...markers].map(([y, line]) => `${y}/${line.number}/${line.kind}`).join(",")}`;
        if (signature === this.previousLayout) return;
        this.previousLayout = signature;
        this.track.style.top = `${top}px`;
        this.track.style.right = `${right}px`;
        this.track.style.height = `${height}px`;
        this.track.hidden = false;
        this.track.replaceChildren(...[...markers].map(([y, line]) => {
          const button = this.track.ownerDocument.createElement("button");
          const label = `第 ${line.number} 行 · ${warningTitle[line.kind]}`;
          button.type = "button";
          button.tabIndex = -1;
          button.className = "cm-reference-overview-marker";
          button.style.top = `${y}px`;
          button.title = label;
          button.setAttribute("aria-label", label);
          button.addEventListener("click", () => {
            const current = view.state.field(currentWarningLines, false)?.find(item => item.number === line.number);
            if (!current) return;
            const anchor = current.from + current.ranges[0].from;
            view.dispatch({
              selection: { anchor },
              effects: EditorView.scrollIntoView(anchor, { y: "center" }),
              userEvent: "select.pointer",
            });
            view.focus();
          });
          return button;
        }));
      },
    });
  }
});

export const editorReferenceWarnings = [referenceWarnings, currentWarningLines, warningDecorations, warningOverview];
