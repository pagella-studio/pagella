import assert from "node:assert/strict";
import { test } from "node:test";
import { fileExtension, registerFileViewer } from "../src/plugins/fileViewers.ts";

const viewer = (...extensions) => ({ label: "Demo", extensions, render: () => null });

test("viewer extensions are case insensitive and ignore dots in folder names", () => {
  const viewers = [];
  registerFileViewer(viewers, "core.demo", viewer(".Demo", "DEMO", "demo2"));
  assert.deepEqual(viewers[0].extensions, ["demo", "demo2"]);
  assert.equal(fileExtension("C:/folder.ext/file.DeMo"), "demo");
  assert.equal(fileExtension("C:\\folder.ext\\file"), "");
});

test("conflicting and malformed viewer registrations do not partially claim extensions", () => {
  const viewers = [];
  registerFileViewer(viewers, "core.demo", viewer("demo"));
  for (const ext of ["MD", ".markdown", ".DEMO", "*", "a/b", ""]) {
    assert.throws(() => registerFileViewer(viewers, "core.test", viewer("extra", ext)));
    assert.equal(viewers.length, 1);
  }
  registerFileViewer(viewers, "core.test", viewer("extra"));
  assert.equal(viewers[1].pluginId, "core.test");
});
