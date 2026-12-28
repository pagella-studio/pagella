#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "pagella-studio/pagella";
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
const version = String(pkg.version).trim();
const tag = `v${version}`;
const releaseDir = path.join(projectRoot, "release");
const installerName = `Pagella_${version}_x64-setup.exe`;
const installerPath = path.join(releaseDir, installerName);
const appPatchName = `Pagella_${version}_win64-app.zip`;
const appPatchPath = path.join(releaseDir, appPatchName);
const runtimeVersionPath = path.join(
  projectRoot,
  "src-tauri",
  "resources",
  "runtime",
  ".runtime-version"
);
const runtimeVersion = fs.existsSync(runtimeVersionPath)
  ? fs.readFileSync(runtimeVersionPath, "utf8").trim() || "1"
  : "1";

const hasInstaller = fs.existsSync(installerPath);
const hasAppPatch = fs.existsSync(appPatchPath);
if (!hasInstaller && !hasAppPatch) {
  console.error(`[release] Neither installer (${installerName}) nor appPatch (${appPatchName}) found in ${releaseDir}`);
  process.exit(1);
}

function fileAssetMeta(filePath, fileName) {
  const bytes = fs.readFileSync(filePath);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return {
    name: fileName,
    url: `https://github.com/${REPO}/releases/download/${tag}/${fileName}`,
    sha256,
    size: bytes.length,
  };
}

const installer = hasInstaller ? fileAssetMeta(installerPath, installerName) : undefined;
const appPatch = hasAppPatch
  ? {
      ...fileAssetMeta(appPatchPath, appPatchName),
      minRuntimeVersion: runtimeVersion,
    }
  : undefined;

// Extract structured changelog entries from src/changelog.ts if available.
function parseLatestChangelog() {
  const src = fs.readFileSync(path.join(projectRoot, "src", "changelog.ts"), "utf8");
  const match = src.match(/export const APP_CHANGELOG:\s*ReleaseNoteEntry\[\]\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) return [];
  try {
    // Evaluate pure array literal safely in an isolated Function scope.
    const list = new Function(`return (${match[1]});`)();
    return Array.isArray(list) ? list.slice(0, 10) : [];
  } catch {
    return [];
  }
}

const changelog = parseLatestChangelog();
const latestEntry = changelog.find((e) => e.version === version) || changelog[0] || null;

const manifest = {
  schemaVersion: 2,
  generatedAt: new Date().toISOString(),
  version,
  runtimeVersion,
  date: latestEntry?.date || new Date().toISOString().slice(0, 10),
  summary: latestEntry?.summary || "",
  releaseUrl: `https://github.com/${REPO}/releases/tag/${tag}`,
  ...(installer ? { installer } : {}),
  ...(appPatch ? { appPatch } : {}),
  changelog,
};

const outPath = path.join(releaseDir, "update.json");
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
const summary = [
  installer ? `installer=${installer.sha256.slice(0, 12)}` : null,
  appPatch ? `appPatch=${appPatch.sha256.slice(0, 12)}` : null,
].filter(Boolean).join(", ");
console.log(`[release] Generated ${outPath} (v${version}, runtime=${runtimeVersion}, ${summary})`);
