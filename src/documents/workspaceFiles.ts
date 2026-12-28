import { createContext, useContext } from "react";
import type { PluginContextMenuItem, WorkspaceNode, WorkspaceSelection } from "../types";
import { t } from "../i18n";

export interface WorkspaceFiles {
  trees: WorkspaceNode[];
  selection: WorkspaceSelection;
  loading: boolean;
  menuItems: PluginContextMenuItem[];
  openWorkspace: () => Promise<void>;
  selectWorkspace: (id: string) => void;
  addFolder: () => Promise<void>;
  removeFolder: (path: string) => void;
  refresh: () => Promise<void>;
  pickFiles: () => Promise<void>;
  openFile: (path: string) => Promise<void>;
  createFile: (dirPath: string, name: string) => Promise<void>;
  createFolder: (dirPath: string, name: string) => Promise<void>;
  renamePath: (path: string, name: string) => Promise<string>;
  deletePath: (path: string) => Promise<void>;
  revealPath: (path: string) => Promise<void>;
}

export const WorkspaceFilesContext = createContext<WorkspaceFiles | null>(null);

export function useWorkspaceFiles() {
  const files = useContext(WorkspaceFilesContext);
  if (!files) throw new Error(t("docs.missingFileService"));
  return files;
}
