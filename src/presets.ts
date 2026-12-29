import rawDefaultMasterPreset from "../engine/default_preset.json";
import type { AppSettings, HeadingStyle, MdToWordRules } from "./types";

export const DEFAULT_MASTER_PRESET_ID = "default_master";

/** UI and Python export share this program-owned default master definition. */
const DEFAULT_MASTER_PRESET = rawDefaultMasterPreset as unknown as MdToWordRules;

export const LEGACY_BUILTIN_MD_PRESET_IDS = [
  "modern_minimal",
  "academic_paper",
  "official_doc",
  "obsidian_publish",
];

const cloneValue = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Merge persisted/imported data onto a known-good rules shape. Only keys owned by
 * the current schema survive, so legacy fields such as `reference_docx` and
 * `bottom_border` can never re-enter runtime state from old JSON.
 */
function mergeKnownShape<T>(base: T, override: unknown): T {
  if (Array.isArray(base)) {
    return cloneValue(Array.isArray(override) ? override : base) as T;
  }
  if (isPlainObject(base)) {
    const source = isPlainObject(override) ? override : {};
    const out: Record<string, unknown> = {};
    for (const [key, baseValue] of Object.entries(base)) {
      out[key] = Object.prototype.hasOwnProperty.call(source, key)
        ? mergeKnownShape(baseValue, source[key])
        : cloneValue(baseValue);
    }
    return out as T;
  }
  return (override === undefined || override === null ? base : override) as T;
}

export function createDefaultMasterPreset(): MdToWordRules {
  return cloneValue(DEFAULT_MASTER_PRESET);
}

/** State v6 and older persisted the built-in default before line spacing became the default unit. */
function applyLineSpacingUnits(preset: MdToWordRules): void {
  const switchToLines = (cfg: {
    space_before_unit?: "pt" | "lines";
    space_after_unit?: "pt" | "lines";
  }) => {
    cfg.space_before_unit = "lines";
    cfg.space_after_unit = "lines";
  };
  switchToLines(preset.body);
  switchToLines(preset.image);
  preset.headings.forEach(switchToLines);
  if (preset.table_caption) switchToLines(preset.table_caption);
  if (preset.figure_caption) switchToLines(preset.figure_caption);
}

export const BUILTIN_MD_TO_WORD_PRESETS: MdToWordRules[] = [createDefaultMasterPreset()];

export function isBuiltinMdPreset(preset: Pick<MdToWordRules, "preset_id">): boolean {
  return preset.preset_id === DEFAULT_MASTER_PRESET_ID;
}

/** Normalize a saved/imported preset without carrying external-file bindings forward. */
export function normalizeMdToWordRules(
  input: Partial<MdToWordRules> | Record<string, unknown> | null | undefined,
  fallback: MdToWordRules = createDefaultMasterPreset()
): MdToWordRules {
  const normalized = mergeKnownShape(cloneValue(fallback), input);
  normalized.table.style = normalized.table.style === "grid" ? "grid" : "three_line";
  const fallbackHeadings = createDefaultMasterPreset().headings;
  if (!Array.isArray(normalized.headings) || normalized.headings.length === 0) {
    normalized.headings = fallbackHeadings;
  } else {
    normalized.headings = normalized.headings.map((heading: HeadingStyle, index: number) => {
      const matchingDefault =
        fallbackHeadings.find((h) => h.level === heading.level) || fallbackHeadings[index] || fallbackHeadings[0];
      return mergeKnownShape(cloneValue(matchingDefault), heading);
    });
  }
  // Legacy presets only stored point values. If an imported preset omits the
  // unit fields, default those sides to fixed points instead of inheriting
  // whichever unit the currently active preset happened to use.
  const rawInput = isPlainObject(input) ? input : {};
  for (const key of ["table_caption", "figure_caption"] as const) {
    const caption = normalized[key];
    if (!caption) continue;
    const rawCaption = isPlainObject(rawInput[key]) ? rawInput[key] : {};
    if (rawCaption.space_before_unit !== "lines" && rawCaption.space_before_unit !== "pt") {
      caption.space_before_unit = "pt";
    }
    if (rawCaption.space_after_unit !== "lines" && rawCaption.space_after_unit !== "pt") {
      caption.space_after_unit = "pt";
    }
    if (rawCaption.space_before_lines === undefined) caption.space_before_lines = 0.5;
    if (rawCaption.space_after_lines === undefined) caption.space_after_lines = 0.5;
  }
  if (!normalized.preset_id) normalized.preset_id = `custom_${Date.now()}`;
  return normalized;
}

/** Base fallback used by preview before persisted presets have hydrated. */
export function createBaseMdToWordRules(): MdToWordRules {
  return createDefaultMasterPreset();
}

/**
 * Hydrate persisted presets:
 * - the program-generated default master is always available;
 * - the previously imported “母版” preset is adopted as this installation's default;
 * - legacy external .docx bindings are dropped from every other preset.
 */
export function normalizePersistedMdToWordPresets(
  rawPresets: unknown,
  stateVersion: number,
  persistedActiveId: string
): { presets: MdToWordRules[]; activeMdToWordPresetId: string } {
  const builtin = createDefaultMasterPreset();
  let migratedDefault: MdToWordRules | null = null;
  const customPresets: MdToWordRules[] = [];
  let activeId = persistedActiveId || DEFAULT_MASTER_PRESET_ID;

  if (Array.isArray(rawPresets)) {
    for (const raw of rawPresets) {
      if (!isPlainObject(raw) || typeof raw.preset_id !== "string" || !raw.preset_id) continue;
      const hadLegacyBinding =
        typeof raw.reference_docx === "string" && raw.reference_docx.trim().length > 0;
      if (stateVersion < 2 && !hadLegacyBinding && LEGACY_BUILTIN_MD_PRESET_IDS.includes(raw.preset_id)) {
        continue;
      }

      const normalized = normalizeMdToWordRules(raw);
      const isPriorDefault =
        normalized.preset_id === DEFAULT_MASTER_PRESET_ID ||
        (normalized.preset_id === "academic_paper" &&
          hadLegacyBinding &&
          String(raw.name || "").trim() === "母版");

      if (isPriorDefault) {
        if (stateVersion < 7) {
          applyLineSpacingUnits(normalized);
        }
        if (!migratedDefault) {
          migratedDefault = {
            ...normalized,
            preset_id: DEFAULT_MASTER_PRESET_ID,
            name: builtin.name,
            description: builtin.description,
          };
        }
        if (activeId === raw.preset_id) activeId = DEFAULT_MASTER_PRESET_ID;
      } else if (!customPresets.some((preset) => preset.preset_id === normalized.preset_id)) {
        customPresets.push(normalized);
      }
    }
  }

  const presets = [migratedDefault || builtin, ...customPresets];
  if (!presets.some((preset) => preset.preset_id === activeId)) {
    activeId = DEFAULT_MASTER_PRESET_ID;
  }
  return { presets, activeMdToWordPresetId: activeId };
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  colorScheme: "neutral",
  locale: "system",
  showLineNumbers: true,
  autoSave: false,
  defaultEditorFontSize: 14,
  stripExportSpaces: true,
  multiPagePreview: true,
  highlightPreviewActiveLine: true,
  centerCaretOnInput: true,
  caretAnchorPercent: 30,
  keybindings: {},
  downloadMirrorPrefix: "",
  autoCheckUpdates: true,
  pythonPath: "",
  pandocPath: "",
};
