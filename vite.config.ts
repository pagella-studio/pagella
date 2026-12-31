import { readFileSync, readdirSync, unlinkSync, lstatSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "pdfjs-offline-resources",
      apply: "build",
      generateBundle() {
        for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
          const root = resolve("node_modules/pdfjs-dist", dir);
          for (const name of readdirSync(root)) {
            this.emitFile({ type: "asset", fileName: `pdfjs/${dir}/${name}`, source: readFileSync(resolve(root, name)) });
          }
        }
      },
    },
    {
      name: "prune-stale-tauri-assets",
      apply: "build",
      writeBundle(options, bundle) {
        // Tauri embeds every file under frontendDist. Some Windows volumes
        // retain old chunks even with Vite's emptyOutDir enabled.
        const target = resolve("src-tauri/target/frontend");
        if (!options.dir || resolve(options.dir) !== target) return;
        const assets = resolve(target, "assets");
        if (!lstatSync(assets).isDirectory()) throw new Error("Invalid asset directory");
        for (const entry of readdirSync(assets, {withFileTypes: true})) {
          if (entry.isFile() && !Object.hasOwn(bundle, "assets/" + entry.name)) {
            unlinkSync(resolve(assets, entry.name));
          }
        }
      },
    },
  ],
  build: { outDir: "src-tauri/target/frontend", emptyOutDir: true },
  // Prebundle the local CodeMirror paper-viewport and zoom patch together.
  optimizeDeps: { include: ["@codemirror/view", "@codemirror/state", "codemirror-markdown-tables"] },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // Keep Python-only edits from triggering needless frontend reloads, while
      // still watching the shared JSON preset imported by the UI.
      ignored: ["**/src-tauri/**", "**/.venv/**", "**/engine/*.py", "**/engine/__pycache__/**"],
    },
  },
});
