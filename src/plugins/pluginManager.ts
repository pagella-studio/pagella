import { getLocale, t, type ResolvedLocale } from "../i18n";
import { getThemeToken, readCurrentThemeState, type ResolvedThemeState } from "../theme/colorSchemes";
import { registerFileViewer, type FileViewer, type RegisteredFileViewer } from "./fileViewers";
import katex from "katex";
import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { CompletionSource } from "@codemirror/autocomplete";
import type { ComponentType, ReactNode } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openAppSelectMenu, type OpenAppSelectOptions } from "../utils/selectMenu";
import type {
  AppEventName,
  AppSettings,
  BuiltinRibbonTab,
  DiscoveredPlugin,
  DomRibbonTab,
  EditorTab,
  MdToWordRules,
  MergeExportOptions,
  PluginAssetBundleSpec,
  PluginAssetProgress,
  PluginAssetState,
  PluginContextMenuItem,
  PluginEditorCommand,
  PluginEditorSnapshot,
  PluginExporter,
  PluginFileViewerToolbarContext,
  PluginFileViewerToolbarItem,
  PluginModalRequest,
  PluginOpenFileOptions,
  PluginPreviewHook,
  PluginPreviewToolbarItem,
  PluginRibbonButton,
  PluginRibbonTab,
  PluginSettingsSection,
  PluginSidebarTab,
  PluginStatusBarItem,
  PreviewContentStats,
  WorkspaceNode,
} from "../types";
import { CORE_PLUGINS } from "./builtinPlugins";
import { LEGACY_EDITOR_COMMAND_IDS, EDITOR_COMMAND_NAMESPACE, completeMath, registerMarkdownEditorCommands } from "../editor/markdown/markdownEditorCommands";
import { QUICK_OPEN_DIALOG_ID } from "./quickOpen/QuickOpenModal";
import { MERGE_EXPORT_OPEN_COMMAND, wordTools } from "../editor/word/wordCommands";
import type { BuiltinWorkspaceTab, DomWorkspaceTab, EditorPanelContribution, EditorToolContribution, EditorToolRequest, WorkspaceTabContribution } from "./workspaceTabs";
import { normalizeShortcut } from "./shortcuts";
import { BIBLIOGRAPHY_COMMAND_ID, CAPTION_REFERENCE_COMMAND_ID } from "./crossReference/commandIds";
import { getPreviewStats, subscribePreviewStats } from "../utils/previewStats";
import type { GitRequest, GitResponse } from "./gitTypes";
import type { FigureGroup, Issue, Recognition } from "../utils/recognition";
import { resolveRecognition } from "../utils/recognition";
import type { EditorReviewRequest, EditorReviewResult } from "../editor/markdown/editorReview";
import type {
  EmptyReferenceTemplate,
  ReferencePickerMode,
  ReferenceTarget,
  ReferenceWarnings,
} from "../utils/crossReferences";

const pluginMathCache = new Map<string, string>();
function renderPluginMath(expr: string, displayMode: boolean): string {
  const clean = String(expr || "").trim();
  if (!clean) return "";
  const key = `${displayMode ? "D" : "I"}:${clean}`;
  const hit = pluginMathCache.get(key);
  if (hit !== undefined) return hit;
  let html = "";
  try {
    html = katex.renderToString(clean, {
      displayMode,
      output: "html",
      throwOnError: false,
      strict: false,
    });
  } catch {
    html = clean.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  if (pluginMathCache.size > 2000) {
    const firstKey = pluginMathCache.keys().next().value;
    if (firstKey !== undefined) pluginMathCache.delete(firstKey);
  }
  pluginMathCache.set(key, html);
  return html;
}

export interface PluginActiveDocInfo {
  path: string;
  name: string;
  stem: string;
  ext: string;
  direction: string;
}

export interface PluginProcessEvent {
  type: "stdout" | "stderr" | "exit" | "error";
  line?: string;
  code?: number | null;
  message?: string;
}

export interface PluginProcessHandle {
  id: string;
  write: (data: string) => Promise<void>;
  writeLine: (line: string) => Promise<void>;
  closeStdin: () => Promise<void>;
  kill: () => Promise<void>;
}

export interface PluginProcessSpawnOptions {
  file: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  onEvent?: (event: PluginProcessEvent) => void;
}

export type { PluginEditorSnapshot } from "../types";

export interface PluginRangeEditRequest {
  docId?: string;
  from: number;
  to: number;
  expectedText: string;
  text: string;
}

export interface PluginRangeEditResult {
  ok: boolean;
  reason?: string;
}

export interface PluginReferenceToken {
  key: string | null;
  raw: string;
  bibliography: boolean;
  from: number;
  to: number;
}

export interface PluginReferenceSyntax {
  caption(text: string): {
    kind: string;
    key: string;
    label: string;
    number: string;
    panel?: string;
    groupNumber?: string;
    title: string;
    text: string;
  } | null;
  figureGroup?(lines: readonly string[], start: number): FigureGroup | null;
  bibliographyDefinition?(line: string): { number: string; content: string } | null;
  normalize(text: string): string;
  referenceTokens?(text: string, originalLine?: string): PluginReferenceToken[];
}

/**
 * A feature contribution supplied by a plugin rather than hard-coded in the
 * shell. The cross-reference plugin owns syntax creation, preview rendering,
 * validation, export configuration, target extraction and placeholder format.
 */
export interface ReferenceProvider {
  createSyntax(config?: Recognition, source?: string): PluginReferenceSyntax;
  validate(
    docs: Array<{ docPath: string; markdown: string }>,
    config?: Recognition,
    math?: boolean
  ): Issue[];
  getExportRecognition(config?: Recognition): Recognition & { enabled: boolean };
  matchCompletionInput(
    textBeforeCursor: string,
    config?: Recognition,
    mode?: ReferencePickerMode
  ): { startOffset: number; query: string; mode?: ReferencePickerMode; suffix?: string } | null;
  extractTargets(
    markdown: string,
    config?: Recognition,
    docPath?: string
  ): ReferenceTarget[];
  buildPlaceholder(config?: Recognition, mode?: ReferencePickerMode): EmptyReferenceTemplate;
  unresolvedLines?(
    markdown: string,
    config: Recognition | undefined,
    targets: ReferenceTarget[],
    indexReady: boolean,
    localTargets: ReferenceTarget[]
  ): ReferenceWarnings;
}

export interface MarkdownRestore {
  root: string;
  changes: Array<{ path: string; before: string | null; after: string | null }>;
}

export interface PluginHostBridge {
  // Editor
  getEditorView: () => EditorView | null;
  getMarkdown: () => string;
  setMarkdown: (next: string) => void;
  getSelection: () => { from: number; to: number; text: string };
  replaceSelection: (text: string) => void;
  getActiveDoc: () => PluginActiveDocInfo | null;
  getEditorSnapshot: () => PluginEditorSnapshot | null;
  applyRangeEdit: (edit: PluginRangeEditRequest) => PluginRangeEditResult;
  startEditorReview: (review: EditorReviewRequest) => EditorReviewResult;
  openWorkspaceTab: (tabId: string) => void;
  openSettings: (pageId?: string) => void;
  // Workspace & Tabs
  getWorkspaceTrees: () => WorkspaceNode[];
  getWorkspaceFolders: () => string[];
  runWorkspaceGit: (folder: string, request: GitRequest) => Promise<GitResponse>;
  refreshWorkspaceTrees: () => Promise<void>;
  getOpenTabs: () => EditorTab[];
  openFile: (path: string, options?: PluginOpenFileOptions) => Promise<void>;
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, content: string) => Promise<void>;
  restoreWorkspaceFiles: (request: MarkdownRestore) => Promise<string>;
  saveActiveDoc: () => Promise<void>;
  saveDirtyDocs: () => Promise<{ saved: number; failed: string[] }>;
  // Rules & Settings
  getMdRules: () => MdToWordRules;
  updateMdRules: (patch: Partial<MdToWordRules>) => void;
  getPluginSettings: (pluginId: string) => Record<string, unknown>;
  setPluginSettings: (pluginId: string, patch: Record<string, unknown>) => void;
  getAppSettings: () => AppSettings;
  // Export & UI
  runWordExport: () => Promise<void>;
  runMergeExport: (options: MergeExportOptions, onReviewJump: () => void) => Promise<boolean>;
  openPluginDialog: (id: string, toggle?: boolean) => void;
  requestEditorTool: (request: EditorToolRequest) => void;
  openModal: (req: PluginModalRequest) => void;
  notify: (message: string) => void;
}

export interface PluginApi {
  pluginId: string;
  getPluginDir: () => string;
  manifest: { id: string; name: string; version: string; description?: string };
  // Legacy top-level shorthands (100% backwards-compatible)
  getMarkdown: () => string;
  setMarkdown: (next: string) => void;
  getSelection: () => { from: number; to: number; text: string };
  replaceSelection: (text: string) => void;
  getActiveDoc: () => PluginActiveDocInfo | null;
  getRules: () => MdToWordRules;
  getRecognition: () => Recognition;
  updateRules: (patch: Partial<MdToWordRules>) => void;
  getSettings: () => Record<string, unknown>;
  setSettings: (patch: Record<string, unknown>) => void;
  getLocale: () => ResolvedLocale;
  notify: (message: string) => void;
  onUnload: (fn: () => void) => void;
  // Structured microkernel namespaces
  editor: {
    getView: () => EditorView | null;
    getMarkdown: () => string;
    setMarkdown: (next: string) => void;
    getSelection: () => { from: number; to: number; text: string };
    replaceSelection: (text: string) => void;
    getActiveDoc: () => PluginActiveDocInfo | null;
    getSnapshot: () => PluginEditorSnapshot | null;
    applyRangeEdit: (edit: PluginRangeEditRequest) => PluginRangeEditResult;
    startReview: (review: EditorReviewRequest) => EditorReviewResult;
  };
  workspace: {
    getTrees: () => WorkspaceNode[];
    getFolders: () => string[];
    getOpenTabs: () => EditorTab[];
    openFile: (path: string, options?: PluginOpenFileOptions) => Promise<void>;
    readFile: (path: string) => Promise<string>;
    writeFile: (path: string, content: string) => Promise<void>;
    pickFiles: (options?: { multiple?: boolean; title?: string; defaultPath?: string }) => Promise<string[]>;
    readImageDataUrl: (path: string) => Promise<string>;
    statFile: (path: string) => Promise<{ exists: boolean; isDir: boolean; size: number }>;
    restoreFiles: (request: MarkdownRestore) => Promise<string>;
    snapshotMarkdown: (root: string) => Promise<{ files: Record<string, string>; skippedCount: number }>;
    saveActiveDoc: () => Promise<void>;
    saveDirtyDocs: () => Promise<{ saved: number; failed: string[] }>;
  };
  git: {
    run: (folder: string, request: GitRequest) => Promise<GitResponse>;
    refreshWorkspace: () => Promise<void>;
  };
  export: {
    runWordExport: () => Promise<void>;
    openMergeExport: () => void;
  };
  ui: {
    openQuickOpen: () => void;
    openCrossRefPicker: (mode?: ReferencePickerMode) => void;
    openModal: (req: PluginModalRequest) => void;
    openWorkspaceTab: (tabId: string) => void;
    openSettings: (pageId?: string) => void;
    openSelectMenu: (options: OpenAppSelectOptions) => void;
    renderMath: (expr: string, displayMode?: boolean) => string;
    openExternalUrl: (url: string) => Promise<void>;
    notify: (message: string) => void;
  };
  process: {
    spawn: (options: PluginProcessSpawnOptions) => Promise<PluginProcessHandle>;
    agentCatalog: (provider: string, root: string) => Promise<Array<{ name: string; description: string; path: string; source: string; kind: string }>>;
    resolveExecutable: (candidates: string[]) => Promise<string | null>;
    resolveHostPython: () => Promise<string | null>;
  };
  assets: {
    getDataDir: () => Promise<string>;
    getState: () => Promise<PluginAssetState>;
    installBundles: (
      bundles: PluginAssetBundleSpec[],
      onProgress?: (progress: PluginAssetProgress) => void
    ) => Promise<{ dataDir: string; installed: number; skipped: number }>;
    removeBundles: (subdirs: string[]) => Promise<{ removed: number }>;
  };
  storage: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
    delete: (key: string) => Promise<void>;
    list: () => Promise<string[]>;
  };
  preview: {
    getStats: () => PreviewContentStats;
    subscribeStats: (listener: (stats: PreviewContentStats) => void) => () => void;
  };
  theme: {
    get: () => ResolvedThemeState;
    getToken: (name: string) => string;
  };
  // EventBus & Commands
  on: (event: AppEventName, listener: (payload: unknown) => void) => () => void;
  executeCommand: (commandId: string) => boolean;
  // Contribution Slots
  registerCommand: (cmd: {
    id: string;
    label: string;
    category?: string;
    shortcut?: string;
    showInEditorMenu?: boolean;
    runOnPreviewSelection?: PluginEditorCommand["runOnPreviewSelection"];
    run: (view?: EditorView) => void;
  }) => void;
  registerEditorCommand: (cmd: {
    id: string;
    label: string;
    category?: string;
    shortcut?: string;
    showInEditorMenu?: boolean;
    runOnPreviewSelection?: PluginEditorCommand["runOnPreviewSelection"];
    run: () => void;
  }) => void;
  registerRibbonButton: (btn: {
    id: string;
    label: string;
    title?: string;
    onClick: () => void;
  }) => void;
  registerRibbonTab: (tab: DomRibbonTab) => void;
  registerSidebarTab: (tab: Omit<PluginSidebarTab, "pluginId">) => void;
  registerContextMenuItem: (item: {
    id: string;
    label: string;
    shortcut?: string;
    target: "editor" | "file-tree";
    onClick: (ctx?: Record<string, unknown>) => void;
  }) => void;
  registerStatusBarItem: (item: {
    id: string;
    text: string;
    title?: string;
    align?: "left" | "right";
    onClick?: () => void;
  }) => void;
  registerSettingsSection: (sec: {
    id: string;
    label: string;
    render: (container: HTMLElement) => void | (() => void);
  }) => void;
  registerPreviewToolbarItem: (item: {
    id: string;
    order?: number;
    render: (container: HTMLElement) => void | (() => void);
  }) => void;
  registerFileViewerToolbarItem: (item: {
    id: string;
    extensions: string[];
    order?: number;
    render: (container: HTMLElement, context: PluginFileViewerToolbarContext) => void | (() => void);
  }) => void;
  /** Registers a dockable tab. The default destination is the right panel. */
  registerWorkspaceTab: (tab: DomWorkspaceTab) => void;
  /** @deprecated Use registerWorkspaceTab for new plugins. */
  registerPreviewPanel: (panel: Omit<DomWorkspaceTab, "defaultSide">) => void;
  registerPreviewHook: (hook: { transformMarkdown?: (markdown: string) => string }) => void;
  registerEditorExtension: (ext: Extension) => void;
  registerEditorCompletionSource: (source: CompletionSource) => void;
  registerReferenceProvider: (provider: ReferenceProvider) => void;
  registerExporter: (exp: {
    id: string;
    label: string;
    extension: string;
    run: (ctx: {
      markdown: string;
      docPath: string;
      docName: string;
      rules: MdToWordRules;
    }) => Promise<void> | void;
  }) => void;
}

export interface CorePluginApi extends PluginApi {
  registerFileViewer: (viewer: FileViewer) => void;
  registerCommand: (cmd: Parameters<PluginApi["registerCommand"]>[0] & {
    fallbackShortcut?: { when: string; shortcut: string };
  }) => void;
  registerWorkspaceTab: (tab: BuiltinWorkspaceTab | DomWorkspaceTab) => void;
  registerEditorPanel: (panel: EditorPanelContribution) => void;
  registerEditorTool: (tool: EditorToolContribution) => void;
  requestEditorTool: (id: string, open?: boolean, variant?: string) => void;
  registerRibbonTab: (tab: BuiltinRibbonTab | DomRibbonTab) => void;
  registerSettingsPage: (page: CoreSettingsPage | DomSettingsPage) => void;
  registerRailContent: (content: CoreRailContent) => void;
  registerPreviewAction: (action: PreviewAction) => void;
  registerDialog: (dialog: CorePluginDialog) => void;
  openDialog: (id: string) => void;
  toggleDialog: (id: string) => void;
}

export interface PreviewAction {
  id: string;
  label: string;
  title?: string;
  Icon?: ComponentType<{ className?: string }>;
  run: () => void;
}

export interface CoreSettingsPage {
  id: string;
  label: string;
  keywords?: string;
  before?: string;
  after?: string;
  render?: () => ReactNode;
  domRender?: (container: HTMLElement) => void | (() => void);
}

export interface DomSettingsPage {
  id: string;
  label: string;
  keywords?: string | string[];
  before?: string;
  after?: string;
  render: (container: HTMLElement) => void | (() => void);
}

function normalizeSettingsKeywords(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string" && item.trim()).join(" ");
  return "";
}

export interface RailContentContext {
  drawerOpen: boolean;
  openDrawer: () => void;
  getRailBounds: () => DOMRect | undefined;
}

export interface CoreRailContent {
  id: string;
  render: (context: RailContentContext) => ReactNode;
}

export interface CorePluginDialogProps {
  open: boolean;
  workspaceTrees: WorkspaceNode[];
  isConverting: boolean;
  onClose: () => void;
}

interface CorePluginDialog {
  id: string;
  render: (props: CorePluginDialogProps) => ReactNode;
}

export interface PluginRuntimeSnapshot {
  enabledCoreIds: Set<string>;
  ribbonTabs: PluginRibbonTab[];
  ribbonButtons: PluginRibbonButton[];
  sidebarTabs: PluginSidebarTab[];
  railContents: CoreRailContent[];
  editorCommands: PluginEditorCommand[];
  editorMenuItems: PluginContextMenuItem[];
  fileTreeMenuItems: PluginContextMenuItem[];
  statusBarItems: PluginStatusBarItem[];
  previewToolbarItems: PluginPreviewToolbarItem[];
  fileViewerToolbarItems: PluginFileViewerToolbarItem[];
  previewActions: PreviewAction[];
  dialogs: CorePluginDialog[];
  workspaceTabs: WorkspaceTabContribution[];
  fileViewers: RegisteredFileViewer[];
  editorPanels: EditorPanelContribution[];
  editorTools: EditorToolContribution[];
  settingsSections: PluginSettingsSection[];
  settingsPages: CoreSettingsPage[];
  previewHooks: PluginPreviewHook[];
  editorExtensions: Extension[];
  editorCompletionSources: CompletionSource[];
  referenceProvider: ReferenceProvider | null;
  exporters: PluginExporter[];
  runtimeErrors: Record<string, string>;
}

const activeCleanups: Array<() => void> = [];
const pluginProcessIds = new Set<string>();
const eventListeners = new Map<AppEventName, Set<(payload: unknown) => void>>();
const commandRegistry = new Map<string, PluginEditorCommand>();

export function emitAppEvent(event: AppEventName, payload?: unknown) {
  const set = eventListeners.get(event);
  if (!set || set.size === 0) return;
  for (const fn of Array.from(set)) {
    try {
      fn(payload);
    } catch (err) {
      console.error(`[Plugin EventBus] ${event} listener error:`, err);
    }
  }
}

export function executeRegisteredCommand(commandId: string): boolean {
  const mappedId =
    LEGACY_EDITOR_COMMAND_IDS.get(commandId) ??
    (commandId === "core.merge-export:open" ? MERGE_EXPORT_OPEN_COMMAND : commandId);
  const cmd = commandRegistry.get(mappedId);
  if (!cmd) return false;
  cmd.run();
  return true;
}

function clearInjectedStyles() {
  document.querySelectorAll("style[data-pagella-plugin], style[data-mdtransformer-plugin]").forEach((el) => el.remove());
}

export function teardownAllPlugins() {
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop();
    try {
      fn?.();
    } catch {}
  }
  for (const processId of pluginProcessIds) {
    void invoke("plugin_process_kill", { processId }).catch(() => {});
  }
  pluginProcessIds.clear();
  eventListeners.clear();
  commandRegistry.clear();
  clearInjectedStyles();
}

export function resolvePluginSettingsWithDefaults(
  plugin: DiscoveredPlugin,
  stored?: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const field of plugin.manifest.settingsSchema || []) {
    if (field.default !== undefined) {
      merged[field.key] = field.default;
    }
  }
  if (stored) {
    Object.assign(merged, stored);
  }
  return merged;
}

export function activateEnabledPlugins(
  discovered: DiscoveredPlugin[],
  enabledExternalIds: string[],
  disabledCoreIds: string[],
  keybindingOverrides: Record<string, string>,
  bridge: PluginHostBridge
): PluginRuntimeSnapshot {
  teardownAllPlugins();

  const ribbonTabs: PluginRibbonTab[] = [];
  const ribbonButtons: PluginRibbonButton[] = [];
  const sidebarTabs: PluginSidebarTab[] = [];
  const railContents: CoreRailContent[] = [];
  const editorCommands: PluginEditorCommand[] = [];
  const conditionalShortcuts = new Map<PluginEditorCommand, { when: string; shortcut: string }>();
  const editorMenuItems: PluginContextMenuItem[] = [];
  const fileTreeMenuItems: PluginContextMenuItem[] = [];
  const statusBarItems: PluginStatusBarItem[] = [];
  const previewToolbarItems: PluginPreviewToolbarItem[] = [];
  const fileViewerToolbarItems: PluginFileViewerToolbarItem[] = [];
  const previewActions: PreviewAction[] = [];
  const dialogs: CorePluginDialog[] = [];
  const workspaceTabs: WorkspaceTabContribution[] = [];
  const fileViewers: RegisteredFileViewer[] = [];
  const editorPanels: EditorPanelContribution[] = [];
  const editorTools: EditorToolContribution[] = [];
  const settingsSections: PluginSettingsSection[] = [];
  const settingsPages: CoreSettingsPage[] = [];
  const previewHooks: PluginPreviewHook[] = [];
  const editorExtensions: Extension[] = [];
  const editorCompletionSources: CompletionSource[] = [];
  let referenceProvider: ReferenceProvider | null = null;
  const exporters: PluginExporter[] = [];
  const runtimeErrors: Record<string, string> = {};

  const disabledCoreSet = new Set(disabledCoreIds);
  const enabledCoreIds = new Set<string>();
  const enabledExternalSet = new Set<string>(enabledExternalIds);
  const loadedIds: string[] = [];

  const copyLocalizedField = <T extends object, K extends keyof T>(
    source: Partial<Pick<T, K>>,
    target: T,
    key: K,
    fallback: T[K],
  ) => {
    const desc = Object.getOwnPropertyDescriptor(source, key);
    if (desc?.get) {
      Object.defineProperty(target, key, {
        enumerable: true,
        configurable: true,
        get: () => desc.get!.call(source) || fallback,
      });
    } else {
      target[key] = (source[key] ?? fallback) as T[K];
    }
  };

  const commandBindings = (pluginId: string, name: string, builtin: boolean) => {
    const safeRun = (label: string, fn: () => void) => {
      try {
        fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        bridge.notify(t("pluginMgr.errorPrefix", { name, label, error: msg }));
      }
    };

    const registerCmd: CorePluginApi["registerCommand"] = (cmd) => {
      if (!cmd || !cmd.id || typeof cmd.run !== "function") return;
      const fullId = `${pluginId}:${cmd.id}`;
      const defShortcut = normalizeShortcut(cmd.shortcut);
      const hasOverride = Object.prototype.hasOwnProperty.call(keybindingOverrides, fullId);
      const resolvedShortcut = hasOverride
        ? normalizeShortcut(keybindingOverrides[fullId])
        : defShortcut;

      const entry: PluginEditorCommand = {
        pluginId,
        id: fullId,
        label: cmd.id,
        category: name,
        defaultShortcut: defShortcut || undefined,
        shortcut: resolvedShortcut || undefined,
        showInEditorMenu: cmd.showInEditorMenu,
        run: (view) => safeRun(t("pluginMgr.cmdLabel", { label: entry.label || cmd.id }), () => {
          if (builtin) cmd.run(view);
          else cmd.run();
        }),
      };
      const runOnPreviewSelection = cmd.runOnPreviewSelection;
      if (typeof runOnPreviewSelection === "function") {
        entry.runOnPreviewSelection = (snapshot) => safeRun(
          t("pluginMgr.cmdLabel", { label: entry.label || cmd.id }),
          () => runOnPreviewSelection(snapshot)
        );
      }
      copyLocalizedField(cmd, entry, "label", cmd.id);
      copyLocalizedField(cmd, entry, "category", name);
      editorCommands.push(entry);
      commandRegistry.set(fullId, entry);
      if (builtin && cmd.fallbackShortcut) conditionalShortcuts.set(entry, cmd.fallbackShortcut);
    };

    return { safeRun, registerCmd };
  };

  const createPluginApi = (
    pluginId: string,
    manifest: { id: string; name: string; version: string; description?: string },
    getSettingsFn: () => Record<string, unknown>,
    builtin = false,
    pluginDir = ""
  ): CorePluginApi => {
    const { safeRun, registerCmd } = commandBindings(pluginId, manifest.name, builtin);

    const onEvent: PluginApi["on"] = (event, listener) => {
      let set = eventListeners.get(event);
      if (!set) {
        set = new Set();
        eventListeners.set(event, set);
      }
      set.add(listener);
      const off = () => {
        set?.delete(listener);
      };
      activeCleanups.push(off);
      return off;
    };

    const registerWorkspaceTab: CorePluginApi["registerWorkspaceTab"] = (tab) => {
      if (!tab?.id) return;
      const id = builtin ? tab.id : `${pluginId}:${tab.id}`;
      if (workspaceTabs.some((entry) => entry.id === id)) return;
      const defaultSide = tab.defaultSide === "left" || tab.defaultSide === "middle" ? tab.defaultSide : "right";
      if ("renderView" in tab) {
        if (!builtin || typeof tab.renderView !== "function") return;
        const entry: WorkspaceTabContribution = { ...tab, pluginId, id, label: manifest.name, defaultSide };
        copyLocalizedField(tab, entry, "label", manifest.name);
        workspaceTabs.push(entry);
        return;
      }
      if (typeof tab.render !== "function") return;
      const render: DomWorkspaceTab["render"] = (container) => {
        try {
          return tab.render(container);
        } catch (err) {
          const message = container.ownerDocument.createElement("p");
          message.className = "p-3 text-sm text-rose-600 dark:text-rose-400";
          message.textContent = t("pluginMgr.panelRenderError", { error: err instanceof Error ? err.message : String(err) });
          container.replaceChildren(message);
        }
      };
      const entry: WorkspaceTabContribution = {
        pluginId, id, label: manifest.name, defaultSide, scope: "singleton", icon: "plugin",
        openOnDemand: Boolean(tab.openOnDemand),
        railIcon: typeof tab.railIcon === "string" ? tab.railIcon : undefined,
        renderView: (_context, views) => views.dom(render),
      };
      copyLocalizedField(tab, entry, "label", manifest.name);
      workspaceTabs.push(entry);
    };

    const showDialog = (id: string, toggle = false) => {
      if (!builtin) return;
      const key = `${pluginId}:${id}`;
      if (dialogs.some((dialog) => dialog.id === key)) bridge.openPluginDialog(key, toggle);
    };

    return {
      pluginId,
      getPluginDir: () => pluginDir,
      manifest,
      getMarkdown: () => bridge.getMarkdown(),
      setMarkdown: (next: string) => bridge.setMarkdown(next),
      getSelection: () => bridge.getSelection(),
      replaceSelection: (text: string) => bridge.replaceSelection(text),
      getActiveDoc: () => bridge.getActiveDoc(),
      getRules: () => bridge.getMdRules(),
      getRecognition: () => resolveRecognition(bridge.getAppSettings().recognition),
      updateRules: (patch: Partial<MdToWordRules>) => bridge.updateMdRules(patch),
      getSettings: getSettingsFn,
      setSettings: (patch: Record<string, unknown>) => bridge.setPluginSettings(pluginId, patch),
      getLocale: () => getLocale(),
      notify: (message: string) => bridge.notify(message),
      onUnload: (fn: () => void) => {
        if (typeof fn === "function") activeCleanups.push(fn);
      },
      editor: {
        getView: () => bridge.getEditorView(),
        getMarkdown: () => bridge.getMarkdown(),
        setMarkdown: (next: string) => bridge.setMarkdown(next),
        getSelection: () => bridge.getSelection(),
        replaceSelection: (text: string) => bridge.replaceSelection(text),
        getActiveDoc: () => bridge.getActiveDoc(),
        getSnapshot: () => bridge.getEditorSnapshot(),
      applyRangeEdit: (edit) => bridge.applyRangeEdit(edit),
      startReview: (review) => bridge.startEditorReview(review),
      },
      workspace: {
        getTrees: () => bridge.getWorkspaceTrees(),
        getFolders: () => bridge.getWorkspaceFolders(),
        getOpenTabs: () => bridge.getOpenTabs(),
        openFile: (path: string, options?: PluginOpenFileOptions) => bridge.openFile(path, options),
        readFile: (path: string) => bridge.readFile(path),
        writeFile: (path: string, content: string) => bridge.writeFile(path, content),
        pickFiles: async (options?: { multiple?: boolean; title?: string; defaultPath?: string }) => {
          const picked = await openDialog({
            multiple: options?.multiple ?? true,
            directory: false,
            title: options?.title || t("pluginMgr.pickFilesTitle"),
            defaultPath: options?.defaultPath || undefined,
          });
          if (!picked) return [];
          return Array.isArray(picked) ? picked : [picked];
        },
        readImageDataUrl: (path: string) => invoke<string>("read_image_data_url", { path }),
        statFile: async (path: string) => {
          try {
            const isDir = await invoke<boolean>("is_directory", { path });
            if (isDir) return { exists: true, isDir: true, size: 0 };
            const fp = await invoke<string | null>("image_file_fingerprint", { path });
            if (!fp) return { exists: false, isDir: false, size: 0 };
            const colon = fp.lastIndexOf(":");
            const size = colon >= 0 ? Number(fp.slice(colon + 1)) || 0 : 0;
            return { exists: true, isDir: false, size };
          } catch {
            return { exists: false, isDir: false, size: 0 };
          }
        },
        restoreFiles: (request) => bridge.restoreWorkspaceFiles(request),
        snapshotMarkdown: (root) => invoke("plugin_markdown_snapshot", { root }),
        saveActiveDoc: () => bridge.saveActiveDoc(),
        saveDirtyDocs: () => bridge.saveDirtyDocs(),
      },
      git: {
        run: (folder, request) => bridge.runWorkspaceGit(folder, request),
        refreshWorkspace: () => bridge.refreshWorkspaceTrees(),
      },
      export: {
        runWordExport: () => bridge.runWordExport(),
        openMergeExport: () => {
          if (dialogs.some((dialog) => dialog.id === MERGE_EXPORT_OPEN_COMMAND)) {
            bridge.openPluginDialog(MERGE_EXPORT_OPEN_COMMAND);
          }
        },
      },
      ui: {
        openQuickOpen: () => {
          if (dialogs.some((dialog) => dialog.id === QUICK_OPEN_DIALOG_ID)) {
            bridge.openPluginDialog(QUICK_OPEN_DIALOG_ID, true);
          }
        },
        openCrossRefPicker: (mode) => {
          executeRegisteredCommand(mode === "bibliography" ? BIBLIOGRAPHY_COMMAND_ID : CAPTION_REFERENCE_COMMAND_ID);
        },
        openModal: (req: PluginModalRequest) => bridge.openModal(req),
        openWorkspaceTab: (tabId: string) => {
          if (!tabId) return;
          bridge.openWorkspaceTab(builtin ? tabId : `${pluginId}:${tabId}`);
        },
        openSettings: (pageId) => {
          bridge.openSettings(pageId ? (builtin ? pageId : `${pluginId}:${pageId}`) : undefined);
        },
        openSelectMenu: (options) => openAppSelectMenu(options),
        renderMath: (expr: string, displayMode = false) => renderPluginMath(expr, Boolean(displayMode)),
        openExternalUrl: async (url: string) => {
          const raw = String(url || "").trim();
          if (!raw) return;
          try {
            const parsed = new URL(raw);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "mailto:") return;
            await invoke("open_path_in_system", { path: parsed.href, revealInFolder: false });
          } catch {
            // Ignore malformed or unsupported URLs.
          }
        },
        notify: (message: string) => bridge.notify(message),
      },
      process: {
        agentCatalog: (provider, root) => invoke("plugin_agent_catalog", { provider, root }),
        resolveExecutable: async (candidates) => {
          const list = Array.isArray(candidates) ? candidates.filter((value) => typeof value === "string" && value.trim()) : [];
          if (list.length === 0) return null;
          try {
            return await invoke<string | null>("plugin_resolve_executable", { candidates: list.slice(0, 64) });
          } catch {
            return null;
          }
        },
        resolveHostPython: async () => {
          try {
            return await invoke<string>("plugin_resolve_host_python");
          } catch {
            return null;
          }
        },
        spawn: async (options: PluginProcessSpawnOptions) => {
          if (!options?.file || !options.file.trim()) throw new Error(t("pluginMgr.execNoCommand"));
          const channel = new Channel<PluginProcessEvent>();
          let processId = "";
          let exited = false;
          channel.onmessage = (event) => {
            if (event.type === "exit") {
              exited = true;
              if (processId) pluginProcessIds.delete(processId);
            }
            try {
              options.onEvent?.(event);
            } catch (error) {
              console.error(`[Plugin ${pluginId}] process event handler error:`, error);
            }
          };
          processId = await invoke<string>("plugin_process_spawn", {
            request: {
              pluginId,
              file: options.file,
              args: options.args || [],
              cwd: options.cwd || null,
              env: options.env || null,
            },
            onEvent: channel,
          });
          if (!exited) pluginProcessIds.add(processId);
          const id = processId;
          let termination: Promise<void> | undefined;
          const kill = () => {
            termination ??= invoke<void>("plugin_process_kill", { processId: id }).catch((error) => {
              termination = undefined;
              throw error;
            });
            return termination;
          };
          activeCleanups.push(() => {
            if (pluginProcessIds.has(id)) void kill().catch(() => {});
          });
          return {
            id,
            write: (data: string) => invoke<void>("plugin_process_write", { processId: id, data }),
            writeLine: (line: string) => invoke<void>("plugin_process_write", { processId: id, data: `${line}\n` }),
            closeStdin: () => invoke<void>("plugin_process_close_stdin", { processId: id }),
            kill,
          };
        },
      },
      storage: {
        get: (key: string) => invoke<unknown>("plugin_storage_get", { pluginId, key }),
        set: (key: string, value: unknown) => invoke<void>("plugin_storage_set", { pluginId, key, value }),
        delete: (key: string) => invoke<void>("plugin_storage_delete", { pluginId, key }),
        list: () => invoke<string[]>("plugin_storage_list", { pluginId }),
      },
      assets: {
        getDataDir: () => invoke<string>("plugin_get_data_dir", { pluginId }),
        getState: () => invoke<PluginAssetState>("plugin_get_asset_state", { pluginId }),
        installBundles: async (bundles, onProgress) => {
          const channel = new Channel<PluginAssetProgress>();
          channel.onmessage = (progress) => {
            try {
              onProgress?.(progress);
            } catch (err) {
              console.error(`[Plugin ${pluginId}] asset bundle progress callback error:`, err);
            }
          };
          const mirrorPrefix = bridge.getAppSettings().downloadMirrorPrefix?.trim() || null;
          return invoke<{ dataDir: string; installed: number; skipped: number }>("plugin_install_asset_bundles", {
            pluginId,
            bundles,
            mirrorPrefix,
            onProgress: channel,
          });
        },
        removeBundles: (subdirs) => invoke<{ removed: number }>("plugin_remove_asset_bundles", { pluginId, subdirs }),
      },
      preview: {
        getStats: () => getPreviewStats(),
        subscribeStats: (listener) => {
          if (typeof listener !== "function") return () => {};
          return subscribePreviewStats((stats) => {
            try {
              listener(stats);
            } catch (err) {
              console.error(`[Plugin ${pluginId}] preview stats listener error:`, err);
            }
          });
        },
      },
      theme: {
        get: () => readCurrentThemeState(),
        getToken: (name: string) => getThemeToken(name),
      },
      on: onEvent,
      executeCommand: executeRegisteredCommand,
      registerCommand: registerCmd,
      registerEditorCommand: registerCmd,
      registerRibbonButton: (btn) => {
        if (!btn || !btn.id || typeof btn.onClick !== "function") return;
        ribbonButtons.push({
          pluginId,
          id: `${pluginId}:${btn.id}`,
          label: btn.label || manifest.name,
          title: btn.title || btn.label,
          onClick: () => safeRun(t("pluginMgr.btnLabel", { label: btn.label }), btn.onClick),
        });
      },
      registerRibbonTab: (tab) => {
        if (!tab?.id) return;
        const id = `${pluginId}:${tab.id}`;
        if (ribbonTabs.some((entry) => entry.id === id)) return;
        const order = tab.order ?? 100;
        if ("renderView" in tab) {
          if (builtin && typeof tab.renderView === "function") {
            const entry: PluginRibbonTab = { pluginId, id, label: manifest.name, order, renderView: tab.renderView };
            copyLocalizedField(tab, entry, "label", manifest.name);
            ribbonTabs.push(entry);
          }
          return;
        }
        if (typeof tab.render !== "function") return;
        const entry: PluginRibbonTab = {
          pluginId,
          id,
          label: manifest.name,
          order,
          render: (container) => {
            try {
              return tab.render(container);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              container.innerHTML = `<div style="padding:8px;color:var(--pagella-danger);font-size:12px;">${t("pluginMgr.ribbonRenderError", { error: msg })}</div>`;
            }
          },
        };
        copyLocalizedField(tab, entry, "label", manifest.name);
        ribbonTabs.push(entry);
      },
      registerSidebarTab: (tab) => {
        if (!tab || !tab.id || typeof tab.render !== "function") return;
        const entry: PluginSidebarTab = {
          pluginId,
          id: `${pluginId}:${tab.id}`,
          label: manifest.name,
          placement: tab.placement === "rail" ? "rail" : undefined,
          icon: tab.icon === "git-branch" ? "git-branch" : undefined,
          render: (container) => {
            try {
              return tab.render(container);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              container.innerHTML = `<div style="padding:24px;color:var(--pagella-danger);font-size:13px;">${t("pluginMgr.sidebarRenderError", { error: msg })}</div>`;
            }
          },
        };
        copyLocalizedField(tab, entry, "label", manifest.name);
        sidebarTabs.push(entry);
      },
      registerRailContent: (content) => {
        if (!builtin || !content?.id || typeof content.render !== "function") return;
        const id = `${pluginId}:${content.id}`;
        if (!railContents.some((entry) => entry.id === id)) railContents.push({ ...content, id });
      },
      registerContextMenuItem: (item) => {
        if (!item || !item.id || typeof item.onClick !== "function") return;
        const entry: PluginContextMenuItem = {
          pluginId,
          id: `${pluginId}:${item.id}`,
          label: item.label || item.id,
          shortcut: item.shortcut ? normalizeShortcut(item.shortcut) : undefined,
          target: item.target,
          onClick: (ctx) => safeRun(t("pluginMgr.menuLabel", { label: item.label }), () => item.onClick(ctx)),
        };
        if (item.target === "file-tree") fileTreeMenuItems.push(entry);
        else editorMenuItems.push(entry);
      },
      registerStatusBarItem: (item) => {
        if (!item || !item.id) return;
        statusBarItems.push({
          pluginId,
          id: `${pluginId}:${item.id}`,
          text: item.text || "",
          title: item.title,
          align: item.align || "left",
          onClick: item.onClick ? () => safeRun(t("pluginMgr.statusBarLabel", { label: item.text }), item.onClick!) : undefined,
        });
      },
      registerFileViewer: (viewer) => {
        if (!builtin) throw new Error(t("pluginMgr.viewerBuiltinOnly"));
        registerFileViewer(fileViewers, pluginId, viewer);
      },
      registerWorkspaceTab,
      registerPreviewPanel: registerWorkspaceTab,
      registerEditorPanel: (panel) => {
        if (!builtin || !panel?.id || typeof panel.renderToggle !== "function" || typeof panel.renderPanel !== "function") return;
        const id = `${pluginId}:${panel.id}`;
        if (!editorPanels.some((entry) => entry.id === id)) editorPanels.push({ ...panel, id });
      },
      registerEditorTool: (tool) => {
        if (!builtin || !tool?.id || typeof tool.renderButton !== "function" || typeof tool.renderOverlay !== "function") return;
        const id = `${pluginId}:${tool.id}`;
        if (!editorTools.some((entry) => entry.id === id)) editorTools.push({ ...tool, id });
      },
      requestEditorTool: (localId, open = true, variant) => {
        const id = `${pluginId}:${localId}`;
        if (builtin && editorTools.some((tool) => tool.id === id)) bridge.requestEditorTool({ id, open, variant });
      },
      registerPreviewAction: (action) => {
        if (!builtin || !action?.id || typeof action.run !== "function") return;
        const id = `${pluginId}:${action.id}`;
        if (previewActions.some((entry) => entry.id === id)) return;
        const entry: PreviewAction = { ...action, id, label: action.id, run: () => safeRun(entry.label, action.run) };
        copyLocalizedField(action, entry, "label", action.id);
        copyLocalizedField(action, entry, "title", undefined);
        previewActions.push(entry);
      },
      registerDialog: (dialog) => {
        if (!builtin || !dialog?.id || typeof dialog.render !== "function") return;
        const id = `${pluginId}:${dialog.id}`;
        if (!dialogs.some((entry) => entry.id === id)) dialogs.push({ ...dialog, id });
      },
      openDialog: (id) => showDialog(id),
      toggleDialog: (id) => showDialog(id, true),
      registerPreviewToolbarItem: (item) => {
        if (!item || !item.id || typeof item.render !== "function") return;
        previewToolbarItems.push({
          pluginId,
          id: `${pluginId}:${item.id}`,
          order: item.order ?? 100,
          render: (container) => {
            try {
              return item.render(container);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              container.innerHTML = `<div style="padding:4px 8px;color:var(--pagella-danger);font-size:11px;">${t("pluginMgr.previewToolbarError", { error: msg })}</div>`;
            }
          },
        });
      },
      registerFileViewerToolbarItem: (item) => {
        if (!item || !item.id || !Array.isArray(item.extensions) || typeof item.render !== "function") return;
        const extensions = [...new Set(
          item.extensions
            .map((ext) => String(ext || "").trim().toLowerCase().replace(/^\./, ""))
            .filter(Boolean)
        )];
        if (extensions.length === 0) return;
        fileViewerToolbarItems.push({
          pluginId,
          id: `${pluginId}:${item.id}`,
          extensions,
          order: item.order ?? 100,
          render: (container, context) => {
            try {
              return item.render(container, context);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              container.innerHTML = `<div style="padding:2px 6px;color:var(--pagella-danger);font-size:11px;">${t("pluginMgr.viewerToolbarError", { error: msg })}</div>`;
            }
          },
        });
      },
      registerSettingsPage: (page) => {
        if (!page || typeof page.id !== "string" || !page.id || typeof page.render !== "function") return;
        const id = `${pluginId}:${page.id}`;
        if (settingsPages.some((entry) => entry.id === id)) return;
        if (builtin) {
          const corePage = page as CoreSettingsPage;
          const entry: CoreSettingsPage = { ...corePage, id, label: manifest.name };
          copyLocalizedField(corePage, entry, "label", manifest.name);
          copyLocalizedField(corePage, entry, "keywords", undefined);
          settingsPages.push(entry);
        } else {
          const domPage = page as DomSettingsPage;
          const entry: CoreSettingsPage = {
            id,
            label: manifest.name,
            keywords: normalizeSettingsKeywords(domPage.keywords),
            before: domPage.before,
            after: domPage.after,
            domRender: domPage.render,
          };
          copyLocalizedField(domPage, entry, "label", manifest.name);
          settingsPages.push(entry);
        }
      },
      registerSettingsSection: (sec) => {
        if (!sec || !sec.id || typeof sec.render !== "function") return;
        settingsSections.push({
          pluginId,
          id: `${pluginId}:${sec.id}`,
          label: sec.label || manifest.name,
          render: (container) => {
            try {
              return sec.render(container);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              container.innerHTML = `<div style="padding:12px;color:var(--pagella-danger);font-size:12px;">${t("pluginMgr.settingsPanelError", { error: msg })}</div>`;
            }
          },
        });
      },
      registerPreviewHook: (hook) => {
        if (!hook || typeof hook.transformMarkdown !== "function") return;
        const orig = hook.transformMarkdown;
        previewHooks.push({
          pluginId,
          transformMarkdown: (md: string) => {
            try {
              const res = orig(md);
              return typeof res === "string" ? res : md;
            } catch {
              return md;
            }
          },
        });
      },
      registerEditorExtension: (ext) => {
        if (ext) editorExtensions.push(ext);
      },
      registerEditorCompletionSource: (source) => {
        if (typeof source === "function") {
          editorCompletionSources.push(source);
        }
      },
      registerReferenceProvider: (provider) => {
        if (
          provider &&
          typeof provider.createSyntax === "function" &&
          typeof provider.validate === "function" &&
          typeof provider.getExportRecognition === "function"
        ) {
          referenceProvider = provider;
        }
      },
      registerExporter: (exp) => {
        if (!exp || !exp.id || typeof exp.run !== "function") return;
        exporters.push({
          pluginId,
          id: `${pluginId}:${exp.id}`,
          label: exp.label || exp.id,
          extension: exp.extension || "txt",
          run: async (ctx) => {
            try {
              await exp.run(ctx);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              bridge.notify(t("pluginMgr.exporterError", { label: exp.label, error: msg }));
            }
          },
        });
      },
    };
  };

  // Expose full global SDK on window for debugging & external scripts
  const globalSdk = {
    version: "1.6.0",
    getMarkdown: () => bridge.getMarkdown(),
    setMarkdown: (next: string) => bridge.setMarkdown(next),
    getSelection: () => bridge.getSelection(),
    replaceSelection: (text: string) => bridge.replaceSelection(text),
    getActiveDoc: () => bridge.getActiveDoc(),
    getMdRules: () => bridge.getMdRules(),
    updateMdRules: (patch: Partial<MdToWordRules>) => bridge.updateMdRules(patch),
    workspace: {
      getTrees: () => bridge.getWorkspaceTrees(),
      getFolders: () => bridge.getWorkspaceFolders(),
      getOpenTabs: () => bridge.getOpenTabs(),
      openFile: (path: string) => bridge.openFile(path),
      readFile: (path: string) => bridge.readFile(path),
      writeFile: (path: string, content: string) => bridge.writeFile(path, content),
      restoreFiles: (request: MarkdownRestore) =>
        bridge.restoreWorkspaceFiles(request),
    },
    executeCommand: executeRegisteredCommand,
    listCommands: () => editorCommands.map((c) => ({ id: c.id, label: c.label, shortcut: c.shortcut })),
    on: (event: AppEventName, listener: (payload: unknown) => void) => {
      let set = eventListeners.get(event);
      if (!set) {
        set = new Set();
        eventListeners.set(event, set);
      }
      set.add(listener);
      return () => set?.delete(listener);
    },
    notify: (msg: string) => bridge.notify(msg),
    preview: {
      getStats: () => getPreviewStats(),
      subscribeStats: (listener: (stats: PreviewContentStats) => void) => {
        if (typeof listener !== "function") return () => {};
        return subscribePreviewStats(listener);
      },
    },
    theme: {
      get: () => readCurrentThemeState(),
      getToken: (name: string) => getThemeToken(name),
    },
    getLoadedPlugins: () => [...loadedIds],
  };
  (window as unknown as { pagella?: typeof globalSdk; mdTransformer?: typeof globalSdk }).pagella = globalSdk;
  (window as unknown as { mdTransformer?: typeof globalSdk }).mdTransformer = globalSdk;

  // Native commands share the shortcut registry. Preserve existing keybinding IDs.
  registerMarkdownEditorCommands({
    registerCommand: commandBindings(EDITOR_COMMAND_NAMESPACE, "Pagella", true).registerCmd,
    getEditorView: bridge.getEditorView,
    getActiveDoc: bridge.getActiveDoc,
    getRecognition: () => resolveRecognition(bridge.getAppSettings().recognition),
  });
  editorCompletionSources.push(completeMath);
  const word = wordTools(bridge);
  dialogs.push(word.dialog);
  previewActions.push(word.mergeAction);
  settingsPages.push(word.templates);

  // 1. Activate enabled built-in Core Plugins via the exact same SDK
  for (const core of CORE_PLUGINS) {
    if (!core.required && disabledCoreSet.has(core.id)) continue;
    enabledCoreIds.add(core.id);
    const api = createPluginApi(
      core.id,
      { id: core.id, name: core.name, version: core.version, description: core.description },
      () => bridge.getPluginSettings(core.id),
      true
    );
    const viewerCount = fileViewers.length;
    try {
      const cleanup = core.activate(api);
      if (typeof cleanup === "function") activeCleanups.push(cleanup);
      loadedIds.push(core.id);
    } catch (err) {
      fileViewers.length = viewerCount;
      runtimeErrors[core.id] = err instanceof Error ? err.message : String(err);
    }
  }

  // 2. Activate enabled external Community Plugins via the exact same SDK
  for (const plugin of discovered) {
    if (!enabledExternalSet.has(plugin.id)) continue;

    if (plugin.loadError) {
      runtimeErrors[plugin.id] = plugin.loadError;
      continue;
    }

    if (plugin.styleCss && plugin.styleCss.trim()) {
      const styleEl = document.createElement("style");
      styleEl.setAttribute("data-pagella-plugin", plugin.id);
      styleEl.textContent = plugin.styleCss;
      document.head.appendChild(styleEl);
    }

    if (plugin.mainCode && plugin.mainCode.trim()) {
  const api = createPluginApi(
    plugin.id,
    plugin.manifest,
    () => resolvePluginSettingsWithDefaults(plugin, bridge.getPluginSettings(plugin.id)),
    false,
    plugin.dir
  );

      try {
        const exportsObj: Record<string, unknown> = {};
        const moduleObj: { exports: unknown } = { exports: exportsObj };
        const factory = new Function("exports", "module", "api", "pagella", "mdTransformer", plugin.mainCode);
        factory(exportsObj, moduleObj, api, globalSdk, globalSdk);

        const exported = moduleObj.exports as
          | { activate?: (a: PluginApi) => void | (() => void); deactivate?: () => void }
          | ((a: PluginApi) => void | (() => void));

        let cleanup: void | (() => void) = undefined;
        if (typeof exported === "function") {
          cleanup = exported(api);
        } else if (exported && typeof exported.activate === "function") {
          cleanup = exported.activate(api);
          if (typeof exported.deactivate === "function") {
            activeCleanups.push(exported.deactivate);
          }
        }
        if (typeof cleanup === "function") {
          activeCleanups.push(cleanup);
        }
        loadedIds.push(plugin.id);
      } catch (err) {
        runtimeErrors[plugin.id] = err instanceof Error ? err.message : String(err);
      }
    } else {
      loadedIds.push(plugin.id);
    }
  }

  const assignedShortcuts = new Set(editorCommands.map(({ shortcut }) => shortcut));
  for (const [command, fallback] of conditionalShortcuts) {
    const alias = normalizeShortcut(fallback.shortcut);
    if (alias && command.shortcut === normalizeShortcut(fallback.when) && !assignedShortcuts.has(alias)) {
      command.shortcutAliases = [alias];
      assignedShortcuts.add(alias);
    }
  }

  ribbonTabs.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  previewToolbarItems.sort((a, b) => a.order - b.order);
  fileViewerToolbarItems.sort((a, b) => a.order - b.order);

  return {
    enabledCoreIds,
    ribbonTabs,
    ribbonButtons,
    sidebarTabs,
    railContents,
    editorCommands,
    editorMenuItems,
    fileTreeMenuItems,
    statusBarItems,
    previewToolbarItems,
    fileViewerToolbarItems,
    previewActions,
    dialogs,
    workspaceTabs,
    fileViewers,
    editorPanels,
    editorTools,
    settingsSections,
    settingsPages,
    previewHooks,
    editorExtensions,
    editorCompletionSources,
    referenceProvider,
    exporters,
    runtimeErrors,
  };
}
