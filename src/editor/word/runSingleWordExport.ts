import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import type { WordExport } from "../../conversion/wordExport";
import { t } from "../../i18n";
import { buildSvgPngFallbackMap } from "../../utils/workspaceImages";
import { emitAppEvent } from "../../plugins/pluginManager";

export const runSingleWordExport: WordExport = async ({
  document, engine, job, reviewReferences, saveOutputPath, recordHistory,
}) => {
  const docs = [{ docPath: document.path || "", markdown: document.content }];
  if (!await reviewReferences(docs)) return;

  let outputPath: string | null;
  try {
    outputPath = await saveDialog({
      title: t("mord.export.singleDialogTitle"),
      defaultPath: document.outputPath || `${document.stem}.docx`,
      filters: [{ name: t("mord.export.wordFilter"), extensions: ["docx"] }],
    });
  } catch (error) {
    job.fail(error);
    return;
  }
  if (!outputPath) return;

  saveOutputPath(outputPath);
  const started = performance.now();
  const history = {
    id: `${Date.now()}`,
    timestamp: new Date().toISOString(),
    inputPath: document.path || document.name,
    outputPath,
    fileName: document.name,
    direction: "md_to_docx" as const,
    presetName: engine.rules.name,
  };
  emitAppEvent("export:before", { mode: "single", inputPath: document.path, outputPath });
  job.begin(t("mord.export.preparingImages"));
  try {
    const svgPngMap = await buildSvgPngFallbackMap(docs, engine.workspace_folders);
    const result = await invoke<{ output_path: string; engine?: string }>("run_conversion", {
      request: {
        ...engine,
        job_id: job.id,
        direction: "md_to_docx",
        input_path: document.path || outputPath,
        output_path: outputPath,
        override_markdown: document.content,
        svg_png_map: svgPngMap,
      },
    });
    const durationMs = Math.round(performance.now() - started);
    const actualPath = result.output_path || outputPath;
    job.succeed(actualPath, durationMs);
    emitAppEvent("export:after", { mode: "single", outputPath: actualPath, durationMs });
    recordHistory({ ...history, engineUsed: result.engine || "pandoc + python-docx", durationMs, status: "done" });
  } catch (error) {
    job.fail(error);
    recordHistory({
      ...history,
      engineUsed: "error",
      durationMs: Math.round(performance.now() - started),
      status: "error",
      error: String(error),
    });
  }
};
