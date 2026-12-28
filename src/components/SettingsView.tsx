import { RecognitionSettings } from "./RecognitionSettings";
import React, { useEffect, useMemo, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AnimatePresence, motion } from "motion/react";
import { version as appVersion } from "../../package.json";
import {
  Search,
  X,
  Sun,
  Moon,
  Monitor,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Wrench,
  FolderOpen,
  Loader2,
  RotateCcw,
  Plus,
  Puzzle,
  AlertCircle,
  Keyboard,
  AlertTriangle,
  Trash2,
  ChevronDown,
  CornerDownRight,
  Download,
  ExternalLink,
  Globe,
} from "lucide-react";
import type {
  AppSettings,
  CorePluginInfo,
  DiscoveredPlugin,
  EngineHealth,
  LocaleMode,
  PluginEditorCommand,
  PluginSettingsSection,
  RemotePluginReleaseManifest,
  RemoteUpdateState,
  ThemeMode,
} from "../types";
import { APP_CHANGELOG, getAppChangelog, type ChangelogTag, type ReleaseNoteEntry } from "../changelog";
import { getLocalizedCorePlugin } from "../plugins/builtinPlugins";
import { formatBackendError, useI18n, type MessageKey } from "../i18n";
import { resolvePluginSettingsWithDefaults, type CoreSettingsPage } from "../plugins/pluginManager";
import {
  APP_GITHUB_URL,
  OFFICIAL_EXTERNAL_PLUGINS,
  resolvePluginUpdateSource,
} from "../plugins/officialCatalog";
import { eventToShortcut, normalizeShortcut, splitShortcutTokens } from "../plugins/shortcuts";
import { RgbColorPicker } from "./RgbColorPicker";
import { NumberStepper } from "./NumberStepper";
import { PluginDomHost } from "./PluginDomHost";
import { SelectMenu } from "./SelectMenu";
import appIconUrl from "../assets/app-icon.svg";

interface SettingsViewProps {
  health: EngineHealth | null;
  checkingHealth: boolean;
  settings: AppSettings;
  onRefreshHealth: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  corePlugins: CorePluginInfo[];
  disabledCorePluginIds: string[];
  onToggleCorePlugin: (pluginId: string, enabled: boolean) => void;
  plugins: DiscoveredPlugin[];
  enabledPluginIds: string[];
  pluginSettings: Record<string, Record<string, unknown>>;
  pluginRuntimeErrors: Record<string, string>;
  pluginSettingsSections: PluginSettingsSection[];
  pluginSettingsPages: CoreSettingsPage[];
  focusPage?: { id: string; nonce: number } | null;
  registeredCommands: PluginEditorCommand[];
  loadingPlugins: boolean;
  onRefreshPlugins: () => Promise<void>;
  onTogglePlugin: (pluginId: string, enabled: boolean) => void;
  onUpdatePluginSettings: (pluginId: string, patch: Record<string, unknown>) => void;
  updateState: RemoteUpdateState;
  checkingUpdate: boolean;
  updateError: string | null;
  lastCheckedAt: string | null;
  onCheckUpdates: (opts?: { silent?: boolean; mirrorOverride?: string }) => Promise<void>;
  onCheckSinglePluginUpdate: (
    pluginId: string,
    source: string,
    opts?: { mirrorOverride?: string }
  ) => Promise<RemotePluginReleaseManifest>;
  onClearUpdateError: () => void;
}

interface NavGroupDef {
  titleKey: MessageKey;
  items: Array<{ id: string; labelKey: MessageKey; keywordsKey: MessageKey }>;
}

const NAV_GROUPS: NavGroupDef[] = [
  {
    titleKey: "settings.group.general",
    items: [
      { id: "appearance", labelKey: "settings.nav.appearance", keywordsKey: "settings.nav.appearanceKeywords" },
      { id: "editor", labelKey: "settings.nav.editor", keywordsKey: "settings.nav.editorKeywords" },
    ],
  },
  {
    titleKey: "settings.group.runtime",
    items: [
      { id: "env_status", labelKey: "settings.nav.envStatus", keywordsKey: "settings.nav.envStatusKeywords" },
      { id: "env_paths", labelKey: "settings.nav.envPaths", keywordsKey: "settings.nav.envPathsKeywords" },
    ],
  },
  {
    titleKey: "settings.group.extensions",
    items: [
      { id: "plugins", labelKey: "settings.nav.plugins", keywordsKey: "settings.nav.pluginsKeywords" },
    ],
  },
  {
    titleKey: "settings.group.about",
    items: [
      { id: "about", labelKey: "settings.nav.about", keywordsKey: "settings.nav.aboutKeywords" },
    ],
  },
];

const CHANGELOG_TAG_KEYS: Record<ChangelogTag, MessageKey> = {
  feat: "changelog.tag.feat",
  ui: "changelog.tag.ui",
  perf: "changelog.tag.perf",
  fix: "changelog.tag.fix",
};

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

function mergePluginChangelog(
  local?: ReleaseNoteEntry[],
  remote?: ReleaseNoteEntry[],
): ReleaseNoteEntry[] {
  const seen = new Set<string>();
  const list: ReleaseNoteEntry[] = [];
  for (const entry of [...(Array.isArray(remote) ? remote : []), ...(Array.isArray(local) ? local : [])]) {
    if (!entry?.version || seen.has(entry.version)) continue;
    seen.add(entry.version);
    list.push(entry);
  }
  return list.sort((a, b) => compareSemver(b.version, a.version));
}

const PluginChangelogSection: React.FC<{
  entries: ReleaseNoteEntry[];
  currentVersion: string;
}> = ({ entries, currentVersion }) => {
  const { t } = useI18n();
  const [openVersions, setOpenVersions] = useState<Record<string, boolean>>({});
  if (entries.length === 0) return null;
  return (
    <div className="border-t border-zinc-200/70 pt-3 dark:border-zinc-800/80">
      <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
        {t("settings.plugins.changelogHeading")}
      </div>
      <div className="mt-1.5 divide-y divide-zinc-200/60 dark:divide-zinc-800/70">
        {entries.map((entry) => {
          const isCurrent = compareSemver(entry.version, currentVersion) === 0;
          const isNewer = compareSemver(entry.version, currentVersion) > 0;
          const isOpen = Boolean(openVersions[entry.version]);
          return (
            <div key={entry.version}>
              <button
                type="button"
                onClick={() =>
                  setOpenVersions((prev) => ({ ...prev, [entry.version]: !isOpen }))
                }
                className="w-full py-2 flex items-center justify-between gap-2 text-left group cursor-pointer"
              >
                <div className="min-w-0 flex items-baseline gap-2">
                  <span className="font-mono text-[11.5px] font-medium text-zinc-800 dark:text-zinc-200 shrink-0">
                    v{entry.version}
                  </span>
                  {isCurrent && (
                    <span className="text-[10.5px] text-zinc-400 dark:text-zinc-500 shrink-0">
                      {t("settings.plugins.versionCurrent")}
                    </span>
                  )}
                  {isNewer && (
                    <span className="text-[10.5px] text-zinc-500 dark:text-zinc-300 shrink-0">
                      {t("settings.plugins.versionUpdatable")}
                    </span>
                  )}
                  {entry.summary && (
                    <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate">
                      {entry.summary}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0 text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-300 transition-colors">
                  {entry.date && (
                    <span className="text-[10.5px] font-mono">{entry.date}</span>
                  )}
                  <ChevronDown
                    className={`w-3 h-3 transition-transform duration-200 ${
                      isOpen ? "rotate-180" : ""
                    }`}
                  />
                </div>
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    key="plugin-release-items"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    {Array.isArray(entry.items) && entry.items.length > 0 ? (
                      <ul className="pb-2.5 pl-0.5 space-y-1.5">
                        {entry.items.map((item, idx) => (
                          <li
                            key={idx}
                            className="flex items-baseline gap-2.5 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-300"
                          >
                            <span className="w-8 shrink-0 text-[10.5px] font-medium text-zinc-400 dark:text-zinc-500">
                              {CHANGELOG_TAG_KEYS[item.tag] ? t(CHANGELOG_TAG_KEYS[item.tag]) : t("changelog.tag.other")}
                            </span>
                            <span>{item.text}</span>
                          </li>
                        ))}
                      </ul>
                    ) : entry.summary ? (
                      <p className="pb-2.5 pl-0.5 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-300">
                        {entry.summary}
                      </p>
                    ) : null}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  health,
  checkingHealth,
  settings,
  onRefreshHealth,
  onUpdateSettings,
  corePlugins,
  disabledCorePluginIds,
  onToggleCorePlugin,
  plugins,
  enabledPluginIds,
  pluginSettings,
  pluginRuntimeErrors,
  pluginSettingsSections,
  pluginSettingsPages,
  focusPage,
  registeredCommands,
  loadingPlugins,
  onRefreshPlugins,
  onTogglePlugin,
  onUpdatePluginSettings,
  updateState,
  checkingUpdate,
  updateError,
  lastCheckedAt,
  onCheckUpdates,
  onCheckSinglePluginUpdate,
  onClearUpdateError,
}) => {
  const { t, locale } = useI18n();
  const [activePage, setActivePage] = useState<string>("appearance");
  const [mirrorPrefixDraft, setMirrorPrefixDraft] = useState<string>(settings.downloadMirrorPrefix ?? "");
  const [showUpdateSource, setShowUpdateSource] = useState(false);
  const [localUpdateError, setLocalUpdateError] = useState<string | null>(null);
  const [updatingPluginIds, setUpdatingPluginIds] = useState<Record<string, boolean>>({});
  const [checkingPluginIds, setCheckingPluginIds] = useState<Record<string, boolean>>({});
  const [pluginCardNotices, setPluginCardNotices] = useState<
    Record<string, { text: string; tone?: "muted" | "ok" | "error" }>
  >({});
  const [customRepoDraft, setCustomRepoDraft] = useState("");
  const [installingCustomRepo, setInstallingCustomRepo] = useState(false);
  const [installingAppUpdate, setInstallingAppUpdate] = useState(false);
  const [localRuntimeVersion, setLocalRuntimeVersion] = useState("1");
  useEffect(() => {
    let active = true;
    void invoke<string>("get_local_runtime_version")
      .then((ver) => { if (active && ver) setLocalRuntimeVersion(ver.trim()); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const [appUpdateProgress, setAppUpdateProgress] = useState<{
    stage: string;
    message: string;
    downloadedBytes: number;
    totalBytes: number;
    percent: number | null;
  } | null>(null);
  const [updateStatusNotice, setUpdateStatusNotice] = useState<string | null>(null);
  const [expandedReleases, setExpandedReleases] = useState<Record<string, boolean>>(() => ({
    [APP_CHANGELOG[0]?.version ?? appVersion]: true,
  }));
  const displayUpdateError = localUpdateError ?? updateError;

  useEffect(() => {
    setMirrorPrefixDraft(settings.downloadMirrorPrefix ?? "");
  }, [settings.downloadMirrorPrefix]);

  const mergedChangelog = useMemo<ReleaseNoteEntry[]>(() => {
    const localChangelog = getAppChangelog(locale);
    const remote = Array.isArray(updateState.app?.changelog) ? updateState.app.changelog : [];
    const seen = new Set<string>();
    const list: ReleaseNoteEntry[] = [];
    for (const entry of [...remote, ...localChangelog]) {
      if (!entry?.version || seen.has(entry.version)) continue;
      seen.add(entry.version);
      list.push(entry);
    }
    return list.sort((a, b) => compareSemver(b.version, a.version));
  }, [updateState.app, locale]);

  const localizedCorePlugins = useMemo(
    () => corePlugins.map((cp) => getLocalizedCorePlugin(cp, locale)),
    [corePlugins, locale],
  );

  const updatablePlugins = useMemo(() => {
    const localMap = new Map(plugins.map((p) => [p.id, p.manifest.version || "0.0.0"]));
    const list: Array<{ remote: RemotePluginReleaseManifest; localVersion: string }> = [];
    for (const [id, remote] of Object.entries(updateState.plugins)) {
      const localVersion = localMap.get(id);
      if (!localVersion || !remote?.version || !remote.package?.url || !remote.package?.sha256) continue;
      if (compareSemver(remote.version, localVersion) > 0) {
        list.push({ remote, localVersion });
      }
    }
    return list;
  }, [plugins, updateState.plugins]);

  const hasAppUpdate = Boolean(
    updateState.app?.version && compareSemver(updateState.app.version, appVersion) > 0,
  );
  const hasAnyUpdate = hasAppUpdate || updatablePlugins.length > 0;

  const activeMirrorPrefix = () => (settings.downloadMirrorPrefix || mirrorPrefixDraft).trim() || null;

  const handleCheckRemoteUpdates = async () => {
    const mirror = mirrorPrefixDraft.trim();
    if (mirror !== (settings.downloadMirrorPrefix ?? "")) {
      onUpdateSettings({ downloadMirrorPrefix: mirror });
    }
    setLocalUpdateError(null);
    setUpdateStatusNotice(null);
    await onCheckUpdates({ silent: false, mirrorOverride: mirror });
  };

  const handleCheckOnePlugin = async (plugin: DiscoveredPlugin) => {
    const source = resolvePluginUpdateSource(plugin.id, plugin.manifest);
    if (!source) {
      setPluginCardNotices((prev) => ({
        ...prev,
        [plugin.id]: { text: t("settings.plugins.noUpdateSource"), tone: "muted" },
      }));
      return;
    }
    setCheckingPluginIds((prev) => ({ ...prev, [plugin.id]: true }));
    setPluginCardNotices((prev) => {
      const next = { ...prev };
      delete next[plugin.id];
      return next;
    });
    try {
      const remote = await onCheckSinglePluginUpdate(plugin.id, source);
      const localVersion = plugin.manifest.version || "0.0.0";
      if (compareSemver(remote.version, localVersion) > 0) {
        setPluginCardNotices((prev) => ({
          ...prev,
          [plugin.id]: { text: t("settings.plugins.foundNewVersion", { version: remote.version }), tone: "ok" },
        }));
      } else {
        setPluginCardNotices((prev) => ({
          ...prev,
          [plugin.id]: { text: t("settings.plugins.alreadyLatest", { version: localVersion }), tone: "muted" },
        }));
      }
    } catch (err) {
      setPluginCardNotices((prev) => ({
        ...prev,
        [plugin.id]: {
          text: t("settings.plugins.checkFailed", { error: err instanceof Error ? err.message : String(err) }),
          tone: "error",
        },
      }));
    } finally {
      setCheckingPluginIds((prev) => ({ ...prev, [plugin.id]: false }));
    }
  };

  const handleInstallRemotePlugin = async (entry: RemotePluginReleaseManifest, autoEnable = false) => {
    setUpdatingPluginIds((prev) => ({ ...prev, [entry.id]: true }));
    setLocalUpdateError(null);
    onClearUpdateError();
    setUpdateStatusNotice(null);
    if (autoEnable) {
      setPluginNotice("");
    } else {
      setPluginCardNotices((prev) => {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });
    }
    try {
      await invoke("install_remote_plugin", {
        pluginId: entry.id,
        packageUrl: entry.package.url,
        expectedSha256: entry.package.sha256,
        mirrorPrefix: activeMirrorPrefix(),
      });
      await onRefreshPlugins();
      if (autoEnable && !enabledPluginIds.includes(entry.id)) {
        onTogglePlugin(entry.id, true);
      }
      const msg = autoEnable
        ? t("settings.plugins.installedAndEnabled", { name: entry.name, version: entry.version })
        : t("settings.plugins.updatedToVersion", { version: entry.version });
      setUpdateStatusNotice(
        autoEnable ? msg : t("settings.plugins.updatedPluginNotice", { name: entry.name, version: entry.version }),
      );
      if (autoEnable) {
        setPluginNotice(msg);
      } else {
        setPluginCardNotices((prev) => ({
          ...prev,
          [entry.id]: { text: msg, tone: "ok" },
        }));
      }
    } catch (err) {
      const errText = err instanceof Error ? err.message : String(err);
      const msg = autoEnable
        ? t("settings.plugins.installPluginFailed", { name: entry.name, error: errText })
        : t("settings.plugins.updatePluginFailed", { name: entry.name, error: errText });
      setLocalUpdateError(msg);
      if (autoEnable) {
        setPluginNotice(msg);
      } else {
        setPluginCardNotices((prev) => ({
          ...prev,
          [entry.id]: { text: t("settings.plugins.updateFailedShort", { error: errText }), tone: "error" },
        }));
      }
    } finally {
      setUpdatingPluginIds((prev) => ({ ...prev, [entry.id]: false }));
    }
  };

  const handleInstallFromSource = async (idHint: string, source: string) => {
    setUpdatingPluginIds((prev) => ({ ...prev, [idHint]: true }));
    setPluginNotice("");
    try {
      const remote = await onCheckSinglePluginUpdate(idHint, source);
      await handleInstallRemotePlugin(remote, true);
    } catch (err) {
      setPluginNotice(t("settings.plugins.fetchPluginFailed", { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setUpdatingPluginIds((prev) => ({ ...prev, [idHint]: false }));
    }
  };

  const handleInstallCustomRepo = async () => {
    const source = customRepoDraft.trim();
    if (!source || installingCustomRepo) return;
    setInstallingCustomRepo(true);
    setPluginNotice("");
    try {
      const remote = await invoke<RemotePluginReleaseManifest>("fetch_plugin_release_manifest", {
        source,
        mirrorPrefix: activeMirrorPrefix(),
      });
      await handleInstallRemotePlugin(remote, true);
      setCustomRepoDraft("");
    } catch (err) {
      setPluginNotice(t("settings.plugins.installRepoFailed", { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setInstallingCustomRepo(false);
    }
  };

  const handleUninstallPlugin = async (plugin: DiscoveredPlugin) => {
    const name = plugin.manifest.name || plugin.id;
    if (!window.confirm(t("settings.plugins.uninstallConfirm", { name }))) return;
    setUpdatingPluginIds((prev) => ({ ...prev, [plugin.id]: true }));
    setPluginNotice("");
    try {
      if (enabledPluginIds.includes(plugin.id)) {
        onTogglePlugin(plugin.id, false);
      }
      await invoke("uninstall_external_plugin", { pluginId: plugin.id });
      await onRefreshPlugins();
      setPluginNotice(t("settings.plugins.uninstalledNotice", { name }));
    } catch (err) {
      setPluginNotice(t("settings.plugins.uninstallFailed", { name, error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setUpdatingPluginIds((prev) => ({ ...prev, [plugin.id]: false }));
    }
  };

  const handleInstallAllRemotePlugins = async () => {
    for (const item of updatablePlugins) {
      await handleInstallRemotePlugin(item.remote, false);
    }
  };

  const handleInstallAppUpdate = async () => {
    const remoteApp = updateState.app;
    if (!remoteApp?.version || (!remoteApp.installer?.url && !remoteApp.appPatch?.url) || installingAppUpdate) return;
    const patchCompatible = Boolean(
      remoteApp.appPatch?.url &&
      compareSemver(localRuntimeVersion, remoteApp.appPatch.minRuntimeVersion || "1") >= 0
    );
    const activeAssetSize = patchCompatible
      ? (remoteApp.appPatch?.size || 0)
      : (remoteApp.installer?.size || 0);
    setInstallingAppUpdate(true);
    setLocalUpdateError(null);
    onClearUpdateError();
    setUpdateStatusNotice(null);
    setAppUpdateProgress({
      stage: "resolving",
      message: t("settings.about.resolvingUpdate", { version: remoteApp.version }),
      downloadedBytes: 0,
      totalBytes: activeAssetSize,
      percent: null,
    });
    try {
      const channel = new Channel<{
        stage: string;
        message: string;
        downloadedBytes: number;
        totalBytes: number;
        percent: number | null;
      }>();
      channel.onmessage = (payload) => {
        setAppUpdateProgress({
          ...payload,
          message: formatBackendError(payload.message),
        });
      };
      await invoke("download_and_install_app_update", {
        version: remoteApp.version,
        downloadUrl: remoteApp.installer?.url || "",
        expectedSha256: remoteApp.installer?.sha256 || null,
        mirrorPrefix: activeMirrorPrefix(),
        appPatchUrl: patchCompatible ? (remoteApp.appPatch?.url || null) : null,
        appPatchSha256: patchCompatible ? (remoteApp.appPatch?.sha256 || null) : null,
        minRuntimeVersion: patchCompatible ? (remoteApp.appPatch?.minRuntimeVersion || "1") : null,
        onProgress: channel,
      });
    } catch (err) {
      setLocalUpdateError(t("settings.plugins.updateFailedShort", { error: formatBackendError(err) }));
      setAppUpdateProgress(null);
      setInstallingAppUpdate(false);
    }
  };
  const [searchQuery, setSearchQuery] = useState("");
  const [installing, setInstalling] = useState(false);
  const [installMsg, setInstallMsg] = useState("");
  const [pluginSubTab, setPluginSubTab] = useState<"core" | "external">("core");
  const [expandedCorePluginId, setExpandedCorePluginId] = useState<string | null>(null);
  const [expandedPluginId, setExpandedPluginId] = useState<string | null>(null);
  const [showCreatePlugin, setShowCreatePlugin] = useState(false);
  const [newPluginId, setNewPluginId] = useState("");
  const [newPluginName, setNewPluginName] = useState("");
  const [pluginNotice, setPluginNotice] = useState("");
  const [shortcutFilter, setShortcutFilter] = useState("");
  const [recordingCommandId, setRecordingCommandId] = useState<string | null>(null);
  useEffect(() => {
    const detailId =
      pluginSubTab === "core" ? expandedCorePluginId : expandedPluginId;
    if (!detailId) return;
    const timer = window.setTimeout(() => {
      const detail = document.querySelector<HTMLElement>(
        `[data-plugin-details="${CSS.escape(detailId)}"]`
      );
      detail?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [expandedCorePluginId, expandedPluginId, pluginSubTab]);

  const keybindingMap = settings.keybindings || {};

  // Detect duplicate active shortcuts across all registered commands
  const shortcutUsageMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const cmd of registeredCommands) {
      const k = normalizeShortcut(cmd.shortcut);
      if (!k) continue;
      const arr = map.get(k) || [];
      arr.push(cmd.label);
      map.set(k, arr);
    }
    return map;
  }, [registeredCommands]);

  const filteredCommands = useMemo(() => {
    const q = shortcutFilter.trim().toLowerCase();
    if (!q) return registeredCommands;
    return registeredCommands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        (c.category || "").toLowerCase().includes(q) ||
        (c.shortcut || "").toLowerCase().includes(q)
    );
  }, [registeredCommands, shortcutFilter]);

  const groupedCommands = useMemo(() => {
    const groups: Array<{ category: string; items: PluginEditorCommand[] }> = [];
    const byCat = new Map<string, PluginEditorCommand[]>();
    for (const cmd of filteredCommands) {
      const cat = cmd.category || t("settings.shortcuts.otherCategory");
      let list = byCat.get(cat);
      if (!list) {
        list = [];
        byCat.set(cat, list);
        groups.push({ category: cat, items: list });
      }
      list.push(cmd);
    }
    return groups;
  }, [filteredCommands, t, locale]);

  const setCommandShortcut = (commandId: string, nextShortcut: string | null) => {
    const nextMap = { ...keybindingMap };
    if (nextShortcut === null) {
      delete nextMap[commandId];
    } else {
      nextMap[commandId] = nextShortcut;
    }
    onUpdateSettings({ keybindings: nextMap });
  };

  useEffect(() => {
    if (!recordingCommandId) return;
    const onCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingCommandId(null);
        return;
      }
      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setCommandShortcut(recordingCommandId, "");
        setRecordingCommandId(null);
        return;
      }
      const combo = eventToShortcut(e);
      if (combo) {
        setCommandShortcut(recordingCommandId, combo);
        setRecordingCommandId(null);
      }
    };
    window.addEventListener("keydown", onCapture, true);
    return () => window.removeEventListener("keydown", onCapture, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingCommandId, keybindingMap]);

  const handleInstallDeps = async () => {
    setInstalling(true);
    setInstallMsg(t("settings.env.installingMsg"));
    try {
      await invoke("install_missing_packages", {
        pythonPath: settings.pythonPath || null,
      });
      setInstallMsg(t("settings.env.installedMsg"));
      onRefreshHealth();
    } catch (e) {
      setInstallMsg(t("settings.env.installFailed", { error: String(e) }));
    } finally {
      setInstalling(false);
    }
  };

  const pickExecutable = async (field: "pythonPath" | "pandocPath", title: string) => {
    const picked = await openDialog({
      title,
      filters: [{ name: t("settings.paths.executableFilter"), extensions: ["exe"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    onUpdateSettings({ [field]: picked });
  };

  const handleOpenPluginsDir = async () => {
    try {
      await invoke("open_plugins_dir");
    } catch (e) {
      setPluginNotice(t("settings.plugins.openDirFailed", { error: String(e) }));
    }
  };

  const handleCreatePluginScaffold = async () => {
    if (!newPluginId.trim()) {
      setPluginNotice(t("settings.plugins.idRequired"));
      return;
    }
    try {
      const createdDir = await invoke<string>("create_plugin_scaffold", {
        pluginId: newPluginId.trim(),
        name: newPluginName.trim() || newPluginId.trim(),
      });
      setNewPluginId("");
      setNewPluginName("");
      setShowCreatePlugin(false);
      setPluginNotice(t("settings.plugins.createdNotice", { dir: createdDir }));
      await onRefreshPlugins();
    } catch (e) {
      setPluginNotice(t("settings.plugins.createFailed", { error: String(e) }));
    }
  };

  const packages = health?.packages ? Object.entries(health.packages) : [];
  const envHealthy = Boolean(health?.ok && health?.pandoc_path);
  const trimmedSearch = searchQuery.trim().toLowerCase();

  const navGroups = useMemo(() => {
    const groups = NAV_GROUPS.map((group) => ({
      title: t(group.titleKey),
      items: group.items.map((item) => ({
        id: item.id,
        label: t(item.labelKey),
        keywords: t(item.keywordsKey),
      })),
    }));
    for (const page of pluginSettingsPages) {
      const anchor = page.after ?? page.before;
      const group = groups.find(({ items }) => items.some(({ id }) => id === anchor)) ?? groups[0];
      const anchorIndex = group.items.findIndex(({ id }) => id === anchor);
      const position = page.after
        ? (anchorIndex < 0 ? group.items.length : anchorIndex + 1)
        : (anchorIndex < 0 ? group.items.length : anchorIndex);
      const item = { id: page.id, label: page.label, keywords: page.keywords ?? "" };
      group.items.splice(position, 0, item);
    }
    return groups;
  }, [pluginSettingsPages, t, locale]);
  const navItems = useMemo(() => navGroups.flatMap((group) =>
    group.items.map((item) => ({ ...item, group: group.title })),
  ), [navGroups]);
  const currentPage = navItems.some(({ id }) => id === activePage) ? activePage : "appearance";

  useEffect(() => {
    if (!focusPage?.id) return;
    setSearchQuery("");
    setActivePage(focusPage.id);
  }, [focusPage?.nonce]);

  const matchedPages = useMemo(() => {
    if (!trimmedSearch) return null;
    return navItems.filter(
      (item) =>
        item.label.toLowerCase().includes(trimmedSearch) ||
        item.group.toLowerCase().includes(trimmedSearch) ||
        item.keywords.toLowerCase().includes(trimmedSearch)
    );
  }, [navItems, trimmedSearch]);

  const themeOptions: {
    value: ThemeMode;
    title: string;
    Icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { value: "system", title: t("settings.appearance.themeSystemTitle"), Icon: Monitor },
    { value: "light", title: t("settings.appearance.themeLightTitle"), Icon: Sun },
    { value: "dark", title: t("settings.appearance.themeDarkTitle"), Icon: Moon },
  ];

  const languageOptions: {
    value: LocaleMode;
    title: string;
  }[] = [
    {
      value: "system",
      title: t("lang.system"),
    },
    {
      value: "zh-CN",
      title: t("lang.zhCN"),
    },
    {
      value: "en",
      title: t("lang.en"),
    },
  ];
  const currentLocaleMode: LocaleMode = settings.locale ?? "system";

  const renderPageContent = (page: string) => {
    const contribution = pluginSettingsPages.find(({ id }) => id === page);
    if (contribution) {
      if (contribution.domRender) {
        return <PluginDomHost render={contribution.domRender} className="columbia-settings-host" />;
      }
      return contribution.render ? contribution.render() : null;
    }
    switch (page) {
      case "appearance":
        return (
          <div className="space-y-6">
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                {t("settings.appearance.title")}
              </h1>
            </div>

            <section className="space-y-3">
              <div>
                <h2 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("settings.appearance.themeHeading")}
                </h2>
                <p className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {t("settings.appearance.themeDesc")}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {themeOptions.map(({ value, title, Icon }) => {
                  const selected = settings.theme === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onUpdateSettings({ theme: value })}
                      className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                        selected
                          ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-100/80 dark:bg-[#2c2c2e] ring-1 ring-zinc-900/15 dark:ring-white/15"
                          : "border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] hover:border-zinc-300 dark:hover:border-[#43454a]"
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mb-3 ${
                          selected
                            ? "text-zinc-950 dark:text-[#f9fafb]"
                            : "text-zinc-500 dark:text-zinc-400"
                        }`}
                      />
                      <div className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                        {title}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-3">
              <div>
                <h2 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("settings.appearance.languageHeading")}
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {languageOptions.map(({ value, title }) => {
                  const selected = currentLocaleMode === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      data-locale-option={value}
                      aria-pressed={selected}
                      onClick={() => onUpdateSettings({ locale: value })}
                      className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                        selected
                          ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-100/80 dark:bg-[#2c2c2e] ring-1 ring-zinc-900/15 dark:ring-white/15"
                          : "border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] hover:border-zinc-300 dark:hover:border-[#43454a]"
                      }`}
                    >
                      <Globe
                        className={`w-4 h-4 mb-3 ${
                          selected
                            ? "text-zinc-950 dark:text-[#f9fafb]"
                            : "text-zinc-500 dark:text-zinc-400"
                        }`}
                      />
                      <div className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                        {title}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        );

      case "editor":
        return (
          <div className="space-y-6">
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                {t("settings.editor.title")}
              </h1>
            </div>

            <section className="space-y-3">
              <h2 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                {t("settings.editor.viewHeading")}
              </h2>
              <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
                <div className="px-4 py-3.5 flex items-center justify-between gap-6">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {t("settings.editor.lineNumbersTitle")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={t("settings.editor.lineNumbersTitle")}
                    aria-checked={settings.showLineNumbers !== false}
                    onClick={() =>
                      onUpdateSettings({
                        showLineNumbers: !(settings.showLineNumbers !== false),
                      })
                    }
                    className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 ${
                      settings.showLineNumbers !== false
                        ? "bg-zinc-900 dark:bg-[#f9fafb]"
                        : "bg-zinc-300 dark:bg-[#353638]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                        settings.showLineNumbers !== false
                          ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                          : "translate-x-0 bg-white dark:bg-zinc-400"
                      }`}
                    />
                  </button>
                </div>

                <div className="px-4 py-3.5">
                  <div className="flex items-center justify-between gap-6">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                        {t("settings.editor.typewriterTitle")}
                      </div>
                      <div className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        {t("settings.editor.typewriterDesc")}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label={t("settings.editor.typewriterTitle")}
                      aria-checked={settings.centerCaretOnInput !== false}
                      onClick={() =>
                        onUpdateSettings({
                          centerCaretOnInput: !(settings.centerCaretOnInput !== false),
                        })
                      }
                      className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 ${
                        settings.centerCaretOnInput !== false
                          ? "bg-zinc-900 dark:bg-[#f9fafb]"
                          : "bg-zinc-300 dark:bg-[#353638]"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                          settings.centerCaretOnInput !== false
                            ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                            : "translate-x-0 bg-white dark:bg-zinc-400"
                        }`}
                      />
                    </button>
                  </div>

                  <AnimatePresence initial={false}>
                    {settings.centerCaretOnInput !== false && (
                      <motion.div
                        key="caret-anchor-detail"
                        initial={{ height: 0, opacity: 0, y: -5 }}
                        animate={{ height: "auto", opacity: 1, y: 0 }}
                        exit={{ height: 0, opacity: 0, y: -5 }}
                        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="relative mt-3 rounded-lg border border-zinc-200/80 bg-white/75 px-3 py-3 pl-4 dark:border-[#343538] dark:bg-[#222224]/75">
                          <span className="absolute bottom-3 left-0 top-3 w-[2px] rounded-full bg-zinc-300 dark:bg-[#52545a]" />
                          <div className="flex items-center justify-between gap-4">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-zinc-800 dark:text-zinc-200">
                                <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
                                <span>{t("settings.editor.caretAnchorTitle")}</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <div className="w-20">
                                <NumberStepper
                                  value={settings.caretAnchorPercent ?? 30}
                                  min={20}
                                  max={60}
                                  step={5}
                                  widthClass="w-full"
                                  onChange={(value) =>
                                    onUpdateSettings({
                                      caretAnchorPercent: Math.round(value),
                                    })
                                  }
                                />
                              </div>
                              <span className="text-[12px] text-zinc-500 dark:text-zinc-400">%</span>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-6">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {t("settings.editor.multiPageTitle")}
                    </div>
                    <div className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {t("settings.editor.multiPageDesc")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.multiPagePreview !== false}
                    onClick={() =>
                      onUpdateSettings({
                        multiPagePreview: !(
                          settings.multiPagePreview !== false
                        ),
                      })
                    }
                    className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 ${
                      settings.multiPagePreview !== false
                        ? "bg-zinc-900 dark:bg-[#f9fafb]"
                        : "bg-zinc-300 dark:bg-[#353638]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                        settings.multiPagePreview !== false
                          ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                          : "translate-x-0 bg-white dark:bg-zinc-400"
                      }`}
                    />
                  </button>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-6">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {t("settings.editor.highlightLineTitle")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={t("settings.editor.highlightLineTitle")}
                    aria-checked={settings.highlightPreviewActiveLine !== false}
                    onClick={() =>
                      onUpdateSettings({
                        highlightPreviewActiveLine: !(
                          settings.highlightPreviewActiveLine !== false
                        ),
                      })
                    }
                    className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 ${
                      settings.highlightPreviewActiveLine !== false
                        ? "bg-zinc-900 dark:bg-[#f9fafb]"
                        : "bg-zinc-300 dark:bg-[#353638]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                        settings.highlightPreviewActiveLine !== false
                          ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                          : "translate-x-0 bg-white dark:bg-zinc-400"
                      }`}
                    />
                  </button>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-6">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {t("settings.editor.autoSaveTitle")}
                    </div>
                    <div className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {t("settings.editor.autoSaveDesc")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(settings.autoSave)}
                    onClick={() =>
                      onUpdateSettings({
                        autoSave: !settings.autoSave,
                      })
                    }
                    className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 ${
                      settings.autoSave
                        ? "bg-zinc-900 dark:bg-[#f9fafb]"
                        : "bg-zinc-300 dark:bg-[#353638]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                        settings.autoSave
                          ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                          : "translate-x-0 bg-white dark:bg-zinc-400"
                      }`}
                    />
                  </button>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-6">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {t("settings.editor.stripSpacesTitle")}
                    </div>
                    <div className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {t("settings.editor.stripSpacesDesc")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={t("settings.editor.stripSpacesTitle")}
                    aria-checked={settings.stripExportSpaces !== false}
                    onClick={() =>
                      onUpdateSettings({
                        stripExportSpaces: !(settings.stripExportSpaces !== false),
                      })
                    }
                    className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 ${
                      settings.stripExportSpaces !== false
                        ? "bg-zinc-900 dark:bg-[#f9fafb]"
                        : "bg-zinc-300 dark:bg-[#353638]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                        settings.stripExportSpaces !== false
                          ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                          : "translate-x-0 bg-white dark:bg-zinc-400"
                      }`}
                    />
                  </button>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-6">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {t("settings.editor.fontSizeTitle")}
                    </div>
                    <div className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {t("settings.editor.fontSizeDesc")}
                    </div>
                  </div>
                  <div className="w-24 shrink-0">
                    <NumberStepper
                      value={settings.defaultEditorFontSize ?? 14}
                      min={11}
                      max={24}
                      step={1}
                      widthClass="w-full"
                      onChange={(v) =>
                        onUpdateSettings({ defaultEditorFontSize: Math.round(v) })
                      }
                    />
                  </div>
                </div>
              </div>
            </section>

            <RecognitionSettings value={settings.recognition} update={recognition => onUpdateSettings({recognition})} />

            {/* Unified Shortcuts Manager (Markdown editing + Core & External plugin commands) */}
            <section className="space-y-3" data-shortcut-recorder={recordingCommandId ? "true" : undefined}>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <Keyboard className="w-4 h-4 text-zinc-600 dark:text-zinc-300" />
                  <h2 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                    {t("settings.shortcuts.title")}
                  </h2>
                  <span className="text-[11.5px] text-zinc-400">
                    {t("settings.shortcuts.count", { count: registeredCommands.length })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3 h-3 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={shortcutFilter}
                      onChange={(e) => setShortcutFilter(e.target.value)}
                      placeholder={t("settings.shortcuts.filterPlaceholder")}
                      className="h-7.5 w-44 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 pl-7 pr-6 text-[12px] text-zinc-800 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-500 dark:focus:border-[#63666c]"
                    />
                    {shortcutFilter && (
                      <button
                        type="button"
                        onClick={() => setShortcutFilter("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  {Object.keys(keybindingMap).length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setRecordingCommandId(null);
                        onUpdateSettings({ keybindings: {} });
                      }}
                      className="h-7.5 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11.5px] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t("settings.shortcuts.resetAll")}</span>
                    </button>
                  )}
                </div>
              </div>

              {groupedCommands.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 py-8 text-center text-[12.5px] text-zinc-400">
                  {registeredCommands.length === 0
                    ? t("settings.shortcuts.emptyNoPlugins")
                    : t("settings.shortcuts.emptyNoMatch")}
                </div>
              ) : (
                <div className="space-y-3">
                  {groupedCommands.map((group) => (
                    <div
                      key={group.category}
                      className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] overflow-hidden"
                    >
                      <div className="px-4 py-2 text-[11.5px] font-medium text-zinc-500 dark:text-zinc-400 border-b border-zinc-200/70 dark:border-zinc-800/80 bg-zinc-100/50 dark:bg-zinc-900/40">
                        {group.category}
                      </div>
                      <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/80">
                        {group.items.map((cmd) => {
                          const isRecording = recordingCommandId === cmd.id;
                          const normCur = normalizeShortcut(cmd.shortcut);
                          const tokens = splitShortcutTokens(normCur);
                          const isCustomized = Object.prototype.hasOwnProperty.call(
                            keybindingMap,
                            cmd.id
                          );
                          const conflictPeers = normCur
                            ? (shortcutUsageMap.get(normCur) || []).filter((n) => n !== cmd.label)
                            : [];

                          return (
                            <div
                              key={cmd.id}
                              className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-zinc-100/40 dark:hover:bg-zinc-800/30 transition-colors"
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span className="text-[12.5px] font-medium text-zinc-800 dark:text-zinc-100 truncate">
                                  {cmd.label}
                                </span>
                                {conflictPeers.length > 0 && (
                                  <span
                                    title={t("settings.shortcuts.conflictTooltip", { peers: conflictPeers.join(", ") })}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-600 dark:text-amber-400 text-[10.5px] shrink-0"
                                  >
                                    <AlertTriangle className="w-3 h-3" />
                                    {t("settings.shortcuts.conflictBadge")}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  data-shortcut-recorder="true"
                                  onClick={() =>
                                    setRecordingCommandId(isRecording ? null : cmd.id)
                                  }
                                  title={t("settings.shortcuts.recordTitle")}
                                  className={`min-w-[84px] h-7 px-2 rounded-md border text-[11.5px] inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                                    isRecording
                                      ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-200/80 dark:bg-[#2d2d2e] text-zinc-950 dark:text-[#f9fafb] ring-2 ring-zinc-400/25"
                                      : tokens.length > 0
                                      ? "border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-700 dark:text-zinc-200 hover:border-zinc-400 dark:hover:border-[#52545a]"
                                      : "border-dashed border-zinc-300 dark:border-[#353638] text-zinc-400 hover:border-zinc-400 dark:hover:border-[#52545a] hover:text-zinc-600 dark:hover:text-zinc-200"
                                  }`}
                                >
                                  {isRecording ? (
                                    <span className="animate-pulse">{t("settings.shortcuts.recording")}</span>
                                  ) : tokens.length > 0 ? (
                                    tokens.map((tk, ti) => (
                                      <kbd
                                        key={ti}
                                        className="px-1 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[11px] font-mono leading-none"
                                      >
                                        {tk}
                                      </kbd>
                                    ))
                                  ) : (
                                    <span>{t("settings.shortcuts.unset")}</span>
                                  )}
                                </button>

                                {normCur && (
                                  <button
                                    type="button"
                                    title={t("settings.shortcuts.clear")}
                                    onClick={() => setCommandShortcut(cmd.id, "")}
                                    className="w-6.5 h-6.5 rounded-md flex items-center justify-center text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}

                                {isCustomized && (
                                  <button
                                    type="button"
                                    title={t("settings.shortcuts.reset")}
                                    onClick={() => setCommandShortcut(cmd.id, null)}
                                    className="w-6.5 h-6.5 rounded-md flex items-center justify-center text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-[#2d2d2e] hover:text-zinc-900 dark:hover:text-[#f9fafb] cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        );

      case "env_status":
        return (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-[20px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                  {t("settings.env.title")}
                </h1>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleInstallDeps}
                  disabled={installing}
                  className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {installing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wrench className="w-3.5 h-3.5" />
                  )}
                  <span>{t("settings.env.installDeps")}</span>
                </button>
                <button
                  type="button"
                  onClick={onRefreshHealth}
                  disabled={checkingHealth}
                  className="h-8 px-3 rounded-lg bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517] text-[12px] font-medium hover:bg-zinc-800 dark:hover:bg-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? "animate-spin" : ""}`} />
                  <span>{t("settings.env.recheck")}</span>
                </button>
              </div>
            </div>

            {installMsg && (
              <div className="text-[12px] px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-[#222224] text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-[#353638]">
                {installMsg}
              </div>
            )}

            <section className="space-y-3">
              <h2 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                {t("settings.env.runtimeHeading")}
              </h2>
              <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      Pandoc
                    </div>
                    <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400 font-mono truncate mt-0.5">
                      {health?.pandoc_path || t("settings.env.pandocMissingPath")}
                    </div>
                  </div>
                  {health?.pandoc_path ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {health.pandoc_version || t("settings.env.ready")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-rose-500/10 text-rose-500 shrink-0">
                      <XCircle className="w-3.5 h-3.5" /> {t("settings.env.notFound")}
                    </span>
                  )}
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {t("settings.env.pythonVenv")}
                    </div>
                    <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400 font-mono truncate mt-0.5">
                      {health?.python_executable || ".venv/Scripts/python.exe"}
                    </div>
                  </div>
                  {health?.ok ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Python {health.python_version}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-rose-500/10 text-rose-500 shrink-0">
                      <XCircle className="w-3.5 h-3.5" /> {t("settings.env.notReady")}
                    </span>
                  )}
                </div>
              </div>
            </section>

            {packages.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("settings.env.packagesHeading")}
                </h2>
                <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
                  {packages.map(([key, pkg]) => (
                    <div
                      key={key}
                      className="px-4 py-2.5 flex items-center justify-between gap-4 text-[12.5px]"
                    >
                      <span className="text-zinc-700 dark:text-zinc-200 truncate">{pkg.label}</span>
                      {pkg.installed ? (
                        <CheckCircle2
                          aria-label={t("settings.env.installed")}
                          className="w-4 h-4 text-emerald-500 shrink-0"
                        />
                      ) : (
                        <XCircle
                          aria-label={t("settings.env.missing")}
                          className="w-4 h-4 text-rose-500 shrink-0"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        );

      case "env_paths":
        return (
          <div className="space-y-6">
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                {t("settings.paths.title")}
              </h1>
              <p className="text-[13px] text-zinc-500 dark:text-zinc-400 mt-1">
                {t("settings.paths.subtitle")}
              </p>
            </div>

            <section className="space-y-3">
              <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
                <div className="px-4 py-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                        {t("settings.paths.pythonTitle")}
                      </div>
                    </div>
                    {settings.pythonPath && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ pythonPath: "" })}
                        title={t("settings.paths.autoDetect")}
                        className="text-[11.5px] text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> {t("common.reset")}
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder={t("settings.paths.pythonPlaceholder")}
                      value={settings.pythonPath}
                      onChange={(e) => onUpdateSettings({ pythonPath: e.target.value })}
                      className="flex-1 h-8.5 rounded-lg border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 px-3 text-[12px] font-mono text-zinc-800 dark:text-zinc-100 focus:outline-none focus:border-zinc-500 dark:focus:border-[#63666c]"
                    />
                    <button
                      type="button"
                      onClick={() => pickExecutable("pythonPath", t("settings.paths.pickPython"))}
                      className="h-8.5 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 text-[12px] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> {t("settings.paths.browse")}
                    </button>
                  </div>
                </div>

                <div className="px-4 py-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                        {t("settings.paths.pandocTitle")}
                      </div>
                    </div>
                    {settings.pandocPath && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ pandocPath: "" })}
                        title={t("settings.paths.autoDetect")}
                        className="text-[11.5px] text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> {t("common.reset")}
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder={t("settings.paths.pandocPlaceholder")}
                      value={settings.pandocPath}
                      onChange={(e) => onUpdateSettings({ pandocPath: e.target.value })}
                      className="flex-1 h-8.5 rounded-lg border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 px-3 text-[12px] font-mono text-zinc-800 dark:text-zinc-100 focus:outline-none focus:border-zinc-500 dark:focus:border-[#63666c]"
                    />
                    <button
                      type="button"
                      onClick={() => pickExecutable("pandocPath", t("settings.paths.pickPandoc"))}
                      className="h-8.5 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-zinc-900 text-[12px] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> {t("settings.paths.browse")}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        );

      case "plugins":
        return (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-[20px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                  {t("settings.plugins.title")}
                </h1>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCreatePlugin((v) => !v)}
                  className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("settings.plugins.newTemplate")}</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenPluginsDir}
                  title={t("settings.plugins.openDirTitle")}
                  className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{t("settings.plugins.openDir")}</span>
                </button>
                <button
                  type="button"
                  onClick={onRefreshPlugins}
                  disabled={loadingPlugins}
                  className="h-8 px-2.5 rounded-lg bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517] text-[12px] font-medium hover:bg-zinc-800 dark:hover:bg-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingPlugins ? "animate-spin" : ""}`} />
                  <span>{t("settings.plugins.reload")}</span>
                </button>
              </div>
            </div>

            <AnimatePresence initial={false}>
              {showCreatePlugin && (
                <motion.div
                  key="create-plugin-panel"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden !my-0"
                >
                  <div className="pt-5">
                  <div className="rounded-xl border border-zinc-300 dark:border-[#3a3b3f] bg-zinc-50 dark:bg-[#1b1b1c] p-4 space-y-3">
                    <div className="text-[13px] font-semibold text-zinc-900 dark:text-[#f9fafb]">
                      {t("settings.plugins.createHeading")}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        placeholder={t("settings.plugins.idPlaceholder")}
                        value={newPluginId}
                        onChange={(e) => setNewPluginId(e.target.value)}
                        className="h-8.5 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] px-3 text-[12px] font-mono text-zinc-800 dark:text-[#f9fafb] focus:outline-none focus:border-zinc-500 dark:focus:border-[#63666c]"
                      />
                      <input
                        type="text"
                        placeholder={t("settings.plugins.namePlaceholder")}
                        value={newPluginName}
                        onChange={(e) => setNewPluginName(e.target.value)}
                        className="h-8.5 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] px-3 text-[12px] text-zinc-800 dark:text-[#f9fafb] focus:outline-none focus:border-zinc-500 dark:focus:border-[#63666c]"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCreatePlugin(false)}
                        className="h-7.5 px-3 rounded-lg border border-zinc-200 dark:border-[#353638] text-[12px] text-zinc-600 dark:text-zinc-300 cursor-pointer"
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={handleCreatePluginScaffold}
                        className="h-7.5 px-3 rounded-lg bg-zinc-900 dark:bg-[#f9fafb] hover:bg-zinc-800 dark:hover:bg-white text-white dark:text-[#151517] text-[12px] font-medium cursor-pointer"
                      >
                        {t("settings.plugins.createBtn")}
                      </button>
                    </div>
                  </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {pluginNotice && (
              <div className="text-[12px] px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-[#222224] text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-[#353638] flex items-center justify-between gap-2">
                <span className="truncate">{pluginNotice}</span>
                <button
                  type="button"
                  onClick={() => setPluginNotice("")}
                  className="text-zinc-500 hover:text-zinc-900 dark:hover:text-[#f9fafb] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="inline-flex items-center p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900">
                  {(
                    [
                      { id: "core" as const, label: t("settings.plugins.coreTab", { count: localizedCorePlugins.length }) },
                      { id: "external" as const, label: t("settings.plugins.externalTab", { count: plugins.length }) },
                    ]
                  ).map((tab) => {
                    const active = pluginSubTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setPluginSubTab(tab.id)}
                        className={`relative px-3 py-1 rounded-md text-[12px] font-medium cursor-pointer transition-colors ${
                          active
                            ? "text-zinc-900 dark:text-zinc-50"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="settings-plugins-subtab"
                            transition={{ type: "spring", stiffness: 480, damping: 36 }}
                            className="absolute inset-0 rounded-md bg-white dark:bg-zinc-800 shadow-xs"
                          />
                        )}
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {pluginSubTab === "core" ? (
                <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
                  {localizedCorePlugins.map((cp) => {
                    const isEnabled = cp.required || !disabledCorePluginIds.includes(cp.id);
                    const isExpanded = expandedCorePluginId === cp.id;
                    const cpCommands = registeredCommands.filter(
                      (command) => command.pluginId === cp.id
                    );
                    return (
                      <div key={cp.id} className="px-4 py-3.5">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                                {cp.name}
                              </span>
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-200/70 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                                {cp.category}
                              </span>
                              <span className="text-[10.5px] font-mono text-zinc-400">
                                v{cp.version}
                              </span>
                            </div>
                            <p className="text-[12px] text-zinc-500 dark:text-zinc-400">
                              {cp.description}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                            <button
                              type="button"
                              title={isExpanded ? t("settings.plugins.collapse") : t("settings.plugins.expand")}
                              aria-label={isExpanded ? t("settings.plugins.collapseCoreAria", { name: cp.name }) : t("settings.plugins.expandCoreAria", { name: cp.name })}
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedCorePluginId(isExpanded ? null : cp.id)
                              }
                              className={`w-7.5 h-7.5 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                                isExpanded
                                  ? "border-zinc-500 dark:border-[#52545a] bg-zinc-200/80 dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb]"
                                  : "border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-500 hover:text-zinc-900 dark:hover:text-[#f9fafb]"
                              }`}
                            >
                              <ChevronDown
                                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                  isExpanded ? "rotate-180" : ""
                                }`}
                              />
                            </button>

                            <button
                              type="button"
                              role="switch"
                              aria-label={cp.name}
                              aria-checked={isEnabled}
                              disabled={cp.required}
                              title={cp.required ? t("settings.plugins.coreRequired") : undefined}
                              onClick={() => onToggleCorePlugin(cp.id, !isEnabled)}
                              className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 disabled:cursor-default disabled:opacity-60 ${
                                isEnabled
                                  ? "bg-zinc-900 dark:bg-[#f9fafb]"
                                  : "bg-zinc-300 dark:bg-[#353638]"
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                                  isEnabled
                                    ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                                    : "translate-x-0 bg-white dark:bg-zinc-400"
                                }`}
                              />
                            </button>
                          </div>
                        </div>

                        <AnimatePresence initial={false}>
                          {isExpanded && (
                            <motion.div
                              key="core-plugin-detail"
                              data-plugin-details={cp.id}
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                              className="overflow-hidden"
                            >
                              <div className="pt-3">
                                <div className="space-y-2.5 rounded-lg border border-zinc-200/80 bg-white/75 p-3 text-[11.5px] dark:border-[#343538] dark:bg-[#222224]/75">
                                <div className="grid gap-1.5 sm:grid-cols-2">
                                  <div className="min-w-0">
                                    <span className="text-zinc-400 dark:text-zinc-500">{t("settings.plugins.idLabel")}</span>
                                    <span className="break-all font-mono text-zinc-600 dark:text-zinc-300">
                                      {cp.id}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-zinc-400 dark:text-zinc-500">{t("settings.plugins.versionLabel")}</span>
                                    <span className="font-mono text-zinc-600 dark:text-zinc-300">
                                      v{cp.version}
                                    </span>
                                  </div>
                                </div>

                                {cp.capabilities.length > 0 && (
                                  <div>
                                    <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                      {t("settings.plugins.capabilities")}
                                    </div>
                                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                                      {cp.capabilities.map((cap) => (
                                        <span
                                          key={cap}
                                          className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10.5px] text-zinc-600 dark:bg-[#2d2d2e] dark:text-zinc-300"
                                        >
                                          {cap}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {cpCommands.length > 0 && (
                                  <div>
                                    <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                      {t("settings.plugins.commandsAndShortcuts")}
                                    </div>
                                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1.5">
                                      {cpCommands.map((command) => (
                                        <div
                                          key={command.id}
                                          className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300"
                                        >
                                          <span>{command.label}</span>
                                          {command.shortcut ? (
                                            <span className="inline-flex items-center gap-1">
                                              {splitShortcutTokens(command.shortcut).map((token, index) => (
                                                <kbd
                                                  key={index}
                                                  className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-[#2d2d2e] dark:text-zinc-400"
                                                >
                                                  {token}
                                                </kbd>
                                              ))}
                                            </span>
                                          ) : (
                                            <span className="text-[10px] text-zinc-400">{t("settings.plugins.noShortcut")}</span>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                <PluginChangelogSection
                                  entries={cp.changelog || []}
                                  currentVersion={cp.version}
                                />
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-5">
                  {plugins.length > 0 && (
                    <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
                      {plugins.map((plugin) => {
                        const isEnabled = enabledPluginIds.includes(plugin.id);
                        const rawErr = plugin.loadError || pluginRuntimeErrors[plugin.id];
                        const err = rawErr ? formatBackendError(rawErr, locale) : "";
                        const schema = plugin.manifest.settingsSchema || [];
                        const isExpanded = expandedPluginId === plugin.id;
                        const resolvedCfg = resolvePluginSettingsWithDefaults(
                          plugin,
                          pluginSettings[plugin.id]
                        );
                        const pluginCommands = registeredCommands.filter(
                          (command) => command.pluginId === plugin.id
                        );

                        const remotePlugin = updateState.plugins[plugin.id];
                        const localVersion = plugin.manifest.version || "1.0.0";
                        const hasRemoteUpdate = Boolean(
                          remotePlugin?.version && compareSemver(remotePlugin.version, localVersion) > 0,
                        );
                        const pluginChangelog = mergePluginChangelog(
                          plugin.manifest.changelog,
                          remotePlugin?.changelog,
                        );
                        const updateSource = resolvePluginUpdateSource(plugin.id, plugin.manifest);
                        const isBusy = Boolean(updatingPluginIds[plugin.id]);
                        const isCheckingOne = Boolean(checkingPluginIds[plugin.id]);
                        const cardNotice = pluginCardNotices[plugin.id];

                        return (
                          <div key={plugin.id} className="px-4 py-3.5">
                            <div className="flex items-start justify-between gap-4">
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                                    {plugin.manifest.name || plugin.id}
                                  </span>
                                  <span className="text-[11px] font-mono text-zinc-400">
                                    v{localVersion}
                                  </span>
                                  {hasRemoteUpdate && remotePlugin && (
                                    <span className="text-[10.5px] font-mono text-zinc-600 dark:text-zinc-300">
                                      → v{remotePlugin.version}
                                    </span>
                                  )}
                                  {plugin.mainCode && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-200/80 dark:bg-[#2c2c2e] text-zinc-700 dark:text-zinc-300">
                                      JS
                                    </span>
                                  )}
                                  {plugin.styleCss && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-sky-500/10 text-sky-600 dark:text-sky-400">
                                      CSS
                                    </span>
                                  )}
                                  {plugin.hasPythonHook && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                      Python
                                    </span>
                                  )}
                                </div>
                                {plugin.manifest.description && (
                                  <p className="text-[12px] text-zinc-500 dark:text-zinc-400">
                                    {plugin.manifest.description}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-2.5 shrink-0 pt-0.5 max-w-[55%]">
                                {cardNotice && (
                                  <span
                                    title={cardNotice.text}
                                    className={`min-w-0 truncate text-[11.5px] max-w-[260px] ${
                                      cardNotice.tone === "error"
                                        ? "text-rose-600 dark:text-rose-400"
                                        : cardNotice.tone === "ok"
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-zinc-500 dark:text-zinc-400"
                                    }`}
                                  >
                                    {cardNotice.text}
                                  </span>
                                )}
                                <div className="flex items-center gap-1.5 shrink-0">
                                {hasRemoteUpdate && remotePlugin ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleInstallRemotePlugin(remotePlugin, false)}
                                    className="h-7.5 px-2.5 rounded-lg border border-zinc-300 dark:border-[#3c3c40] bg-zinc-900 dark:bg-zinc-100 text-[11.5px] font-medium text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                                    <span>{isBusy ? t("settings.plugins.updating") : t("settings.plugins.update")}</span>
                                  </button>
                                ) : updateSource ? (
                                  <button
                                    type="button"
                                    title={t("settings.plugins.checkOneTitle")}
                                    disabled={isCheckingOne || isBusy}
                                    onClick={() => void handleCheckOnePlugin(plugin)}
                                    className="w-7.5 h-7.5 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-500 hover:text-zinc-900 dark:hover:text-[#f9fafb] disabled:opacity-50 flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    {isCheckingOne ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <RefreshCw className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                ) : null}

                                <button
                                  type="button"
                                  title={t("settings.plugins.uninstallTitle")}
                                  disabled={isBusy}
                                  onClick={() => void handleUninstallPlugin(plugin)}
                                  className="w-7.5 h-7.5 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-50 flex items-center justify-center cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>

                                <button
                                  type="button"
                                  title={isExpanded ? t("settings.plugins.collapse") : t("settings.plugins.expand")}
                                  aria-label={isExpanded ? t("settings.plugins.collapseExtAria", { name: plugin.manifest.name || plugin.id }) : t("settings.plugins.expandExtAria", { name: plugin.manifest.name || plugin.id })}
                                  aria-expanded={isExpanded}
                                  onClick={() =>
                                    setExpandedPluginId(isExpanded ? null : plugin.id)
                                  }
                                  className={`w-7.5 h-7.5 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                                    isExpanded
                                      ? "border-zinc-500 dark:border-[#52545a] bg-zinc-200/80 dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb]"
                                      : "border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-500 hover:text-zinc-900 dark:hover:text-[#f9fafb]"
                                  }`}
                                >
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                      isExpanded ? "rotate-180" : ""
                                    }`}
                                  />
                                </button>

                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={isEnabled}
                                  onClick={() => onTogglePlugin(plugin.id, !isEnabled)}
                                  className={`relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 ${
                                    isEnabled
                                      ? "bg-zinc-900 dark:bg-[#f9fafb]"
                                      : "bg-zinc-300 dark:bg-[#353638]"
                                  }`}
                                >
                                  <span
                                    className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full shadow-xs transition-transform ${
                                      isEnabled
                                        ? "translate-x-4.5 bg-white dark:bg-[#151517]"
                                        : "translate-x-0 bg-white dark:bg-zinc-400"
                                    }`}
                                  />
                                </button>
                                </div>
                              </div>
                            </div>

                            {err && (
                              <div className="mt-3 rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-[11.5px] text-rose-600 dark:text-rose-400 flex items-start gap-2">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span className="font-mono break-all">{err}</span>
                              </div>
                            )}

                            <AnimatePresence initial={false}>
                              {isExpanded && (
                                <motion.div
                                  key="external-plugin-detail"
                                  data-plugin-details={plugin.id}
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: "auto", opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                                  className="overflow-hidden"
                                >
                                  <div className="pt-3">
                                    <div className="space-y-3 rounded-lg border border-zinc-200/80 bg-white/75 p-3 text-[11.5px] dark:border-[#343538] dark:bg-[#222224]/75">
                                    <div className="grid gap-1.5 sm:grid-cols-2">
                                      <div className="min-w-0">
                                        <span className="text-zinc-400 dark:text-zinc-500">{t("settings.plugins.idLabel")}</span>
                                        <span className="break-all font-mono text-zinc-600 dark:text-zinc-300">
                                          {plugin.id}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-zinc-400 dark:text-zinc-500">{t("settings.plugins.versionLabel")}</span>
                                        <span className="font-mono text-zinc-600 dark:text-zinc-300">
                                          v{plugin.manifest.version || "1.0.0"}
                                        </span>
                                        {plugin.manifest.author && (
                                          <span className="ml-3">
                                            <span className="text-zinc-400 dark:text-zinc-500">{t("settings.plugins.authorLabel")}</span>
                                            <span className="text-zinc-600 dark:text-zinc-300">
                                              {plugin.manifest.author}
                                            </span>
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    {updateSource && (
                                      <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                                        <span>{t("settings.plugins.updateSourceLabel")}</span>
                                        <span className="font-mono text-zinc-600 dark:text-zinc-300 truncate">
                                          {updateSource}
                                        </span>
                                      </div>
                                    )}

                                {pluginCommands.length > 0 && (
                                  <div>
                                    <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                      {t("settings.plugins.commandsAndShortcuts")}
                                    </div>
                                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1.5">
                                      {pluginCommands.map((command) => (
                                        <div
                                          key={command.id}
                                          className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300"
                                        >
                                          <span>{command.label}</span>
                                          {command.shortcut ? (
                                            <span className="inline-flex items-center gap-1">
                                              {splitShortcutTokens(command.shortcut).map((token, index) => (
                                                <kbd
                                                  key={index}
                                                  className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-[#2d2d2e] dark:text-zinc-400"
                                                >
                                                  {token}
                                                </kbd>
                                              ))}
                                            </span>
                                          ) : (
                                            <span className="text-[10px] text-zinc-400">{t("settings.plugins.noShortcut")}</span>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {schema.length > 0 && (
                                  <div className="space-y-2.5 border-t border-zinc-200/70 pt-3 dark:border-zinc-800/80">
                                    <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                      {t("settings.plugins.detailSettings")}
                                    </div>
                                    {schema.map((field) => {
                              const val = resolvedCfg[field.key];
                              return (
                                <div
                                  key={field.key}
                                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="text-[12.5px] font-medium text-zinc-800 dark:text-zinc-200">
                                      {field.label}
                                    </div>
                                    {field.description && (
                                      <div className="text-[11.5px] text-zinc-400">
                                        {field.description}
                                      </div>
                                    )}
                                  </div>

                                  {field.type === "boolean" ? (
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={Boolean(val)}
                                      onClick={() =>
                                        onUpdatePluginSettings(plugin.id, {
                                          [field.key]: !Boolean(val),
                                        })
                                      }
                                      className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
                                        Boolean(val)
                                          ? "bg-zinc-900 dark:bg-[#f9fafb]"
                                          : "bg-zinc-300 dark:bg-[#353638]"
                                      }`}
                                    >
                                      <span
                                        className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full shadow-xs transition-transform ${
                                          Boolean(val)
                                            ? "translate-x-4 bg-white dark:bg-[#151517]"
                                            : "translate-x-0 bg-white dark:bg-zinc-400"
                                        }`}
                                      />
                                    </button>
                  ) : field.type === "select" ? (
                    <SelectMenu
                      value={String(val ?? "")}
                      options={(field.options || []).map((opt) => ({ value: String(opt.value), label: opt.label }))}
                      onChange={(next) =>
                        onUpdatePluginSettings(plugin.id, {
                          [field.key]: next,
                        })
                      }
                      className="w-full sm:w-56 h-8 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[12px] text-zinc-800 dark:text-zinc-100 focus:outline-none focus-visible:border-zinc-500 dark:focus-visible:border-[#63666c]"
                    />
                                  ) : field.type === "color" ? (
                                    <RgbColorPicker
                                      title={field.label}
                                      value={String(val || "#52525B")}
                                      onChange={(hex) =>
                                        onUpdatePluginSettings(plugin.id, {
                                          [field.key]: hex,
                                        })
                                      }
                                    />
                                  ) : field.type === "number" ? (
                                    <input
                                      type="number"
                                      min={field.min}
                                      max={field.max}
                                      step={field.step}
                                      value={Number(val ?? 0)}
                                      onChange={(e) =>
                                        onUpdatePluginSettings(plugin.id, {
                                          [field.key]: Number(e.target.value),
                                        })
                                      }
                                      className="w-28 h-8 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[12px] font-mono"
                                    />
                                  ) : (
                                    <input
                                      type="text"
                                      value={String(val ?? "")}
                                      onChange={(e) =>
                                        onUpdatePluginSettings(plugin.id, {
                                          [field.key]: e.target.value,
                                        })
                                      }
                                      className="w-full sm:w-60 h-8 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[12px]"
                                    />
                                  )}
                                </div>
                              );
                            })}
                                  </div>
                                )}

                                <PluginChangelogSection
                                  entries={pluginChangelog}
                                  currentVersion={localVersion}
                                />
                                    </div>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                      </div>
                    );
                  })}
                    </div>
                  )}

                  {/* Official External Plugin Directory */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-zinc-500 dark:text-zinc-400">
                        {t("settings.plugins.officialDirectory")}
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] divide-y divide-zinc-200/80 dark:divide-zinc-800/90 overflow-hidden">
                      {OFFICIAL_EXTERNAL_PLUGINS.map((item) => {
                        const installed = plugins.find((p) => p.id === item.id);
                        const busy = Boolean(updatingPluginIds[item.id]);
                        return (
                          <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-4">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                                  {item.name}
                                </span>
                                <span className="text-[10.5px] font-mono text-zinc-400 dark:text-zinc-500">
                                  {item.repository}
                                </span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-200/70 dark:bg-[#2c2c2e] text-zinc-500 dark:text-zinc-400">
                                  {item.license}
                                </span>
                              </div>
                              <p className="text-[12px] text-zinc-500 dark:text-zinc-400 truncate">
                                {item.description}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                title={t("settings.plugins.openRepoTitle")}
                                onClick={() =>
                                  void invoke("open_path_in_system", {
                                    path: `https://github.com/${item.repository}`,
                                    revealInFolder: false,
                                  })
                                }
                                className="w-7.5 h-7.5 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-500 hover:text-zinc-900 dark:hover:text-[#f9fafb] flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                              {installed ? (
                                <span className="h-7.5 px-2.5 rounded-lg border border-zinc-200/80 dark:border-[#303034] bg-zinc-100/70 dark:bg-[#242427] text-[11.5px] text-zinc-500 dark:text-zinc-400 inline-flex items-center">
                                  {t("settings.plugins.installedBadge")}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleInstallFromSource(item.id, item.repository)}
                                  className="h-7.5 px-3 rounded-lg border border-zinc-200 dark:border-[#323236] bg-white dark:bg-[#222225] text-[12px] font-medium text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-[#2c2c30] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                                  <span>{busy ? t("settings.plugins.installing") : t("settings.plugins.install")}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Install from any GitHub Repository */}
                  <div className="rounded-xl border border-zinc-200/80 dark:border-[#2a2a2d] bg-zinc-50/40 dark:bg-[#1a1a1c] p-3.5 space-y-2">
                    <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                      {t("settings.plugins.customRepoLabel")}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={customRepoDraft}
                        onChange={(e) => setCustomRepoDraft(e.target.value)}
                        placeholder={t("settings.plugins.customRepoPlaceholder")}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-[#323236] bg-white dark:bg-[#151517] text-[12px] font-mono text-zinc-800 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400 dark:focus:border-zinc-500 transition-colors"
                      />
                      <button
                        type="button"
                        disabled={installingCustomRepo || !customRepoDraft.trim()}
                        onClick={() => void handleInstallCustomRepo()}
                        className="h-8 px-3.5 rounded-lg border border-zinc-200 dark:border-[#323236] bg-white dark:bg-[#222225] text-[12px] font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#2c2c30] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                      >
                        {installingCustomRepo ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                        <span>{installingCustomRepo ? t("settings.plugins.installing") : t("settings.plugins.install")}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {pluginSettingsSections.length > 0 && (
                <div className="space-y-3 pt-2">
                  {pluginSettingsSections.map((sec) => (
                    <div
                      key={sec.id}
                      className="rounded-xl border border-zinc-200/90 dark:border-[#2c2c2e] bg-zinc-50/50 dark:bg-[#1b1b1c] overflow-hidden"
                    >
                      <div className="px-4 py-2 text-[12px] font-semibold text-zinc-700 dark:text-zinc-200 border-b border-zinc-200/70 dark:border-zinc-800">
                        {sec.label}
                      </div>
                      <PluginDomHost render={sec.render} className="p-4" />
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        );

      case "about":
        return (
          <div className="space-y-8">
            {/* Minimal Monochrome Header */}
            <div className="flex items-center justify-between gap-4 pb-2 border-b border-zinc-200/70 dark:border-zinc-800/80">
              <div className="flex items-center gap-4">
                <img
                  src={appIconUrl}
                  alt="Pagella"
                  draggable={false}
                  className="w-12 h-12 object-contain shrink-0 invert dark:invert-0"
                />
                <div>
                  <h1 className="text-[19px] font-medium tracking-tight text-zinc-900 dark:text-zinc-100">
                    Pagella
                  </h1>
                  <div className="mt-0.5 flex items-center gap-2 text-[12px] text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono">v{appVersion}</span>
                    {lastCheckedAt && (
                      <>
                        <span className="text-zinc-300 dark:text-zinc-700">·</span>
                        <span>
                          {updatablePlugins.length > 0
                            ? t("settings.about.updatablePlugins", { count: updatablePlugins.length })
                            : hasAppUpdate && updateState.app?.version
                              ? t("settings.about.foundAppUpdate", { version: updateState.app.version })
                              : t("settings.about.upToDate")}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  aria-expanded={showUpdateSource}
                  onClick={() => setShowUpdateSource((v) => !v)}
                  className={`h-8 px-2.5 rounded-lg text-[12px] transition-colors cursor-pointer ${
                    showUpdateSource
                      ? "bg-zinc-100 dark:bg-[#242427] text-zinc-900 dark:text-zinc-100 font-medium"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-[#242427]"
                  }`}
                >
                  {t("settings.about.updateSource")}
                </button>
                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={() => void handleCheckRemoteUpdates()}
                  className="h-8 px-3.5 rounded-lg border border-zinc-200 dark:border-[#323236] bg-white dark:bg-[#1f1f22] text-[12px] font-medium text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-[#2a2a2e] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {checkingUpdate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{checkingUpdate ? t("settings.about.checking") : t("settings.about.checkUpdates")}</span>
                </button>
              </div>
            </div>

            {/* Quiet Collapsible Mirror / Auto-Check Config */}
            <AnimatePresence initial={false}>
              {showUpdateSource && (
                <motion.div
                  key="update-source-panel"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden !my-0"
                >
                  <div className="pb-8">
                  <section className="rounded-xl border border-zinc-200/80 dark:border-[#2a2a2d] bg-zinc-50/50 dark:bg-[#1a1a1c] p-4 space-y-3.5">
                    <div className="space-y-1.5">
                      <label className="block text-[11.5px] text-zinc-500 dark:text-zinc-400">
                        {t("settings.about.mirrorLabel")}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={mirrorPrefixDraft}
                          onChange={(e) => setMirrorPrefixDraft(e.target.value)}
                          placeholder={t("settings.about.mirrorPlaceholder")}
                          autoComplete="off"
                          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-[#323236] bg-white dark:bg-[#151517] text-[12px] font-mono text-zinc-800 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400 dark:focus:border-zinc-500 transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateSettings({ downloadMirrorPrefix: mirrorPrefixDraft.trim() });
                            setUpdateStatusNotice(
                              mirrorPrefixDraft.trim() ? t("settings.about.mirrorSaved") : t("settings.about.mirrorCleared")
                            );
                            setLocalUpdateError(null);
                            onClearUpdateError();
                          }}
                          className="h-8 px-3.5 rounded-lg border border-zinc-200 dark:border-[#323236] bg-white dark:bg-[#222225] text-[12px] font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#2c2c30] cursor-pointer transition-colors shrink-0"
                        >
                          {t("common.save")}
                        </button>
                      </div>
                    </div>
                    <div className="pt-3 border-t border-zinc-200/70 dark:border-zinc-800/80 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                          {t("settings.about.autoCheckTitle")}
                        </div>
                        <div className="text-[11px] text-zinc-400 dark:text-zinc-500">
                          {t("settings.about.autoCheckDesc")}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.autoCheckUpdates !== false}
                        onClick={() => onUpdateSettings({ autoCheckUpdates: settings.autoCheckUpdates === false })}
                        className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
                          settings.autoCheckUpdates !== false
                            ? "bg-zinc-900 dark:bg-zinc-100"
                            : "bg-zinc-300 dark:bg-zinc-700"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white dark:bg-zinc-900 transition-transform ${
                            settings.autoCheckUpdates !== false ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </section>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Quiet Status Feedback */}
            {(displayUpdateError || updateStatusNotice || (hasAppUpdate && updateState.app?.version)) && (
              <div className="space-y-2">
                {displayUpdateError && (
                  <div className="px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-[#2e2e32] bg-zinc-50 dark:bg-[#1b1b1e] text-[12px] text-zinc-600 dark:text-zinc-300 flex items-center gap-2">
                    <AlertCircle className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <span className="break-all">{displayUpdateError}</span>
                  </div>
                )}
                {updateStatusNotice && (
                  <div className="px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-[#2e2e32] bg-zinc-50 dark:bg-[#1b1b1e] text-[12px] text-zinc-600 dark:text-zinc-300 flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                    <span>{updateStatusNotice}</span>
                  </div>
                )}
                {hasAppUpdate && updateState.app?.version && (() => {
                  const patchCompatible = Boolean(
                    updateState.app.appPatch?.url &&
                    compareSemver(localRuntimeVersion, updateState.app.appPatch.minRuntimeVersion || "1") >= 0
                  );
                  const expectedBytes = patchCompatible
                    ? (updateState.app.appPatch?.size || 0)
                    : (updateState.app.installer?.size || 0);
                  const sizeLabel = expectedBytes > 0 ? `${(expectedBytes / 1048576).toFixed(1)} MB` : "";
                  return (
                  <div className="px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-[#2e2e32] bg-zinc-50 dark:bg-[#1b1b1e] space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-zinc-700 dark:text-zinc-200">
                        {installingAppUpdate && appUpdateProgress
                          ? appUpdateProgress.message
                          : (
                            <>
                              {t("settings.about.newVersionFound")} <span className="font-mono">v{updateState.app.version}</span>
                              {sizeLabel && (
                                <span className="ml-2 font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                                  ({sizeLabel})
                                </span>
                              )}
                            </>
                          )}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {!installingAppUpdate && (
                          <button
                            type="button"
                            title={t("settings.about.openReleasePage")}
                            onClick={() =>
                              void invoke("open_path_in_system", {
                                path:
                                  updateState.app?.releaseUrl ||
                                  `${APP_GITHUB_URL}/releases/tag/v${updateState.app?.version}`,
                                revealInFolder: false,
                              })
                            }
                            className="h-7 px-2 rounded-md text-[11.5px] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={installingAppUpdate}
                          onClick={() => void handleInstallAppUpdate()}
                          className="h-7 px-3 rounded-md border border-zinc-300 dark:border-[#3c3c40] bg-zinc-900 dark:bg-zinc-100 text-[11.5px] font-medium text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-default transition-colors"
                        >
                          {installingAppUpdate && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{installingAppUpdate ? t("settings.plugins.updating") : t("settings.about.updateNow")}</span>
                        </button>
                      </div>
                    </div>
                    {installingAppUpdate && appUpdateProgress && (
                      <div className="space-y-1">
                        <div className="h-1 w-full rounded-full bg-zinc-200 dark:bg-[#2a2a2e] overflow-hidden">
                          <div
                            className={`h-full rounded-full bg-zinc-800 dark:bg-zinc-200 transition-[width] duration-200 ${
                              appUpdateProgress.percent === null ? "w-1/3 animate-pulse" : ""
                            }`}
                            style={
                              appUpdateProgress.percent !== null
                                ? { width: `${Math.max(2, Math.min(100, appUpdateProgress.percent))}%` }
                                : undefined
                            }
                          />
                        </div>
                        {appUpdateProgress.downloadedBytes > 0 && (
                          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                            <span>
                              {(appUpdateProgress.downloadedBytes / 1048576).toFixed(1)}
                              {appUpdateProgress.totalBytes > 0
                                ? ` / ${(appUpdateProgress.totalBytes / 1048576).toFixed(1)} MB`
                                : " MB"}
                            </span>
                            {appUpdateProgress.percent !== null && <span>{appUpdateProgress.percent}%</span>}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })()}
              </div>
            )}

            {/* Available Plugin Updates (only shown when updates exist) */}
            {updatablePlugins.length > 0 && (
              <section className="rounded-xl border border-zinc-200/80 dark:border-[#2a2a2d] bg-zinc-50/40 dark:bg-[#1a1a1c] overflow-hidden divide-y divide-zinc-200/70 dark:divide-zinc-800/80">
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
                    {t("settings.about.updatablePluginsHeading")}
                  </span>
                  {updatablePlugins.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void handleInstallAllRemotePlugins()}
                      className="text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>{t("settings.about.updateAll")}</span>
                    </button>
                  )}
                </div>
                {updatablePlugins.map(({ remote, localVersion }) => {
                  const busy = Boolean(updatingPluginIds[remote.id]);
                  return (
                    <div key={remote.id} className="px-4 py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[12.5px] font-medium text-zinc-900 dark:text-zinc-100">
                            {remote.name}
                          </span>
                          <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                            {localVersion ? `v${localVersion} → v${remote.version}` : `v${remote.version}`}
                          </span>
                        </div>
                        {(remote.releaseNotes || remote.description) && (
                          <p className="mt-0.5 text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate">
                            {remote.releaseNotes || remote.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleInstallRemotePlugin(remote, false)}
                        className="h-7 px-3 rounded-lg border border-zinc-200 dark:border-[#323236] bg-white dark:bg-[#222225] text-[12px] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#2c2c30] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                      >
                        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                        <span>{busy ? t("settings.plugins.updating") : t("settings.plugins.update")}</span>
                      </button>
                    </div>
                  );
                })}
              </section>
            )}

            {/* Minimalist Monochrome Version History */}
            <section className="space-y-3">
              <h2 className="text-[12px] font-medium text-zinc-400 dark:text-zinc-500 tracking-wide">
                {t("settings.about.changelogHeading")}
              </h2>

              <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/75 border-t border-b border-zinc-200/70 dark:border-zinc-800/75">
                {mergedChangelog.map((release, index) => {
                  const isCurrent = release.version === appVersion;
                  const isOpen = expandedReleases[release.version] ?? index === 0;
                  return (
                    <div key={release.version}>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedReleases((prev) => ({ ...prev, [release.version]: !isOpen }))
                        }
                        className="w-full py-3.5 flex items-center justify-between gap-3 text-left group cursor-pointer"
                      >
                        <div className="min-w-0 flex items-baseline gap-2.5">
                          <span className="font-mono text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                            v{release.version}
                          </span>
                          {isCurrent && (
                            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                              {t("settings.plugins.versionCurrent")}
                            </span>
                          )}
                          {release.summary && (
                            <span className="text-[12px] text-zinc-500 dark:text-zinc-400 truncate">
                              {release.summary}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-300 transition-colors">
                          <span className="text-[11.5px] font-mono">{release.date}</span>
                          <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} />
                        </div>
                      </button>

                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            key="release-notes"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                            className="overflow-hidden"
                          >
                            <ul className="pb-4 pl-0.5 space-y-2">
                              {release.items.map((item, i) => (
                                <li
                                  key={i}
                                  className="flex items-baseline gap-3 text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-300"
                                >
                                  <span className="w-8 shrink-0 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                                    {CHANGELOG_TAG_KEYS[item.tag] ? t(CHANGELOG_TAG_KEYS[item.tag]) : t("changelog.tag.other")}
                                  </span>
                                  <span>{item.text}</span>
                                </li>
                              ))}
                            </ul>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        );
    }
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-white dark:bg-[#151517]">
      {/* Left Categorized Navigation Sidebar */}
      <aside className="w-56 shrink-0 border-r border-zinc-200/80 dark:border-[#2c2c2e] bg-[#f6f6f7] dark:bg-[#1b1b1c] flex flex-col select-none">
        <div className="px-3 pt-3.5 pb-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("settings.searchPlaceholder")}
              className="w-full h-8 rounded-full border border-zinc-200/90 dark:border-[#353638] bg-white dark:bg-[#222224] pl-8 pr-7 text-[12.5px] text-zinc-800 dark:text-[#f9fafb] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500 dark:focus:border-[#63666c] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                title={t("settings.clearSearch")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-1 space-y-4">
          {navGroups.map((group) => (
            <div key={group.title}>
              <div className="px-2.5 pb-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                {group.title}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const isActive = !trimmedSearch && currentPage === item.id;
                  const isSearchMatch =
                    trimmedSearch && matchedPages?.some((m) => m.id === item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActivePage(item.id);
                        setSearchQuery("");
                      }}
                      className={`relative w-full text-left px-2.5 py-1.5 rounded-lg text-[13px] font-normal transition-colors flex items-center justify-between cursor-pointer ${
                        isActive
                          ? "text-zinc-900 dark:text-[#f9fafb]"
                          : isSearchMatch
                          ? "bg-zinc-200/70 dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb]"
                          : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/45 dark:hover:bg-[#262628] hover:text-zinc-900 dark:hover:text-[#f9fafb]"
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="settings-nav-active"
                          transition={{ type: "spring", stiffness: 500, damping: 38 }}
                          className="absolute inset-0 rounded-lg bg-zinc-200/85 dark:bg-[#2d2d2e]"
                        />
                      )}
                      <span className="relative z-10 truncate">{item.label}</span>
                      {item.id === "env_status" && (
                        <span
                          title={envHealthy ? t("settings.envHealthy") : t("settings.envMissing")}
                          className={`relative z-10 w-2 h-2 rounded-full shrink-0 ${
                            checkingHealth
                              ? "bg-amber-400 animate-pulse"
                              : envHealthy
                              ? "bg-emerald-500"
                              : "bg-rose-500"
                          }`}
                        />
                      )}
                      {item.id === "about" && hasAnyUpdate && (
                        <span
                          title={t("settings.updateAvailable")}
                          aria-label={t("settings.updateAvailable")}
                          className="relative z-10 w-1.5 h-1.5 rounded-full shrink-0 bg-zinc-900 dark:bg-zinc-100"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="px-3.5 py-2.5 border-t border-zinc-200/70 dark:border-zinc-800/70 flex items-center justify-between text-[11.5px] text-zinc-400 dark:text-zinc-500">
          <span className="font-medium text-zinc-600 dark:text-zinc-300">Pagella</span>
          <span className="font-mono">v{appVersion}</span>
        </div>
      </aside>

      {/* Right Settings Content Area */}
      <main className="flex-1 min-w-0 overflow-y-auto [scrollbar-gutter:stable] px-8 lg:px-10 py-8">
        <div className="max-w-3xl mx-auto">
          {trimmedSearch ? (
            matchedPages && matchedPages.length > 0 ? (
              <div className="space-y-10">
                {matchedPages.map((item) => (
                  <div
                    key={item.id}
                    className="pb-6 border-b border-zinc-200/70 dark:border-[#2c2c2e] last:border-b-0"
                  >
                    <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      {item.group}
                    </div>
                    {renderPageContent(item.id)}
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-16 text-center text-[13px] text-zinc-400 dark:text-zinc-500">
                {t("settings.noSearchMatches", { query: searchQuery })}
              </div>
            )
          ) : (
            renderPageContent(currentPage)
          )}
        </div>
      </main>
    </div>
  );
};
