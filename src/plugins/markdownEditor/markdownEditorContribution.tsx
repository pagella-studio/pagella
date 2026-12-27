import type { CorePluginApi } from "../pluginManager";
import { registerMarkdownEditorCommands } from "./markdownEditorCommands";
import { MarkdownEditorPane } from "./MarkdownEditorPane";

export function activateMarkdownEditor(api: CorePluginApi) {
  registerMarkdownEditorCommands(api);
  api.registerWorkspaceTab({
    id: "editor",
    label: "Markdown 编辑器",
    defaultSide: "left",
    scope: "document",
    icon: "editor",
    renderView: (context, views) => <MarkdownEditorPane context={context} views={views} />,
  });
}
