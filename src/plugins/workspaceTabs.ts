import type { MouseEvent, MutableRefObject, ReactNode } from "react";
import type { EditorView } from "@codemirror/view";
import type { CompletionSource } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import type { AppSettings, EditorTab, PluginContextMenuItem, PluginEditorCommand, WorkspaceNode } from "../types";

export type WorkspaceSide = "left" | "middle" | "right";
export type WorkspaceTabIcon = "editor" | "word" | "plugin";
type RenderDom = (container: HTMLElement) => void | (() => void);

export interface EditorPanelContext {
  document: EditorTab;
  active: boolean;
  activeSourceLine: number | null;
  width: number;
  onResize: (width: number) => void;
  onNavigate: (sourceLine: number) => void;
}

export interface EditorPanelContribution {
  id: string;
  renderToggle: (context: EditorPanelContext) => ReactNode;
  renderPanel: (context: EditorPanelContext) => ReactNode;
}

export interface EditorToolRequest {
  id: string;
  open: boolean;
  variant?: string;
}

export interface EditorToolContext {
  document: EditorTab;
  viewRef: MutableRefObject<EditorView | null>;
  viewKey: string;
  editorViews: readonly EditorView[];
  ownerDocument: Document;
  workspaceTrees: WorkspaceNode[];
  settings: AppSettings;
  shortcut?: string;
  shortcutsFor: (commandId: string) => string[];
  variant?: string;
  setVariant: (variant: string) => void;
  expanded: boolean;
  toggle: () => void;
  close: () => void;
  openLocation: (path: string, locate: (view: EditorView) => { anchor: number; head?: number }) => void;
}

export interface EditorToolContribution {
  id: string;
  placement?: "document" | "insert";
  keepMounted?: boolean;
  renderButton: (context: EditorToolContext) => ReactNode;
  renderOverlay: (context: EditorToolContext) => ReactNode;
}

export interface WorkspaceTabOptions {
  id: string;
  label: string;
  defaultSide?: WorkspaceSide;
  openOnDemand?: boolean;
  railIcon?: string;
}

export interface DomWorkspaceTab extends WorkspaceTabOptions {
  render: RenderDom;
}

export interface WorkspaceTabContext {
  document?: EditorTab;
  ownerDocument?: Document;
  detached: boolean;
  visible: boolean;
}

export interface WorkspaceMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  swatch?: string;
  disabled?: boolean;
  children?: WorkspaceMenuItem[];
  onClick?: () => void | Promise<void>;
}

export type EditorSection = "top" | "bottom";

export interface WorkspaceEditorSurface {
  active: boolean;
  split: boolean;
  toggleSplit: () => void;
  section: EditorSection;
  activate: (section?: EditorSection) => void;
  viewChanged: Record<EditorSection, (view: EditorView | null) => void>;
  panelContext: EditorPanelContext;
  toolContext: (tool: EditorToolContribution) => EditorToolContext;
  openToolId?: string;
}

export interface WorkspaceEditorServices {
  settings: AppSettings;
  workspaceTrees: WorkspaceNode[];
  commands: PluginEditorCommand[];
  menuItems: PluginContextMenuItem[];
  extensions: Extension[];
  completionSources: CompletionSource[];
  panels: EditorPanelContribution[];
  tools: EditorToolContribution[];
  surface: (tab: EditorTab, ownerDocument?: Document) => WorkspaceEditorSurface;
  reportSourceLine: (line: number) => void;
}

export interface WorkspaceTabViews {
  editor: WorkspaceEditorServices;
  dom: (render: RenderDom) => ReactNode;
  activeEditor: EditorView | null;
  editorViewRef: MutableRefObject<EditorView | null>;
  activeSourceLine: number | null;
  navigateToEditorLine: (line: number) => void;
  isResizing: MutableRefObject<boolean>;
  openContextMenu: (event: MouseEvent<HTMLElement>, items: WorkspaceMenuItem[]) => void;
}

export interface BuiltinWorkspaceTab extends WorkspaceTabOptions {
  scope: "document" | "singleton";
  icon: WorkspaceTabIcon;
  mountImmediately?: boolean;
  showBesideEditorOnSplit?: boolean;
  renderView: (context: WorkspaceTabContext, views: WorkspaceTabViews) => ReactNode;
}

export interface WorkspaceTabContribution extends Omit<BuiltinWorkspaceTab, "scope"> {
  scope: BuiltinWorkspaceTab["scope"] | "file";
  onClose?: () => void;
  pluginId: string;
  defaultSide: WorkspaceSide;
}
