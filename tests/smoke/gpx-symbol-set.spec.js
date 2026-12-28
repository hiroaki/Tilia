import { expect, test } from "@playwright/test";

test("GPX symbol sets are opt-in, scoped to one app and reversible", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.evaluate(async () => {
    const { createDefaultTiliaApp, gpxSymbolSetKey } = await import("/src/index.js");
    const first = window.lifecycle.create({ plugins: ["tilia-gpx-input"] });
    const node = document.createElement("div");
    node.style.cssText = "width:300px;height:250px";
    document.body.append(node);
    const second = createDefaultTiliaApp(node, { plugins: [] });
    await Promise.all([first.ready, second.ready]);

    const json = JSON.stringify({
      version: 1, id: "outdoors", name: "Outdoors", author: "Example", license: "MIT",
      icons: [{ id: "campground", color: "#137458", paths: [
        { d: "M2 20L12 4L22 20Z", strokeWidth: 2 },
        { d: "M9 19L12 13L15 19Z", fill: true },
      ] }],
    });
    const provider = {
      id: "x-outdoors",
      setup(context) {
        context.services.provide(gpxSymbolSetKey, { getSet: () => json });
      },
    };
    await first.use(provider);
    window.symbolFixture = { first, second, provider };
  });
  expect(requests.filter(path => path.startsWith("/src/gpx/symbols/"))).toEqual([]);

  const result = await page.evaluate(async () => {
    const { first, second, provider } = window.symbolFixture;
    const { gpxSymbolSetKey } = await import("/src/index.js");
    const { watchGpxSymbols } = await import("/src/plugins/contracts/gpx-symbol-set.js");
    const left = [], right = [];
    let facade;
    const observer = list => ({
      id: "x-display-probe",
      async setup(context) {
        facade ??= context.services.optional(gpxSymbolSetKey);
        await watchGpxSymbols(context, resolve => list.push(resolve("Campground").color));
      },
    });
    await first.use(observer(left));
    await second.use(observer(right));
    let conflict = false;
    try { await first.use({ ...provider, id: "x-duplicate" }); } catch { conflict = true; }
    await first.unuse(provider.id);
    let stale;
    try { facade.getSet(); } catch (error) { stale = error.code; }
    await second.use(provider);
    await first.use(provider);
    await first.unuse("x-display-probe");
    await first.unuse(provider.id);
    await first.destroy();
    await second.unuse(provider.id);
    await second.destroy();
    return { left, right, stale, conflict };
  });
  expect(result).toEqual({
    left: ["#137458", "#197452", "#137458"], right: ["#197452", "#137458", "#197452"],
    stale: "EXTENSION_UNAVAILABLE", conflict: true,
  });
  expect(requests).toContain("/src/gpx/symbols/catalog.js");
});
