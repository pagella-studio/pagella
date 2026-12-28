import { t } from "../../i18n";
import type { CorePluginApi } from "../pluginManager";
import { registerMarkdownEditorCommands } from "./markdownEditorCommands";
import { MarkdownEditorPane } from "./MarkdownEditorPane";

export function activateMarkdownEditor(api: CorePluginApi) {
  registerMarkdownEditorCommands(api);
  api.registerWorkspaceTab({
    id: "editor",
    get label() { return t("editor.tabLabel"); },
    defaultSide: "left",
    scope: "document",
    icon: "editor",
    renderView: (context, views) => <MarkdownEditorPane context={context} views={views} />,
  });
}
