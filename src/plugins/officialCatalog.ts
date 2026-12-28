import { t } from "../i18n";

export const APP_GITHUB_REPO = "pagella-studio/pagella";
export const APP_GITHUB_URL = `https://github.com/${APP_GITHUB_REPO}`;

export interface OfficialPluginCatalogItem {
  id: string;
  name: string;
  repository: string;
  description: string;
  license: string;
}

export const OFFICIAL_EXTERNAL_PLUGINS: readonly OfficialPluginCatalogItem[] = [
  {
    id: "canvas",
    name: "Canvas",
    repository: "pagella-studio/canvas",
    get description() { return t("catalog.canvas.desc"); },
    license: "GPL-3.0",
  },
  {
    id: "columbia",
    name: "Columbia",
    repository: "pagella-studio/columbia",
    get description() { return t("catalog.columbia.desc"); },
    license: "GPL-3.0",
  },
  {
    id: "pdfdown",
    name: "PDFdown",
    repository: "pagella-studio/pdfdown",
    get description() { return t("catalog.pdfdown.desc"); },
    license: "AGPL-3.0",
  },
];

export function resolvePluginUpdateSource(
  pluginId: string,
  manifest?: { repository?: string; updateUrl?: string }
): string | null {
  const explicitUrl = manifest?.updateUrl?.trim();
  if (explicitUrl) return explicitUrl;
  const explicitRepo = manifest?.repository?.trim();
  if (explicitRepo) return explicitRepo;
  const official = OFFICIAL_EXTERNAL_PLUGINS.find((item) => item.id === pluginId);
  return official ? official.repository : null;
}
