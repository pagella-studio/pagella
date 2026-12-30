import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import type { MergeExportContext } from "../../conversion/wordExport";
import { formatBackendError, t } from "../../i18n";
import { buildSvgPngFallbackMap } from "../../utils/workspaceImages";
import { folderKey, workspaceName } from "../../utils/workspaceSelection";
import { emitAppEvent, type PluginApi } from "../../plugins/pluginManager";

type MergeInput =
  | { kind: "file"; path: string; override_markdown: string }
  | { kind: "chapter"; path: ""; override_markdown: string; title: string; heading_level: number };

export async function runMergeWordExport(
  { options, engine, job, reviewReferences, onReviewJump }: MergeExportContext,
  workspace: Pick<PluginApi["workspace"], "getTrees" | "getOpenTabs" | "readFile">,
  notify: PluginApi["notify"],
) {
  const filePaths = options.items.flatMap((item) => item.kind === "file" ? [item.path] : []);
  const firstPath = filePaths[0];
  if (!firstPath) return false;

  const baseName = workspace.getTrees()[0]?.name ||
    workspaceName(firstPath).replace(/\.[^.]+$/, "") || t("mord.export.defaultMergedName");
  const divider = Math.max(firstPath.lastIndexOf("\\"), firstPath.lastIndexOf("/"));
  const defaultDir = engine.workspace_folders[0] || firstPath.slice(0, Math.max(0, divider));
  const outputPath = await saveDialog({
    title: t("mord.export.mergeDialogTitle"),
    defaultPath: `${defaultDir ? defaultDir + "\\" : ""}${baseName}${t("mord.export.mergeFileSuffix")}`,
    filters: [{ name: t("mord.export.wordFilter"), extensions: ["docx"] }],
  }).catch((error) => {
    notify(t("mord.export.cannotPickPath", { error: formatBackendError(error) }));
    return null;
  });
  if (!outputPath) return false;

  const started = performance.now();
  emitAppEvent("export:before", { mode: "merge", filePaths, outputPath });
  job.begin(t("mord.export.preparingMerge"));

  try {
    const openMarkdown = new Map(workspace.getOpenTabs()
      .filter((tab) => tab.path && !tab.loading)
      .map((tab) => [folderKey(tab.path), tab.content]));
    const mergeInputs: MergeInput[] = [];
    const documents: Array<{ docPath: string; markdown: string }> = [];

    for (const item of options.items) {
      if (item.kind === "chapter") {
        const title = item.title.trim() || t("mord.merge.defaultChapter");
        const level = Math.min(6, Math.max(1, Math.round(item.level)));
        mergeInputs.push({
          kind: "chapter",
          path: "",
          title,
          heading_level: level,
          override_markdown: `${"#".repeat(level)} ${title}`,
        });
      } else {
        const markdown = openMarkdown.get(folderKey(item.path)) ?? await workspace.readFile(item.path);
        mergeInputs.push({ kind: "file", path: item.path, override_markdown: markdown });
        documents.push({ docPath: item.path, markdown });
      }
    }

    if (!await reviewReferences(documents, onReviewJump)) {
      job.message("");
      return false;
    }
    const svgPngMap = await buildSvgPngFallbackMap(documents, engine.workspace_folders);
    const result = await invoke<{ output_path: string }>("run_conversion", {
      request: {
        ...engine,
        job_id: job.id,
        direction: "md_to_docx",
        input_path: firstPath,
        output_path: outputPath,
        override_markdown: null,
        svg_png_map: svgPngMap,
        merge_inputs: mergeInputs,
        page_break_between_files: options.pageBreakBetweenFiles,
      },
    });
    const durationMs = Math.round(performance.now() - started);
    const actualPath = result.output_path || outputPath;
    job.succeed(actualPath, durationMs);
    notify(t("mord.export.mergedSuccess", { count: filePaths.length }));
    emitAppEvent("export:after", { mode: "merge", outputPath: actualPath, durationMs });
    return true;
  } catch (error) {
    job.fail(error);
    notify(t("mord.export.mergeFailed", { error: formatBackendError(error) }));
    return false;
  }
}
