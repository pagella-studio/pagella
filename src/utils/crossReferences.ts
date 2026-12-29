import { t } from "../i18n/index.ts";
import { bibliographySlot, defaults, figureGroupKey, recognition, resolveRecognition, type Recognition } from "./recognition";
import { stripHtmlCommentsPreserveLayout } from "./markdownComments";

export type ReferenceTargetKind = "figure" | "table" | "equation" | "section" | "bibliography";
export type ReferencePickerMode = "caption" | "bibliography";

export interface ReferenceWarning {
  kind: "placeholder" | "missing";
  from: number;
  to: number;
  raw: string;
}

export type ReferenceWarnings = ReadonlyMap<number, readonly ReferenceWarning[]>;

export interface ReferenceTarget {
  id: string;
  kind: ReferenceTargetKind;
  kindLabel: string;
  number: string;
  title: string;
  reference: string;
  line: number;
  implicit?: boolean;
}

export interface SearchableReferenceTarget extends ReferenceTarget {
  groupLabel?: string;
}

const KIND_SEARCH_LABEL: Record<ReferenceTargetKind, string> = {
  figure: "图",
  table: "表",
  equation: "式",
  section: "节",
  bibliography: "文献",
};

const KIND_SEARCH_ALIASES: Record<ReferenceTargetKind, string> = {
  figure: "图 figure fig",
  table: "表 table tab",
  equation: "式 equation eq",
  section: "节 section sec",
  bibliography: "文献 reference ref citation bibliography",
};

function compactSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s$*_`~]/g, "");
}

function compactNumber(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s()（）\[\]]/g, "")
    .replace(/[—–]/g, "-");
}

/**
 * Relevance search for the Ctrl+R picker.
 *
 * By default only the target itself (title, number, type and generated
 * reference) participates. The file path is deliberately excluded: otherwise
 * searching a topic such as “油套环空” would return every target in a file
 * whose name happens to contain that topic. An explicit `file:2.4_` (or
 * `文件:2.4_`) prefix restricts the candidates to matching workspace files;
 * any remaining words are then matched against the target fields.
 */
export function searchReferenceTargets<T extends SearchableReferenceTarget>(
  targets: T[],
  query: string
): T[] {
  const raw = query.trim().toLowerCase();
  if (!raw) return targets;

  let text = raw;
  let fileFilter = "";
  const fileMatch = raw.match(/^(?:file|文件)\s*[:：]\s*(.*)$/);
  if (fileMatch) {
    const rest = fileMatch[1].trim().split(/\s+/).filter(Boolean);
    fileFilter = compactSearchText(rest.shift() || "");
    text = rest.join(" ");
  }

  let pool = targets;
  if (fileFilter) {
    pool = targets.filter((target) =>
      compactSearchText(target.groupLabel || "").includes(fileFilter)
    );
    if (!text) return pool;
  }

  const terms = text.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return pool;
  const phrase = compactSearchText(text);
  const scored: Array<{ target: T; score: number; index: number }> = [];

  pool.forEach((target, index) => {
    const title = compactSearchText(target.title);
    const number = compactNumber(target.number);
    const kind = `${KIND_SEARCH_ALIASES[target.kind]} ${target.kindLabel}`
      .toLowerCase()
      .replace(/\s+/g, " ");
    const reference = compactSearchText(target.reference);
    let total = 0;
    let allTermsMatch = true;

    for (const term of terms) {
      const compactTerm = compactSearchText(term);
      let score = 0;
      if (title === compactTerm) score += 200;
      else if (title.startsWith(compactTerm)) score += 120;
      else if (title.includes(compactTerm)) score += 80;

      const compactTermNumber = compactNumber(term);
      if (number === compactTermNumber) score += 95;
      else if (number.includes(compactTermNumber)) score += 55;

      if (
        kind === term ||
        kind.split(" ").includes(term) ||
        KIND_SEARCH_LABEL[target.kind] === term
      ) {
        score += 45;
      }
      if (reference.includes(compactTerm)) score += 25;
      if (score === 0) {
        allTermsMatch = false;
        break;
      }
      total += score;
    }

    if (!allTermsMatch) return;
    if (phrase && title.includes(phrase)) total += 80;
    scored.push({ target, score: total, index });
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.target);
}

function configWords(value: string): string[] {
  return value.split(/[\s,，]+/).map((part) => part.trim()).filter(Boolean);
}

function preferredLabel(value: string, preferred: string): string {
  const words = configWords(value);
  const hit = words.find((word) => word.replace(/\.$/, "").toLowerCase() === preferred);
  return hit ? hit.replace(/\.$/, "") : (words[0] || preferred).replace(/\.$/, "");
}

export interface EmptyReferenceTemplate {
  text: string;
  cursorOffset: number;
}

/**
 * Build the "new placeholder" entry from the user's first configured reference
 * template. `[@ {引用}]` becomes the empty token `[@ ]` with the caret between
 * the space and the closing bracket.
 */
export function buildEmptyReference(config?: Recognition, mode: ReferencePickerMode = "caption"): EmptyReferenceTemplate {
  const resolved = resolveRecognition(config);
  const template = mode === "bibliography"
    ? resolved.bibliographyReference
    : resolved.references[0] || defaults.references[0];
  const marker = mode === "bibliography" ? bibliographySlot : "{引用}";
  const index = template.indexOf(marker);
  if (index < 0) return { text: template, cursorOffset: template.length };
  return {
    text: template.replace(marker, ""),
    cursorOffset: index,
  };
}

const bibliographyHeading = /^(?:\d+(?:\.\d+)*[.、]?\s+)?(?:参考文献|references|bibliography|works cited)\s*#*$/i;
const bibliographyFile = /^(?:\d+[_. -]+)?(?:参考文献|references|bibliography|works[-_ ]cited)\.(?:md|markdown)$/i;

function visitReferenceLines(source: string, visit: (raw: string, line: number, inMath: boolean) => void) {
  let fence = "";
  let displayMath = false;
  let frontMatter = /^---\r?\n/.test(source);
  source.split(/\r?\n/).forEach((raw, index) => {
    const trimmed = raw.trim();
    if (frontMatter) {
      if (index > 0 && /^(---|\.\.\.)$/.test(trimmed)) frontMatter = false;
      return;
    }
    const delimiter = raw.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (delimiter?.startsWith(fence) && raw.slice(raw.indexOf(delimiter) + delimiter.length).trim() === "") fence = "";
      return;
    }
    if (delimiter && !displayMath) {
      fence = delimiter;
      return;
    }
    const inMath = displayMath || trimmed.startsWith("$$");
    if (inMath && (trimmed.match(/\$\$/g) || []).length % 2) displayMath = !displayMath;
    visit(raw, index + 1, inMath);
  });
}

export function unresolvedReferenceLines(
  markdown: string,
  config: Recognition | undefined,
  targets: ReferenceTarget[],
  indexReady: boolean,
  localTargets: ReferenceTarget[]
): ReferenceWarnings {
  const source = stripHtmlCommentsPreserveLayout(markdown, true);
  const originalLines = source === markdown ? null : markdown.split(/\r?\n/);
  const syntax = recognition(config, source);
  const available = new Set(targets.map((target) =>
    KIND_SEARCH_LABEL[target.kind] + target.number.replace(/[—–]/g, "-")
  ));
  const splitFigureGroups = new Set(Array.from(available, figureGroupKey));
  const lines = new Map<number, ReferenceWarning[]>();
  const bibliographyEntries = new Set(localTargets.filter((target) => target.kind === "bibliography").map((target) => target.line));
  visitReferenceLines(source, (raw, line, inMath) => {
    if (inMath || bibliographyEntries.has(line)) return;
    const warnings: ReferenceWarning[] = [];
    const seen = new Set<string>();
    for (const token of syntax.referenceTokens(raw, originalLines?.[line - 1] ?? raw)) {
      const span = `${token.from}:${token.to}`;
      if (seen.has(span)) continue;
      const group = token.key ? figureGroupKey(token.key) : undefined;
      const hasCompositeFigure = group && !splitFigureGroups.has(group) && available.has(group);
      const kind = token.key === null ? "placeholder" :
        indexReady && !available.has(token.key) && !hasCompositeFigure ? "missing" : null;
      if (!kind) continue;
      seen.add(span);
      warnings.push({ kind, from: token.from, to: token.to, raw: token.raw });
    }
    if (warnings.length) lines.set(line, warnings);
  });
  return lines;
}

/**
 * Extract the targets that already exist in one Markdown document and build the
 * exact reference tokens understood by the current recognition templates.
 * The scan mirrors `referenceIssues`: front matter, fenced code and display
 * math are handled explicitly so commented-out captions never become options.
 */
export function extractReferenceTargets(
  markdown: string,
  config?: Recognition,
  docPath = ""
): ReferenceTarget[] {
  const resolved = resolveRecognition(config);
  const source = stripHtmlCommentsPreserveLayout(markdown);
  const sourceLines = source.split(/\r?\n/);
  const syntax = recognition(resolved, source);
  const figureLabel = preferredLabel(resolved.figures, "图");
  const tableLabel = preferredLabel(resolved.tables, "表");
  const equationLabel = preferredLabel(resolved.equations, "式");
  const referenceTemplate = resolved.references[0] || defaults.references[0];

  const makeReference = (kind: ReferenceTargetKind, number: string) => {
    if (kind === "bibliography") return resolved.bibliographyReference.replace(bibliographySlot, number);
    const token =
      kind === "section"
        ? `节 ${number}`
        : kind === "equation"
          ? `${equationLabel}（${number}）`
          : `${kind === "figure" ? figureLabel : tableLabel} ${number}`;
    return referenceTemplate.replace(/\{引用\}/g, token);
  };

  const targets: ReferenceTarget[] = [];
  const figureGroups = new Map<string, {number: string; title: string; line: number}>();
  const exactFigures = new Set<string>();
  const pushTarget = (
    kind: ReferenceTargetKind,
    kindLabel: string,
    number: string,
    title: string,
    line: number,
    implicit?: boolean
  ) => {
    const cleanNumber = number.trim();
    if (!cleanNumber) return;
    targets.push({
      id: `${kind}:${cleanNumber}:${line}:${targets.length}`,
      kind,
      kindLabel,
      number: cleanNumber,
      title: title.trim(),
      reference: makeReference(kind, cleanNumber),
      line,
      ...(implicit ? { implicit: true } : {}),
    });
  };

  const fileName = docPath.split(/[\\/]/).pop() || "";
  const fileMatch = fileName.match(/^(\d+\.\d+)[_ -]+/);
  const fileNumber = fileMatch?.[1];
  let hasMatchingHeading = false;
  let bibliographyLevel = 0;
  const isBibliographyFile = bibliographyFile.test(fileName);
  visitReferenceLines(source, (raw, line, inMath) => {
    const trimmed = raw.trim();
    if (inMath) {
      for (const match of trimmed.matchAll(/\\tag\*?\{([^{}]+)\}/g)) {
        const number = match[1].replace(/[()（）]/g, "").trim();
        if (number) pushTarget("equation", t("editor.crossRef.kind.equation"), number, t("editor.crossRef.numberedEquation"), line);
      }
      return;
    }

    const headingLevel = raw.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
    if (headingLevel) {
      const level = headingLevel[1].length;
      if (bibliographyHeading.test(headingLevel[2])) bibliographyLevel = level;
      else if (bibliographyLevel && level <= bibliographyLevel) bibliographyLevel = 0;
    }
    const definition = syntax.bibliographyDefinition(raw);
    if (definition) {
      pushTarget("bibliography", t("editor.crossRef.bibliography"), definition.number, definition.content, line);
      return;
    }
    const entry = raw.match(/^ {0,3}\[\^([0-9]+)\]:[ \t]*(.*)$/) ||
      ((bibliographyLevel || isBibliographyFile)
        ? raw.match(/^ {0,3}(?:[-*+]\s+)?(?:\[([0-9]+)\]|［([0-9]+)］|([0-9]+)[.)、])[ \t]*(\S.*)$/)
        : null);
    if (entry) {
      const number = entry[1] || entry[2] || entry[3];
      pushTarget("bibliography", t("editor.crossRef.bibliography"), number, entry.at(-1)?.trim() || t("editor.crossRef.bibliographyItem", { number }), line);
      return;
    }

    const heading = trimmed.match(/^#{1,6}\s+(\d+(?:\.\d+)+)(?=\s|[、.]\s)(.*)$/);
    if (heading) {
      const number = heading[1];
      if (fileNumber && number === fileNumber) hasMatchingHeading = true;
      const title = heading[2]
        .trim()
        .replace(/\s+#+\s*$/, "")
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[*_`~]/g, "")
        .trim();
      pushTarget("section", t("editor.crossRef.kind.section"), number, title || t("editor.crossRef.section"), line);
      return;
    }

    const caption = syntax.caption(raw);
    if (caption) {
      const isFigure = caption.kind === "图";
      if (caption.groupNumber) {
        const number = caption.groupNumber.replace(/[—–]/g, "-");
        if (!figureGroups.has(number)) {
          const group = syntax.figureGroup(sourceLines, line - 1);
          figureGroups.set(number, {
            number: caption.groupNumber,
            title: group?.title || t("editor.crossRef.figureGroup"),
            line: group?.title ? group.end + 1 : line,
          });
        }
      } else if (isFigure) {
        exactFigures.add(caption.number.replace(/[—–]/g, "-"));
      }
      pushTarget(
        isFigure ? "figure" : "table",
        isFigure ? figureLabel : tableLabel,
        caption.number,
        caption.title,
        line
      );
    }
  });
  for (const [key, {number, title, line}] of figureGroups) {
    if (!exactFigures.has(key)) pushTarget("figure", figureLabel, number, title, line);
  }

  if (fileNumber && !hasMatchingHeading) {
    const stem = fileName.replace(/\.(?:md|markdown)$/i, "").replace(/^\d+\.\d+[_ -]+/, "");
    const title = stem.replace(/[_-]+/g, " ").trim() || t("editor.crossRef.section");
    pushTarget("section", t("editor.crossRef.kind.section"), fileNumber, title, 1, true);
  }

  return targets;
}
