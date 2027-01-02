import type { ChangeSpec, Text } from "@codemirror/state";
import type { LineReadableDoc } from "../editor/word/paperMetrics";
import { captionTitleText } from "../editor/markdown/captionEdit";
import { FIGURE_COLS_COMMENT, stripHtmlCommentsPreserveLayout } from "./markdownComments";
import { recognition, resolveRecognition, type Recognition } from "./recognition";
import { standaloneMarkdownImage } from "./workspaceImages";

export const DEFAULT_FIGURE_COLS = 2;
export const MIN_FIGURE_COLS = 1;
export const MAX_FIGURE_COLS = 6;

const SUPPORTED_IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "avif",
  "tif",
  "tiff",
]);

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/x-ms-bmp": "bmp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/tiff": "tiff",
  "image/tif": "tif",
};

const WINDOWS_RESERVED_STEMS = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

export interface ParsedStandaloneImageLine {
  leading: string;
  trailing: string;
  caption: string;
  rawPath: string;
  destToken: string;
  attrs: string;
  widthSpec: string;
  altFrom: number;
  altTo: number;
  destFrom: number;
  destTo: number;
}

export function parseFigureColsComment(lineText: string): number | null {
  const match = FIGURE_COLS_COMMENT.exec(lineText);
  if (!match) return null;
  const cols = Number(match[1]);
  return Number.isInteger(cols) && cols >= MIN_FIGURE_COLS && cols <= MAX_FIGURE_COLS ? cols : null;
}

export function formatFigureColsComment(cols: number): string {
  const clamped = Math.max(MIN_FIGURE_COLS, Math.min(MAX_FIGURE_COLS, Math.round(cols)));
  return `<!-- figure-cols: ${clamped} -->`;
}

export function findFigureColsLine(
  doc: LineReadableDoc,
  lineNumber: number,
): { lineNumber: number; cols: number } | null {
  if (lineNumber <= 1) return null;
  const prev1 = doc.line(lineNumber - 1).text;
  const direct = parseFigureColsComment(prev1);
  if (direct !== null) return { lineNumber: lineNumber - 1, cols: direct };
  if (prev1.trim() === "" && lineNumber > 2) {
    const prev2 = doc.line(lineNumber - 2).text;
    const spaced = parseFigureColsComment(prev2);
    if (spaced !== null) return { lineNumber: lineNumber - 2, cols: spaced };
  }
  return null;
}

export function buildFigureColsChange(
  doc: Text,
  blockStartPos: number,
  cols: number,
): ChangeSpec {
  const blockLine = doc.lineAt(blockStartPos);
  const comment = formatFigureColsComment(cols);
  const existing = findFigureColsLine(doc, blockLine.number);
  if (existing) {
    const targetLine = doc.line(existing.lineNumber);
    return { from: targetLine.from, to: targetLine.to, insert: comment };
  }
  return { from: blockLine.from, to: blockLine.from, insert: `${comment}\n` };
}

export function parseImageWidthPct(widthSpec?: string | null): number | null {
  if (!widthSpec) return null;
  const match = /^(\d+(?:\.\d+)?)%$/.exec(widthSpec.trim());
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function parseStandaloneImageLine(lineText: string): ParsedStandaloneImageLine | null {
  const leadingLen = lineText.length - lineText.trimStart().length;
  const trimmedStart = lineText.slice(leadingLen);
  const trimmed = trimmedStart.trimEnd();
  const trailing = trimmedStart.slice(trimmed.length);
  const match = standaloneMarkdownImage.exec(trimmed);
  if (!match) return null;
  const caption = match[1];
  const destToken = match[2];
  const attrs = match[3] ?? "";
  const altFrom = leadingLen + 2;
  const altTo = altFrom + caption.length;
  const destFrom = altTo + 2;
  const destTo = destFrom + destToken.length;
  const rawPath = destToken.trim().replace(/^<|>$/g, "");
  const widthSpec = attrs.match(/\bwidth\s*=\s*([^\s,}]+)/i)?.[1]?.replace(/^["']|["']$/g, "") ?? "";
  return {
    leading: lineText.slice(0, leadingLen),
    trailing,
    caption,
    rawPath,
    destToken,
    attrs,
    widthSpec,
    altFrom,
    altTo,
    destFrom,
    destTo,
  };
}

function splitAttributeTokens(rawAttrs: string): string[] {
  const tokens: string[] = [];
  const re = /[^\s=]+=(?:"[^"]*"|'[^']*'|[^\s}]+)|[^\s}]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawAttrs)) !== null) {
    tokens.push(m[0]);
  }
  return tokens;
}

export function updateImageWidthInLine(lineText: string, widthSpec: string | null): string {
  const parsed = parseStandaloneImageLine(lineText);
  if (!parsed) return lineText;
  const cleanedWidth = widthSpec ? widthSpec.trim() : "";
  const existingTokens = splitAttributeTokens(parsed.attrs);
  const kept: string[] = [];
  let replaced = false;
  for (const token of existingTokens) {
    if (/^width\s*=/i.test(token)) {
      if (cleanedWidth && !replaced) {
        kept.push(`width=${cleanedWidth}`);
        replaced = true;
      }
      continue;
    }
    kept.push(token);
  }
  if (cleanedWidth && !replaced) {
    kept.push(`width=${cleanedWidth}`);
  }
  const attrSuffix = kept.length ? `{${kept.join(" ")}}` : "";
  return `${parsed.leading}![${parsed.caption}](${parsed.destToken})${attrSuffix}${parsed.trailing}`;
}

export function sanitizeFigureFileStem(raw: string): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim()
    .slice(0, 120)
    .replace(/\.+$/, "")
    .trim();
  if (!cleaned) return "";
  return WINDOWS_RESERVED_STEMS.has(cleaned.toUpperCase()) ? `${cleaned}_` : cleaned;
}

export function normalizeFsPath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("\\\\?\\")) return trimmed.slice(4).replace(/\\/g, "/");
  if (trimmed.startsWith("\\\\")) return "//" + trimmed.slice(2).replace(/\\/g, "/").replace(/\/+$/, "");
  const unified = trimmed.replace(/\\/g, "/");
  if (/^[a-zA-Z]:\/$/.test(unified) || unified === "/") return unified;
  return unified.replace(/\/+$/, "");
}

export function isAbsoluteFsPath(path: string): boolean {
  const t = path.trim();
  return /^(?:[a-zA-Z]:[\\/]|\\\\|\/\/|\/)/.test(t);
}

function splitPathParts(path: string): { root: string; segments: string[]; caseInsensitive: boolean } {
  const norm = normalizeFsPath(path);
  const drive = /^([a-zA-Z]:)(?:\/(.*))?$/.exec(norm);
  if (drive) {
    const rest = drive[2] ?? "";
    return {
      root: `${drive[1].toUpperCase()}/`,
      segments: rest ? rest.split("/").filter(Boolean) : [],
      caseInsensitive: true,
    };
  }
  const unc = /^(\/\/[^/]+\/[^/]+)(?:\/(.*))?$/.exec(norm);
  if (unc) {
    const rest = unc[2] ?? "";
    return {
      root: `${unc[1]}/`,
      segments: rest ? rest.split("/").filter(Boolean) : [],
      caseInsensitive: true,
    };
  }
  if (norm.startsWith("/")) {
    return {
      root: "/",
      segments: norm.slice(1).split("/").filter(Boolean),
      caseInsensitive: false,
    };
  }
  return {
    root: "",
    segments: norm ? norm.split("/").filter(Boolean) : [],
    caseInsensitive: false,
  };
}

function resolveSegments(segments: string[], rooted: boolean): string[] {
  const stack: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!rooted) {
        stack.push("..");
      }
      continue;
    }
    stack.push(seg);
  }
  return stack;
}

export function dirnameFsPath(path: string): string {
  const { root, segments } = splitPathParts(path);
  const resolved = resolveSegments(segments, Boolean(root));
  if (resolved.length > 0) resolved.pop();
  if (root) return resolved.length ? `${root}${resolved.join("/")}` : root;
  return resolved.join("/");
}

export function joinFsPath(base: string, rel: string): string {
  if (isAbsoluteFsPath(rel)) {
    const { root, segments } = splitPathParts(rel);
    const resolved = resolveSegments(segments, Boolean(root));
    return root ? `${root}${resolved.join("/")}` : resolved.join("/");
  }
  const b = splitPathParts(base);
  const r = splitPathParts(rel);
  const resolved = resolveSegments([...b.segments, ...r.segments], Boolean(b.root));
  return b.root ? `${b.root}${resolved.join("/")}` : resolved.join("/");
}

export function isPathInsideDir(filePath: string, dirPath: string): boolean {
  if (!filePath.trim() || !dirPath.trim()) return false;
  const f = splitPathParts(filePath);
  const d = splitPathParts(dirPath);
  const caseInsensitive = f.caseInsensitive || d.caseInsensitive;
  const eq = (a: string, b: string) => (caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!eq(f.root, d.root)) return false;
  const fSegs = resolveSegments(f.segments, Boolean(f.root));
  const dSegs = resolveSegments(d.segments, Boolean(d.root));
  if (fSegs.length <= dSegs.length) return false;
  for (let i = 0; i < dSegs.length; i++) {
    if (!eq(fSegs[i], dSegs[i])) return false;
  }
  return true;
}

function relativeFsPath(fromDir: string, toFile: string): string | null {
  const a = splitPathParts(fromDir);
  const b = splitPathParts(toFile);
  const caseInsensitive = a.caseInsensitive || b.caseInsensitive;
  const eq = (x: string, y: string) => (caseInsensitive ? x.toLowerCase() === y.toLowerCase() : x === y);
  if (!a.root || !b.root || !eq(a.root, b.root)) return null;
  const fromSegs = resolveSegments(a.segments, true);
  const toSegs = resolveSegments(b.segments, true);
  let common = 0;
  while (common < fromSegs.length && common < toSegs.length && eq(fromSegs[common], toSegs[common])) {
    common++;
  }
  const ups = Array.from({ length: fromSegs.length - common }, () => "..");
  const rest = toSegs.slice(common);
  const joined = [...ups, ...rest].join("/");
  return joined || ".";
}

export function resolveEffectiveFigureDir(
  figureDir: string | undefined,
  workspaceFolders: string[],
  docPath: string,
): string | null {
  const primaryWorkspace = workspaceFolders.find((folder) => folder && folder.trim())?.trim() ?? "";
  const docDir = docPath.trim() ? dirnameFsPath(docPath) : "";
  const configured = figureDir?.trim() ?? "";
  if (configured) {
    if (isAbsoluteFsPath(configured)) return normalizeFsPath(configured);
    if (primaryWorkspace) return joinFsPath(primaryWorkspace, configured);
    if (docDir) return joinFsPath(docDir, configured);
    return null;
  }
  if (primaryWorkspace) return joinFsPath(primaryWorkspace, "figures");
  if (docDir) return joinFsPath(docDir, "figures");
  return null;
}

function wrapMarkdownDestination(path: string): string {
  return /[\s()]/.test(path) ? `<${path}>` : path;
}

export function formatMarkdownImagePath(
  savedAbsPath: string,
  docPath: string,
  workspaceFolders: string[],
): string {
  const normalizedTarget = normalizeFsPath(savedAbsPath);
  const docDir = docPath.trim() ? dirnameFsPath(docPath) : "";

  let formatted = normalizedTarget;
  if (docDir) {
    const insideDocTree = isPathInsideDir(normalizedTarget, docDir);
    const sharedWorkspace = workspaceFolders.find(
      (folder) => folder.trim() && isPathInsideDir(normalizedTarget, folder) && isPathInsideDir(docPath, folder),
    );
    if (insideDocTree || sharedWorkspace) {
      const rel = relativeFsPath(docDir, normalizedTarget);
      if (rel) formatted = rel;
    }
  } else {
    const containingWorkspace = workspaceFolders.find(
      (folder) => folder.trim() && isPathInsideDir(normalizedTarget, folder),
    );
    if (containingWorkspace) {
      const rel = relativeFsPath(containingWorkspace, normalizedTarget);
      if (rel) formatted = rel;
    }
  }

  return wrapMarkdownDestination(formatted);
}

export function extensionFromImageFile(fileName: string, mimeType: string): string {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1).toLowerCase();
    if (SUPPORTED_IMAGE_EXTS.has(ext)) return ext;
  }
  const cleanMime = mimeType.split(";", 1)[0].trim().toLowerCase();
  if (cleanMime && MIME_TO_EXT[cleanMime]) {
    return MIME_TO_EXT[cleanMime];
  }
  return "png";
}

function firstConfigWord(value: string, fallback: string): string {
  return value.split(/[\s,，]+/).map((part) => part.trim()).find(Boolean) || fallback;
}

export function nextFigureCaptionNumber(
  docText: string,
  docPath: string,
  recognitionConfig?: Recognition,
): string {
  const config = resolveRecognition(recognitionConfig);
  const cleanText = stripHtmlCommentsPreserveLayout(docText || "");
  const syntax = recognition(config, cleanText);
  let lastNumber = "";
  for (const line of cleanText.split(/\r?\n/)) {
    const caption = syntax.caption(line);
    if (caption?.kind === "图" && caption.number) {
      lastNumber = caption.number;
    }
  }
  if (lastNumber) {
    const base = lastNumber.replace(/\s*[（(][a-z][）)]\s*$/i, "");
    const match = /^(.*?)(\d+)$/.exec(base);
    if (match) return `${match[1]}${Number(match[2]) + 1}`;
  }
  const separator = Array.from(config.separators || "-")[0] || "-";
  const fileName = (docPath || "").split(/[\\/]/).pop() || "";
  const chapter = /^(\d+)[._ -]/.exec(fileName)?.[1];
  return `${chapter || 1}${separator}1`;
}

export function formatFigureCaption(
  number: string,
  title: string,
  recognitionConfig?: Recognition,
): string {
  const config = resolveRecognition(recognitionConfig);
  const label = firstConfigWord(config.figures, "图");
  const template = config.figureCaptions[0] || "{图号} {标题}";
  const safeTitle = captionTitleText(title.trim());
  return template
    .replace("{图号}", () => `${label} ${number}`)
    .replace("{标题}", () => safeTitle);
}

export function buildPastedFigureLine(params: {
  caption: string;
  imagePath: string;
  widthSpec?: string;
}): string {
  const safeCaption = captionTitleText(params.caption.trim());
  const width = params.widthSpec?.trim();
  const attr = width ? `{width=${width}}` : "";
  return `![${safeCaption}](${params.imagePath})${attr}`;
}

export function stemFromFsPath(path: string): string {
  const base = (path || "").split(/[\\/]/).pop()?.trim() ?? "";
  if (!base) return "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

export function ensureFileExtension(filePath: string, fallbackExt: string): string {
  const trimmed = filePath.trim();
  if (!trimmed) return "";
  const base = trimmed.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1).toLowerCase();
    if (SUPPORTED_IMAGE_EXTS.has(ext)) return trimmed;
  }
  const cleanExt = fallbackExt.replace(/^\.+/, "").toLowerCase() || "png";
  return `${trimmed}.${cleanExt}`;
}

const SUBFIGURE_PANEL_MARKER_RE = /[（(][a-z][）)]/i;

/**
 * Extract the pure title from a figure caption (stripping any leading `图 X-Y`
 * number prefix). Returns `null` for subfigures containing `(a)`/`（a）` panel
 * markers so `<总标题>_a_<子标题>` filenames are never overwritten automatically.
 */
export function extractPureFigureTitle(
  captionText: string,
  recognitionConfig?: Recognition,
): string | null {
  const trimmed = (captionText || "").trim();
  if (!trimmed) return null;
  const syntax = recognition(recognitionConfig);
  const parsed = syntax.caption(`![${trimmed}](probe.png)`);
  if (parsed?.kind === "图") {
    if (parsed.panel || parsed.groupNumber) return null;
    const title = parsed.title.trim();
    return title || null;
  }
  if (SUBFIGURE_PANEL_MARKER_RE.test(trimmed)) return null;
  return trimmed;
}

export function replaceCaptionTitleInLine(
  lineText: string,
  newTitle: string,
  recognitionConfig?: Recognition,
): string {
  const parsed = parseStandaloneImageLine(lineText);
  if (!parsed) return lineText;
  const safeNewTitle = captionTitleText(newTitle.trim());
  if (!safeNewTitle) return lineText;
  const syntax = recognition(recognitionConfig);
  const cap = syntax.caption(lineText.trim());
  let nextCaption = safeNewTitle;
  if (cap?.kind === "图" && cap.title) {
    const idx = parsed.caption.lastIndexOf(cap.title);
    if (idx >= 0) {
      nextCaption =
        parsed.caption.slice(0, idx) +
        safeNewTitle +
        parsed.caption.slice(idx + cap.title.length);
    }
  }
  const attrSuffix = parsed.attrs ? `{${parsed.attrs}}` : "";
  return `${parsed.leading}![${nextCaption}](${parsed.destToken})${attrSuffix}${parsed.trailing}`;
}

export type FigureInsertDirection = "left" | "right" | "above" | "below";

export interface DirectionalFigureInsertion {
  changes: Array<{ from: number; to: number; insert: string }>;
  insertedLineNumber: number;
}

function findContiguousFigureBlock(
  doc: LineReadableDoc & { lines: number },
  targetLineNumber: number,
): { firstLine: number; lastLine: number; imageLines: number[]; existingColsLine: { lineNumber: number; cols: number } | null } {
  const imageLines: number[] = [targetLineNumber];
  let cursor = targetLineNumber - 1;
  while (cursor >= 1) {
    const text = doc.line(cursor).text;
    if (!text.trim()) break;
    if (parseStandaloneImageLine(text)) {
      imageLines.unshift(cursor);
      cursor--;
      continue;
    }
    break;
  }
  cursor = targetLineNumber + 1;
  while (cursor <= doc.lines) {
    const text = doc.line(cursor).text;
    if (!text.trim()) break;
    if (parseStandaloneImageLine(text)) {
      imageLines.push(cursor);
      cursor++;
      continue;
    }
    break;
  }
  const firstLine = imageLines[0];
  const lastLine = imageLines[imageLines.length - 1];
  const existingColsLine = findFigureColsLine(doc, firstLine);
  return { firstLine, lastLine, imageLines, existingColsLine };
}

function findSubfigureGroupRange(
  doc: LineReadableDoc & { lines: number },
  targetLineNumber: number,
  recognitionConfig?: Recognition,
): { firstLine: number; lastLine: number } | null {
  const syntax = recognition(recognitionConfig);
  const targetCap = syntax.caption(doc.line(targetLineNumber).text);
  if (targetCap?.kind !== "图" || !targetCap.groupNumber) return null;
  const groupNumber = targetCap.groupNumber;

  let firstLine = targetLineNumber;
  let cursor = targetLineNumber - 1;
  while (cursor >= 1) {
    const text = doc.line(cursor).text;
    if (!text.trim()) {
      cursor--;
      continue;
    }
    const cap = syntax.caption(text);
    if (parseStandaloneImageLine(text) && cap?.kind === "图" && cap.groupNumber === groupNumber) {
      firstLine = cursor;
      cursor--;
      continue;
    }
    break;
  }

  // Delegate end-of-group (including the trailing `![图 X-Y 总标题]` line) to
  // `syntax.figureGroup` so boundaries match `documentBlocks` exactly.
  const slice: string[] = [];
  for (let ln = firstLine; ln <= doc.lines && slice.length < 60; ln++) {
    const text = doc.line(ln).text;
    slice.push(text);
    if (/^!\[[^\]]+\]$/.test(text.trim())) break;
  }
  const group = syntax.figureGroup(slice, 0);
  if (group) {
    return { firstLine, lastLine: firstLine + group.end };
  }
  return null;
}

/**
 * Build document edits for inserting a dashed placeholder image line to the
 * left, right, above, or below an existing figure line. Left/right insertions
 * maintain `<!-- figure-cols: N -->` above the contiguous block so images lay
 * out horizontally without rewriting captions to `(a)/(b)` syntax.
 */
export function buildDirectionalFigureInsertion(
  doc: Text,
  targetLineNumber: number,
  direction: FigureInsertDirection,
  placeholderCaption: string,
  recognitionConfig?: Recognition,
): DirectionalFigureInsertion | null {
  if (targetLineNumber < 1 || targetLineNumber > doc.lines) return null;
  const targetLine = doc.line(targetLineNumber);
  if (!parseStandaloneImageLine(targetLine.text)) return null;

  const placeholderLine = buildPastedFigureLine({
    caption: placeholderCaption,
    imagePath: "",
  });
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  let linesAddedBeforeInsert = 0;

  if (direction === "left" || direction === "right") {
    const block = findContiguousFigureBlock(doc, targetLineNumber);
    const currentCols = block.existingColsLine?.cols ?? 1;
    const nextCols = Math.min(MAX_FIGURE_COLS, Math.max(2, currentCols + 1));
    const comment = formatFigureColsComment(nextCols);

    if (block.existingColsLine) {
      const commentLine = doc.line(block.existingColsLine.lineNumber);
      if (commentLine.text !== comment) {
        changes.push({ from: commentLine.from, to: commentLine.to, insert: comment });
      }
    } else {
      const firstLineObj = doc.line(block.firstLine);
      changes.push({ from: firstLineObj.from, to: firstLineObj.from, insert: `${comment}\n` });
      linesAddedBeforeInsert += 1;
    }

    if (direction === "left") {
      changes.push({
        from: targetLine.from,
        to: targetLine.from,
        insert: `${placeholderLine}\n`,
      });
      return {
        changes,
        insertedLineNumber: targetLineNumber + linesAddedBeforeInsert,
      };
    }

    changes.push({
      from: targetLine.to,
      to: targetLine.to,
      insert: `\n${placeholderLine}`,
    });
    return {
      changes,
      insertedLineNumber: targetLineNumber + linesAddedBeforeInsert + 1,
    };
  }

  // Above / Below: insert a standalone placeholder outside any `(a)/(b)` figure
  // group or contiguous `figure-cols` block so existing groups are never split.
  const subGroup = findSubfigureGroupRange(doc, targetLineNumber, recognitionConfig);
  const contig = findContiguousFigureBlock(doc, targetLineNumber);
  const rawFirst = subGroup ? subGroup.firstLine : contig.firstLine;
  const rawLast = subGroup ? subGroup.lastLine : contig.lastLine;
  const colsAbove = findFigureColsLine(doc, rawFirst);
  const anchorFirst = colsAbove ? colsAbove.lineNumber : rawFirst;

  if (direction === "above") {
    const anchorLine = doc.line(anchorFirst);
    changes.push({
      from: anchorLine.from,
      to: anchorLine.from,
      insert: `${placeholderLine}\n\n`,
    });
    return {
      changes,
      insertedLineNumber: anchorFirst,
    };
  }

  const anchorLine = doc.line(rawLast);
  changes.push({
    from: anchorLine.to,
    to: anchorLine.to,
    insert: `\n\n${placeholderLine}`,
  });
  return {
    changes,
    insertedLineNumber: rawLast + 2,
  };
}

/**
 * Build document edits to delete a single standalone image line (or placeholder)
 * without touching files on disk. Maintains or removes `<!-- figure-cols: N -->`
 * above a contiguous multi-column block and collapses one adjacent blank line
 * when deleting a standalone image.
 */
export function buildFigureDeletion(
  doc: Text,
  targetLineNumber: number,
): Array<{ from: number; to: number; insert: string }> | null {
  if (targetLineNumber < 1 || targetLineNumber > doc.lines) return null;
  const targetLine = doc.line(targetLineNumber);
  if (!parseStandaloneImageLine(targetLine.text)) return null;

  const block = findContiguousFigureBlock(doc, targetLineNumber);
  const removeLineRange = (ln: number): { from: number; to: number; insert: string } => {
    const line = doc.line(ln);
    if (doc.lines === 1) return { from: 0, to: doc.length, insert: "" };
    if (ln < doc.lines) return { from: line.from, to: line.to + 1, insert: "" };
    const prev = doc.line(ln - 1);
    return { from: prev.to, to: line.to, insert: "" };
  };

  if (block.existingColsLine && block.imageLines.length > 1) {
    const changes: Array<{ from: number; to: number; insert: string }> = [];
    const remaining = block.imageLines.length - 1;
    const commentLine = doc.line(block.existingColsLine.lineNumber);
    if (remaining <= 1) {
      changes.push(removeLineRange(block.existingColsLine.lineNumber));
    } else if (block.existingColsLine.cols > remaining) {
      changes.push({
        from: commentLine.from,
        to: commentLine.to,
        insert: formatFigureColsComment(remaining),
      });
    }
    changes.push(removeLineRange(targetLineNumber));
    return changes;
  }

  // Standalone figure line (optionally with an orphaned `figure-cols` comment above).
  let from: number;
  let to: number;
  if (doc.lines === 1) {
    from = 0;
    to = doc.length;
  } else if (targetLineNumber < doc.lines) {
    const nextLine = doc.line(targetLineNumber + 1);
    if (!nextLine.text.trim() && targetLineNumber + 1 < doc.lines) {
      from = targetLine.from;
      to = nextLine.to + 1;
    } else if (!nextLine.text.trim() && targetLineNumber > 1) {
      from = doc.line(targetLineNumber - 1).to;
      to = nextLine.to;
    } else {
      from = targetLine.from;
      to = targetLine.to + 1;
    }
  } else {
    const prevLine = doc.line(targetLineNumber - 1);
    if (!prevLine.text.trim() && targetLineNumber - 1 > 1) {
      from = doc.line(targetLineNumber - 2).to;
      to = targetLine.to;
    } else {
      from = prevLine.to;
      to = targetLine.to;
    }
  }

  const changes: Array<{ from: number; to: number; insert: string }> = [];
  if (block.existingColsLine && block.imageLines.length === 1) {
    const commentLine = doc.line(block.existingColsLine.lineNumber);
    if (commentLine.to < from) {
      changes.push(removeLineRange(block.existingColsLine.lineNumber));
    }
  }
  changes.push({ from, to, insert: "" });
  return changes;
}

const LAST_FIGURE_SAVE_DIR_KEY = "pagella:lastFigureSaveDir";
let memoryLastFigureSaveDir = "";

export function getLastFigureSaveDir(docPath: string, workspaceFolders: string[]): string {
  if (memoryLastFigureSaveDir) return memoryLastFigureSaveDir;
  try {
    const stored = globalThis.localStorage?.getItem(LAST_FIGURE_SAVE_DIR_KEY);
    if (stored && stored.trim()) {
      memoryLastFigureSaveDir = stored.trim();
      return memoryLastFigureSaveDir;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  const docDir = docPath.trim() ? dirnameFsPath(docPath) : "";
  if (docDir) return docDir;
  const firstWorkspace = workspaceFolders.find((folder) => folder && folder.trim())?.trim() ?? "";
  return firstWorkspace ? normalizeFsPath(firstWorkspace) : "";
}

export function setLastFigureSaveDir(dirPath: string): void {
  const norm = normalizeFsPath(dirPath);
  if (!norm) return;
  memoryLastFigureSaveDir = norm;
  try {
    globalThis.localStorage?.setItem(LAST_FIGURE_SAVE_DIR_KEY, norm);
  } catch {
    // Ignore restricted storage environments.
  }
}
