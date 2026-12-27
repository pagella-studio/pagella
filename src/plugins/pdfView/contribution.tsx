import { lazy, Suspense } from "react";
import type { CorePluginApi } from "../pluginManager";

export const PDF_VIEW_ID = "core.pdfView";
const PdfReader = lazy(() => import("./PdfReader"));

export function activatePdfView(api: CorePluginApi) {
  api.registerFileViewer({
    label: "PDF 文档",
    extensions: ["pdf"],
    render: ({ path, visible }, views) => (
      <Suspense fallback={<div className="p-4 text-sm">正在加载 PDFView…</div>}>
        <PdfReader key={path} path={path} visible={visible} openContextMenu={views.openContextMenu} />
      </Suspense>
    ),
  });
}
