import { Layers } from "lucide-react";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import { t } from "../../i18n";
import type { MergeExportOptions } from "../../types";
import type { CorePluginApi, CorePluginDialogProps } from "../pluginManager";
import { MergeExportModal } from "./MergeExportModal";
import { MordPane } from "./MordPane";
import { runMergeWordExport } from "./runMergeWordExport";
import { runSingleWordExport } from "./runSingleWordExport";
import { TemplatePresetSettings } from "./TemplatePresetSettings";

export const MORD_PLUGIN_ID = "core.mord";
export const MORD_TAB_ID = "mord";
export const MERGE_EXPORT_OPEN_COMMAND = `${MORD_PLUGIN_ID}:merge-export`;

interface MergeExportDialogProps extends CorePluginDialogProps {
  runMergeExport: (options: MergeExportOptions, onReviewJump: () => void) => Promise<boolean>;
}

function MergeExportDialog({ open, onClose, workspaceTrees, isConverting, runMergeExport }: MergeExportDialogProps) {
  const { tabs, active } = useWorkspaceDocuments();
  return (
    <MergeExportModal
      open={open}
      workspaceTrees={workspaceTrees}
      tabs={tabs}
      activeDocPath={active?.path}
      isConverting={isConverting}
      onClose={onClose}
      onConfirmMerge={(options) => runMergeExport(options, onClose)}
    />
  );
}

export function activateMord(api: CorePluginApi) {
  const openMerge = () => api.openDialog("merge-export");

  api.registerWordExport(runSingleWordExport);
  api.registerMergeExport((context) => runMergeWordExport(context, api.workspace, api.notify));
  api.registerDialog({
    id: "merge-export",
    render: (props) => <MergeExportDialog {...props} runMergeExport={api.runMergeExport} />,
  });
  api.registerCommand({
    id: "merge-export",
    get label() { return t("mord.contrib.mergeExport"); },
    get category() { return t("mord.contrib.exportCategory"); },
    run: openMerge,
  });
  api.registerPreviewAction({
    id: "merge-export",
    get label() { return t("mord.contrib.mergeExport"); },
    get title() { return t("mord.contrib.mergeExportTitle"); },
    Icon: Layers,
    run: openMerge,
  });
  api.registerSettingsPage({
    id: "templates",
    get label() { return t("mord.contrib.templatesLabel"); },
    get keywords() { return t("mord.contrib.templatesKeywords"); },
    before: "general",
    render: () => <TemplatePresetSettings />,
  });
  api.registerWorkspaceTab({
    id: MORD_TAB_ID,
    label: "mord",
    defaultSide: "right",
    scope: "singleton",
    icon: "word",
    mountImmediately: true,
    showBesideEditorOnSplit: true,
    renderView: (context, views) => (
      <MordPane context={context} views={views} onRunConvert={api.export.runWordExport} />
    ),
  });
}
