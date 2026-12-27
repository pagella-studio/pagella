import {
  bibliographySlot,
  recognition,
  referenceIssues,
  resolveRecognition,
  type Recognition,
} from "../utils/recognition";
import {
  buildEmptyReference,
  extractReferenceTargets,
  unresolvedReferenceLines,
  type ReferencePickerMode,
} from "../utils/crossReferences";
import type { ReferenceProvider } from "./pluginManager";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchReferenceCompletion(
  textBeforeCursor: string,
  config?: Recognition,
  mode?: ReferencePickerMode
): { startOffset: number; query: string; mode: ReferencePickerMode; suffix: string } | null {
  const resolved = resolveRecognition(config);
  let best: { startOffset: number; query: string; prefixLength: number; mode: ReferencePickerMode; suffix: string } | null = null;
  const templates = [
    ...(mode === "bibliography" ? [] : resolved.references.map((template) => ({ template, marker: "{引用}", mode: "caption" as const }))),
    ...(mode === "caption" ? [] : [{ template: resolved.bibliographyReference, marker: bibliographySlot, mode: "bibliography" as const }]),
  ];
  for (const { template, marker, mode: templateMode } of templates) {
    const markerIndex = template.indexOf(marker);
    if (markerIndex < 0) continue;
    const rawPrefix = template.slice(0, markerIndex);
    const corePrefix = rawPrefix.replace(/[ \t]+$/, "");
    if (!corePrefix) continue;
    const suffix = template.slice(markerIndex + marker.length);
    const closing = suffix ? suffix[0] : "";
    const queryPattern = closing
      ? `[^${escapeRegex(closing)}\\r\\n]*`
      : `[^\\r\\n]*`;
    const match = textBeforeCursor.match(
      new RegExp(`${escapeRegex(corePrefix)}[ \\t]*(${queryPattern})$`)
    );
    if (!match) continue;
    const startOffset = textBeforeCursor.length - match[0].length;
    if (!best || corePrefix.length > best.prefixLength) {
      best = { startOffset, query: match[1], prefixLength: corePrefix.length, mode: templateMode, suffix };
    }
  }
  return best;
}

/**
 * All cross-reference behavior is contributed by the cross-reference plugin
 * through this provider. Preview components, export validation and the Python
 * conversion payload consume it without importing recognition code directly.
 */
export function createCrossReferenceProvider(): ReferenceProvider {
  return {
    createSyntax: (config, source) => recognition(config, source),
    validate: (docs, config, math) => referenceIssues(docs, config, math),
    getExportRecognition: (config) => ({
      ...resolveRecognition(config),
      enabled: true,
    }),
    matchCompletionInput: (textBeforeCursor, config, mode) =>
      matchReferenceCompletion(textBeforeCursor, config, mode),
    extractTargets: (markdown, config, docPath) =>
      extractReferenceTargets(markdown, config, docPath),
    buildPlaceholder: buildEmptyReference,
    unresolvedLines: unresolvedReferenceLines,
  };
}
