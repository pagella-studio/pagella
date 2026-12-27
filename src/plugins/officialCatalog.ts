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
    description: "可平移缩放的自由画布，摆放图片与文本片段。",
    license: "GPL-3.0",
  },
  {
    id: "columbia",
    name: "Columbia",
    repository: "pagella-studio/columbia",
    description: "工作区写作助手。安静地观察、思考，然后落笔。",
    license: "GPL-3.0",
  },
  {
    id: "pdfdown",
    name: "PDFdown",
    repository: "pagella-studio/pdfdown",
    description: "将文字型 PDF 离线转换为结构化 Markdown。",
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
