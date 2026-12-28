import { createContext, useContext, type Dispatch, type SetStateAction } from "react";
import type { MdToWordRules } from "./types";
import { t } from "./i18n";

export interface PresetCatalog {
  presets: MdToWordRules[];
  activeMdToWordPresetId: string;
}

interface PresetCatalogService {
  catalog: PresetCatalog;
  active: MdToWordRules;
  update: Dispatch<SetStateAction<PresetCatalog>>;
}

export const PresetCatalogContext = createContext<PresetCatalogService | null>(null);

export function usePresetCatalog() {
  const service = useContext(PresetCatalogContext);
  if (!service) throw new Error(t("pluginMgr.missingPresetServices"));
  return service;
}
