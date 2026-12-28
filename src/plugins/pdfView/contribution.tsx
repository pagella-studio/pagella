import { lazy, Suspense } from "react";
import { t, useI18n } from "../../i18n";
import type { CorePluginApi } from "../pluginManager";

export const PDF_VIEW_ID = "core.pdfView";
const PdfReader = lazy(() => import("./PdfReader"));

function PdfLoadingFallback() {
  const { t: tr } = useI18n();
  return <div className="p-4 text-sm">{tr("pdf.loadingViewer")}</div>;
}

export function activatePdfView(api: CorePluginApi) {
  api.registerFileViewer({
    get label() { return t("pdf.viewerLabel"); },
    extensions: ["pdf"],
    render: ({ path, visible }, views) => (
      <Suspense fallback={<PdfLoadingFallback />}>
        <PdfReader key={path} path={path} visible={visible} openContextMenu={views.openContextMenu} />
      </Suspense>
    ),
  });
}
