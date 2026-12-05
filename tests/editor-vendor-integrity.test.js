import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

it("pins the unmodified editor release and verifies its file inventory", () => {
  const directory = new URL("../plugins/x-track-editor/vendor/", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", directory)));
  expect(manifest.name).toBe("leaflet-partially-editable-polyline");
  expect(manifest.version).toBe("0.4.0");
  expect(readFileSync(new URL("version", directory), "utf8")).toBe("v0.4.0\n");
  expect(manifest.source).toBe("https://api.github.com/repos/hiroaki/leaflet-partially-editable-polyline/tarball/v0.4.0");
  expect(manifest.tagObject).toBe("e92cb5bfb9ea15dc054895c858bc7ade7520a856");
  expect(manifest.commit).toBe("7e603c63a56ea72f9a0cf542037dd561bb5aaef9");
  expect(manifest).not.toHaveProperty("localPatches");
  expect(Object.keys(manifest.files).sort()).toEqual(["LICENSE", "leaflet-partially-editable-polyline.css", "leaflet-partially-editable-polyline.js"]);
  expect(readdirSync(directory).sort()).toEqual([...Object.keys(manifest.files), "manifest.json", "version"].sort());
  for (const [file, sha256] of Object.entries(manifest.files)) {
    expect(createHash("sha256").update(readFileSync(new URL(file, directory))).digest("hex"), file).toBe(sha256);
  }
});
