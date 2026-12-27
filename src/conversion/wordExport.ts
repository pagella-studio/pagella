import type { ConversionJob } from "./conversionJobs";
import type { EditorTab, HistoryEntry, MdToWordRules, MergeExportOptions } from "../types";

export interface WordEngineOptions {
  rules: Omit<MdToWordRules, "recognition"> & {
    recognition: MdToWordRules["recognition"] | { enabled: false };
    strip_export_spaces: boolean;
  };
  python_path: string | null;
  pandoc_path: string | null;
  enabled_plugins: { id: string; hook_path: string; settings: Record<string, unknown> }[];
  workspace_folders: string[];
}

interface WordConversionContext {
  engine: WordEngineOptions;
  job: ConversionJob;
  reviewReferences: (docs: { docPath: string; markdown: string }[], onJump?: () => void) => Promise<boolean>;
}

export interface WordExportContext extends WordConversionContext {
  document: EditorTab;
  saveOutputPath: (path: string) => void;
  recordHistory: (entry: HistoryEntry) => void;
}

export type WordExport = (context: WordExportContext) => Promise<void>;

export interface MergeExportContext extends WordConversionContext {
  options: MergeExportOptions;
  onReviewJump: () => void;
}

export type MergeExport = (context: MergeExportContext) => Promise<boolean>;
