import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { documentPathKey } from "./workspaceDocuments";
import { fileExtension, markdownExtensions, type RegisteredFileViewer } from "../plugins/fileViewers";
import type { WorkspaceTabContribution } from "../plugins/workspaceTabs";
import type { WorkspaceNode } from "../types";
import { folderContainsFile } from "../utils/workspaceSelection";
import { useI18n } from "../i18n";

interface ViewerTab {
  id: string;
  path: string;
  pluginId: string;
}

export function markdownTree(nodes: WorkspaceNode[]): WorkspaceNode[] {
  return nodes.filter(node => node.is_dir || markdownExtensions.includes(fileExtension(node.path)))
    .map(node => node.is_dir ? { ...node, children: markdownTree(node.children) } : node);
}

export function useFileViewerTabs(tabs: WorkspaceTabContribution[], viewers: RegisteredFileViewer[]) {
  const { t, locale } = useI18n();
  const [files, setFiles] = useState<ViewerTab[]>([]);
  const byExtension = useMemo(() => new Map(viewers.flatMap(viewer =>
    viewer.extensions.map(ext => [ext, viewer] as const))), [viewers]);
  const filters = useMemo(() => {
    const markdown = { name: t("app.filter.markdown"), extensions: markdownExtensions };
    if (!viewers.length) return [markdown];
    return [
      { name: t("app.filter.supported"), extensions: [...markdownExtensions, ...byExtension.keys()] },
      markdown,
      ...viewers.map(({ label, extensions }) => ({ name: label, extensions })),
    ];
  }, [viewers, byExtension, t, locale]);

  // Use stable IDs across renames and resolve duplicate opens before React commits a batch.
  const filesRef = useRef(files);
  const replaceFiles = useCallback((next: ViewerTab[]) => {
    filesRef.current = next;
    setFiles(next);
  }, []);

  const openViewer = useCallback((path: string) => {
    const viewer = byExtension.get(fileExtension(path));
    if (!viewer) return null;
    const key = documentPathKey(path);
    const existing = filesRef.current.find(file => documentPathKey(file.path) === key);
    if (existing) return existing.id;
    const id = `viewer:${crypto.randomUUID()}`;
    replaceFiles([...filesRef.current, { id, path, pluginId: viewer.pluginId }]);
    return id;
  }, [byExtension, replaceFiles]);

  const updateViewerPaths = useCallback((oldPath: string, newPath?: string) => {
    const next: ViewerTab[] = [];
    for (const file of filesRef.current) {
      const matches = documentPathKey(file.path) === documentPathKey(oldPath);
      if (!matches && !folderContainsFile(oldPath, file.path)) {
        next.push(file);
        continue;
      }
      if (!newPath) continue;
      const path = matches ? newPath : newPath + file.path.slice(oldPath.length);
      const viewer = byExtension.get(fileExtension(path));
      if (viewer) next.push({ ...file, path, pluginId: viewer.pluginId });
    }
    replaceFiles(next);
  }, [byExtension, replaceFiles]);

  useEffect(() => {
    const next = filesRef.current.filter(file => byExtension.get(fileExtension(file.path))?.pluginId === file.pluginId);
    if (next.length !== filesRef.current.length) replaceFiles(next);
  }, [byExtension, replaceFiles]);

  const workspaceTabs = useMemo(() => {
    const result = [...tabs];
    for (const { id, path, pluginId } of files) {
      const viewer = byExtension.get(fileExtension(path));
      if (viewer?.pluginId !== pluginId) continue;
      result.push({
        id, pluginId, scope: "file", defaultSide: "left", icon: "plugin",
        label: path.split(/[\\/]/).pop() || path,
        onClose: () => replaceFiles(filesRef.current.filter(file => file.id !== id)),
        renderView: (context, views) => viewer.render({ ...context, path }, views),
      });
    }
    return result;
  }, [tabs, files, byExtension, replaceFiles]);
  return { filters, openViewer, updateViewerPaths, workspaceTabs };
}
