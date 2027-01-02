import type { SavedDockGroup } from "./utils/workspaceDockLayout";
import type { EditorView } from "@codemirror/view";
import type { ReactNode } from "react";

export type ConversionDirection = "md_to_docx";
export type ThemeMode = "system" | "light" | "dark";
export type ColorSchemeId = "neutral" | "sage" | "folio" | "indigo";
export type LocaleMode = "system" | "zh-CN" | "en";
export type ResolvedLocale = "zh-CN" | "en";
export type NavTab = "workspace" | "settings" | `plugin:${string}`;
export type ViewMode = "stacked" | "editor";
export type WorkspacePaneCount = 1 | 2 | 3;

export interface WorkspaceNode {
  path: string;
  name: string;
  is_dir: boolean;
  ext?: string | null;
  children: WorkspaceNode[];
}

export interface EditorTab {
  id: string;
  dockId?: string;
  path: string;
  name: string;
  stem: string;
  ext: string;
  direction: ConversionDirection;
  outputPath: string;
  content: string;
  savedContent: string;
  /**
   * Content observed before an external process (for example Columbia's CLI)
   * rewrote the file and the editor reloaded it. Retained so the inline diff
   * can still review that external change after `content === savedContent`.
   */
  diffBaseContent?: string;
  dirty: boolean;
  loading?: boolean;
  isVirtual?: boolean;
}

export type SpacingUnit = "pt" | "lines";

export interface HeadingStyle {
  level: number;
  size_pt: number;
  color: string;
  bold: boolean;
  space_before_pt: number;
  space_before_unit?: SpacingUnit;
  space_before_lines?: number;
  space_after_pt: number;
  space_after_unit?: SpacingUnit;
  space_after_lines?: number;
  page_break_before: boolean;
  cn_font?: string;
  en_font?: string;
  align?: "left" | "center" | "right" | "justify";
}

export interface TableCaptionStyle {
  cn_font: string;
  en_font: string;
  font_size_pt: number;
  color: string;
  align: "left" | "center" | "right" | "justify";
  space_before_pt: number;
  space_before_unit?: SpacingUnit;
  space_before_lines?: number;
  space_after_pt: number;
  space_after_unit?: SpacingUnit;
  space_after_lines?: number;
}

export interface WordMathRules {
  inline_enabled: boolean;
  block_enabled: boolean;
  font: string;
  block_follow_body_size: boolean;
  block_size_pt: number;
  block_align: "left" | "center" | "right";
}

export interface MdToWordRules {
  recognition?: import("./utils/recognition").Recognition;
  preset_id: string;
  name: string;
  description?: string;
  page: {
    size: "A4" | "Letter" | "B5";
    orientation: "portrait" | "landscape";
    margin_top_cm: number;
    margin_bottom_cm: number;
    margin_left_cm: number;
    margin_right_cm: number;
  };
  fonts: {
    cn_font: string;
    en_font: string;
    mono_font: string;
  };
  body: {
    font_size_pt: number;
    color: string;
    line_spacing: number;
    space_before_pt?: number;
    space_before_unit?: SpacingUnit;
    space_before_lines?: number;
    space_after_pt: number;
    space_after_unit?: SpacingUnit;
    space_after_lines?: number;
    first_line_indent_chars: number;
    align: "left" | "center" | "right" | "justify";
  };
  headings: HeadingStyle[];
  heading_auto_number: boolean;
  table: {
    style: "three_line" | "grid";
    header_bg: string;
    header_text: string;
    stripe_bg: string;
    border_color: string;
    cn_font?: string;
    en_font?: string;
    font_size_pt: number;
    align?: "left" | "center" | "right";
    full_width: boolean;
  };
  table_caption?: TableCaptionStyle;
  blockquote: {
    border_color: string;
    bg: string;
    text_color: string;
    italic: boolean;
  };
  header_footer: {
    show_header: boolean;
    header_text: string;
    header_align?: "left" | "center" | "right";
    show_footer: boolean;
    footer_text: string;
    show_page_number: boolean;
    page_number_format: "simple" | "of_total" | "dash";
    page_number_align?: "left" | "center" | "right";
    different_first_page: boolean;
  };
  image: {
    max_width_pct: number;
    respect_md_width?: boolean;
    lock_aspect_ratio?: boolean;
    align: "center" | "left" | "right";
    space_before_pt?: number;
    space_before_unit?: SpacingUnit;
    space_before_lines?: number;
    space_after_pt?: number;
    space_after_unit?: SpacingUnit;
    space_after_lines?: number;
    border_enabled?: boolean;
    border_color?: string;
    show_caption: boolean;
  };
  figure_caption?: TableCaptionStyle;
  list?: {
    ordered_style?: import("./utils/orderedList").OrderedListStyle;
  };
  math?: WordMathRules;
}

export interface ScannedFile {
  path: string;
  name: string;
  stem: string;
  ext: string;
  size_bytes: number;
  base_dir: string;
  rel_dir: string;
  direction: ConversionDirection;
}

export interface HistoryEntry {
  id: string;
  timestamp: string;
  inputPath: string;
  outputPath: string;
  fileName: string;
  direction: ConversionDirection;
  presetName: string;
  engineUsed: string;
  durationMs: number;
  status: "done" | "error";
  error?: string;
}

export interface EnginePackageStatus {
  label: string;
  installed: boolean;
}

export interface EngineHealth {
  ok: boolean;
  project_root?: string;
  python_executable: string;
  python_version: string;
  pandoc_path: string;
  pandoc_version: string;
  packages: Record<string, EnginePackageStatus>;
  fonts: string[];
  math_fonts?: string[];
}

export interface AppSettings {
  theme: ThemeMode;
  colorScheme?: ColorSchemeId;
  locale?: LocaleMode;
  showLineNumbers?: boolean;
  autoSave?: boolean;
  defaultEditorFontSize?: number;
  stripExportSpaces?: boolean;
  recognition?: import("./utils/recognition").Recognition;
  highlightPreviewActiveLine?: boolean;
  centerCaretOnInput?: boolean;
  caretAnchorPercent?: number;
  keybindings?: Record<string, string>;
  downloadMirrorPrefix?: string;
  autoCheckUpdates?: boolean;
  pythonPath: string;
  pandocPath: string;
}

export interface AppInstallerSpec {
  name: string;
  url: string;
  sha256: string;
  size: number;
  signature?: string;
}

export interface AppPatchSpec extends AppInstallerSpec {
  minRuntimeVersion: string;
}

export interface AppUpdateManifest {
  schemaVersion: number;
  generatedAt?: string;
  version: string;
  runtimeVersion?: string;
  date?: string;
  summary?: string;
  releaseUrl?: string;
  installer: AppInstallerSpec;
  appPatch?: AppPatchSpec;
  changelog?: import("./changelog").ReleaseNoteEntry[];
}

export interface RemotePluginPackageSpec {
  filename: string;
  url: string;
  sha256: string;
  size?: number;
}

export interface RemotePluginReleaseManifest {
  schemaVersion?: number;
  id: string;
  name: string;
  version: string;
  author?: string;
  repository?: string;
  description?: string;
  releaseNotes?: string;
  changelog?: import("./changelog").ReleaseNoteEntry[];
  package: RemotePluginPackageSpec;
}

export interface RemoteUpdateState {
  app: AppUpdateManifest | null;
  plugins: Record<string, RemotePluginReleaseManifest>;
  pluginErrors: Record<string, string>;
}

export interface RecentFileEntry {
  path: string;
  name: string;
  ext: string;
  lastOpened: string;
}

export interface PluginSettingOption {
  label: string;
  value: string;
}

export interface PluginSettingSchema {
  key: string;
  label: string;
  description?: string;
  type: "boolean" | "text" | "number" | "select" | "color";
  default?: unknown;
  options?: PluginSettingOption[];
  min?: number;
  max?: number;
  step?: number;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author?: string;
  repository?: string;
  updateUrl?: string;
  description?: string;
  releaseNotes?: string;
  changelog?: import("./changelog").ReleaseNoteEntry[];
  main?: string;
  style?: string;
  python?: string;
  settingsSchema?: PluginSettingSchema[];
}

export interface DiscoveredPlugin {
  id: string;
  dir: string;
  manifest: PluginManifest;
  mainCode: string | null;
  styleCss: string | null;
  hasPythonHook: boolean;
  pythonHookPath: string | null;
  loadError: string | null;
}

export interface PluginRibbonButton {
  pluginId: string;
  id: string;
  label: string;
  title?: string;
  onClick: () => void;
}

export interface RibbonTabOptions {
  id: string;
  label: string;
  order?: number;
}

export interface RibbonTabContext {
  activeMdPreset: MdToWordRules;
  fonts: string[];
  availableMathFonts: string[];
  groupWidths: Record<string, number>;
  onUpdateMdPreset: (rules: MdToWordRules) => void;
  resizeGroupWidth: (key: string, width: number | undefined) => void;
}

export interface DomRibbonTab extends RibbonTabOptions {
  render: (container: HTMLElement) => void | (() => void);
}

export interface BuiltinRibbonTab extends RibbonTabOptions {
  renderView: (context: RibbonTabContext) => ReactNode;
}

export type PluginRibbonTab = { pluginId: string } & (DomRibbonTab | BuiltinRibbonTab);

export interface PluginSidebarTab {
  pluginId: string;
  id: string;
  label: string;
  placement?: "rail";
  icon?: "git-branch";
  render: (container: HTMLElement) => void | (() => void);
}

export interface PluginEditorSnapshot {
  docId: string;
  path: string;
  name: string;
  markdown: string;
  selection: { from: number; to: number; text: string };
  cursorLine: number;
  dirty: boolean;
  isVirtual: boolean;
}

export interface PluginEditorCommand {
  pluginId: string;
  id: string;
  label: string;
  category?: string;
  defaultShortcut?: string;
  shortcut?: string;
  shortcutAliases?: string[];
  showInEditorMenu?: boolean;
  runOnPreviewSelection?: (snapshot: PluginEditorSnapshot) => void;
  run: (view?: EditorView) => void;
}

export interface PluginPreviewHook {
  pluginId: string;
  transformMarkdown?: (markdown: string) => string;
}

export interface PluginContextMenuItem {
  pluginId: string;
  id: string;
  label: string;
  shortcut?: string;
  target: "editor" | "file-tree";
  onClick: (ctx?: Record<string, unknown>) => void;
}

export interface PluginStatusBarItem {
  pluginId: string;
  id: string;
  text: string;
  title?: string;
  align?: "left" | "right";
  onClick?: () => void;
}

export interface ContentStatItem {
  id: string;
  label: string;
  detail?: string;
  line: number;
  from?: number;
  to?: number;
  kind?: "syntax" | "forbidden";
}

export interface PreviewStatItems {
  pages: ContentStatItem[];
  images: ContentStatItem[];
  tables: ContentStatItem[];
  formulas: ContentStatItem[];
  errors: ContentStatItem[];
}

export interface PreviewRenderStats {
  pages: number;
  words: number;
  images: number;
  tables: number;
  formulas: number;
  errors: number;
}

export interface PreviewContentStats extends PreviewRenderStats {
  hasDocument: boolean;
  items: PreviewStatItems;
}

export interface PluginPreviewToolbarItem {
  pluginId: string;
  id: string;
  order: number;
  render: (container: HTMLElement) => void | (() => void);
}

export interface PluginFileViewerToolbarContext {
  path: string;
  ext: string;
  visible: boolean;
}

export interface PluginFileViewerToolbarItem {
  pluginId: string;
  id: string;
  extensions: string[];
  order: number;
  render: (container: HTMLElement, context: PluginFileViewerToolbarContext) => void | (() => void);
}

export interface PluginOpenFileOptions {
  targetGroup?: "current" | "other";
}

export interface PluginAssetBundleSpec {
  id: string;
  label: string;
  url: string;
  sha256: string;
  targetSubdir: string;
  maxBytes?: number;
  expectedBytes?: number;
}

export interface PluginAssetProgress {
  stage: "downloading" | "verifying" | "extracting" | "skipped" | "done" | string;
  bundleId: string;
  bundleLabel: string;
  bundleIndex: number;
  bundleTotal: number;
  message: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number | null;
}

export interface PluginAssetState {
  dataDir: string;
  bundles: Record<string, {
    sha256: string;
    subdir: string;
    sizeBytes: number;
    installedAt: number;
    exists: boolean;
  }>;
  totalBytes: number;
}

export interface PluginSettingsSection {
  pluginId: string;
  id: string;
  label: string;
  render: (container: HTMLElement) => void | (() => void);
}

export interface PluginExporter {
  pluginId: string;
  id: string;
  label: string;
  extension: string;
  run: (ctx: {
    markdown: string;
    docPath: string;
    docName: string;
    rules: MdToWordRules;
  }) => Promise<void> | void;
}

export type MergeExportItem =
  | { id: string; kind: "file"; path: string }
  | { id: string; kind: "chapter"; title: string; level: number };

export interface MergeExportOptions {
  items: MergeExportItem[];
  pageBreakBetweenFiles: boolean;
}

export interface PluginModalRequest {
  title: string;
  width?: "wide";
  render: (container: HTMLElement, close: () => void) => void | (() => void);
}

export type AppEventName =
  | "doc:open"
  | "doc:save"
  | "doc:change"
  | "tab:change"
  | "rules:change"
  | "theme:change"
  | "locale:change"
  | "workspace:change"
  | "workspace:refresh"
  | "export:before"
  | "export:after"
  | "motion:change";

export interface CorePluginInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  category: string;
  capabilities: string[];
  changelog?: import("./changelog").ReleaseNoteEntry[];
  required?: boolean;
}

export interface WorkspaceProfile {
  id: string;
  folders: string[];
}

export interface WorkspaceSelection {
  activeId: string | null;
  profiles: WorkspaceProfile[];
}

export interface PersistedState {
  stateVersion?: number;
  mdToWordPresets: MdToWordRules[];
  activeMdToWordPresetId: string;
  history: HistoryEntry[];
  recentFiles?: RecentFileEntry[];
  workspaceFolders?: string[];
  workspaceSelection?: WorkspaceSelection;
  openTabPaths?: string[];
  activeTabPath?: string;
  viewMode?: ViewMode | "split" | "preview";
  workspacePanelSplit?: boolean;
  workspacePanelCount?: WorkspacePaneCount;
  workspacePaneWidths?: number[];
  workspaceDockLayout?: SavedDockGroup[];
  previewPanelId?: string;
  previewPanelOrder?: string[];
  ribbonGroupWidths?: Record<string, number>;
  ribbonLocked?: boolean;
  drawerOpen?: boolean;
  sidebarWidth?: number;
  outlineWidth?: number;
  disabledCorePluginIds?: string[];
  enabledPluginIds?: string[];
  pluginSettings?: Record<string, Record<string, unknown>>;
  settings: AppSettings;
}
