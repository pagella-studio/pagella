import type { PersistedState, WorkspaceProfile, WorkspaceSelection } from "../types";

const EMPTY_FOLDERS: string[] = [];
export const EMPTY_WORKSPACE_SELECTION: WorkspaceSelection = { activeId: null, profiles: [] };

export function folderKey(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function folderContainsFile(folder: string, file: string): boolean {
  return Boolean(file) && folderKey(file).startsWith(`${folderKey(folder)}/`);
}

export function workspaceName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function uniqueFolders(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((path): path is string => {
    if (typeof path !== "string" || !path.trim()) return false;
    const key = folderKey(path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function activeWorkspace(selection: WorkspaceSelection): WorkspaceProfile | undefined {
  return selection.profiles.find((profile) => profile.id === selection.activeId);
}

export function activeFolders(selection: WorkspaceSelection): string[] {
  return activeWorkspace(selection)?.folders ?? EMPTY_FOLDERS;
}

export function restoreWorkspaceSelection(state: Partial<PersistedState>): WorkspaceSelection {
  const saved = state.workspaceSelection;
  if (saved && Array.isArray(saved.profiles)) {
    const profiles: WorkspaceProfile[] = [];
    for (const profile of saved.profiles) {
      if (!profile || typeof profile.id !== "string" || !profile.id) continue;
      const folders = uniqueFolders(profile.folders);
      if (folders.length && !profiles.some(({ id }) => id === profile.id)) {
        profiles.push({ id: profile.id, folders });
      }
    }
    return {
      profiles,
      activeId: profiles.some(({ id }) => id === saved.activeId) ? saved.activeId : null,
    };
  }
  const folders = uniqueFolders(state.workspaceFolders);
  return folders.length
    ? { activeId: "legacy-workspace", profiles: [{ id: "legacy-workspace", folders }] }
    : EMPTY_WORKSPACE_SELECTION;
}

export function openWorkspace(selection: WorkspaceSelection, folder: string): WorkspaceSelection {
  const existing = selection.profiles.find(
    ({ folders }) => folderKey(folders[0]) === folderKey(folder)
  );
  if (existing) return selectWorkspace(selection, existing.id);
  const profile = { id: crypto.randomUUID(), folders: [folder] };
  return { activeId: profile.id, profiles: [profile, ...selection.profiles] };
}

export function selectWorkspace(selection: WorkspaceSelection, id: string): WorkspaceSelection {
  const profile = selection.profiles.find((entry) => entry.id === id);
  if (!profile || id === selection.activeId) return selection;
  return {
    activeId: id,
    profiles: [profile, ...selection.profiles.filter((entry) => entry !== profile)],
  };
}

export function updateWorkspaceFolders(
  selection: WorkspaceSelection,
  paths: string[]
): WorkspaceSelection {
  const folders = uniqueFolders(paths);
  const current = activeWorkspace(selection);
  if (!current) {
    if (folders.length === 0) return selection;
    const profile = { id: crypto.randomUUID(), folders };
    return { activeId: profile.id, profiles: [profile, ...selection.profiles] };
  }
  if (folders.length === 0) {
    return { activeId: null, profiles: selection.profiles.filter(({ id }) => id !== current.id) };
  }
  if (folders.length === current.folders.length && folders.every((path, i) => path === current.folders[i])) {
    return selection;
  }
  return {
    ...selection,
    profiles: selection.profiles.map((profile) => profile === current ? { ...current, folders } : profile),
  };
}
