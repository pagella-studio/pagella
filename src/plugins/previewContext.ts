import { createContext, useContext } from "react";
import type { ConversionStatus } from "../conversion/conversionJobs";
import type { AppSettings, MdToWordRules, PluginExporter, PluginFileViewerToolbarItem, PluginPreviewHook, PluginPreviewToolbarItem } from "../types";
import type { PreviewAction, ReferenceProvider } from "./pluginManager";
import { t } from "../i18n";

interface PreviewServices {
  isDarkUi: boolean;
  settings: AppSettings;
  rules: MdToWordRules;
  availableFonts: string[];
  availableMathFonts: string[];
  onUpdateRules: (updated: MdToWordRules) => void;
  ribbonGroupWidths: Record<string, number>;
  ribbonLocked: boolean;
  onRibbonLockedChange: (locked: boolean) => void;
  onResizeRibbonGroup: (key: string, widthPx: number | undefined) => void;
  workspaceFolders: string[];
  notify: (message: string) => void;
  referenceProvider: ReferenceProvider | null;
  hooks: PluginPreviewHook[];
  toolbarItems: PluginPreviewToolbarItem[];
  fileViewerToolbarItems: PluginFileViewerToolbarItem[];
  actions: PreviewAction[];
  exporters: PluginExporter[];
  conversion: ConversionStatus;
  runWordExport: () => Promise<void>;
}

export const PreviewServicesContext = createContext<PreviewServices | null>(null);

export function usePreviewServices() {
  const services = useContext(PreviewServicesContext);
  if (!services) throw new Error(t("pluginMgr.missingPreviewServices"));
  return services;
}
