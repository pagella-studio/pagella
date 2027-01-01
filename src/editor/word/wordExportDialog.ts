import { save } from "@tauri-apps/plugin-dialog";
import { t } from "../../i18n";

const lastDirectoryKey = "pagella.wordExportDirectory";

export function pickWordOutputPath(title: string, fallbackPath: string) {
  let directory: string | null = null;
  try {
    directory = window.localStorage.getItem(lastDirectoryKey);
  } catch {
    // A save dialog is still available when local storage is unavailable.
  }
  const name = fallbackPath.split(/[\\/]/).pop();
  return save({
    title,
    defaultPath: directory && name ? directory + name : fallbackPath,
    filters: [{ name: t("mord.export.wordFilter"), extensions: ["docx"] }],
  });
}

export function rememberWordOutputDirectory(path: string) {
  const divider = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  if (divider < 0) return;
  try {
    window.localStorage.setItem(lastDirectoryKey, path.slice(0, divider + 1));
  } catch {
    // Storage must not affect the result of a successful export.
  }
}
