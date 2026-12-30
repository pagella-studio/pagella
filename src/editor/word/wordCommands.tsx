import { Layers } from "lucide-react";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import { t } from "../../i18n";
import type { MergeExportOptions } from "../../types";
import type { PluginHostBridge, CorePluginDialogProps } from "../../plugins/pluginManager";
import { MergeExportModal } from "./MergeExportModal";
import { TemplatePresetSettings } from "./TemplatePresetSettings";

export const WORD_COMMAND_NAMESPACE = "core.mord";
export const MERGE_EXPORT_OPEN_COMMAND = `${WORD_COMMAND_NAMESPACE}:merge-export`;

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

export function wordTools(host: Pick<PluginHostBridge, "openPluginDialog" | "runMergeExport">) {
  const openMerge = () => host.openPluginDialog(MERGE_EXPORT_OPEN_COMMAND);
  return {
    dialog: {
      id: MERGE_EXPORT_OPEN_COMMAND,
      render: (props: CorePluginDialogProps) => <MergeExportDialog {...props} runMergeExport={host.runMergeExport} />,
    },
    mergeCommand: {
      id: "merge-export",
      get label() { return t("mord.contrib.mergeExport"); },
      get category() { return t("mord.contrib.exportCategory"); },
      run: openMerge,
    },
    mergeAction: {
      id: MERGE_EXPORT_OPEN_COMMAND,
      get label() { return t("mord.contrib.mergeExport"); },
      get title() { return t("mord.contrib.mergeExportTitle"); },
      Icon: Layers,
      run: openMerge,
    },
    templates: {
      id: WORD_COMMAND_NAMESPACE + ":templates",
      get label() { return t("mord.contrib.templatesLabel"); },
      get keywords() { return t("mord.contrib.templatesKeywords"); },
      after: "editor",
      render: () => <TemplatePresetSettings />,
    },
  };
}
