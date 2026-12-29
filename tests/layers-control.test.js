import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
// See layers-panel-lifecycle.test.js for adapter cleanup and gpx-layers-hierarchy.test.js
// and layers-settings-reconciliation.test.js for GPX controls and styles.
describe("target generic layers host boundary", () => {
  it("contains no Photo/GPX policy or legacy mutable entries", () => {
    const source = readFileSync(new URL("../src/plugins/ui/layers-control.js", import.meta.url), "utf8");
    expect(source).not.toMatch(/photo|gpx|core\.state|entry\.source|entry\.kind/i);
    expect(source).toContain("context.contributions.layers.get(entry.domain)");
  });
});
