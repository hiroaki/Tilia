import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

it("pins the editor distribution, including the temporary local JavaScript patches", () => {
  const directory = new URL("../plugins/x-track-editor/vendor/", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", directory)));
  expect(manifest.name).toBe("leaflet-partially-editable-polyline");
  expect(manifest.version).toBe("0.3.0");
  expect(readFileSync(new URL("version", directory), "utf8")).toBe("v0.3.0\n");
  expect(Object.keys(manifest.localPatches)).toEqual(["leaflet-partially-editable-polyline.js"]);
  const patched = manifest.localPatches["leaflet-partially-editable-polyline.js"];
  expect(patched.upstreamSha256).toBe("637944b946b2ab0f6f706e43fe5cd8c77a6386feccc75d9f044a5a302215a9b1");
  expect(patched.changes).toHaveLength(2);
  expect(manifest.files["leaflet-partially-editable-polyline.js"]).not.toBe(patched.upstreamSha256);
  expect(Object.keys(manifest.files).sort()).toEqual(["LICENSE", "leaflet-partially-editable-polyline.css", "leaflet-partially-editable-polyline.js"]);
  expect(readdirSync(directory).sort()).toEqual([...Object.keys(manifest.files), "manifest.json", "version"].sort());
  for (const [file, sha256] of Object.entries(manifest.files)) {
    expect(createHash("sha256").update(readFileSync(new URL(file, directory))).digest("hex"), file).toBe(sha256);
  }
});
