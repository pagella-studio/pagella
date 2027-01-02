import { markdownTree, useFileViewerTabs } from "./documents/fileViewerTabs";
import { readDockLayout, type SavedDockGroup } from "./utils/workspaceDockLayout";
import { fileExtension, markdownExtensions } from "./plugins/fileViewers";
import type { Issue } from "./utils/recognition";
import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useConversionJobs } from "./conversion/conversionJobs";
import type { WordEngineOptions } from "./conversion/wordExport";
import { version as appVersion } from "../package.json";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { X } from "lucide-react";
import type { EditorView } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import type {
  AppSettings,
  DiscoveredPlugin,
  EditorTab,
  EngineHealth,
  HistoryEntry,
  MdToWordRules,
  MergeExportOptions,
  NavTab,
  PersistedState,
  PluginModalRequest,
  ScannedFile,
  ViewMode,
  WorkspacePaneCount,
  AppUpdateManifest,
  RemotePluginReleaseManifest,
  RemoteUpdateState,
  WorkspaceNode,
} from "./types";
import {
  BUILTIN_MD_TO_WORD_PRESETS,
  DEFAULT_SETTINGS,
  DEFAULT_MASTER_PRESET_ID,
  createBaseMdToWordRules,
  normalizePersistedMdToWordPresets,
} from "./presets";
import { PresetCatalogContext, type PresetCatalog } from "./presetCatalog";
import {
  applyThemeToDocument,
  normalizeColorScheme,
  normalizeThemeMode,
  persistThemeMirror,
  readThemeMirror,
  resolveDarkMode,
} from "./theme/colorSchemes";
import {
  formatBackendError,
  getLocale,
  normalizeLocaleMode,
  setLocaleMode,
  syncSystemLocale,
  t as tr,
  useI18n,
} from "./i18n";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { TitleBar } from "./components/TitleBar";
import { StatusBar } from "./components/StatusBar";
import { ActivityRail } from "./components/ActivityRail";
import { WorkspaceView } from "./components/WorkspaceView";
import {
  defaultDocumentOutputPath as defaultOutputPathForPath,
  documentPathKey as normPathKey,
  renameWorkspaceTab,
  useDocumentStore,
  WorkspaceDocumentsContext,
} from "./documents/workspaceDocuments";
import { WorkspaceFilesContext, type WorkspaceFiles } from "./documents/workspaceFiles";
import { PluginDomHost } from "./components/PluginDomHost";
import {
  activeFolders,
  EMPTY_WORKSPACE_SELECTION,
  folderContainsFile,
  folderKey,
  openWorkspace,
  restoreWorkspaceSelection,
  selectWorkspace,
  updateWorkspaceFolders,
} from "./utils/workspaceSelection";
import type { GitRequest } from "./plugins/gitTypes";
import {
  activateEnabledPlugins,
  executeRegisteredCommand,
  emitAppEvent,
  resolvePluginSettingsWithDefaults,
  teardownAllPlugins,
  type PluginHostBridge,
  type PluginRuntimeSnapshot,
} from "./plugins/pluginManager";
import { QUICK_OPEN_COMMAND_ID } from "./plugins/quickOpen/QuickOpenModal";
import { CORE_PLUGINS } from "./plugins/builtinPlugins";
import { APP_GITHUB_REPO, resolvePluginUpdateSource } from "./plugins/officialCatalog";
import type { EditorToolRequest } from "./plugins/workspaceTabs";
import { cancelEditorReview, openEditorReview } from "./editor/markdown/editorReview";
import { editorDocumentPath } from "./documents/editorDocumentPath";
import { findSingleShortcutCommand, isBrowserReloadShortcut } from "./plugins/shortcuts";
import { isTextInputHistoryShortcut } from "./utils/textInputShortcuts";
import { createShortcutSequenceHandler } from "./plugins/shortcutSequences";
import { PreviewServicesContext } from "./plugins/previewContext";
import { WORD_COMMAND_NAMESPACE, MERGE_EXPORT_OPEN_COMMAND } from "./editor/word/wordCommands";
import { documentTabs } from "./editor/documentTabs";
import { runSingleWordExport } from "./editor/word/runSingleWordExport";
import { runMergeWordExport } from "./editor/word/runMergeWordExport";
import { EDITOR_COMMAND_NAMESPACE, LEGACY_EDITOR_COMMAND_IDS } from "./editor/markdown/markdownEditorCommands";

const STATE_VERSION = 14;
const CANVAS_PLUGIN_ID = "canvas";
const LEGACY_CANVAS_PLUGIN_ID = "enhanced-clipboard";
const LEGACY_INFINITE_CANVAS_PLUGIN_ID = "infinite-canvas";

const LEGACY_MORD_CORE_IDS = new Set([
  WORD_COMMAND_NAMESPACE,
  EDITOR_COMMAND_NAMESPACE,
  "core.text-format",
  "core.ribbon-heading",
  "core.ribbon-table",
  "core.ribbon-image",
  "core.ribbon-math",
  "core.ribbon-layout",
  "core.template-preset",
  "core.merge-export",
  "core.word-preview-export",
]);

function migratePreviewPanelId(id: string): string {
  if (id === "word" || id === "mord") return "editor";
  for (const legacyId of [LEGACY_CANVAS_PLUGIN_ID, LEGACY_INFINITE_CANVAS_PLUGIN_ID]) {
    const previousPrefix = `${legacyId}:`;
    if (id.startsWith(previousPrefix)) return `${CANVAS_PLUGIN_ID}:${id.slice(previousPrefix.length)}`;
  }
  return id;
}

function migrateDisabledCorePluginIds(ids: string[]): string[] {
  const next = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string") continue;
    if (!LEGACY_MORD_CORE_IDS.has(id)) {
      next.add(id);
    }
  }
  return [...next];
}

function migratePluginId(id: string): string {
  return id === LEGACY_CANVAS_PLUGIN_ID || id === LEGACY_INFINITE_CANVAS_PLUGIN_ID
    ? CANVAS_PLUGIN_ID
    : id;
}

const LEGACY_KEYBINDING_IDS: Record<string, string> = {
  ...Object.fromEntries(LEGACY_EDITOR_COMMAND_IDS),
  "core.merge-export:open": MERGE_EXPORT_OPEN_COMMAND,
};

function migrateLegacyKeybindings(
  bindings: Record<string, string> | undefined
): Record<string, string> {
  if (!bindings) return {};
  const next = { ...bindings };
  for (const [legacyId, nextId] of Object.entries(LEGACY_KEYBINDING_IDS)) {
    if (!Object.prototype.hasOwnProperty.call(next, legacyId)) continue;
    if (!Object.prototype.hasOwnProperty.call(next, nextId)) {
      next[nextId] = next[legacyId];
    }
    delete next[legacyId];
  }
  return next;
}

function publishDocumentChange(change: { path: string; name: string; content: string }) {
  emitAppEvent("doc:change", change);
}

const loadSettingsView = () =>
  import("./components/SettingsView").then((module) => ({ default: module.SettingsView }));
const SettingsView = lazy(loadSettingsView);

function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v.replace(/^v/i, "").split(/[^0-9]+/).filter(Boolean).map((n) => Number(n));
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export default function App() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<NavTab>("workspace");
  useEffect(() => {
    if (activeTab === "settings") {
      document.dispatchEvent(new Event("md-dock-reparent"));
    }
  }, [activeTab]);
  // Preload the Settings chunk during idle time so first open is instant
  // without stalling the enter transition.
  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (win.requestIdleCallback) {
      const id = win.requestIdleCallback(() => { void loadSettingsView(); }, { timeout: 1500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => { void loadSettingsView(); }, 900);
    return () => window.clearTimeout(timer);
  }, []);
  const [presetCatalog, setPresetCatalog] = useState<PresetCatalog>(() => ({
    presets: BUILTIN_MD_TO_WORD_PRESETS.map((preset) => ({ ...preset })),
    activeMdToWordPresetId: DEFAULT_MASTER_PRESET_ID,
  }));
  const { presets: mdToWordPresets, activeMdToWordPresetId } = presetCatalog;
  const [draftMdRules, setDraftMdRules] = useState<MdToWordRules>(() => createBaseMdToWordRules());
  const [settings, setSettings] = useState<AppSettings>(() => {
    const mirror = readThemeMirror();
    return mirror ? { ...DEFAULT_SETTINGS, ...mirror } : DEFAULT_SETTINGS;
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  const themeMode = normalizeThemeMode(settings.theme);
  const resolvedDarkUi = resolveDarkMode(themeMode, systemPrefersDark);
  const activeColorScheme = normalizeColorScheme(settings.colorScheme);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [ribbonGroupWidths, setRibbonGroupWidths] = useState<Record<string, number>>({});
  const [ribbonLocked, setRibbonLocked] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(204);
  const [outlineWidth, setOutlineWidth] = useState(204);
  const [viewMode, setViewMode] = useState<ViewMode>("editor");
  const [workspacePanelCount, setWorkspacePanelCount] = useState<WorkspacePaneCount>(1);
  const [workspacePaneWidths, setWorkspacePaneWidths] = useState<number[]>([48, 52]);
  const [workspaceDockLayout, setWorkspaceDockLayout] = useState<SavedDockGroup[]>();
  const [previewPanelId, setPreviewPanelId] = useState("editor");
  const [workspaceTabFocus, setWorkspaceTabFocus] = useState<{ id?: string; filePath?: string; side?: "other"; toggle?: boolean; nonce: number } | null>(null);
  const [settingsPageFocus, setSettingsPageFocus] = useState<{ id: string; nonce: number } | null>(null);
  const [previewPanelOrder, setPreviewPanelOrder] = useState<string[]>([]);
  const [editorToolRequest, setEditorToolRequest] = useState<EditorToolRequest>();
  const [openPluginDialogId, setOpenPluginDialogId] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<RemoteUpdateState>({
    app: null,
    plugins: {},
    pluginErrors: {},
  });
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateLastCheckedAt, setUpdateLastCheckedAt] = useState<string | null>(null);
  const discoveredPluginsRef = useRef<DiscoveredPlugin[]>([]);

  const checkSinglePluginUpdate = useCallback(
    async (
      pluginId: string,
      source: string,
      opts?: { mirrorOverride?: string }
    ): Promise<RemotePluginReleaseManifest> => {
      const mirror = (opts?.mirrorOverride ?? settings.downloadMirrorPrefix ?? "").trim();
      const manifest = await invoke<RemotePluginReleaseManifest>("fetch_plugin_release_manifest", {
        source,
        mirrorPrefix: mirror || null,
      });
      setUpdateState((prev) => {
        const nextErrors = { ...prev.pluginErrors };
        delete nextErrors[pluginId];
        return {
          ...prev,
          plugins: { ...prev.plugins, [manifest.id || pluginId]: manifest },
          pluginErrors: nextErrors,
        };
      });
      return manifest;
    },
    [settings.downloadMirrorPrefix]
  );

  const checkRemoteUpdates = useCallback(
    async (opts?: { silent?: boolean; mirrorOverride?: string }) => {
      const silent = Boolean(opts?.silent);
      const mirror = (opts?.mirrorOverride ?? settings.downloadMirrorPrefix ?? "").trim();
      setCheckingUpdate(true);
      if (!silent) setUpdateError(null);
      try {
        const appPromise = invoke<AppUpdateManifest>("fetch_app_update_manifest", {
          repo: APP_GITHUB_REPO,
          mirrorPrefix: mirror || null,
        })
          .then((app) => ({ ok: true as const, app }))
          .catch((err) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }));

        const installed = discoveredPluginsRef.current;
        const pluginPromises = installed
          .map((p) => {
            const source = resolvePluginUpdateSource(p.id, p.manifest);
            return source ? { id: p.id, source } : null;
          })
          .filter((item): item is { id: string; source: string } => Boolean(item))
          .map(({ id, source }) =>
            invoke<RemotePluginReleaseManifest>("fetch_plugin_release_manifest", {
              source,
              mirrorPrefix: mirror || null,
            })
              .then((manifest) => ({ id, ok: true as const, manifest }))
              .catch((err) => ({ id, ok: false as const, error: err instanceof Error ? err.message : String(err) }))
          );

        const [appResult, ...pluginResults] = await Promise.all([appPromise, ...pluginPromises]);
        const nextPlugins: Record<string, RemotePluginReleaseManifest> = {};
        const nextPluginErrors: Record<string, string> = {};
        for (const r of pluginResults) {
          if (r.ok) {
            nextPlugins[r.manifest.id || r.id] = r.manifest;
          } else {
            nextPluginErrors[r.id] = r.error;
          }
        }

        setUpdateState((prev) => ({
          app: appResult.ok ? appResult.app : prev.app,
          plugins: { ...prev.plugins, ...nextPlugins },
          pluginErrors: nextPluginErrors,
        }));

        if (!appResult.ok) {
          if (!silent) setUpdateError(formatBackendError(appResult.error));
        } else {
          setUpdateError(null);
          setUpdateLastCheckedAt(new Date().toLocaleTimeString(getLocale(), { hour12: false }));
        }
      } catch (err) {
        if (!silent) setUpdateError(formatBackendError(err));
      } finally {
        setCheckingUpdate(false);
      }
    },
    [settings.downloadMirrorPrefix]
  );

  // Multi-root workspace state
  const [workspaceSelection, setWorkspaceSelection] = useState(EMPTY_WORKSPACE_SELECTION);
  const workspaceFolders = activeFolders(workspaceSelection);
  const [fileTrees, setFileTrees] = useState<WorkspaceNode[]>([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);

  const {
    tabs, setTabs, active: activeEditorTab, setActiveId: setActiveEditorTabId, tabsRef, activeRef: activeEditorTabRef,
    open: openDocument, changeMarkdown: handleChangeSourceMarkdown, save: saveDocument, remove: forceRemoveTabs,
  } = useDocumentStore(publishDocumentChange);
  const activeDoc = activeEditorTab;
  const [pendingCloseQueue, setPendingCloseQueue] = useState<EditorTab[]>([]);
  const [pendingWorkspaceRemoval, setPendingWorkspaceRemoval] = useState<{
    workspaceId: string;
    root: string;
    dirtyTabs: EditorTab[];
  } | null>(null);
  const [removingWorkspace, setRemovingWorkspace] = useState(false);
  const [workspaceRemovalError, setWorkspaceRemovalError] = useState("");

  const [discoveredPlugins, setDiscoveredPlugins] = useState<DiscoveredPlugin[]>([]);
  discoveredPluginsRef.current = discoveredPlugins;
  const hasAppUpdate = Boolean(
    updateState.app?.version && compareSemver(updateState.app.version, appVersion) > 0,
  );
  const hasPluginUpdate = useMemo(() => {
    const localMap = new Map(discoveredPlugins.map((p) => [p.id, p.manifest.version || "0.0.0"]));
    for (const [id, remote] of Object.entries(updateState.plugins)) {
      const localVersion = localMap.get(id);
      if (!localVersion || !remote?.version || !remote.package?.url || !remote.package?.sha256) continue;
      if (compareSemver(remote.version, localVersion) > 0) return true;
    }
    return false;
  }, [discoveredPlugins, updateState.plugins]);
  const hasAnyUpdate = hasAppUpdate || hasPluginUpdate;
  const [disabledCorePluginIds, setDisabledCorePluginIds] = useState<string[]>([]);
  const [enabledPluginIds, setEnabledPluginIds] = useState<string[]>([]);
  const [pluginSettings, setPluginSettings] = useState<Record<string, Record<string, unknown>>>({});
  const [pluginModal, setPluginModal] = useState<PluginModalRequest | null>(null);
  const [pluginRuntime, setPluginRuntime] = useState<PluginRuntimeSnapshot>({
    enabledCoreIds: new Set(CORE_PLUGINS.map((c) => c.id)),
    ribbonTabs: [],
    ribbonButtons: [],
    sidebarTabs: [],
    railContents: [],
    editorCommands: [],
    editorMenuItems: [],
    fileTreeMenuItems: [],
    statusBarItems: [],
    previewToolbarItems: [],
    fileViewerToolbarItems: [],
    previewActions: [],
    dialogs: [],
    workspaceTabs: [],
    fileViewers: [],
    editorPanels: [],
    editorTools: [],
    settingsSections: [],
    settingsPages: [],
    previewHooks: [],
    editorExtensions: [],
    editorCompletionSources: [],
    referenceProvider: null,
    exporters: [],
    runtimeErrors: {},
  });
  const workspaceTrees = useMemo(() => markdownTree(fileTrees), [fileTrees]);
  const workspaceSurfaces = useMemo(() => [...documentTabs, ...pluginRuntime.workspaceTabs], [pluginRuntime.workspaceTabs]);
  const { filters, openViewer, updateViewerPaths, workspaceTabs } = useFileViewerTabs(
    workspaceSurfaces, pluginRuntime.fileViewers,
  );
  const [loadingPlugins, setLoadingPlugins] = useState(false);
  const [pluginToast, setPluginToast] = useState("");
  const [health, setHealth] = useState<EngineHealth | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (!hydrated) return;
    if (settings.autoCheckUpdates === false) return;
    const startupTimer = window.setTimeout(() => {
      void checkRemoteUpdates({ silent: true });
    }, 4000);
    const intervalTimer = window.setInterval(() => {
      void checkRemoteUpdates({ silent: true });
    }, 4 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(intervalTimer);
    };
  }, [checkRemoteUpdates, hydrated, settings.autoCheckUpdates]);
  const [isDragging, setIsDragging] = useState(false);

  const { status: conversionStatus, run: runConversionJob, resetResult: resetConversionResult } = useConversionJobs();

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const editorViewRef = useRef<EditorView | null>(null);
  const workspaceSelectionRef = useRef(workspaceSelection);
  const workspaceFoldersRef = useRef(workspaceFolders);
  const workspaceRefreshId = useRef(0);
  const workspaceTreesRef = useRef(workspaceTrees);
  workspaceTreesRef.current = workspaceTrees;
  const pluginSettingsRef = useRef(pluginSettings);
  pluginSettingsRef.current = pluginSettings;
  const pluginRuntimeRef = useRef(pluginRuntime);
  pluginRuntimeRef.current = pluginRuntime;
  const pluginToastTimerRef = useRef<number | null>(null);
  const localWriteAtRef = useRef<Map<string, number>>(new Map());
  const pendingTextWrites = useRef(new Map<string, Promise<void>>());
  const writeTextFile = useCallback((path: string, content: string) => {
    const key = normPathKey(path);
    const writes = pendingTextWrites.current;
    const previous = writes.get(key);
    const write = (previous?.catch(() => {}) ?? Promise.resolve())
      .then(() => invoke<void>("write_text_file", { path, content }))
      .finally(() => {
        localWriteAtRef.current.set(key, Date.now());
        if (writes.get(key) === write) writes.delete(key);
      });
    writes.set(key, write);
    return write;
  }, []);
  const externalConflictRef = useRef<Record<string, string>>({});
  const externalSyncInFlightRef = useRef(false);
  const openFilePathRef = useRef<(path: string, activate?: boolean, fromWorkspace?: boolean, targetGroup?: "current" | "other") => Promise<void>>(async () => {});
  const saveActiveTabRef = useRef<() => Promise<void>>(async () => {});
  const saveDirtyDocsRef = useRef<() => Promise<{ saved: number; failed: string[] }>>(async () => ({ saved: 0, failed: [] }));
  const runConvertBridgeRef = useRef<() => Promise<void>>(async () => {});
  const runMergeExportRef = useRef<PluginHostBridge["runMergeExport"]>(async () => false);

  const activeMdPreset = useMemo(
    () =>
      mdToWordPresets.find((p) => p.preset_id === activeMdToWordPresetId) ||
      mdToWordPresets[0] ||
      draftMdRules,
    [mdToWordPresets, activeMdToWordPresetId, draftMdRules]
  );

  const activeMdPresetRef = useRef(activeMdPreset);
  activeMdPresetRef.current = activeMdPreset;
  const presetCatalogService = useMemo(() => ({
    catalog: presetCatalog,
    active: activeMdPreset,
    update: setPresetCatalog,
  }), [activeMdPreset, presetCatalog]);

  const handleUpdateMdPreset = useCallback((updated: MdToWordRules) => {
    if (updated.preset_id === "__draft__" || mdToWordPresets.length === 0) {
      setDraftMdRules(updated);
      return;
    }
    setPresetCatalog((current) => ({
      ...current,
      presets: current.presets.map((preset) => preset.preset_id === updated.preset_id ? updated : preset),
    }));
  }, [mdToWordPresets.length]);

  const showPluginToast = useCallback((msg: string) => {
    setPluginToast(msg);
    if (pluginToastTimerRef.current !== null) {
      window.clearTimeout(pluginToastTimerRef.current);
    }
    pluginToastTimerRef.current = window.setTimeout(() => {
      setPluginToast("");
      pluginToastTimerRef.current = null;
    }, 3000);
  }, []);

  const refreshWorkspaces = useCallback(async (explicitFolders?: string[]) => {
    const folders = explicitFolders ?? workspaceFoldersRef.current;
    const refreshId = ++workspaceRefreshId.current;
    if (folders.length === 0) {
      setFileTrees([]);
      setLoadingWorkspaces(false);
      return;
    }
    setLoadingWorkspaces(true);
    try {
      const viewerExtensions = pluginRuntimeRef.current.fileViewers.flatMap(viewer => viewer.extensions);
      const results = await Promise.allSettled(
        folders.map((rootPath) => invoke<WorkspaceNode>("list_workspace_tree", { rootPath, viewerExtensions }))
      );
      if (refreshId === workspaceRefreshId.current) {
        setFileTrees(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []));
        emitAppEvent("workspace:refresh", { folders });
      }
    } finally {
      if (refreshId === workspaceRefreshId.current) setLoadingWorkspaces(false);
    }
  }, []);

  // Rescan only when the supported extensions change, not on every plugin reload.
  const extensionKey = pluginRuntime.fileViewers.flatMap(viewer => viewer.extensions).sort().join(",");
  const previousExtensions = useRef("");
  useEffect(() => {
    if (previousExtensions.current === extensionKey) return;
    previousExtensions.current = extensionKey;
    void refreshWorkspaces();
  }, [extensionKey, refreshWorkspaces]);

  const applyWorkspaceSelection = useCallback(async (next: typeof workspaceSelection) => {
    const changedWorkspace = next.activeId !== workspaceSelectionRef.current.activeId;
    workspaceSelectionRef.current = next;
    workspaceFoldersRef.current = activeFolders(next);
    setWorkspaceSelection(next);
    if (changedWorkspace) setFileTrees([]);
    await refreshWorkspaces(workspaceFoldersRef.current);
  }, [refreshWorkspaces]);

  const refreshPlugins = useCallback(async () => {
    setLoadingPlugins(true);
    try {
      const list = await invoke<DiscoveredPlugin[]>("list_plugins") || [];
      setDiscoveredPlugins(list.some((plugin) => plugin.id === CANVAS_PLUGIN_ID)
        ? list.filter((plugin) => plugin.id !== LEGACY_CANVAS_PLUGIN_ID && plugin.id !== LEGACY_INFINITE_CANVAS_PLUGIN_ID)
        : list);
    } catch {
      setDiscoveredPlugins([]);
    } finally {
      setLoadingPlugins(false);
    }
  }, []);

  const pluginBridgeRef = useRef<PluginHostBridge | null>(null);
  pluginBridgeRef.current = {
    getEditorView: () => editorViewRef.current,
    getMarkdown: () => activeEditorTabRef.current?.content ?? "",
    setMarkdown: (next: string) => {
      handleChangeSourceMarkdown(next);
    },
    getSelection: () => {
      const view = editorViewRef.current;
      if (!view) return { from: 0, to: 0, text: "" };
      const sel = view.state.selection.main;
      return {
        from: sel.from,
        to: sel.to,
        text: view.state.sliceDoc(sel.from, sel.to),
      };
    },
    replaceSelection: (text: string) => {
      const view = editorViewRef.current;
      if (!view) return;
      const sel = view.state.selection.main;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: text },
        selection: { anchor: sel.from + text.length },
      });
      view.focus();
    },
    getActiveDoc: () => {
      const d = activeEditorTabRef.current;
      if (!d) return null;
      return { path: d.path, name: d.name, stem: d.stem, ext: d.ext, direction: d.direction };
    },
    getEditorSnapshot: () => {
      const view = editorViewRef.current;
      const doc = activeEditorTabRef.current;
      if (!view || !doc || doc.loading ||
        (view.state.facet(editorDocumentPath) ?? "") !== (doc.path ?? "")) return null;
      const selection = view.state.selection.main;
      return {
        docId: doc.id,
        path: doc.path,
        name: doc.name,
        markdown: view.state.doc.toString(),
        selection: {
          from: selection.from,
          to: selection.to,
          text: view.state.sliceDoc(selection.from, selection.to),
        },
        cursorLine: view.state.doc.lineAt(selection.head).number,
        dirty: Boolean(doc.dirty),
        isVirtual: Boolean(doc.isVirtual),
      };
    },
    applyRangeEdit: (edit) => {
      const view = editorViewRef.current;
      const doc = activeEditorTabRef.current;
      if (!view || !doc) return { ok: false, reason: tr("app.noActiveEditor") };
      if (edit.docId && doc.id !== edit.docId) return { ok: false, reason: tr("app.activeDocSwitched") };
      const length = view.state.doc.length;
      if (edit.from < 0 || edit.to < edit.from || edit.to > length) {
        return { ok: false, reason: tr("app.invalidEditRange") };
      }
      if (view.state.sliceDoc(edit.from, edit.to) !== edit.expectedText) {
        return { ok: false, reason: tr("app.sourceChangedRetry") };
      }
      cancelEditorReview(view);
      view.dispatch({
        changes: { from: edit.from, to: edit.to, insert: edit.text },
        selection: { anchor: edit.from + edit.text.length },
        userEvent: "input",
      });
      view.focus();
      return { ok: true };
    },
    startEditorReview: (review) => {
      const view = editorViewRef.current;
      const doc = activeEditorTabRef.current;
      if (!view || !doc) return { started: false, reason: tr("app.noActiveEditor") };
      if (doc.loading || (review.docId && doc.id !== review.docId) ||
        (view.state.facet(editorDocumentPath) ?? "") !== (doc.path ?? "")) {
        return { started: false, reason: tr("app.activeDocSwitchedPreview") };
      }
      const result = openEditorReview(view, review);
      if (result.started) {
        setActiveTab("workspace");
        setWorkspaceTabFocus((previous) => ({
          id: `editor:${doc.dockId ?? doc.id}`,
          nonce: (previous?.nonce ?? 0) + 1,
        }));
      }
      return result;
    },
    openWorkspaceTab: (tabId: string) => {
      setActiveTab("workspace");
      const rawId = tabId.replace(/^preview:/, "");
      const matched = pluginRuntimeRef.current.workspaceTabs.find((tab) => tab.id === rawId);
      const isRightSide = matched
        ? matched.defaultSide === "right"
        : rawId === "columbia" || rawId.startsWith("columbia:") ||
          rawId === "canvas" || rawId.startsWith("canvas:") ||
          rawId === LEGACY_INFINITE_CANVAS_PLUGIN_ID || rawId.startsWith(`${LEGACY_INFINITE_CANVAS_PLUGIN_ID}:`);
      setWorkspaceTabFocus((previous) => ({ id: tabId, side: isRightSide ? "other" : undefined, nonce: (previous?.nonce ?? 0) + 1 }));
    },
    openSettings: (pageId?: string) => {
      setActiveTab("settings");
      setSettingsPageFocus(pageId ? { id: pageId, nonce: Date.now() } : null);
    },
    getWorkspaceTrees: () => workspaceTreesRef.current,
    getWorkspaceFolders: () => workspaceFoldersRef.current,
    runWorkspaceGit: (folder: string, request: GitRequest) => {
      const root = workspaceFoldersRef.current.find((path) => folderKey(path) === folderKey(folder));
      if (!root) return Promise.reject(new Error(tr("app.folderNotInWorkspace")));
      return invoke("workspace_git", { folder: root, request });
    },
    refreshWorkspaceTrees: refreshWorkspaces,
    getOpenTabs: () => tabsRef.current,
    openFile: (path: string, options?: { targetGroup?: "current" | "other" }) =>
      openFilePathRef.current(path, true, false, options?.targetGroup),
    readFile: (path: string) => invoke<string>("read_text_file", { path }),
    writeFile: writeTextFile,
    restoreWorkspaceFiles: async (request) => {
      const { root, changes } = request;
      const allowed = workspaceFoldersRef.current.some((path) => folderKey(path) === folderKey(root));
      const docPath = activeEditorTabRef.current?.path;
      if (!allowed && (workspaceFoldersRef.current.length || !docPath ||
        folderKey(docPath.replace(/[\\/][^\\/]+$/, "")) !== folderKey(root))) {
        throw new Error(tr("app.workspaceChangedAbort"));
      }
      const paths = new Set(changes.map(({ path }) => normPathKey(path)));
      if (tabsRef.current.some((tab) => tab.path && paths.has(normPathKey(tab.path)) && (tab.dirty || tab.loading))) {
        throw new Error(tr("app.targetDocBusyOrDirty"));
      }
      const written = new Map<string, string>();
      const removed = new Set<string>();
      const backup = await invoke<string>("plugin_restore_markdown", { root, changes });
      for (const change of changes) {
        const key = normPathKey(change.path);
        localWriteAtRef.current.set(key, Date.now());
        if (change.before === null) removed.add(key);
        else written.set(key, change.before);
      }
      if (written.size || removed.size) {
        const removedTabIds = new Set(tabsRef.current
          .filter((tab) => tab.path && !tab.isVirtual && !tab.dirty && removed.has(normPathKey(tab.path)))
          .map((tab) => tab.id));
        setTabs((prev) => prev.flatMap((tab) => {
          if (!tab.path || tab.isVirtual || tab.dirty) return [tab];
          const key = normPathKey(tab.path);
          if (removed.has(key)) return [];
          if (written.has(key)) {
            const content = written.get(key)!;
            return [{ ...tab, content, savedContent: content, diffBaseContent: undefined, dirty: false }];
          }
          return [tab];
        }));
        if (removedTabIds.size) {
          setActiveEditorTabId((current) => removedTabIds.has(current) ? "" : current);
        }
        await refreshWorkspaces();
      }
      return backup;
    },
    saveActiveDoc: () => saveActiveTabRef.current(),
    saveDirtyDocs: () => saveDirtyDocsRef.current(),
    getMdRules: () => activeMdPresetRef.current,
    updateMdRules: (patch: Partial<MdToWordRules>) => {
      const cur = activeMdPresetRef.current;
      const updated = { ...cur, ...patch };
      handleUpdateMdPreset(updated);
      emitAppEvent("rules:change", updated);
    },
    getPluginSettings: (pluginId: string) => pluginSettingsRef.current[pluginId] || {},
    setPluginSettings: (pluginId: string, patch: Record<string, unknown>) => {
      setPluginSettings((prev) => ({
        ...prev,
        [pluginId]: { ...(prev[pluginId] || {}), ...patch },
      }));
    },
    getAppSettings: () => settingsRef.current,
    runWordExport: () => runConvertBridgeRef.current(),
    runMergeExport: (options, onReviewJump) => runMergeExportRef.current(options, onReviewJump),
    openPluginDialog: (id, toggle) => {
      setOpenPluginDialogId((current) => toggle && current === id ? null : id);
      window.focus();
    },
    requestEditorTool: (request) => {
      if (!activeEditorTabRef.current) return;
      if (request.open) setActiveTab("workspace");
      setEditorToolRequest(request);
    },
    openModal: (req: PluginModalRequest) => setPluginModal(req),
    notify: showPluginToast,
  };

  useEffect(() => {
    if (hydrated) refreshPlugins();
  }, [hydrated, refreshPlugins]);

  useEffect(() => {
    if (!hydrated || !pluginBridgeRef.current) return;
    const snap = activateEnabledPlugins(
      discoveredPlugins,
      enabledPluginIds,
      disabledCorePluginIds,
      settings.keybindings || {},
      pluginBridgeRef.current
    );
    setPluginRuntime(snap);
    return () => {
      teardownAllPlugins();
    };
  }, [hydrated, discoveredPlugins, enabledPluginIds, disabledCorePluginIds, settings.keybindings]);

  useEffect(() => {
    if (openPluginDialogId && !pluginRuntime.dialogs.some(({ id }) => id === openPluginDialogId)) {
      setOpenPluginDialogId(null);
    }
  }, [openPluginDialogId, pluginRuntime.dialogs]);

  const handleOpenFilePath = useCallback(async (
    filePath: string,
    activate = true,
    fromWorkspace = false,
    targetGroup?: "current" | "other"
  ) => {
    try {
      if (fromWorkspace && !workspaceFoldersRef.current.some(folder => folderContainsFile(folder, filePath))) return;
      if (!markdownExtensions.includes(fileExtension(filePath))) {
        const id = openViewer(filePath);
        if (!id) {
          showPluginToast(tr("app.noViewerForFile"));
          return;
        }
        if (activate) {
          setActiveTab("workspace");
          setWorkspaceTabFocus(prev => ({ id, side: targetGroup === "other" ? "other" : undefined, nonce: (prev?.nonce ?? 0) + 1 }));
        }
        return;
      }
      await openDocument(filePath, activate, {
        canOpen: () => !fromWorkspace || workspaceFoldersRef.current.some((folder) => folderContainsFile(folder, filePath)),
        scan: async (path) => (await invoke<ScannedFile[]>("scan_paths", { paths: [path] }))[0],
        read: (path) => invoke<string>("read_text_file", { path }),
        onActivate: (opened) => {
          setActiveTab("workspace");
          if (opened) resetConversionResult();
          if (targetGroup === "other") {
            setWorkspaceTabFocus(prev => ({ filePath, side: "other", nonce: (prev?.nonce ?? 0) + 1 }));
          }
        },
        onOpened: (file) => emitAppEvent("doc:open", file),
      });
    } catch (error) {
      console.error("open file error:", error);
    }
  }, [openDocument, openViewer, resetConversionResult, showPluginToast]);

  // Load persisted state & restore workspaces + open tabs
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let restoredWorkspace = EMPTY_WORKSPACE_SELECTION;
      let restoreTabPaths: string[] = [];
      let restoreActivePath = "";
      try {
        const raw = await invoke<string | null>("load_app_state");
        if (cancelled) return;
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedState>;
          const ver = parsed.stateVersion ?? 1;
          if (parsed.mdToWordPresets) {
            setPresetCatalog(normalizePersistedMdToWordPresets(
              parsed.mdToWordPresets,
              ver,
              parsed.activeMdToWordPresetId || DEFAULT_MASTER_PRESET_ID,
            ));
          }
          if (parsed.history) {
            setHistory(parsed.history.filter((h) => h.direction === "md_to_docx"));
          }
          restoredWorkspace = restoreWorkspaceSelection(parsed);
          if (Array.isArray(parsed.openTabPaths)) {
            restoreTabPaths = parsed.openTabPaths.filter((s) => typeof s === "string" && s.trim());
          }
          if (typeof parsed.activeTabPath === "string") {
            restoreActivePath = parsed.activeTabPath;
          }
          if (parsed.viewMode === "stacked" || parsed.viewMode === "editor") {
            setViewMode(parsed.viewMode);
          } else if (parsed.viewMode === "split" || parsed.viewMode === "preview") {
            // Legacy fixed editor/preview columns are merged into one tab group.
            setViewMode("editor");
          }
          setWorkspaceDockLayout(readDockLayout(parsed.workspaceDockLayout));
          if (parsed.workspacePanelCount === 1 || parsed.workspacePanelCount === 2 || parsed.workspacePanelCount === 3) {
            setWorkspacePanelCount(parsed.workspacePanelCount);
          } else if (typeof parsed.workspacePanelSplit === "boolean") {
            setWorkspacePanelCount(parsed.workspacePanelSplit ? 2 : 1);
          }
          if (Array.isArray(parsed.workspacePaneWidths) && parsed.workspacePaneWidths.every((n) => typeof n === "number" && Number.isFinite(n))) {
            setWorkspacePaneWidths(parsed.workspacePaneWidths);
          }
          if (typeof parsed.previewPanelId === "string") {
            setPreviewPanelId(migratePreviewPanelId(parsed.previewPanelId));
          }
          if (Array.isArray(parsed.previewPanelOrder)) {
            setPreviewPanelOrder([...new Set(parsed.previewPanelOrder
              .filter((id) => typeof id === "string")
              .map(migratePreviewPanelId))]);
          }
          if (parsed.ribbonGroupWidths && ver >= 3) {
            setRibbonGroupWidths(parsed.ribbonGroupWidths);
          }
          if (typeof parsed.ribbonLocked === "boolean") setRibbonLocked(parsed.ribbonLocked);
          if (typeof parsed.drawerOpen === "boolean") setDrawerOpen(parsed.drawerOpen);
          if (typeof parsed.sidebarWidth === "number" && Number.isFinite(parsed.sidebarWidth)) {
            setSidebarWidth(Math.max(176, Math.min(380, Math.round(parsed.sidebarWidth))));
          }
          if (typeof parsed.outlineWidth === "number" && Number.isFinite(parsed.outlineWidth)) {
            setOutlineWidth(Math.max(140, Math.min(360, Math.round(parsed.outlineWidth))));
          }
          if (Array.isArray(parsed.disabledCorePluginIds)) {
            setDisabledCorePluginIds(migrateDisabledCorePluginIds(parsed.disabledCorePluginIds));
          }
          if (Array.isArray(parsed.enabledPluginIds)) {
            const enabledIds = new Set(parsed.enabledPluginIds
              .filter((id) => typeof id === "string")
              .map(migratePluginId));
            setEnabledPluginIds([...enabledIds]);
          }
          if (parsed.pluginSettings) {
            const rest = { ...parsed.pluginSettings };
            const legacyMerged = {
              ...(rest[LEGACY_CANVAS_PLUGIN_ID] || {}),
              ...(rest[LEGACY_INFINITE_CANVAS_PLUGIN_ID] || {}),
              ...(rest[CANVAS_PLUGIN_ID] || {}),
            };
            delete rest[LEGACY_CANVAS_PLUGIN_ID];
            delete rest[LEGACY_INFINITE_CANVAS_PLUGIN_ID];
            if (Object.keys(legacyMerged).length) rest[CANVAS_PLUGIN_ID] = legacyMerged;
            setPluginSettings(rest);
          }
          if (parsed.settings) {
            const ps = parsed.settings;
            setSettings({
              ...DEFAULT_SETTINGS,
              ...ps,
              theme: normalizeThemeMode(ps.theme ?? DEFAULT_SETTINGS.theme),
              colorScheme: normalizeColorScheme(ps.colorScheme ?? DEFAULT_SETTINGS.colorScheme),
              locale: normalizeLocaleMode(ps.locale ?? DEFAULT_SETTINGS.locale),
              showLineNumbers: ps.showLineNumbers ?? DEFAULT_SETTINGS.showLineNumbers,
              autoSave: ps.autoSave ?? DEFAULT_SETTINGS.autoSave,
              defaultEditorFontSize:
                ps.defaultEditorFontSize ?? DEFAULT_SETTINGS.defaultEditorFontSize,
              stripExportSpaces: ps.stripExportSpaces ?? DEFAULT_SETTINGS.stripExportSpaces,
              recognition: ps.recognition,
              highlightPreviewActiveLine:
                ps.highlightPreviewActiveLine ?? DEFAULT_SETTINGS.highlightPreviewActiveLine,
              centerCaretOnInput:
                ps.centerCaretOnInput ?? DEFAULT_SETTINGS.centerCaretOnInput,
              caretAnchorPercent:
                ps.caretAnchorPercent ?? DEFAULT_SETTINGS.caretAnchorPercent,
              keybindings: migrateLegacyKeybindings(ps.keybindings),
              downloadMirrorPrefix: ps.downloadMirrorPrefix ?? "",
              autoCheckUpdates: ps.autoCheckUpdates ?? true,
              pythonPath: ps.pythonPath ?? "",
              pandocPath: ps.pandocPath ?? "",
            });
          }
        }
      } catch {}
      if (cancelled) return;
      void applyWorkspaceSelection(restoredWorkspace);
      if (restoreTabPaths.length > 0) {
        const restored: EditorTab[] = [];
        for (const p of restoreTabPaths.slice(0, 30)) {
          if (cancelled) return;
          try {
            const scanned = await invoke<ScannedFile[]>("scan_paths", { paths: [p] });
            const first = scanned[0];
            if (!first) continue;
            const id = normPathKey(first.path);
            if (restored.some((tab) => tab.id === id)) continue;
            const text = await invoke<string>("read_text_file", { path: first.path });
            restored.push({
              id,
              dockId: crypto.randomUUID(),
              path: first.path,
              name: first.name,
              stem: first.stem,
              ext: first.ext,
              direction: "md_to_docx",
              outputPath: defaultOutputPathForPath(first.path, first.stem),
              content: text,
              savedContent: text,
              dirty: false,
              loading: false,
              isVirtual: false,
            });
          } catch {}
        }
        if (!cancelled && restored.length > 0) {
          setTabs((current) => [...current, ...restored.filter((tab) => !current.some((t) => t.id === tab.id))]);
          const hit = restored.find((t) => t.id === normPathKey(restoreActivePath)) || restored[0];
          setActiveEditorTabId((current) => current || hit.id);
        }
      }
      if (!cancelled) setHydrated(true);
    })();
    return () => { cancelled = true; };
  }, [applyWorkspaceSelection]);

  // Keep debounced writes ordered even when file I/O runs off the main thread.
  // Persist only tab path metadata, never re-triggering on every markdown keystroke.
  const openTabPathsKey = useMemo(
    () => tabs.filter((t) => t.path && !t.isVirtual).map((t) => t.path).join("\n"),
    [tabs]
  );
  const activeTabPathForSave =
    activeEditorTab && activeEditorTab.path && !activeEditorTab.isVirtual
      ? activeEditorTab.path
      : "";
  const pendingStateSave = useRef(Promise.resolve());
  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => {
      const openTabPaths = openTabPathsKey ? openTabPathsKey.split("\n") : [];
      const activePath = activeTabPathForSave;
      const state: PersistedState = {
        stateVersion: STATE_VERSION,
        mdToWordPresets,
        activeMdToWordPresetId,
        history: history.slice(0, 120),
        workspaceFolders,
        workspaceSelection,
        openTabPaths,
        activeTabPath: activePath,
        viewMode,
        workspaceDockLayout,
        previewPanelId,
        previewPanelOrder,
        ribbonGroupWidths,
        ribbonLocked,
        drawerOpen,
        sidebarWidth,
        outlineWidth,
        disabledCorePluginIds,
        enabledPluginIds,
        pluginSettings,
        settings,
      };
      const stateJson = JSON.stringify(state);
      pendingStateSave.current = pendingStateSave.current
        .then(() => invoke<void>("save_app_state", { stateJson }))
        .catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [
    hydrated,
    mdToWordPresets,
    activeMdToWordPresetId,
    history,
    workspaceSelection,
    workspaceFolders,
    openTabPathsKey,
    activeTabPathForSave,
    viewMode,
    workspaceDockLayout,
    previewPanelId,
    previewPanelOrder,
    ribbonGroupWidths,
    ribbonLocked,
    drawerOpen,
    sidebarWidth,
    outlineWidth,
    disabledCorePluginIds,
    enabledPluginIds,
    pluginSettings,
    settings,
  ]);

  // Locale application (follow system by default, switchable live without restart)
  useEffect(() => {
    const mode = normalizeLocaleMode(settings.locale ?? DEFAULT_SETTINGS.locale);
    const apply = () => {
      const resolved = mode === "system" ? syncSystemLocale() : setLocaleMode(mode);
      emitAppEvent("locale:change", { locale: mode, resolved });
    };
    const initial = setLocaleMode(mode);
    emitAppEvent("locale:change", { locale: mode, resolved: initial });
    if (mode !== "system") return;
    window.addEventListener("languagechange", apply);
    return () => window.removeEventListener("languagechange", apply);
  }, [settings.locale]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemPrefersDark(mq.matches);
    mq.addEventListener("change", sync);
    sync();
    return () => mq.removeEventListener("change", sync);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.motion = "on";
    applyThemeToDocument(document, themeMode, activeColorScheme, resolvedDarkUi);
    persistThemeMirror(themeMode, activeColorScheme, resolvedDarkUi);
    emitAppEvent("theme:change", {
      theme: themeMode, mode: themeMode, colorScheme: activeColorScheme, dark: resolvedDarkUi,
    });
  }, [themeMode, activeColorScheme, resolvedDarkUi]);

  // Backend health check
  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const res = await invoke<EngineHealth>("check_engine_health", {
        pythonPath: settingsRef.current.pythonPath || null,
        pandocPath: settingsRef.current.pandocPath || null,
      });
      setHealth(res);
    } catch {
      setHealth({
        ok: false,
        python_executable: "",
        python_version: "",
        pandoc_path: "",
        pandoc_version: "",
        packages: {},
        fonts: [],
        math_fonts: ["Cambria Math"],
      });
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    if (hydrated) refreshHealth();
  }, [hydrated, refreshHealth]);

  // Pick up edits made by external editors without closing/reopening the tab.
  // Disk-backed tabs that are clean in this app are refreshed automatically;
  // tabs with unsaved local edits are never overwritten silently.
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const seenFingerprints = new Map<string, string>();

    const syncExternalChanges = async () => {
      if (externalSyncInFlightRef.current || document.hidden) return;
      const startedAt = Date.now();
      const candidates = tabsRef.current.filter(
        (t) => Boolean(t.path) && !t.isVirtual && !t.loading
      );
      if (candidates.length === 0) {
        externalConflictRef.current = {};
        seenFingerprints.clear();
        return;
      }

      externalSyncInFlightRef.current = true;
      try {
        for (const snapshot of candidates) {
          if (cancelled || document.hidden) break;
          const snapPathKey = normPathKey(snapshot.path!);
          const snapWriteAt = localWriteAtRef.current.get(snapPathKey) || 0;
          if (pendingTextWrites.current.has(snapPathKey) ||
              (snapWriteAt > 0 && Date.now() - snapWriteAt < 2000)) {
            continue;
          }

          let fingerprint: string | null = null;
          let fingerprintChecked = false;
          try {
            fingerprint = await invoke<string | null>("image_file_fingerprint", { path: snapshot.path });
            fingerprintChecked = true;
          } catch {
            // Fall back to full read if metadata probe fails.
          }
          if (cancelled || document.hidden) break;
          if (fingerprintChecked) {
            if (!fingerprint) continue;
            if (seenFingerprints.get(snapPathKey) === fingerprint) continue;
          }

          let diskText: string;
          try {
            diskText = await invoke<string>("read_text_file", { path: snapshot.path });
          } catch {
            continue;
          }
          if (cancelled) break;
          if (fingerprint) seenFingerprints.set(snapPathKey, fingerprint);

          const latest = tabsRef.current.find((t) => t.id === snapshot.id);
          if (!latest || !latest.path || latest.isVirtual || latest.loading) continue;
          const pathKey = normPathKey(latest.path);
          const writeAt = localWriteAtRef.current.get(pathKey) || 0;
          // Ignore reads racing with a save initiated by this app.
          if (pendingTextWrites.current.has(pathKey) || writeAt > startedAt ||
              (writeAt > 0 && Date.now() - writeAt < 2000)) continue;

          if (diskText === latest.savedContent) {
            delete externalConflictRef.current[latest.id];
            continue;
          }
          if (latest.dirty) {
            if (externalConflictRef.current[latest.id] !== diskText) {
              externalConflictRef.current[latest.id] = diskText;
              showPluginToast(
                tr("app.externalChangeConflict", { name: latest.name })
              );
            }
            continue;
          }

          delete externalConflictRef.current[latest.id];
          setTabs((prev) => {
            const cur = prev.find((t) => t.id === latest.id);
            if (
              !cur ||
              !cur.path ||
              cur.path !== latest.path ||
              cur.isVirtual ||
              cur.loading ||
              cur.dirty ||
              cur.savedContent === diskText
            ) {
              return prev;
            }
            const latestPathKey = normPathKey(cur.path);
            const latestWriteAt = localWriteAtRef.current.get(latestPathKey) || 0;
            if (pendingTextWrites.current.has(latestPathKey) || latestWriteAt > startedAt ||
                (latestWriteAt > 0 && Date.now() - latestWriteAt < 2000)) {
              return prev;
            }
            return prev.map((t) => {
              if (t.id !== latest.id) return t;
              const nextBase = t.diffBaseContent ?? t.savedContent;
              return {
                ...t,
                content: diskText,
                savedContent: diskText,
                diffBaseContent: diskText === nextBase ? undefined : nextBase,
                dirty: false,
              };
            });
          });
        }
      } finally {
        externalSyncInFlightRef.current = false;
      }
    };

    const timer = window.setInterval(() => {
      void syncExternalChanges();
    }, 900);
    const onFocus = () => {
      if (!document.hidden) void syncExternalChanges();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    void syncExternalChanges();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [hydrated, showPluginToast]);

  // Workspace folder management
  const addWorkspaceFolderPath = useCallback(
    async (folderPath: string) => {
      setDrawerOpen(true);
      await applyWorkspaceSelection(
        updateWorkspaceFolders(workspaceSelectionRef.current, [...workspaceFoldersRef.current, folderPath])
      );
    },
    [applyWorkspaceSelection]
  );

  const handleAddWorkspaceFolder = useCallback(async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: true,
        title: tr("app.dialog.addFolder"),
      });
      if (!picked) return;
      const folders = Array.isArray(picked) ? picked : [picked];
      if (folders.length === 0) return;
      setDrawerOpen(true);
      let next = workspaceSelectionRef.current;
      for (const folder of folders) {
        next = openWorkspace(next, folder);
      }
      await applyWorkspaceSelection(next);
    } catch (error) {
      showPluginToast(String(error));
    }
  }, [applyWorkspaceSelection, showPluginToast]);

  const handleOpenWorkspaceFolder = useCallback(async () => {
    try {
      const picked = await openDialog({ directory: true, multiple: false, title: tr("app.dialog.openWorkspace") });
      if (typeof picked !== "string") return;
      setDrawerOpen(true);
      await applyWorkspaceSelection(openWorkspace(workspaceSelectionRef.current, picked));
    } catch (error) {
      showPluginToast(String(error));
    }
  }, [applyWorkspaceSelection, showPluginToast]);

  const handleSelectWorkspace = useCallback((id: string) => {
    void applyWorkspaceSelection(selectWorkspace(workspaceSelectionRef.current, id));
  }, [applyWorkspaceSelection]);

  const handlePickSingleFile = useCallback(async () => {
    const picked = await openDialog({
      multiple: true,
      title: tr("app.dialog.openDocument"),
      filters,
    });
    if (!picked) return;
    const list = Array.isArray(picked) ? picked : [picked];
    for (let i = 0; i < list.length; i++) {
      await handleOpenFilePath(list[i], i === list.length - 1);
    }
  }, [handleOpenFilePath, filters]);

  const handleCreateFileInDir = useCallback(
    async (dirPath: string, fileName: string) => {
      const createdPath = await invoke<string>("create_workspace_file", {
        dirPath,
        fileName,
      });
      await refreshWorkspaces();
      await handleOpenFilePath(createdPath, true);
    },
    [refreshWorkspaces, handleOpenFilePath]
  );

  const handleCreateDirInDir = useCallback(
    async (parentPath: string, dirName: string) => {
      await invoke<string>("create_workspace_dir", { parentPath, dirName });
      await refreshWorkspaces();
    },
    [refreshWorkspaces]
  );

  const handleRenamePath = useCallback(
    async (oldPath: string, newName: string) => {
      const newPath = await invoke<string>("rename_workspace_path", { oldPath, newName });
      updateViewerPaths(oldPath, newPath);
      const renameTab = (tab: EditorTab) => renameWorkspaceTab(tab, oldPath, newPath);
      const active = activeEditorTabRef.current;
      const renamedActive = active ? renameTab(active) : null;

      setTabs((current) => current.map(renameTab));
      setPendingCloseQueue((current) => current.map(renameTab));
      if (active && renamedActive && active.id !== renamedActive.id) {
        setActiveEditorTabId((current) => current === active.id ? renamedActive.id : current);
      }
      await refreshWorkspaces();
      return newPath;
    },
    [refreshWorkspaces, updateViewerPaths]
  );

  const handleDeletePath = useCallback(
    async (targetPath: string) => {
      await invoke("delete_workspace_path", { path: targetPath });
      updateViewerPaths(targetPath);
      const targetLower = normPathKey(targetPath);
      setTabs((prev) => {
        const remaining = prev.filter((t) => {
          const k = normPathKey(t.path);
          return k !== targetLower && !folderContainsFile(targetPath, t.path);
        });
        setActiveEditorTabId((cur) => {
          if (remaining.some((t) => t.id === cur)) return cur;
          return remaining[remaining.length - 1]?.id || "";
        });
        return remaining;
      });
      await refreshWorkspaces();
    },
    [refreshWorkspaces, updateViewerPaths]
  );

  const handleRevealInExplorer = useCallback(async (targetPath: string) => {
    try {
      await invoke("open_path_in_system", { path: targetPath, revealInFolder: true });
    } catch {}
  }, []);

  const persistTab = useCallback((tabId: string) => saveDocument(tabId, {
    pickPath: (tab) => {
      const folder = workspaceFoldersRef.current[0];
      return saveDialog({
        title: tr("app.dialog.saveMarkdown"),
        defaultPath: folder ? folder + "\\" + tab.stem + ".md" : tab.stem + ".md",
        filters: [{ name: tr("app.filter.markdown"), extensions: ["md", "markdown"] }],
      });
    },
    write: writeTextFile,
    onSaved: ({ path, name, wasVirtual }) => {
      emitAppEvent("doc:save", { path, name });
      if (wasVirtual && workspaceFoldersRef.current.length > 0) void refreshWorkspaces();
    },
  }), [refreshWorkspaces, saveDocument, writeTextFile]);
  const saveTabById = useCallback(async (tabId: string) => Boolean(await persistTab(tabId)), [persistTab]);
  saveDirtyDocsRef.current = async () => {
    const dirtyTabs = tabsRef.current.filter((tab) => tab.dirty && tab.path && !tab.isVirtual && !tab.loading);
    let saved = 0;
    const failed: string[] = [];
    for (const tab of dirtyTabs) {
      try {
        if (await saveTabById(tab.id)) saved++;
        else failed.push(tab.name || tab.path);
      } catch {
        failed.push(tab.name || tab.path);
      }
    }
    return { saved, failed };
  };

  useEffect(() => {
    if (!settings.autoSave || !activeEditorTab || !activeEditorTab.dirty || activeEditorTab.isVirtual || !activeEditorTab.path) return;
    const tabId = activeEditorTab.id;
    const timer = window.setTimeout(() => {
      void saveTabById(tabId).catch(() => {});
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [settings.autoSave, activeEditorTab, saveTabById]);

  const workspaceDocuments = useMemo(() => ({
    tabs, active: activeEditorTab, open: handleOpenFilePath, changeMarkdown: handleChangeSourceMarkdown, save: saveTabById,
  }), [tabs, activeEditorTab, handleOpenFilePath, handleChangeSourceMarkdown, saveTabById]);

  const handleSaveActiveTab = useCallback(async () => {
    const cur = activeEditorTabRef.current;
    if (!cur) return;
    await saveTabById(cur.id);
  }, [saveTabById]);

  // Create a new Markdown tab from the tab strip.
  const handleCreateNewTab = useCallback(() => {
    let idx = 1;
    const prefix = tr("app.untitledPrefix");
    const existingNames = new Set(tabsRef.current.map((t) => t.name.toLowerCase()));
    while (existingNames.has(`${prefix}-${idx}.md`.toLowerCase())) idx++;
    const name = `${prefix}-${idx}.md`;
    const stem = `${prefix}-${idx}`;
    const id = `virtual:${Date.now()}_${idx}`;
    const newTab: EditorTab = {
      id,
      path: "",
      name,
      stem,
      ext: "md",
      direction: "md_to_docx",
      outputPath: "",
      content: `# ${stem}\n`,
      savedContent: "",
      dirty: true,
      loading: false,
      isVirtual: true,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveEditorTabId(id);
    setActiveTab("workspace");
  }, []);

  const getWorkspaceRemoval = useCallback((root: string) => {
    const folders = workspaceFoldersRef.current.filter((path) => folderKey(path) !== folderKey(root));
    const affected = tabsRef.current.filter((tab) =>
      !tab.isVirtual && folderContainsFile(root, tab.path) &&
      !folders.some((folder) => folderContainsFile(folder, tab.path))
    );
    return { folders, affected };
  }, []);

  const removeWorkspaceFolder = useCallback((root: string) => {
    const { folders, affected } = getWorkspaceRemoval(root);
    const ids = new Set(affected.map((tab) => tab.id));
    if (ids.size) {
      forceRemoveTabs(ids);
      setPendingCloseQueue((queue) => queue.filter((tab) => !ids.has(tab.id)));
    }
    void applyWorkspaceSelection(updateWorkspaceFolders(workspaceSelectionRef.current, folders));
  }, [applyWorkspaceSelection, forceRemoveTabs, getWorkspaceRemoval]);

  const handleRemoveWorkspaceFolder = useCallback((root: string) => {
    const workspaceId = workspaceSelectionRef.current.activeId;
    if (!workspaceId || !workspaceFoldersRef.current.some((path) => folderKey(path) === folderKey(root))) return;
    const dirtyTabs = getWorkspaceRemoval(root).affected.filter((tab) => tab.dirty);
    if (!dirtyTabs.length) {
      removeWorkspaceFolder(root);
      return;
    }
    setWorkspaceRemovalError("");
    setPendingWorkspaceRemoval({ workspaceId, root, dirtyTabs });
  }, [getWorkspaceRemoval, removeWorkspaceFolder]);

  const finishWorkspaceRemoval = useCallback(async (save: boolean) => {
    if (!pendingWorkspaceRemoval || removingWorkspace) return;
    const { root, workspaceId } = pendingWorkspaceRemoval;
    if (workspaceSelectionRef.current.activeId !== workspaceId) {
      setPendingWorkspaceRemoval(null);
      return;
    }
    setRemovingWorkspace(true);
    setWorkspaceRemovalError("");
    try {
      if (save) {
        for (const tab of getWorkspaceRemoval(root).affected.filter((item) => item.dirty)) {
          if (!await saveTabById(tab.id)) return;
        }
      }
      if (workspaceSelectionRef.current.activeId === workspaceId) removeWorkspaceFolder(root);
      setPendingWorkspaceRemoval(null);
    } catch (error) {
      setWorkspaceRemovalError(tr("app.cannotSaveFile", { error: String(error) }));
    } finally {
      setRemovingWorkspace(false);
    }
  }, [getWorkspaceRemoval, pendingWorkspaceRemoval, removeWorkspaceFolder, removingWorkspace, saveTabById]);

  const requestCloseTabs = useCallback(
    (targetTabs: EditorTab[]) => {
      const cleanIds = new Set<string>();
      const dirtyList: EditorTab[] = [];
      for (const t of targetTabs) {
        if (t.dirty) dirtyList.push(t);
        else cleanIds.add(t.id);
      }
      if (cleanIds.size > 0) {
        forceRemoveTabs(cleanIds);
      }
      if (dirtyList.length > 0) {
        setPendingCloseQueue((prev) => {
          const existing = new Set(prev.map((x) => x.id));
          return [...prev, ...dirtyList.filter((d) => !existing.has(d.id))];
        });
      }
    },
    [forceRemoveTabs]
  );

  const handleCloseEditorTab = useCallback(
    (tabId: string) => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;
      requestCloseTabs([target]);
    },
    [requestCloseTabs]
  );

  const handleCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      requestCloseTabs(tabsRef.current.filter((t) => t.id !== keepTabId));
    },
    [requestCloseTabs]
  );

  const handleCloseRightTabs = useCallback(
    (anchorTabId: string) => {
      const idx = tabsRef.current.findIndex((t) => t.id === anchorTabId);
      if (idx < 0) return;
      requestCloseTabs(tabsRef.current.slice(idx + 1));
    },
    [requestCloseTabs]
  );

  const handleCloseAllTabs = useCallback(() => {
    requestCloseTabs([...tabsRef.current]);
  }, [requestCloseTabs]);

  const handleReorderEditorTabs = useCallback((fromId: string, toId: string) => {
    if (fromId === toId) return;
    setTabs((prev) => {
      const oldIdx = prev.findIndex((t) => t.id === fromId);
      const newIdx = prev.findIndex((t) => t.id === toId);
      if (oldIdx < 0 || newIdx < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(oldIdx, 1);
      next.splice(newIdx, 0, moved);
      return next;
    });
  }, []);

  // Global keyboard shortcuts (host tab ops + unified non-editor plugin/core commands)
  useEffect(() => {
    const sequences = createShortcutSequenceHandler(
      () => pluginRuntimeRef.current.editorCommands,
      (command) => command.run(),
    );
    const onSequenceShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (isTextInputHistoryShortcut(event) ||
          (event.target instanceof Element && event.target.closest(".cm-editor, [data-shortcut-recorder]"))) {
        sequences.cancel();
        return;
      }
      if (sequences.handle(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onCancelPendingSequence = () => sequences.cancel();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || isTextInputHistoryShortcut(e)) return;
      if ((e.target as HTMLElement | null)?.closest("[data-shortcut-recorder]")) return;
      const inCmEditor = Boolean((e.target as HTMLElement | null)?.closest(".cm-editor"));
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // CodeMirror handles commands from the editor that received the event.
      const command = inCmEditor ? undefined : findSingleShortcutCommand(pluginRuntimeRef.current.editorCommands, e);
      if (command) {
        e.preventDefault();
        command.run();
        return;
      }

      if (isBrowserReloadShortcut(e)) {
        e.preventDefault();
        return;
      }

      if (!mod) return;
      if (!inCmEditor && (key === "z" || key === "y")) {
        const view = editorViewRef.current;
        if (view && view.contentDOM.getAttribute("contenteditable") !== "false") {
          if (key === "z" && !e.shiftKey) {
            e.preventDefault();
            undo(view);
            view.focus();
            return;
          }
          if (key === "y" || (key === "z" && e.shiftKey)) {
            e.preventDefault();
            redo(view);
            view.focus();
            return;
          }
        }
      }
      if (key === "w" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const cur = activeEditorTabRef.current;
        if (cur) handleCloseEditorTab(cur.id);
      } else if (key === "s" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        handleSaveActiveTab();
      } else if (e.key === "Tab" && tabsRef.current.length > 1) {
        e.preventDefault();
        const list = tabsRef.current;
        const idx = list.findIndex((t) => t.id === activeEditorTabRef.current?.id);
        const delta = e.shiftKey ? -1 : 1;
        const nextIdx = (idx + delta + list.length) % list.length;
        setActiveEditorTabId(list[nextIdx].id);
        setActiveTab("workspace");
      }
    };
    window.addEventListener("keydown", onSequenceShortcut, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onCancelPendingSequence, true);
    window.addEventListener("blur", onCancelPendingSequence);
    return () => {
      window.removeEventListener("keydown", onSequenceShortcut, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onCancelPendingSequence, true);
      window.removeEventListener("blur", onCancelPendingSequence);
      sequences.cancel();
    };
  }, [handleCloseEditorTab, handleSaveActiveTab]);

  // Native OS drag-drop (supports dropping files into plugin dropzones, folders into workspace, and .md files into tabs)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let activeDropZone: HTMLElement | null = null;
    const clearDropZone = () => {
      if (activeDropZone) {
        activeDropZone.removeAttribute("data-native-dragover");
        activeDropZone = null;
      }
    };
    const findNativeDropZone = (pos?: { x: number; y: number } | null): HTMLElement | null => {
      if (!pos) return null;
      const dpr = window.devicePixelRatio || 1;
      const hitAt = (x: number, y: number): HTMLElement | null => {
        const stack = document.elementsFromPoint(x, y);
        for (const el of stack) {
          if (el instanceof HTMLElement) {
            const zone = el.closest<HTMLElement>("[data-accept-native-drop]");
            if (zone) return zone;
          }
        }
        return null;
      };
      return hitAt(pos.x / dpr, pos.y / dpr) || (dpr !== 1 ? hitAt(pos.x, pos.y) : null);
    };
    if (!("__TAURI_INTERNALS__" in window)) return;
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          const zone = findNativeDropZone(event.payload.position);
          if (zone) {
            if (activeDropZone && activeDropZone !== zone) {
              activeDropZone.removeAttribute("data-native-dragover");
            }
            activeDropZone = zone;
            zone.setAttribute("data-native-dragover", "true");
            setIsDragging(false);
          } else {
            clearDropZone();
            setIsDragging(true);
          }
        } else if (event.payload.type === "leave") {
          clearDropZone();
          setIsDragging(false);
        } else if (event.payload.type === "drop") {
          const zone = findNativeDropZone(event.payload.position) || activeDropZone;
          clearDropZone();
          setIsDragging(false);
          if (zone && event.payload.paths.length > 0) {
            const dropEvent = new CustomEvent("md-native-file-drop", {
              detail: { paths: event.payload.paths },
              bubbles: true,
              cancelable: true,
            });
            zone.dispatchEvent(dropEvent);
            if (dropEvent.defaultPrevented) return;
          }
          for (const dropped of event.payload.paths) {
            try {
              const isDir = await invoke<boolean>("is_directory", { path: dropped });
              if (isDir) {
                await addWorkspaceFolderPath(dropped);
              } else {
                await handleOpenFilePath(dropped, true);
              }
            } catch {}
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      clearDropZone();
      if (unlisten) unlisten();
    };
  }, [addWorkspaceFolderPath, handleOpenFilePath]);

  const handleResizeRibbonGroup = useCallback((key: string, widthPx: number | undefined) => {
    setRibbonGroupWidths((prev) => {
      const next = { ...prev };
      if (widthPx === undefined) delete next[key];
      else next[key] = widthPx;
      return next;
    });
  }, []);

  const [review, setReview] = useState<{ issues: Issue[]; finish: (ok: boolean) => void; onJump?: () => void } | null>(null);
  const [sourceJump, setSourceJump] = useState<{line:number} | null>(null);
  const checkReferences = async (docs: { docPath: string; markdown: string }[], onJump?: () => void) => {
    const provider = pluginRuntimeRef.current.referenceProvider;
    if (!provider) return true;
    const issues = provider.validate(
      docs,
      settingsRef.current.recognition,
      activeMdPreset.math?.block_enabled !== false
    );
    if (!issues.length) return true;
    window.focus();
    return new Promise<boolean>(resolve => setReview({issues, onJump, finish: ok => {
      setReview(null);
      resolve(ok);
    }}));
  };
  const showIssue = async (issue:Issue) => {
    review?.finish(false);
    review?.onJump?.();
    if (issue.path) await handleOpenFilePath(issue.path,true);
    setSourceJump({line:issue.line});
  };

  const getWordEngineOptions = (): WordEngineOptions => ({
    rules: {
      ...activeMdPreset,
      recognition: pluginRuntimeRef.current.referenceProvider?.getExportRecognition(
        settingsRef.current.recognition,
      ) ?? { enabled: false },
      strip_export_spaces: settingsRef.current.stripExportSpaces !== false,
    },
    python_path: settingsRef.current.pythonPath || null,
    pandoc_path: settingsRef.current.pandocPath || null,
    enabled_plugins: discoveredPlugins
      .filter((plugin) => enabledPluginIds.includes(plugin.id) && plugin.hasPythonHook && plugin.pythonHookPath)
      .map((plugin) => ({
        id: plugin.id,
        hook_path: plugin.pythonHookPath!,
        settings: resolvePluginSettingsWithDefaults(plugin, pluginSettings[plugin.id]),
      })),
    workspace_folders: workspaceFoldersRef.current,
  });

  // A command can run before the editor's debounced workspace update.
  const exportDocument = () => {
    const tab = activeEditorTabRef.current;
    const snapshot = pluginBridgeRef.current?.getEditorSnapshot();
    return tab && snapshot?.docId === tab.id ? { ...tab, content: snapshot.markdown } : tab;
  };

  const handleRunConvert = async () => {
    const document = exportDocument();
    if (!document || document.loading) return;
    await runConversionJob("single", async (job) => {
      try {
        await runSingleWordExport({
          document,
          engine: getWordEngineOptions(),
          job,
          reviewReferences: checkReferences,
          saveOutputPath: (outputPath) => setTabs((current) =>
            current.map((tab) => tab.id === document.id ? { ...tab, outputPath } : tab)),
          recordHistory: (entry) => setHistory((current) => [entry, ...current]),
        });
      } catch (error) {
        job.fail(error);
      }
    });
  };

  const handleRunMergeConvert = async (options: MergeExportOptions, onReviewJump: () => void): Promise<boolean> => {
    const bridge = pluginBridgeRef.current!;
    return (await runConversionJob("merge", async (job) => {
      try {
        return await runMergeWordExport({
          options,
          onReviewJump,
          engine: getWordEngineOptions(),
          job,
          reviewReferences: checkReferences,
        }, {
          getTrees: bridge.getWorkspaceTrees,
          getOpenTabs: () => {
            const active = exportDocument();
            return bridge.getOpenTabs().map(tab => active?.id === tab.id ? active : tab);
          },
          readFile: bridge.readFile,
        }, showPluginToast);
      } catch (error) {
        job.fail(error);
        showPluginToast(tr("app.mergeExportFailed", { error: String(error) }));
        return false;
      }
    })) ?? false;
  };

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const handleToggleCorePlugin = (pluginId: string, enabled: boolean) => {
    setDisabledCorePluginIds((prev) =>
      enabled
        ? prev.filter((id) => id !== pluginId)
        : prev.includes(pluginId)
        ? prev
        : [...prev, pluginId]
    );
  };

  const handleTogglePlugin = (pluginId: string, enabled: boolean) => {
    setEnabledPluginIds((prev) =>
      enabled
        ? prev.includes(pluginId)
          ? prev
          : [...prev, pluginId]
        : prev.filter((id) => id !== pluginId)
    );
  };

  const handleUpdatePluginSettings = (pluginId: string, patch: Record<string, unknown>) => {
    setPluginSettings((prev) => ({
      ...prev,
      [pluginId]: { ...(prev[pluginId] || {}), ...patch },
    }));
  };

  openFilePathRef.current = handleOpenFilePath;
  saveActiveTabRef.current = handleSaveActiveTab;

  runConvertBridgeRef.current = handleRunConvert;
  runMergeExportRef.current = handleRunMergeConvert;

  useEffect(() => {
    if (activeDoc?.path) {
      emitAppEvent("tab:change", { path: activeDoc.path, name: activeDoc.name });
    }
  }, [activeDoc?.path, activeDoc?.name]);

  useEffect(() => {
    emitAppEvent("workspace:change", { folders: workspaceFolders });
  }, [workspaceFolders]);

  const availableFonts = useMemo(() => health?.fonts || [], [health?.fonts]);
  const availableMathFonts = useMemo(
    () => health?.math_fonts || ["Cambria Math"],
    [health?.math_fonts]
  );

  const previewServices = useMemo(() => ({
    isDarkUi: resolvedDarkUi,
    settings,
    rules: activeMdPreset,
    availableFonts,
    availableMathFonts,
    onUpdateRules: handleUpdateMdPreset,
    ribbonGroupWidths,
    ribbonLocked,
    onRibbonLockedChange: setRibbonLocked,
    onResizeRibbonGroup: handleResizeRibbonGroup,
    workspaceFolders,
    notify: showPluginToast,
    referenceProvider: pluginRuntime.referenceProvider,
    hooks: pluginRuntime.previewHooks,
    toolbarItems: pluginRuntime.previewToolbarItems,
    fileViewerToolbarItems: pluginRuntime.fileViewerToolbarItems,
    actions: pluginRuntime.previewActions,
    exporters: pluginRuntime.exporters,
    conversion: conversionStatus,
    runWordExport: () => runConvertBridgeRef.current(),
  }), [
    activeMdPreset,
    availableFonts,
    availableMathFonts,
    conversionStatus,
    handleResizeRibbonGroup,
    handleUpdateMdPreset,
    pluginRuntime,
    resolvedDarkUi,
    ribbonGroupWidths,
    ribbonLocked,
    settings,
    showPluginToast,
    workspaceFolders,
  ]);

  const workspaceFiles: WorkspaceFiles = {
    trees: fileTrees,
    selection: workspaceSelection,
    loading: loadingWorkspaces,
    menuItems: pluginRuntime.fileTreeMenuItems,
    openWorkspace: handleOpenWorkspaceFolder,
    selectWorkspace: handleSelectWorkspace,
    addFolder: handleAddWorkspaceFolder,
    removeFolder: handleRemoveWorkspaceFolder,
    refresh: () => refreshWorkspaces(),
    pickFiles: handlePickSingleFile,
    openFile: (path) => handleOpenFilePath(path, true, true),
    createFile: handleCreateFileInDir,
    createFolder: handleCreateDirInDir,
    renamePath: handleRenamePath,
    deletePath: handleDeletePath,
    revealPath: handleRevealInExplorer,
  };

  const renderPluginModal = useCallback((container: HTMLElement) => {
    return pluginModal?.render(container, () => setPluginModal(null));
  }, [pluginModal]);

  const currentPendingClose = pendingCloseQueue[0] || null;

  return (
    <MotionConfig reducedMotion="never">
    <div className="pagella-shell h-screen w-screen flex flex-col overflow-hidden relative">
      <TitleBar
        activeFileName={activeDoc?.name}
        sidebarOpen={activeTab === "workspace" && drawerOpen}
        onToggleSidebar={() => {
          if (activeTab !== "workspace") {
            setActiveTab("workspace");
            setDrawerOpen(true);
          } else {
            setDrawerOpen((open) => !open);
          }
        }}
        onQuickOpen={pluginRuntime.editorCommands.some((command) => command.id === QUICK_OPEN_COMMAND_ID)
          ? () => { executeRegisteredCommand(QUICK_OPEN_COMMAND_ID); }
          : undefined}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <WorkspaceDocumentsContext.Provider value={workspaceDocuments}>
          <WorkspaceFilesContext.Provider value={workspaceFiles}>
            <ActivityRail
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              pluginTabs={pluginRuntime.sidebarTabs}
              railWorkspaceTabs={[]}
              onOpenWorkspaceTab={(tabId) => {
                setActiveTab("workspace");
                const rawId = tabId.replace(/^preview:/, "");
                const matched = pluginRuntime.workspaceTabs.find((tab) => tab.id === rawId);
                const isRightSide = matched
                  ? matched.defaultSide === "right"
                  : rawId === "columbia" || rawId.startsWith("columbia:") ||
                    rawId === "canvas" || rawId.startsWith("canvas:") ||
                    rawId === LEGACY_INFINITE_CANVAS_PLUGIN_ID || rawId.startsWith(`${LEGACY_INFINITE_CANVAS_PLUGIN_ID}:`);
                setWorkspaceTabFocus((previous) => ({ id: tabId, side: isRightSide ? "other" : undefined, toggle: true, nonce: (previous?.nonce ?? 0) + 1 }));
              }}
              onOpenSettingsPage={(pageId) => {
                setActiveTab("settings");
                setSettingsPageFocus({ id: pageId, nonce: Date.now() });
              }}
              railContents={pluginRuntime.railContents}
              theme={settings.theme}
              onThemeChange={(theme) => handleUpdateSettings({ theme })}
              health={health}
              drawerOpen={drawerOpen}
              sidebarWidth={sidebarWidth}
              onSetDrawerOpen={setDrawerOpen}
              onChangeSidebarWidth={setSidebarWidth}
            />
          </WorkspaceFilesContext.Provider>
        </WorkspaceDocumentsContext.Provider>

        <main className="relative flex-1 flex min-w-0 min-h-0 overflow-hidden">
          <ErrorBoundary>
            {/* Keep WorkspaceView mounted with visibility (never display:none) so Chromium preserves LayoutObjects */}
            <div
              aria-hidden={activeTab !== "workspace"}
              data-workspace-covered={activeTab === "settings" ? "true" : undefined}
              className={
                activeTab === "workspace"
                  ? "flex-1 flex min-w-0 min-h-0"
                  : "absolute inset-0 flex min-w-0 min-h-0 invisible pointer-events-none -z-10"
              }
            >
              <WorkspaceDocumentsContext.Provider value={workspaceDocuments}>
                <PreviewServicesContext.Provider value={previewServices}>
                  <WorkspaceView
                    viewMode={viewMode}
                    onChangeViewMode={setViewMode}
                    legacyPanelCount={workspacePanelCount}
                    legacyPaneWidths={workspacePaneWidths}
                    savedDockLayout={workspaceDockLayout}
                    onChangeDockLayout={setWorkspaceDockLayout}
                    previewPanelId={previewPanelId}
                    focusWorkspaceTab={workspaceTabFocus}
                    previewPanelOrder={previewPanelOrder}
                    onChangePreviewPanel={setPreviewPanelId}
                    onReorderPreviewPanels={setPreviewPanelOrder}
                    onSelectEditorTab={(id) => {
                      setActiveEditorTabId(id);
                      setActiveTab("workspace");
                    }}
                    onCloseEditorTab={handleCloseEditorTab}
                    onCloseOtherTabs={handleCloseOtherTabs}
                    onCloseRightTabs={handleCloseRightTabs}
                    onCloseAllTabs={handleCloseAllTabs}
                    onReorderEditorTabs={handleReorderEditorTabs}
                    onCreateNewTab={handleCreateNewTab}
                    editorPanelWidth={outlineWidth}
                    onResizeEditorPanel={setOutlineWidth}
                    isDragging={isDragging}
                    activeMdPreset={activeMdPreset}
                    availableFonts={availableFonts}
                    availableMathFonts={availableMathFonts}
                    settings={settings}
                    isDarkUi={resolvedDarkUi}
                    colorScheme={activeColorScheme}
                    onUpdateMdPreset={handleUpdateMdPreset}
                    workspaceTrees={workspaceTrees}
                    ribbonGroupWidths={ribbonGroupWidths}
                    ribbonLocked={ribbonLocked}
                    onRibbonLockedChange={setRibbonLocked}
                    onResizeRibbonGroup={handleResizeRibbonGroup}
                    sourceJump={sourceJump}
                    editorViewRef={editorViewRef}
                    enabledCoreIds={pluginRuntime.enabledCoreIds}
                    pluginRibbonTabs={pluginRuntime.ribbonTabs}
                    pluginButtons={pluginRuntime.ribbonButtons}
                    pluginEditorCommands={pluginRuntime.editorCommands}
                    pluginEditorMenuItems={pluginRuntime.editorMenuItems}
                    pluginStatusBarItems={pluginRuntime.statusBarItems}
                    pluginWorkspaceTabs={workspaceTabs}
                    workspaceActive={activeTab === "workspace"}
                    pluginEditorPanels={pluginRuntime.editorPanels}
                    pluginEditorTools={pluginRuntime.editorTools}
                    editorToolRequest={editorToolRequest}
                    pluginEditorExtensions={pluginRuntime.editorExtensions}
                    pluginEditorCompletionSources={pluginRuntime.editorCompletionSources}
                  />
                </PreviewServicesContext.Provider>
              </WorkspaceDocumentsContext.Provider>
            </div>

            <AnimatePresence>
              {activeTab === "settings" && (
                <motion.div
                  key="settings-view-overlay"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  style={{ contain: "layout style paint" }}
                  className="absolute inset-0 z-10 flex min-w-0 min-h-0"
                >
                  <PresetCatalogContext.Provider value={presetCatalogService}>
                    <Suspense fallback={<div role="status" className="p-4 text-sm">{t("app.loadingSettings")}</div>}>
                      <SettingsView
                        health={health}
                        checkingHealth={checkingHealth}
                        settings={settings}
                        onRefreshHealth={refreshHealth}
                        onUpdateSettings={handleUpdateSettings}
                        corePlugins={CORE_PLUGINS}
                        disabledCorePluginIds={disabledCorePluginIds}
                        onToggleCorePlugin={handleToggleCorePlugin}
                        plugins={discoveredPlugins}
                        enabledPluginIds={enabledPluginIds}
                        pluginSettings={pluginSettings}
                        pluginRuntimeErrors={pluginRuntime.runtimeErrors}
                        pluginSettingsSections={pluginRuntime.settingsSections}
                        pluginSettingsPages={pluginRuntime.settingsPages}
                        focusPage={settingsPageFocus}
                        registeredCommands={pluginRuntime.editorCommands}
                        loadingPlugins={loadingPlugins}
                        onRefreshPlugins={refreshPlugins}
                        onTogglePlugin={handleTogglePlugin}
                        onUpdatePluginSettings={handleUpdatePluginSettings}
                        updateState={updateState}
                        checkingUpdate={checkingUpdate}
                        updateError={updateError}
                        lastCheckedAt={updateLastCheckedAt}
                        onCheckUpdates={checkRemoteUpdates}
                        onCheckSinglePluginUpdate={checkSinglePluginUpdate}
                        onClearUpdateError={() => setUpdateError(null)}
                        onBack={() => setActiveTab("workspace")}
                      />
                    </Suspense>
                  </PresetCatalogContext.Provider>
                </motion.div>
              )}
            </AnimatePresence>
          </ErrorBoundary>
        </main>
      </div>

      <StatusBar
        health={health}
        wordOutputPath={conversionStatus.convertStatus === "done" ? conversionStatus.lastOutputPath : undefined}
        pluginItems={pluginRuntime.statusBarItems}
        previewToolbarItems={pluginRuntime.previewToolbarItems}
        statusWorkspaceTabs={pluginRuntime.workspaceTabs
          .filter((tab) => tab.openOnDemand)
          .map((tab) => ({ id: tab.id, label: tab.label, icon: tab.railIcon }))}
        onOpenWorkspaceTab={(tabId) => {
          setActiveTab("workspace");
          const rawId = tabId.replace(/^preview:/, "");
          const matched = pluginRuntime.workspaceTabs.find((tab) => tab.id === rawId);
          const isRightSide = matched
            ? matched.defaultSide === "right"
            : rawId === "columbia" || rawId.startsWith("columbia:") ||
              rawId === "canvas" || rawId.startsWith("canvas:") ||
              rawId === LEGACY_INFINITE_CANVAS_PLUGIN_ID || rawId.startsWith(`${LEGACY_INFINITE_CANVAS_PLUGIN_ID}:`);
          setWorkspaceTabFocus((previous) => ({ id: tabId, side: isRightSide ? "other" : undefined, toggle: true, nonce: (previous?.nonce ?? 0) + 1 }));
        }}
        activeDoc={activeDoc}
        workspaceTrees={workspaceTrees}
        theme={settings.theme}
        onThemeChange={(theme) => handleUpdateSettings({ theme })}
        hasUpdate={hasAnyUpdate}
        updateVersion={hasAppUpdate ? updateState.app?.version : undefined}
        onOpenUpdates={() => {
          setSettingsPageFocus((prev) => ({ id: "about", nonce: (prev?.nonce ?? 0) + 1 }));
          setActiveTab("settings");
        }}
        settingsActive={activeTab === "settings"}
        onPreloadSettings={() => { void loadSettingsView(); }}
        onOpenSettings={() => {
          setActiveTab((current) => current === "settings" ? "workspace" : "settings");
        }}
      />

      <WorkspaceDocumentsContext.Provider value={workspaceDocuments}>
        {pluginRuntime.dialogs.map(({ id, render }) => (
          <React.Fragment key={id}>
            {render({
              open: openPluginDialogId === id,
              workspaceTrees,
              isConverting: conversionStatus.isConverting,
              onClose: () => setOpenPluginDialogId((current) => current === id ? null : current),
            })}
          </React.Fragment>
        ))}
      </WorkspaceDocumentsContext.Provider>

      {review && <div className="fixed inset-0 z-[10001] bg-black/50 flex items-center justify-center p-6">
        <section role="dialog" aria-modal="true" aria-label={t("app.reviewRef.title")} className="w-full max-w-xl max-h-[80vh] bg-(--surface-0) text-(--text-primary) border border-(--border-subtle) rounded-(--pagella-radius-lg) shadow-xl p-5 flex flex-col gap-3 text-sm">
          <h2 className="font-semibold">{t("app.reviewRef.heading", { count: review.issues.length })}</h2>
          <p className="text-xs text-(--text-secondary)">{t("app.reviewRef.desc")}</p>
          <div className="overflow-y-auto min-h-0">
            {review.issues.map((issue,i)=><button key={i} title={issue.path} onClick={()=>showIssue(issue)}
              className="block w-full text-left p-2 rounded-(--pagella-radius-sm) hover:bg-(--pagella-accent-fill) cursor-pointer">
              <span className="block truncate">{issue.path.split(/[\\/]/).pop() || t("app.reviewRef.currentDoc")} · {t("app.reviewRef.line", { line: issue.line })} · {issue.raw}</span>
              <span className="text-xs text-amber-600 dark:text-amber-400">{issue.reason}</span>
            </button>)}
          </div>
          <div className="flex justify-end gap-3">
            <button className="cursor-pointer" onClick={()=>review.finish(false)}>{t("common.cancel")}</button>
            <button className="pagella-primary px-3 py-1.5 cursor-pointer" onClick={()=>review.finish(true)}>{t("app.reviewRef.continueExport")}</button>
          </div>
        </section>
      </div>}

      {/* Plugin Modal Host */}
      <AnimatePresence>
        {pluginModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.13 }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setPluginModal(null);
            }}
            className="fixed inset-0 z-[9997] bg-black/45 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="plugin-modal-title"
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 4 }}
              transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
              className={`w-full ${pluginModal.width === "wide" ? "max-w-4xl" : "max-w-lg"} max-h-[80vh] rounded-(--pagella-radius-lg) border border-(--border-subtle) bg-(--surface-0) shadow-2xl flex flex-col overflow-hidden`}
            >
              <div className="h-11 shrink-0 px-4 border-b border-(--border-subtle) flex items-center justify-between gap-3">
                <span id="plugin-modal-title" className="truncate text-[13.5px] font-semibold text-(--text-primary)">
                  {pluginModal.title}
                </span>
                <button
                  type="button"
                  aria-label={t("app.closePluginModal")}
                  onClick={() => setPluginModal(null)}
                  className="w-6.5 h-6.5 shrink-0 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <PluginDomHost
                render={renderPluginModal}
                className="flex-1 min-h-0 overflow-y-auto p-4"
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Unsaved Tab Close Confirmation Modal */}
      <AnimatePresence>
        {(pendingWorkspaceRemoval || currentPendingClose) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.13 }}
            onMouseDown={(e) => {
              if (e.target !== e.currentTarget || removingWorkspace) return;
              if (pendingWorkspaceRemoval) setPendingWorkspaceRemoval(null);
              else setPendingCloseQueue([]);
            }}
            className="fixed inset-0 z-[9998] bg-black/45 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="workspace-close-title"
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 4 }}
              transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
              className="w-full max-w-[380px] rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-2xl overflow-hidden"
            >
              <div className="px-5 pt-4 pb-3.5 space-y-1.5">
                <h3 id="workspace-close-title" className="text-[13.5px] font-semibold text-(--text-primary)">
                  {pendingWorkspaceRemoval ? t("app.closeConfirm.removeWorkspaceTitle") : t("app.closeConfirm.saveDocTitle", { name: currentPendingClose?.name ?? "" })}
                </h3>
                <p className="text-[12px] leading-relaxed text-(--text-secondary)">
                  {t("app.closeConfirm.unsavedWarning")}
                </p>
                {pendingWorkspaceRemoval && (
                  <ul className="space-y-(--pagella-list-gap) max-h-32 overflow-y-auto text-xs text-(--text-secondary)">
                    {pendingWorkspaceRemoval.dirtyTabs.map((tab) => (
                      <li key={tab.id} title={tab.path} className="truncate py-0.5">{tab.name}</li>
                    ))}
                  </ul>
                )}
                {pendingWorkspaceRemoval && workspaceRemovalError && (
                  <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{workspaceRemovalError}</p>
                )}
              </div>
              <div className="px-4 py-2.5 border-t border-(--border-subtle) bg-(--surface-1) flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={removingWorkspace}
                  onClick={() => pendingWorkspaceRemoval
                    ? setPendingWorkspaceRemoval(null)
                    : setPendingCloseQueue((prev) => prev.slice(1))}
                  className="h-7.5 px-3 rounded-(--pagella-radius-sm) border border-(--border-subtle) text-[12px] text-(--text-secondary) hover:bg-(--pagella-accent-fill) cursor-pointer transition-colors"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  disabled={removingWorkspace}
                  onClick={() => {
                    if (pendingWorkspaceRemoval) {
                      void finishWorkspaceRemoval(false);
                      return;
                    }
                    if (!currentPendingClose) return;
                    const id = currentPendingClose.id;
                    setPendingCloseQueue((prev) => prev.slice(1));
                    forceRemoveTabs(new Set([id]));
                  }}
                  className="h-7.5 px-3 rounded-(--pagella-radius-sm) border border-(--border-subtle) text-[12px] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/30 cursor-pointer transition-colors"
                >
                  {pendingWorkspaceRemoval ? t("app.closeConfirm.discardAndRemove") : t("app.closeConfirm.discard")}
                </button>
                <button
                  type="button"
                  disabled={removingWorkspace}
                  onClick={async () => {
                    if (pendingWorkspaceRemoval) {
                      await finishWorkspaceRemoval(true);
                      return;
                    }
                    if (!currentPendingClose) return;
                    const id = currentPendingClose.id;
                    const saved = await persistTab(id);
                    setPendingCloseQueue((prev) => prev.slice(1));
                    if (saved) {
                      forceRemoveTabs(new Set([saved.id]), saved.content);
                    }
                  }}
                  className="h-7.5 px-3 pagella-primary text-[12px] font-medium cursor-pointer transition-colors"
                >
                  {pendingWorkspaceRemoval ? t("app.closeConfirm.saveAndRemove") : t("app.closeConfirm.saveAndClose")}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pluginToast && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="fixed bottom-4 right-4 z-[9999] max-w-sm px-3.5 py-2 rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) text-[12px] text-(--text-primary) shadow-lg"
          >
            {pluginToast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
