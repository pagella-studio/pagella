import type { CorePluginApi } from "../pluginManager";
import { WorkspaceExplorer } from "./WorkspaceExplorer";

export const WORKSPACE_EXPLORER_PLUGIN_ID = "core.workspace-explorer";

export function activateWorkspaceExplorer(api: CorePluginApi) {
  api.registerRailContent({
    id: "files",
    render: (context) => <WorkspaceExplorer {...context} notify={api.notify} />,
  });
}
