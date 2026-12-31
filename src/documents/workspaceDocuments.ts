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
    if (existing) {
      if (activate) {
        setActiveId(existing.id);
        loader.onActivate(false);
      }
      return pendingReads.current.get(existing.id);
    }
    const existingPending = pendingReads.current.get(key);
    if (existingPending) {
      if (activate) {
        setActiveId(key);
        loader.onActivate(false);
      }
      return existingPending;
    }

    const dockId = crypto.randomUUID();
    const read = (async () => {
      let placeholderInserted = false;
      let placeholderId = "";
      let placeholderTimer: ReturnType<typeof setTimeout> | null = null;
      const clearPlaceholderTimer = () => {
        if (placeholderTimer !== null) {
          clearTimeout(placeholderTimer);
          placeholderTimer = null;
        }
      };
      try {
        // Overlap path metadata scan and file content read to eliminate a
        // sequential IPC roundtrip when opening documents from the explorer.
        const scanPromise = loader.scan(filePath);
        const readPromise = loader.read(filePath).then(
          (content) => ({ ok: true as const, content }),
          (error) => ({ ok: false as const, error }),
        );
        // Only show a loading placeholder if disk I/O takes noticeable time;
        // fast local opens commit directly to the loaded editor in one render.
        placeholderTimer = setTimeout(() => {
          placeholderTimer = null;
          void scanPromise.then((scanned) => {
            if (!scanned || !loader.canOpen() || !pendingReads.current.has(key)) return;
            const id = documentPathKey(scanned.path);
            if (tabsRef.current.some((tab) => tab.id === id)) return;
            placeholderInserted = true;
            placeholderId = id;
            const placeholder: EditorTab = {
              id,
              dockId,
              path: scanned.path,
              name: scanned.name,
              stem: scanned.stem,
              ext: scanned.ext,
              direction: "md_to_docx",
              outputPath: defaultDocumentOutputPath(scanned.path, scanned.stem),
              content: "",
              savedContent: "",
              dirty: false,
              loading: true,
              isVirtual: false,
            };
            setTabs((previous) => previous.some((tab) => tab.id === id) ? previous : [...previous, placeholder]);
            if (activate) {
              setActiveId(id);
              loader.onActivate(true);
            }
          });
        }, 40);

        const [file, initialRead] = await Promise.all([scanPromise, readPromise]);
        clearPlaceholderTimer();
        if (!file || !loader.canOpen()) {
          if (placeholderInserted) {
            setTabs((previous) => previous.filter((tab) => tab.dockId !== dockId || !tab.loading));
          }
          return;
        }
        const id = documentPathKey(file.path);
        const current = tabsRef.current.find((tab) => tab.id === id && tab.dockId !== dockId);
        if (current) {
          if (placeholderInserted) {
            setTabs((previous) => previous.filter((tab) => tab.dockId !== dockId || !tab.loading));
          }
          if (activate) {
            setActiveId(current.id);
            loader.onActivate(false);
          }
          return;
        }
        const content = initialRead.ok
          ? initialRead.content
          : file.path !== filePath
            ? await loader.read(file.path)
            : (() => { throw initialRead.error; })();

        if (placeholderInserted && placeholderId === id) {
          setTabs((previous) => previous.map((tab) => tab.dockId === dockId && tab.loading
            ? {
                ...tab,
                content: tab.dirty ? tab.content : content,
                savedContent: content,
                dirty: tab.dirty && tab.content !== content,
                loading: false,
              }
            : tab));
        } else {
          const loadedTab: EditorTab = {
            id,
            dockId,
            path: file.path,
            name: file.name,
            stem: file.stem,
            ext: file.ext,
            direction: "md_to_docx",
            outputPath: defaultDocumentOutputPath(file.path, file.stem),
            content,
            savedContent: content,
            dirty: false,
            loading: false,
            isVirtual: false,
          };
          setTabs((previous) => {
            const cleaned = placeholderInserted
              ? previous.filter((tab) => tab.dockId !== dockId || !tab.loading)
              : previous;
            return cleaned.some((tab) => tab.id === id) ? cleaned : [...cleaned, loadedTab];
          });
          if (activate) {
            setActiveId(id);
            loader.onActivate(true);
          }
        }
        const opened = tabsRef.current.find((tab) => tab.dockId === dockId);
        loader.onOpened({ path: opened?.path ?? file.path, name: opened?.name ?? file.name });
      } catch (error) {
        clearPlaceholderTimer();
        if (placeholderInserted) {
          setTabs((previous) => previous.filter((tab) => tab.dockId !== dockId || !tab.loading));
        }
        throw error;
      } finally {
        clearPlaceholderTimer();
        pendingReads.current.delete(key);
      }
    })();
    pendingReads.current.set(key, read);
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
