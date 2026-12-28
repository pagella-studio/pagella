import type { CompletionSource } from "@codemirror/autocomplete";
import { editorDocumentPath } from "../../documents/editorDocumentPath";
import { getDelimiterContext } from "../../utils/mathCompletions";
import type { ReferenceTarget } from "../../utils/crossReferences";
import type { Recognition } from "../../utils/recognition";
import type { CorePluginApi, ReferenceProvider } from "../pluginManager";

export function createReferenceCompletionSource(provider: ReferenceProvider, api: CorePluginApi): CompletionSource {
  const targetCache = new WeakMap<object, { recognition?: Recognition; docPath: string; targets: ReferenceTarget[] }>();
  return (context) => {
    const recognition = api.getRecognition();
    const line = context.state.doc.lineAt(context.pos);
    const textBeforeCursor = line.text.slice(0, context.pos - line.from);
    const completion = provider.matchCompletionInput(
      textBeforeCursor,
      recognition
    );
    if (!completion) return null;
    const delim = getDelimiterContext(context.state, context.pos);
    if (delim.math || delim.code) {
      return null;
    }
    const docPath = context.state.facet(editorDocumentPath) || api.getActiveDoc()?.name || "";
    const cached = targetCache.get(context.state.doc);
    let targets: ReferenceTarget[];
    if (cached && cached.recognition === recognition && cached.docPath === docPath) {
      targets = cached.targets;
    } else {
      targets = provider.extractTargets(context.state.doc.toString(), recognition, docPath);
      targetCache.set(context.state.doc, { recognition, docPath, targets });
    }
    if (targets.length === 0) return null;
    const fragment = completion.query.trim().toLowerCase();
    const compact = fragment.replace(/\s+/g, "");
    const terms = fragment.split(/\s+/).filter(Boolean);
    const matched = targets.filter((target) => {
      if (completion.mode && (target.kind === "bibliography") !== (completion.mode === "bibliography")) return false;
      if (!fragment) return true;
      const spaced =
        `${target.kindLabel} ${target.number} ${target.title} ${target.reference}`.toLowerCase();
      const dense =
        `${target.kindLabel}${target.number}${target.title}${target.reference}`
          .replace(/\s+/g, "")
          .toLowerCase();
      return dense.includes(compact) || terms.every((term) => spaced.includes(term));
    });
    if (matched.length === 0) return null;
    return {
      from: line.from + completion.startOffset,
      to: completion.suffix && line.text.slice(context.pos - line.from).startsWith(completion.suffix)
        ? context.pos + completion.suffix.length
        : context.pos,
      filter: false,
      options: matched.map((target) => {
        const shortTitle =
          target.title.length > 48 ? `${target.title.slice(0, 47)}…` : target.title;
        return {
          label: `${target.reference} ${target.title}`,
          displayLabel: target.reference,
          detail: shortTitle,
          apply: target.reference,
          type: "text",
        };
      }),
    };
  };
}

