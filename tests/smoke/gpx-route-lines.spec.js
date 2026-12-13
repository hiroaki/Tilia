import { expect, test } from "@playwright/test";

for (const renderer of ["svg", "canvas"]) {
  test(`Route lines release overlapping track hits and preserve marker selection (${renderer})`, async ({ page }) => {
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:4173\/)/, route => route.abort());
    await page.goto(`/tests/fixtures/editor.html?renderer=${renderer}`);
    await page.waitForFunction(() => window.editorHarness);
    await page.evaluate(async () => {
      const { app, map } = window.editorHarness;
      const { gpxRouteLineVisibilityKey } = await import("/src/plugins/contracts/gpx-route-line-visibility.js");
      const { serializeGpxSource } = await import("/src/gpx/serialize.js");
      const { Polyline } = await import("leaflet");
      let service, presentation;
      await app.use({ id: "x-route-lines-probe", setup(context) {
        service = context.services.require(gpxRouteLineVisibilityKey);
        presentation = context.presentation;
      } });
      const gpx = app.domains.gpx;
      const points = [{ lat: 35, lon: 135 }, { lat: 35, lon: 135.01 }];
      const { id } = await gpx.create({ name: "lines.gpx", tracks: [{ segments: [{ points }] }],
        routes: [{ name: "Overlap", points }, { points: [] }, { points: [{ lat: 35.01, lon: 135 }] }] });
      map.setView([35, 135.005], 16, { animate: false });
      window.linesProbe = {
        set: value => service.set(id, value),
        lineCount() {
          let count = 0;
          map.eachLayer(layer => { if (layer instanceof Polyline && layer.getPane()?.dataset.tiliaMapBand === "geometry") count++; });
          return count;
        },
        read(kind) {
          const target = kind === "route" ? { kind, routeIndex: 0 } : { kind };
          const handle = presentation.resolve(id, { ...target, revision: 1 });
          return { descriptor: handle.highlightDescriptor, geography: [handle.anchor, handle.bounds, gpx.getExtent(id, { target }).bounds],
            xml: serializeGpxSource(gpx.getDocument(id).document), revision: gpx.get(id).revision };
        },
      };
    });
    const count = () => page.evaluate(() => window.linesProbe.lineCount());
    const set = value => page.evaluate(v => window.linesProbe.set(v), value);
    const read = kind => page.evaluate(k => window.linesProbe.read(k), kind);
    const selection = () => page.evaluate(() => window.editorHarness.app.selection.getCurrent());
    const markers = page.locator(".tilia-route-point-marker");
    const popup = page.locator(".leaflet-popup");
    await expect.poll(count).toBe(2);
    const before = await read("document");
    const clickLine = async () => {
      const point = await page.evaluate(() => {
        const { map } = window.editorHarness;
        const p = map.latLngToContainerPoint([35, 135.004]);
        const rect = map.getContainer().getBoundingClientRect();
        return [rect.left + p.x, rect.top + p.y];
      });
      await page.mouse.click(...point);
    };
    await clickLine();
    await expect.poll(async () => (await selection())?.ref.kind).toBe("route-point");
    const selected = await selection();
    await expect(popup).toHaveCount(1);
    expect(await set(false)).toBe(true);
    await expect.poll(count).toBe(1);
    expect(await selection()).toEqual(selected);
    await expect(popup).toHaveCount(1);
    await expect(markers).toHaveText(["1", "2", "1"]);
    const off = await read("document");
    expect(off).toMatchObject({ geography: before.geography, revision: before.revision, xml: before.xml });
    expect(off.descriptor.lines).toHaveLength(1);
    expect((await read("route")).descriptor.lines).toEqual([]);
    expect(off.descriptor.points).toHaveLength(3);
    await page.locator(".leaflet-popup-close-button").click();
    await clickLine();
    await expect.poll(async () => (await selection())?.ref.kind).toBe("track-point");
    await page.locator(".leaflet-popup-close-button").click();
    await markers.nth(1).click();
    await expect.poll(async () => (await selection())?.ref).toMatchObject({ kind: "route-point", pointIndex: 1 });
    await page.locator(".leaflet-popup-close-button").click();
    expect(await set(true)).toBe(true);
    await expect.poll(count).toBe(2);
    await expect(popup).toHaveCount(0);
    expect(await read("document")).toEqual(before);
    await clickLine();
    await expect.poll(async () => (await selection())?.ref).toMatchObject({ kind: "route-point", pointIndex: 0 });
  });
}

async function domainFixture(page) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:4173\/)/, route => route.abort());
  await page.goto("/tests/fixtures/phase-4h/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
  await page.evaluate(async () => {
    const f = window.phase4h;
    const { gpxRouteLineVisibilityKey } = await import("/src/plugins/contracts/gpx-route-line-visibility.js");
    f.lines = f.context.services.require(gpxRouteLineVisibilityKey);
    f.data = { name: "Source", routes: [{ points: [{ lat: 35, lon: 135 }, { lat: 35, lon: 135.01 }] }] };
    f.id = (await f.app.domains.gpx.create(f.data)).id;
    f.map.setView([35, 135.005], 15, { animate: false });
  });
}
const routePaths = page => page.locator('[data-tilia-map-band="geometry"] path[stroke-dasharray="8 6"]');
const numbered = page => page.locator(".tilia-route-point-marker");
const change = (page, value) => page.evaluate(v => window.phase4h.lines.set(window.phase4h.id, v), value);

test("a failed same-revision build retains the prior generation and the requested setting", async ({ page }) => {
  await domainFixture(page);
  await expect(routePaths(page)).toHaveCount(1);
  await change(page, false);
  await expect(numbered(page)).toHaveCount(2);
  await expect(routePaths(page)).toHaveCount(0);
  await page.evaluate(() => {
    const f = window.phase4h;
    const original = f.Polyline.prototype._setLatLngs;
    f.Polyline.prototype._setLatLngs = function () {
      f.Polyline.prototype._setLatLngs = original;
      throw new Error("intentional route line build failure");
    };
    f.oldToken = f.app.rendering.getStatus(f.id).currentToken;
    f.lines.set(f.id, true);
  });
  await expect.poll(() => page.evaluate(() => {
    const f = window.phase4h, status = f.app.rendering.getStatus(f.id);
    return [f.lines.get(f.id), status.state, !!status.lastFailure, status.currentToken === f.oldToken];
  })).toEqual([true, "active", true, true]);
  await expect(routePaths(page)).toHaveCount(0);
  await expect(numbered(page)).toHaveCount(2);
  await page.evaluate(() => window.phase4h.context.rendering.retry(window.phase4h.id));
  await expect(routePaths(page)).toHaveCount(1);
});

test("renderer withdrawal, hidden parents and document replacement preserve the entry setting", async ({ page }) => {
  await domainFixture(page);
  await page.evaluate(async () => {
    const { app, id } = window.phase4h;
    await app.unuse("tilia-gpx-renderer");
    await app.entries.setVisible(id, false);
  });
  expect(await change(page, false)).toBe(true);
  await page.evaluate(async () => {
    const { app, id, data } = window.phase4h, gpx = app.domains.gpx;
    await gpx.replaceData(id, { routes: [] }, { expectedRevision: 1 });
    await gpx.replaceData(id, data, { expectedRevision: 2 });
    await gpx.setStylePreset(id, "forest", { expectedRevision: 3 });
    await app.use("tilia-gpx-renderer");
    await app.entries.setVisible(id, true);
  });
  await expect(numbered(page)).toHaveCount(2);
  await expect(routePaths(page)).toHaveCount(0);
  const color = await page.evaluate(async () => {
    const { context, id } = window.phase4h;
    const { gpxLayerColorKey } = await import("/src/plugins/contracts/gpx-layer-color.js");
    const colors = context.services.require(gpxLayerColorKey), target = { kind: "route", routeIndex: 0 };
    return colors.set(id, target, colors.get(id, target).token, "#334455");
  });
  expect(color).toBe(true);
  await change(page, true);
  await expect(routePaths(page)).toHaveAttribute("stroke", "#334455");
  await page.evaluate(async () => {
    const { app, lines, id, data } = window.phase4h;
    lines.set(id, false);
    await app.domains.gpx.replaceData(id, { routes: [...data.routes, ...data.routes] }, { expectedRevision: 4 });
  });
  await expect(numbered(page)).toHaveCount(4);
  await expect(routePaths(page)).toHaveCount(0);
  await page.evaluate(async () => {
    const { app, lines, id } = window.phase4h;
    for (const value of [true, false, true]) lines.set(id, value);
    await app.entries.remove(id);
  });
  await expect(numbered(page)).toHaveCount(0);
  await expect(routePaths(page)).toHaveCount(0);
});

test("editing a hidden line keeps draft geometry and suppression independent across Cancel and Save Copy", async ({ page }) => {
  await domainFixture(page);
  await change(page, false);
  await expect(routePaths(page)).toHaveCount(0);
  await page.evaluate(() => window.phase4h.app.use("x-gpx-editor"));
  const button = name => page.getByRole("button", { name, exact: true });
  await button("GPX Editor").click();
  await button("Start Edit").click();
  const draft = page.locator("path.tilia-gpx-editor-draft-route");
  await expect(draft).toHaveCount(1);
  await change(page, true);
  await expect(routePaths(page)).toHaveCount(0);
  await expect(draft).toHaveCount(1);
  await button("Cancel").click();
  await expect(routePaths(page)).toHaveCount(1);
  await change(page, false);
  await button("Start Edit").click();
  await expect(draft).toHaveCount(1);
  await button("Save Copy").click();
  await expect(draft).toHaveCount(0);
  await expect(routePaths(page)).toHaveCount(1);
  expect(await page.evaluate(() => {
    const { app, id, lines } = window.phase4h;
    return [lines.get(id), lines.get(app.entries.list().find(entry => entry.id !== id).id), app.domains.gpx.get(id).revision];
  })).toEqual([false, true, 1]);
});

test("selected Route and Entry switch between line and rings without navigation or hidden geometry", async ({ page }) => {
  await domainFixture(page);
  const highlights = page.locator('[data-tilia-map-band="selection"] path');
  const popup = page.locator(".leaflet-popup");
  for (const kind of ["route", "document"]) {
    const before = await page.evaluate(async kind => {
      const f = window.phase4h, target = kind === "route" ? { kind, routeIndex: 0 } : { kind };
      await f.app.selection.request(f.app.domains.gpx.selection.createCandidate(f.id, target));
      return f.app.selection.getCurrent();
    }, kind);
    await expect(highlights).toHaveCount(1);
    const content = await popup.innerText();
    await page.evaluate(() => {
      const f = window.phase4h;
      f.navigation = [];
      f.map.once("movestart zoomstart", e => f.navigation.push(e.type));
    });
    await change(page, false);
    await expect(highlights).toHaveCount(2);
    expect(await popup.innerText()).toBe(content);
    expect(await page.evaluate(() => window.phase4h.app.selection.getCurrent())).toEqual(before);
    await change(page, true);
    await expect(highlights).toHaveCount(1);
    expect(await page.evaluate(() => window.phase4h.navigation)).toEqual([]);
  }
  await page.evaluate(async () => {
    const f = window.phase4h;
    await f.app.domains.gpx.setRouteVisibility(f.id, { routeIndex: 0, visible: false }, { expectedRevision: 1 });
    f.lines.set(f.id, false);
  });
  await expect(highlights).toHaveCount(0);
  await expect(numbered(page)).toHaveCount(0);
});

test("same-value writes keep the generation, semantic snapshot and entry event stream intact", async ({ page }) => {
  await domainFixture(page);
  await expect(routePaths(page)).toHaveCount(1);
  const result = await page.evaluate(async () => {
    const f = window.phase4h, gpx = f.app.domains.gpx;
    const before = gpx.get(f.id), events = [], changes = [];
    f.context.entries.subscribe(event => events.push(event.type), { emitCurrent: false });
    f.lines.subscribe(f.context.scope, event => changes.push(event.visible));
    const token = () => f.app.rendering.getStatus(f.id).currentToken;
    const initialToken = token();
    const unchanged = f.lines.set(f.id, true);
    await new Promise(requestAnimationFrame);
    const sameGeneration = token() === initialToken;
    f.lines.set(f.id, false);
    await new Promise(requestAnimationFrame);
    const next = token();
    f.lines.set(f.id, false);
    await new Promise(requestAnimationFrame);
    return { unchanged, sameGeneration, newGeneration: next !== initialToken, stable: next === token(),
      snapshot: before.snapshot === gpx.get(f.id).snapshot, revision: gpx.get(f.id).revision, changes, events };
  });
  expect(result).toEqual({ unchanged: false, sameGeneration: true, newGeneration: true, stable: true,
    snapshot: true, revision: 1, changes: [false], events: [] });
});
