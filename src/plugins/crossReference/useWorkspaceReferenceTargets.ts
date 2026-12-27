import { useEffect, useMemo, useState } from "react";
import type { ReferenceProvider } from "../pluginManager";
import type { EditorTab, WorkspaceNode } from "../../types";
import type { ReferenceTarget } from "../../utils/crossReferences";
import type { Recognition } from "../../utils/recognition";
import { folderKey } from "../../utils/workspaceSelection";
import { collectWorkspaceMarkdownFiles } from "../../utils/workspaceSearch";

export interface WorkspaceReferenceTarget extends ReferenceTarget {
  sourcePath: string;
  groupLabel: string;
}

interface IndexKey {
  workspaceTrees: WorkspaceNode[];
  recognition?: Recognition;
  openPaths: string;
}

function matchesIndex(a: IndexKey | undefined, b: IndexKey) {
  return a?.workspaceTrees === b.workspaceTrees && a.recognition === b.recognition && a.openPaths === b.openPaths;
}

export function createWorkspaceReferenceIndex(
  provider: ReferenceProvider,
  readFile: (path: string) => Promise<string>,
) {
  let current: { key: IndexKey; result: Promise<Map<string, ReferenceTarget[]>> } | undefined;
  let abort: AbortController | undefined;

  return {
    load(key: IndexKey, files: ReturnType<typeof collectWorkspaceMarkdownFiles>) {
      if (current && matchesIndex(current.key, key)) return current.result;
      abort?.abort();
      abort = new AbortController();
      const { signal } = abort;
      const open = new Set(key.openPaths.split("\n"));
      const pending = files.filter((file) => !open.has(folderKey(file.path)));
      const byPath = new Map<string, ReferenceTarget[]>();
      let next = 0;

      async function worker() {
        while (!signal.aborted && next < pending.length) {
          const file = pending[next++];
          try {
            const text = await readFile(file.path);
            if (!signal.aborted) byPath.set(folderKey(file.path), provider.extractTargets(text, key.recognition, file.path));
          } catch {
            // A missing document has no available targets.
          }
        }
      }
      const result = Promise.all(Array.from({ length: Math.min(6, pending.length) }, worker)).then(() => byPath);
      current = { key, result };
      return result;
    },
    dispose() {
      abort?.abort();
      current = undefined;
    },
  };
}

export function useWorkspaceReferenceTargets(
  workspaceTrees: WorkspaceNode[],
  tabs: EditorTab[],
  currentDocPath: string,
  provider: ReferenceProvider,
  index: ReturnType<typeof createWorkspaceReferenceIndex>,
  recognition?: Recognition,
) {
  const files = useMemo(() => collectWorkspaceMarkdownFiles(workspaceTrees), [workspaceTrees]);
  const [disk, setDisk] = useState<{ key: IndexKey; byPath: Map<string, ReferenceTarget[]> }>();
  const cache = useMemo(() => new WeakMap<EditorTab, ReferenceTarget[]>(), [provider, recognition]);
  const openPaths = useMemo(
    () => tabs.filter((tab) => !tab.loading && !tab.isVirtual).map((tab) => folderKey(tab.path)).sort().join("\n"),
    [tabs],
  );
  const key = useMemo(() => ({ workspaceTrees, recognition, openPaths }), [openPaths, recognition, workspaceTrees]);

  useEffect(() => {
    let cancelled = false;
    void index.load(key, files).then((byPath) => {
      if (!cancelled) setDisk({ key, byPath });
    });
    return () => { cancelled = true; };
  }, [files, index, key]);

  return useMemo(() => {
    const current = folderKey(currentDocPath);
    const ready = disk?.key === key;
    const open = new Map(tabs.filter(tab => !tab.loading && !tab.isVirtual).map(tab => [folderKey(tab.path), tab]));
    const targets: WorkspaceReferenceTarget[] = [];
    const seen = new Set<string>();
    for (const file of files) {
      const key = folderKey(file.path);
      if (key === current || seen.has(key)) continue;
      seen.add(key);
      const tab = open.get(key);
      let found = ready ? disk.byPath.get(key) : undefined;
      if (tab) {
        found = cache.get(tab);
        if (!found) {
          found = provider.extractTargets(tab.content, recognition, tab.path);
          cache.set(tab, found);
        }
      }
      const groupLabel = file.relativeDir ? `${file.relativeDir}/${file.name}` : file.name;
      for (const target of found || []) targets.push({ ...target, sourcePath: file.path, groupLabel });
    }
    return { targets, indexing: files.length > 0 && !ready };
  }, [cache, currentDocPath, disk, files, key, provider, recognition, tabs]);
}
