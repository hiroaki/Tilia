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

  test(`aggregate rings stay below marker icons through zoom and rebuild (${renderer})`, async ({ page }) => {
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:4173\/)/, route => route.abort());
    await page.goto(`/tests/fixtures/editor.html?renderer=${renderer}`);
    await page.waitForFunction(() => window.editorHarness);
    await page.evaluate(async () => {
      const { app, map } = window.editorHarness;
      const { gpxRouteLineVisibilityKey } = await import("/src/plugins/contracts/gpx-route-line-visibility.js");
      const { Canvas, CircleMarker, Polyline } = await import("leaflet");
      let service;
      await app.use({ id: "x-ring-order", setup(context) { service = context.services.require(gpxRouteLineVisibilityKey); } });
      const points = [{ lat: 35, lon: 135 }, { lat: 35, lon: 135.0004 }];
      const { id } = await app.domains.gpx.create({ routes: [{ points }], tracks: [{ segments: [{ points }] }] });
      map.setView([35, 135], 16, { animate: false });
      window.ringOrder = {
        select: kind => app.selection.request(app.domains.gpx.selection.createCandidate(id,
          kind === "route" ? { kind, routeIndex: 0 } : { kind })),
        set: visible => service.set(id, visible),
        inspect() {
          const markerPane = document.querySelector(".tilia-route-point-marker").parentElement;
          const rings = [], lines = [];
          map.eachLayer(layer => {
            if (layer.options.color !== "#0f766e") return;
            if (layer instanceof CircleMarker) {
              const surface = map.getRenderer(layer);
              const pane = surface.getPane();
              rings.push([surface instanceof Canvas ? "canvas" : "svg", layer.options.interactive,
                Number(getComputedStyle(pane).zIndex) < Number(getComputedStyle(markerPane).zIndex)]);
            } else if (layer instanceof Polyline) lines.push(layer.getPane().dataset.tiliaMapBand);
          });
          return { rings, lines };
        },
      };
    });
    const inspect = () => page.evaluate(() => window.ringOrder.inspect());
    const set = visible => page.evaluate(v => window.ringOrder.set(v), visible);
    for (const kind of ["route", "document"]) {
      await page.evaluate(k => window.ringOrder.select(k), kind);
      await set(false);
      const off = { rings: Array(2).fill([renderer, false, true]), lines: kind === "document" ? ["selection"] : [] };
      await expect.poll(inspect).toEqual(off);
      await page.evaluate(() => window.editorHarness.map.zoomOut(1, { animate: false }));
      await expect.poll(inspect).toEqual(off);
      await set(true);
      await expect.poll(inspect).toEqual({ rings: [], lines: Array(kind === "document" ? 2 : 1).fill("selection") });
    }
  });
}

async function domainFixture(page) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:4173\/)/, route => route.abort());
  await page.goto("/tests/fixtures/gpx-photo-layers/");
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
  });
  await action(page, "Layers").click();
  await linesButton(page).click();
  await expect(linesButton(page)).toHaveAttribute("aria-pressed", "true");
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
  await button("Layers").click();
  await linesButton(page).click();
  await expect(linesButton(page)).toHaveAttribute("aria-pressed", "true");
  await expect(routePaths(page)).toHaveCount(0);
  await expect(draft).toHaveCount(1);
  await button("GPX Editor").click();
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
  const highlights = page.locator('[data-tilia-map-band="selection"] path, [data-tilia-map-band="geometry"] path[stroke="#0f766e"]');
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

const linesButton = page => page.getByRole("button", { name: "Route connecting lines", exact: true });
const action = (page, name) => page.getByRole("button", { name, exact: true });

test("Layers reads the live setting across reentry, missing renderer and row replacement", async ({ page }) => {
  await domainFixture(page);
  await page.evaluate(() => {
    const f = window.phase4h;
    f.lines.subscribe(f.context.scope, event => {
      if (f.reverse && !event.visible) {
        f.reverse = false;
        f.lines.set(event.entryId, true);
      }
    });
    f.reverse = true;
  });
  await action(page, "Layers").click();
  const toggle = linesButton(page);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.evaluate(button => {
    const f = window.phase4h;
    f.observed = [];
    f.lines.subscribe(f.context.scope, event => f.observed.push([event.visible, button.getAttribute("aria-pressed")]));
  });
  await toggle.click();
  expect(await page.evaluate(() => window.phase4h.observed)).toEqual([[false, "true"], [true, "true"]]);
  await change(page, false);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await action(page, "Close").click();
  await action(page, "Layers").click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await page.evaluate(() => window.phase4h.app.unuse("tilia-gpx-renderer"));
  await toggle.click();
  await toggle.click();
  await page.evaluate(() => window.phase4h.app.use("tilia-gpx-renderer"));
  await expect(numbered(page)).toHaveCount(2);
  await expect(routePaths(page)).toHaveCount(0);
  await toggle.evaluate(button => { window.phase4h.oldToggle = button; });
  await page.evaluate(async () => {
    const { app, id } = window.phase4h;
    await app.domains.gpx.replaceData(id, { routes: [] }, { expectedRevision: 1 });
  });
  await expect(toggle).toHaveCount(0);
  await page.evaluate(async () => {
    const { app, id, data, oldToggle } = window.phase4h;
    oldToggle.click();
    await app.domains.gpx.replaceData(id, data, { expectedRevision: 2 });
    await app.domains.gpx.create({ ...data, name: "Second" });
  });
  const first = page.locator(".tilia-layer-item").filter({ has: action(page, "Source") });
  const second = page.locator(".tilia-layer-item").filter({ has: action(page, "Second") });
  await expect(linesButton(first)).toHaveAttribute("aria-pressed", "false");
  await expect(linesButton(second)).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => window.phase4h.app.unuse("tilia-gpx-ui"));
  await expect(toggle).toHaveCount(0);
  await page.evaluate(() => window.phase4h.app.use("tilia-gpx-ui"));
  await expect(linesButton(first)).toHaveAttribute("aria-pressed", "false");
  await change(page, true);
  expect(await page.evaluate(() => window.phase4h.oldToggle.getAttribute("aria-pressed"))).toBe("false");
  await first.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(toggle).toHaveCount(1);
  page.once("dialog", dialog => dialog.accept());
  await action(page, "Delete all").click();
  await expect(toggle).toHaveCount(0);
});

for (const hasTouch of [false, true]) {
  test.describe(`Route connecting lines with ${hasTouch ? "coarse" : "fine"} pointer`, () => {
    test.use({ hasTouch });
    test("keeps its trailing target, keyboard path and independent selection", async ({ page }, info) => {
      await domainFixture(page);
      await page.evaluate(async () => {
        const { app, id, data } = window.phase4h;
        const points = Array.from({ length: 16 }, (_, i) => ({ lat: 35 + i / 12000, lon: 135.005 + i / 12000 }));
        await app.domains.gpx.replaceData(id, { ...data, routes: [{ name: "Dense", points }],
          tracks: [{ segments: [{ points: data.routes[0].points }] }], waypoints: [{ lat: 35.002, lon: 135 }] }, { expectedRevision: 1 });
      });
      await action(page, "Layers").click();
      const toggle = linesButton(page), disclosure = action(page, "Toggle Routes");
      const category = page.getByRole("checkbox", { name: "Source routes", exact: true });
      const capture = name => page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 860 });
        const box = await toggle.boundingBox(), label = await category.locator("..").boundingBox();
        expect(box.width).toBe(hasTouch ? 40 : 28);
        expect(box.height).toBe(hasTouch ? 40 : 24);
        expect(label.x + label.width).toBeLessThanOrEqual(box.x + 0.5);
        expect(await toggle.evaluate(b => b.parentElement.scrollWidth <= b.parentElement.clientWidth)).toBe(true);
        await capture("collapsed-" + width);
      }
      await category.focus();
      await page.keyboard.press("Tab");
      await expect(toggle).toBeFocused();
      expect(await toggle.evaluate(b => getComputedStyle(b).outlineStyle)).toBe("solid");
      await capture("narrow-keyboard-focus");
      await toggle.press("Space");
      await expect(routePaths(page)).toHaveCount(0);
      await expect(numbered(page)).toHaveCount(16);
      await expect(disclosure).toHaveAttribute("aria-expanded", "false");
      await toggle.press("Enter");
      await expect(routePaths(page)).toHaveCount(1);
      await page.setViewportSize({ width: 1280, height: 860 });
      await disclosure.click();
      for (const [name, stem] of [["Dense", "route"], ["Source", "entry"]]) {
        await action(page, name).click();
        const selected = await page.evaluate(() => window.phase4h.app.selection.getCurrent());
        await capture(stem + "-on");
        const view = () => page.evaluate(() => {
          const f = window.phase4h;
          return [f.map.getCenter(), f.map.getZoom(), f.app.domains.gpx.get(f.id).revision];
        });
        const before = await view();
        await (hasTouch ? toggle.tap() : toggle.click());
        await expect(toggle).toHaveAttribute("aria-pressed", "false");
        await expect(routePaths(page)).toHaveCount(0);
        await expect(page.locator(".leaflet-popup")).toBeVisible();
        expect(await page.evaluate(() => window.phase4h.app.selection.getCurrent())).toEqual(selected);
        expect(await view()).toEqual(before);
        await capture(stem + "-off");
        await page.locator(".leaflet-popup-close-button").click();
        await capture(stem + "-off-popup-closed");
        await toggle.click();
        await expect(routePaths(page)).toHaveCount(1);
        await expect(page.locator(".leaflet-popup")).toHaveCount(0);
      }
      for (const gate of [page.getByRole("checkbox", { name: /^Show entry / }), category,
        page.getByRole("checkbox", { name: "Source show route 1" })]) {
        await gate.uncheck();
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-pressed", "false");
        await expect(routePaths(page)).toHaveCount(0);
        await expect(numbered(page)).toHaveCount(0);
        await capture("hidden-" + await gate.getAttribute("class"));
        await gate.check();
        await expect(numbered(page)).toHaveCount(16);
        await expect(routePaths(page)).toHaveCount(0);
        await toggle.click();
      }
    });
  });
}
