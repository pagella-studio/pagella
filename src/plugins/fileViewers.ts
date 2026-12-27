import type { WorkspaceTabContext, WorkspaceTabViews } from "./workspaceTabs";
import type { ReactNode } from "react";

export interface FileViewer {
  label: string;
  extensions: string[];
  render: (context: WorkspaceTabContext & { path: string }, views: WorkspaceTabViews) => ReactNode;
}

export interface RegisteredFileViewer extends FileViewer {
  pluginId: string;
}

export const markdownExtensions = ["md", "markdown"];

export function fileExtension(path: string) {
  return /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? "";
}

export function registerFileViewer(viewers: RegisteredFileViewer[], pluginId: string, viewer: FileViewer) {
  const extensions = [...new Set(viewer.extensions.map(ext => ext.trim().toLowerCase().replace(/^\./, "")))];
  if (!viewer.label.trim() || !extensions.length || typeof viewer.render !== "function") {
    throw new Error("文件查看器缺少名称、扩展名或渲染函数");
  }
  for (const ext of extensions) {
    if (!/^[a-z0-9][a-z0-9_+-]*$/.test(ext)) throw new Error(`无效的文件扩展名：${ext}`);
    if (markdownExtensions.includes(ext) || viewers.some(v => v.extensions.includes(ext))) {
      throw new Error(`文件扩展名已被占用：${ext}`);
    }
  }
  viewers.push({ ...viewer, extensions, pluginId });
}
