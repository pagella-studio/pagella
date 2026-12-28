import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { EditorTab, ScannedFile } from "../types";
import { folderKey } from "../utils/workspaceSelection";
import { t } from "../i18n";

export function documentPathKey(path: string) {
  return folderKey(path.trim());
}

export function defaultDocumentOutputPath(filePath: string, stem: string) {
  const separator = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
  const folder = separator >= 0 ? filePath.slice(0, separator) : ".";
  return folder + "\\" + stem + ".docx";
}

export function renameWorkspaceTab(tab: EditorTab, oldPath: string, newPath: string): EditorTab {
  if (!tab.path || tab.isVirtual) return tab;
  const pathKey = documentPathKey(tab.path);
  const oldKey = documentPathKey(oldPath);
  if (pathKey === oldKey) {
    const name = newPath.split(/[\\/]/).pop() || tab.name;
    const stem = name.replace(/\.[^.]+$/, "");
    return {
      ...tab,
      id: documentPathKey(newPath),
      path: newPath,
      name,
      stem,
      ext: /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() || "md",
      outputPath: defaultDocumentOutputPath(newPath, stem),
    };
  }
  if (!pathKey.startsWith(`${oldKey}/`)) return tab;
  const parent = newPath.replace(/[\\/]+$/, "");
  const separator = parent.lastIndexOf("\\") > parent.lastIndexOf("/") ? "\\" : "/";
  const suffix = tab.path.slice(oldPath.replace(/[\\/]+$/, "").length).replace(/[\\/]/g, separator);
  const path = parent + suffix;
  return {
    ...tab,
    id: documentPathKey(path),
    path,
    outputPath: defaultDocumentOutputPath(path, tab.stem),
  };
}

export interface WorkspaceDocuments {
  tabs: EditorTab[];
  active: EditorTab | null;
  open: (path: string) => Promise<void>;
  changeMarkdown: (content: string, tabId?: string) => void;
  save: (tabId: string) => Promise<boolean>;
}

export const WorkspaceDocumentsContext = createContext<WorkspaceDocuments | null>(null);

export function useWorkspaceDocuments() {
  const documents = useContext(WorkspaceDocumentsContext);
  if (!documents) throw new Error(t("docs.missingDocService"));
  return documents;
}

interface DocumentStorage {
  pickPath: (tab: EditorTab) => Promise<string | null>;
  write: (path: string, content: string) => Promise<void>;
  onSaved: (doc: { path: string; name: string; wasVirtual: boolean }) => void;
}

interface DocumentLoader {
  canOpen: () => boolean;
  scan: (path: string) => Promise<ScannedFile | undefined>;
  read: (path: string) => Promise<string>;
  onActivate: (opened: boolean) => void;
  onOpened: (file: { path: string; name: string }) => void;
}

interface SavedDocument {
  id: string;
  content: string;
}

type DocumentChanged = (change: { path: string; name: string; content: string }) => void;

export function useDocumentStore(onChanged: DocumentChanged) {
  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activeId, setActiveId] = useState("");
  const active = useMemo(() => tabs.find((tab) => tab.id === activeId) ?? tabs[0] ?? null, [tabs, activeId]);
  const tabsRef = useRef(tabs);
  const activeRef = useRef(active);
  tabsRef.current = tabs;
  activeRef.current = active;
  const pendingSaves = useRef(new Map<string, Promise<SavedDocument | null>>());
  const pendingReads = useRef(new Map<string, Promise<void>>());

  const open = useCallback(async (filePath: string, activate: boolean, loader: DocumentLoader) => {
    if (!loader.canOpen()) return;
    const key = documentPathKey(filePath);
    const existing = tabsRef.current.find(({ id }) => id === key);
    const file = existing ?? await loader.scan(filePath);
    if (!file || !loader.canOpen()) return;
    const id = documentPathKey(file.path);
    const current = tabsRef.current.find((tab) => tab.id === id);
    const pending = pendingReads.current.get(id);
    const dockId = current?.dockId ?? crypto.randomUUID();
    if (!current && !pending) {
      const placeholder: EditorTab = {
        id,
        dockId,
        path: file.path,
        name: file.name,
        stem: file.stem,
        ext: file.ext,
        direction: "md_to_docx",
        outputPath: defaultDocumentOutputPath(file.path, file.stem),
        content: "",
        savedContent: "",
        dirty: false,
        loading: true,
        isVirtual: false,
      };
      setTabs((previous) => previous.some((tab) => tab.id === id) ? previous : [...previous, placeholder]);
    }
    if (activate) {
      setActiveId(id);
      loader.onActivate(!current && !pending);
    }
    if (pending) return pending;
    if (current) return;

    const read = (async () => {
      try {
        const content = await loader.read(file.path);
        setTabs((previous) => previous.map((tab) => tab.dockId === dockId && tab.loading
          ? {
              ...tab,
              content: tab.dirty ? tab.content : content,
              savedContent: content,
              dirty: tab.dirty && tab.content !== content,
              loading: false,
            }
          : tab));
        const opened = tabsRef.current.find((tab) => tab.dockId === dockId);
        loader.onOpened({ path: opened?.path ?? file.path, name: opened?.name ?? file.name });
      } catch (error) {
        setTabs((previous) => previous.filter((tab) => tab.dockId !== dockId || !tab.loading));
        throw error;
      } finally {
        pendingReads.current.delete(id);
      }
    })();
    pendingReads.current.set(id, read);
    return read;
  }, []);

  const changeMarkdown = useCallback((content: string, tabId?: string) => {
    const current = tabId ? tabsRef.current.find(({ id }) => id === tabId) : activeRef.current;
    if (!current) return;
    if (current.content === content) return;
    const nextTabs = tabsRef.current.map((tab) => tab.id === current.id
      ? { ...tab, content, dirty: Boolean(tab.isVirtual) || content !== tab.savedContent }
      : tab);
    tabsRef.current = nextTabs;
    if (activeRef.current?.id === current.id) {
      activeRef.current = nextTabs.find((tab) => tab.id === current.id) ?? activeRef.current;
    }
    setTabs((previous) => previous.map((tab) => tab.id === current.id
      ? { ...tab, content, dirty: Boolean(tab.isVirtual) || content !== tab.savedContent }
      : tab));
    onChanged({ path: current.path, name: current.name, content });
  }, [onChanged]);

  const save = useCallback((tabId: string, storage: DocumentStorage) => {
    const pending = pendingSaves.current.get(tabId);
    if (pending) return pending;
    const operation = async () => {
      const tab = tabsRef.current.find(({ id }) => id === tabId);
      if (!tab) return null;
      const wasVirtual = Boolean(tab.isVirtual);
      const needsPath = wasVirtual || !tab.path;
      const path = needsPath ? await storage.pickPath(tab) : tab.path;
      if (!path) return null;
      const latest = tabsRef.current.find(({ id }) => id === tabId);
      if (!latest) return null;
      const savedContent = latest.content;
      const nextId = needsPath ? documentPathKey(path) : tab.id;
      const name = needsPath ? path.split(/[\\/]/).pop() || t("common.untitledMd") : tab.name;
      const stem = needsPath ? name.replace(/\.[^.]+$/, "") : tab.stem;
      const ext = needsPath ? (/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() || "md") : tab.ext;

      await storage.write(path, savedContent);
      setTabs((previous) => previous.map((current) => {
        if (current.id !== tabId) return current;
        const nextDiffBase = current.diffBaseContent
          ?? (current.savedContent !== savedContent ? current.savedContent : undefined);
        return {
          ...current,
          id: nextId,
          dockId: nextId !== current.id ? (current.dockId ?? current.id) : current.dockId,
          path, name, stem, ext,
          outputPath: current.outputPath || defaultDocumentOutputPath(path, stem),
          savedContent,
          diffBaseContent: nextDiffBase !== undefined && nextDiffBase !== savedContent ? nextDiffBase : undefined,
          dirty: current.content !== savedContent,
          isVirtual: false,
        };
      }));
      if (nextId !== tabId) setActiveId((current) => current === tabId ? nextId : current);
      storage.onSaved({ path, name, wasVirtual });
      return { id: nextId, content: savedContent };
    };
    const result = operation().finally(() => pendingSaves.current.delete(tabId));
    pendingSaves.current.set(tabId, result);
    return result;
  }, []);

  const remove = useCallback((ids: Set<string>, savedContent?: string) => {
    setTabs((previous) => {
      const activeId = activeRef.current?.id || "";
      const remaining = previous.filter((tab) => !ids.has(tab.id) ||
        (savedContent !== undefined && (tab.dirty || tab.content !== savedContent)));
      if (remaining.length === previous.length) return previous;
      if (!remaining.some((tab) => tab.id === activeId)) {
        const index = previous.findIndex((tab) => tab.id === activeId);
        const next = remaining[Math.min(index, remaining.length - 1)] ?? remaining[0];
        setActiveId(next?.id || "");
      }
      return remaining;
    });
  }, []);

  return { tabs, setTabs, setActiveId, active, tabsRef, activeRef, open, changeMarkdown, save, remove };
}
