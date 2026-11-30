import { expect, test } from "@playwright/test";

const fixture = "/tests/fixtures/application-lifecycle.html";
const valid = '<gpx><wpt lat="35" lon="139"/></gpx>';
const oversized = `${valid}<!--${"x".repeat(256)}-->`;
const domain = ["tilia-gpx-domain", { advisoryLimits: { maxRoutes: 0 }, hardLimits: { maxFileBytes: 128, maxTotalPoints: 1 } }];

for (const source of ["file", "drop", "url", "query"]) {
  test(`standard GPX Input enforces byte limits for ${source} import`, async ({ page }) => {
    const remote = new URL("/input-limit.gpx", "http://127.0.0.1:4173").href;
    await page.route(remote, route => route.fulfill({ contentType: "application/gpx+xml", body: oversized }));
    await page.goto(fixture + (source === "query" ? `?gpx=${encodeURIComponent(remote)}` : ""));
    await page.evaluate(async ({ domain, source }) => {
      const sourcePlugin = { file: "tilia-file-import", drop: "tilia-dropzone", url: "tilia-url-import", query: "tilia-query-import" }[source];
      const NativeReader = FileReader;
      window.gpxReaders = 0;
      window.FileReader = class extends NativeReader { constructor() { super(); window.gpxReaders += 1; } };
      const app = window.lifecycle.create({
        plugins: [domain, "tilia-gpx-input", "tilia-gpx-renderer", "tilia-toolbar", "tilia-status", sourcePlugin],
      });
      await app.ready;
    }, { domain, source });

    if (source === "file") {
      await page.locator('input[type="file"]').setInputFiles({
        name: "input-limit.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(oversized),
      });
    } else if (source === "drop") {
      await page.evaluate(xml => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([xml], "input-limit.gpx", { type: "application/gpx+xml" }));
        window.lifecycle.container.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
      }, oversized);
    } else if (source === "url") {
      await page.getByRole("button", { name: "Load URL", exact: true }).click();
      await page.getByRole("textbox", { name: "Remote file URL" }).fill(remote);
      await page.getByRole("button", { name: "Load", exact: true }).click();
    }

    await expect(page.locator(".tilia-status-text")).toContainText(`Loaded 0 file(s) from ${source}.`);
    await expect(page.locator(".tilia-status-text")).toContainText("maxFileBytes");
    expect(await page.evaluate(() => [window.lifecycle.app.entries.list().length, window.gpxReaders])).toEqual([0, 0]);
    await expect(page.locator(".leaflet-marker-icon")).toHaveCount(0);
    expect(await page.evaluate(async xml => {
      const app = window.lifecycle.app;
      const result = await app.load(new File([xml], "valid.gpx"));
      return [result.name, app.entries.list().length, window.gpxReaders];
    }, valid)).toEqual(["valid.gpx", 1, 1]);
    await expect(page.locator(".leaflet-marker-icon")).toHaveCount(1);
  });
}

test("app.load applies the provider limits while canonical writes, Save Copy, and export remain available", async ({ page }) => {
  await page.goto(fixture);
  const results = await page.evaluate(async ({ domain, valid, oversized }) => {
    const app = window.lifecycle.create({ plugins: [domain, "tilia-gpx-input", "tilia-gpx-renderer", "x-track-editor"] });
    await app.ready;
    const attempt = async xml => {
      try {
        await app.load(new File([xml], "input.gpx"));
        throw new Error("Unexpected import success");
      } catch (error) { return error.details?.handlerError?.message ?? error.message; }
    };
    const errors = [
      await attempt(oversized),
      await attempt("<gpx><rte/></gpx>"),
      await attempt('<gpx><wpt lat="1" lon="2"/><wpt lat="3" lon="4"/></gpx>'),
    ];
    const countAfterRejection = app.entries.list().length;
    const gpx = app.domains.gpx;
    const points = [{ lat: 1, lon: 2, description: "日本𠮷".repeat(100) }];
    const canonical = await gpx.create({ name: "canonical.gpx", routes: [{ points }] });
    await gpx.replaceData(canonical.id, {
      name: "replacement.gpx", routes: [{ points }, { points }], waypoints: [{ lat: 35, lon: 139 }],
    },
      { expectedRevision: gpx.get(canonical.id).revision });
    const { serializeGpxSource } = await import("/src/gpx/serialize.js");
    const view = gpx.get(canonical.id);
    const exported = serializeGpxSource(view.snapshot.data);
    const imported = await app.load(new File([valid], "valid.gpx"));
    const names = app.entries.list().map(({ id }) => gpx.get(id).snapshot.data.name);
    return { errors, countAfterRejection, snapshotKeys: Object.keys(view.snapshot), exportedBytes: new Blob([exported]).size, imported: imported.name, names };
  }, { domain, valid, oversized });
  expect(results.errors[0]).toMatch(/maxFileBytes/);
  expect(results.errors[1]).toMatch(/Too many GPX routes.*1 > 0/);
  expect(results.errors[2]).toMatch(/maxTotalPoints \(2 > 1\)/);
  expect(results.countAfterRejection).toBe(0);
  expect(results.snapshotKeys.sort()).toEqual(["data", "derived", "preferences"]);
  expect(results.exportedBytes).toBeGreaterThan(128);
  expect(results.imported).toBe("valid.gpx");
  expect(results.names).toEqual(["replacement.gpx", "valid.gpx"]);

  await page.getByRole("button", { name: "Track editor", exact: true }).click();
  await page.getByRole("combobox", { name: "GPX", exact: true }).selectOption({ label: "replacement.gpx" });
  await page.getByRole("button", { name: "Start Edit", exact: true }).click();
  await page.getByRole("button", { name: "Save Copy", exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const { app } = window.lifecycle;
    return app.entries.list().map(({ id }) => {
      const { data } = app.domains.gpx.get(id).snapshot;
      return [data.name, data.routes.length];
    });
  })).toEqual([["replacement.gpx", 2], ["valid.gpx", 0], ["replacement (edited).gpx", 2]]);
});

test("GPX input settings are scoped to the provider and available during dependent setup", async ({ page }) => {
  await page.goto(fixture);
  const results = await page.evaluate(async () => {
    const { createDefaultTiliaApp, gpxDomainKey } = await import("/src/index.js");
    const config = { advisoryLimits: { maxRoutes: null }, hardLimits: { maxXmlDepth: 5 } };
    const first = window.lifecycle.create({ plugins: [["tilia-gpx-domain", config]] });
    const secondNode = document.body.appendChild(document.createElement("div"));
    const second = createDefaultTiliaApp(secondNode, { plugins: [] });
    try {
      await Promise.all([first.ready, second.ready]);
      const rejected = await second.use("tilia-gpx-domain", { hardLimits: { maxXmlDepth: null } })
        .catch(error => [error.code, error.cause?.name, error.cause?.message]);
      const custom = { id: "custom-gpx", setup({ domains }) {
        domains.provide(gpxDomainKey, { prepareCreate() {}, prepareMutation() {}, getSnapshot() {} });
      } };
      const gpx = first.domains.gpx;
      config.advisoryLimits.maxRoutes = 0;
      config.hardLimits.maxXmlDepth = 1;
      const advisory = gpx.getAdvisoryLimits(), hard = gpx.getHardLimits();
      let dependent, consumer;
      await first.use({ id: "limit-consumer", requires: ["tilia-gpx-domain"], setup({ domains }) {
        consumer = domains.require(gpxDomainKey);
        dependent = [consumer.getAdvisoryLimits() === advisory, consumer.getHardLimits() === hard];
      } });
      await second.use(custom);
      const defaults = [second.domains.gpx.getAdvisoryLimits().maxRoutes, second.domains.gpx.getHardLimits().maxXmlDepth];
      await second.unuse(custom);
      const unavailable = (() => { try { second.domains.gpx.getHardLimits(); } catch (error) { return error.code; } })();
      await second.use("tilia-gpx-domain", { advisoryLimits: { maxRoutes: 7 }, hardLimits: { maxXmlDepth: 12 } });
      const other = [second.domains.gpx.getAdvisoryLimits().maxRoutes, second.domains.gpx.getHardLimits().maxXmlDepth];
      const closed = [() => consumer.getAdvisoryLimits(), () => consumer.getHardLimits()];
      await first.unuse("limit-consumer");
      return {
        rejected, dependent, defaults, unavailable, other,
        first: [gpx.getAdvisoryLimits().maxRoutes, gpx.getHardLimits().maxXmlDepth],
        frozen: [advisory, hard].map(Object.isFrozen),
        closed: closed.map(read => { try { read(); return false; } catch { return true; } }),
      };
    } finally {
      await Promise.all([first.destroy(), second.destroy()]);
      secondNode.remove();
    }
  });
  expect(results).toEqual({
    rejected: ["PLUGIN_SETUP_FAILED", "TypeError", "hardLimits.maxXmlDepth must be a positive safe integer"],
    dependent: [true, true], defaults: [20, 256], unavailable: "DOMAIN_PROVIDER_UNAVAILABLE",
    other: [7, 12], first: [null, 5], frozen: [true, true], closed: [true, true],
  });
});

test("XML preflight agrees with browser DOM counts for generated valid documents", async ({ page }) => {
  await page.goto(fixture);
  const accepted = await page.evaluate(async () => {
    const { parseGpxText } = await import("/src/gpx/parse.js");
    const sections = `<!-- <x/> <!DOCTYPE gpx> --><?app <x/>?><![CDATA[<x/> <!DOCTYPE gpx>]]>`;
    const docs = [
      "<gpx/>", '<?xml version="1.0"?>\r\n<gpx a=\'&quot;> &amp;\'/>',
      '<g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:wpt lat="1" lon="2"/></g:gpx>',
      ...Array.from({ length: 32 }, (_, i) => {
        const open = '<x:地図 a=">&lt; ="\n b = \'&quot;\'>';
        const close = "</x:地図 \r\n>";
        return `<gpx xmlns:x="urn:x"><extensions>${sections}${open.repeat(i)}${'<x:leaf a="1"/>'.repeat(i + 1)}${close.repeat(i)}</extensions></gpx>`;
      }),
    ];
    for (const xml of docs) {
      const document = new DOMParser().parseFromString(xml, "application/xml");
      if (document.getElementsByTagName("parsererror").length) throw new Error("Invalid generated document");
      const elements = Array.from(document.getElementsByTagName("*"));
      const depth = element => element.parentElement ? 1 + depth(element.parentElement) : 1;
      const hardLimits = {
        maxXmlElements: elements.length,
        maxXmlDepth: Math.max(...elements.map(depth)),
        maxXmlAttributesPerElement: Math.max(1, ...elements.map(node => node.attributes.length)),
      };
      parseGpxText(xml, { hardLimits });
      for (const field of Object.keys(hardLimits)) {
        if (hardLimits[field] === 1) continue;
        try {
          parseGpxText(xml, {
            hardLimits: { ...hardLimits, [field]: hardLimits[field] - 1 },
            createDomParser() { throw new Error("DOMParser reached"); },
          });
          throw new Error("Unexpected XML acceptance");
        } catch (error) {
          if (!error.message.includes(field)) throw error;
        }
      }
    }
    return docs.length;
  });
  expect(accepted).toBe(35);
});
