import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  COLOR_SCHEMES,
  COLOR_SCHEME_IDS,
  DEFAULT_COLOR_SCHEME,
  normalizeColorScheme,
  resolveDarkMode,
} from "../src/theme/colorSchemes.ts";

test("Folio and Indigo are opt-in schemes and leave the default unchanged", () => {
  assert.deepEqual(COLOR_SCHEME_IDS, ["neutral", "sage", "folio", "indigo"]);
  assert.equal(DEFAULT_COLOR_SCHEME, "neutral");
  for (const id of COLOR_SCHEME_IDS) assert.equal(normalizeColorScheme(id), id);
  for (const id of [undefined, null, "", "unknown"]) {
    assert.equal(normalizeColorScheme(id), "neutral");
  }
  const folio = COLOR_SCHEMES.find((scheme) => scheme.id === "folio");
  assert.equal(folio.labelKey, "settings.appearance.schemeFolioTitle");
  assert.equal(folio.swatches.light.surface, "#FAF6EC");
  assert.equal(folio.swatches.dark.surface, "#252119");
  const indigo = COLOR_SCHEMES.find((scheme) => scheme.id === "indigo");
  assert.equal(indigo.labelKey, "settings.appearance.schemeIndigoTitle");
  assert.equal(indigo.swatches.light.surface, "#F5F8F9");
  assert.equal(indigo.swatches.dark.surface, "#222B35");
});

test("startup restores saved scheme before React in either theme mode", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(bootstrap);
  for (const scheme of [...COLOR_SCHEME_IDS, "unknown"]) {
    for (const theme of ["light", "dark", "system"]) {
      for (const prefersDark of [false, true]) {
        const root = {
          dataset: {},
          style: {},
          classList: { toggle(name, enabled) { root.dark = name === "dark" && enabled; } },
        };
        runInNewContext(bootstrap, {
          window: {
            localStorage: { getItem: () => JSON.stringify({ theme, colorScheme: scheme }) },
            matchMedia: () => ({ matches: prefersDark }),
          },
          document: { documentElement: root },
        });
        assert.equal(root.dataset.colorScheme, normalizeColorScheme(scheme));
        assert.equal(root.dataset.themeMode, theme);
        assert.equal(root.dark, resolveDarkMode(theme, prefersDark));
        assert.equal(root.style.colorScheme, root.dark ? "dark" : "light");
      }
    }
  }
});
