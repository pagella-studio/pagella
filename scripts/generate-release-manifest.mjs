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

if (!fs.existsSync(installerPath)) {
  console.error(`[release] Installer not found: ${installerPath}`);
  process.exit(1);
}

const bytes = fs.readFileSync(installerPath);
const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");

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
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  version,
  date: latestEntry?.date || new Date().toISOString().slice(0, 10),
  summary: latestEntry?.summary || "",
  releaseUrl: `https://github.com/${REPO}/releases/tag/${tag}`,
  installer: {
    name: installerName,
    url: `https://github.com/${REPO}/releases/download/${tag}/${installerName}`,
    sha256,
    size: bytes.length,
  },
  changelog,
};

const outPath = path.join(releaseDir, "update.json");
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(`[release] Generated ${outPath} (v${version}, sha256=${sha256})`);
