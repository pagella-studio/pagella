import { t } from "../i18n";
import type { WorkspaceTabContribution } from "../plugins/workspaceTabs";
import { MarkdownEditorPane } from "./markdown/MarkdownEditorPane";

export const documentTabs: WorkspaceTabContribution[] = [
  {
    id: "editor",
    pluginId: "pagella",
    get label() { return t("editor.tabLabel"); },
    defaultSide: "left",
    scope: "document",
    icon: "editor",
    renderView: (context, views) => <MarkdownEditorPane context={context} views={views} />,
  },
];
