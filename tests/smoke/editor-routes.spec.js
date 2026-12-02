import { expect, test } from "@playwright/test";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const picker = page => page.getByRole("combobox", { name: "Draft route" });
const markers = page => page.locator(".tilia-route-point-marker[data-route-point-id]");
const selected = page => page.locator(".tilia-route-point-selected");
const p = (lat, lon = 139.76) => ({ lat, lon });
const source = {
  name: "Mixed routes.gpx",
  tracks: [{ segments: [{ points: [p(35.677, 139.757), p(35.677, 139.762)] }] }],
  waypoints: [{ ...p(35.679, 139.763), name: "Waypoint" }],
  routes: [
    { points: [] },
    { name: "Scenic", points: [p(35.681, 139.754)] },
    { name: "Scenic", points: [p(35.682, 139.756), p(35.682, 139.760), p(35.682, 139.764)] },
  ],
};

async function prepare(page, renderer, data = source) {
  // Capture the production session in this test's browser module response.
  // Commands still enter through the private editor session used by the loader.
  await page.route("**/plugins/x-track-editor/session.js", async route => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      body: body.replace("export function createEditorSession(", "function createEditorSession(") + `
        export function captureSession(options) {
          return window.routeEditorSession = createEditorSession(options);
        }
        export { captureSession as createEditorSession };
      `,
    });
  });
  await page.goto(`/tests/fixtures/editor.html?renderer=${renderer}`);
  await page.waitForFunction(() => !!window.editorHarness);
  const sourceId = await page.evaluate(async data => {
    const { app, map } = window.editorHarness;
    const { Canvas, SVG } = await import("leaflet");
    map.setView([35.68, 139.76], 15, { animate: false });
    const identities = new WeakMap();
    let sequence = 0;
    const identity = layer => {
      if (!identities.has(layer)) identities.set(layer, ++sequence);
      return identities.get(layer);
    };
    const draft = layer => layer.options.pane?.includes("editor-draft");
    const routeLine = layer => draft(layer) && layer.options.className === "tilia-track-editor-draft-route";
    const routeMarker = layer => draft(layer) && layer.getElement?.()?.classList.contains("tilia-route-point-marker");
    function layers(predicate) {
      const matches = [];
      map.eachLayer(layer => { if (predicate(layer)) matches.push(layer); });
      return matches;
    }
    window.routeProbe = {
      routeLine, routeMarker, layers,
      read() {
        const points = layers(routeMarker).map(layer => {
          const el = layer.getElement();
          return { id: el.dataset.routePointId, route: el.dataset.routeId, number: Number(el.textContent),
            instance: identity(layer), latitude: layer.getLatLng().lat, longitude: layer.getLatLng().lng,
            active: el.classList.contains("leaflet-interactive"), selected: el.classList.contains("tilia-route-point-selected") };
        });
        const lines = layers(routeLine).map(layer => ({
          instance: identity(layer), coordinates: layer.getLatLngs().map(p => [p.lat, p.lng]),
          weight: layer.options.weight, dash: layer.options.dashArray, renderer: map.getRenderer(layer) instanceof Canvas ? "Canvas" : map.getRenderer(layer) instanceof SVG ? "SVG" : "unknown",
        }));
        const other = layers(layer => draft(layer) &&
          (layer.options.className === "tilia-track-editor-draft" || layer.getElement?.()?.classList.contains("tilia-waypoint-marker")))
          .map(identity);
        const originals = layers(layer => !draft(layer) && layer.getElement?.()?.classList.contains("tilia-route-point-marker")).length;
        return { points, lines, other, originals, leases: app.rendering.getSuppressionSnapshot().length };
      },
      watch() {
        const calls = window.routeGeometryCalls = [];
        for (const layer of layers(layer => routeLine(layer) || routeMarker(layer))) {
          for (const name of routeLine(layer) ? ["setLatLngs"] : ["setLatLng", "setIcon"]) {
            const original = layer[name];
            layer[name] = function (...args) {
              calls.push([identity(this), name]);
              return original.apply(this, args);
            };
          }
        }
      },
    };
    return data ? (await app.domains.gpx.create(data)).id : null;
  }, data);
  await button(page, "Track editor").click();
  return sourceId;
}

async function start(page) {
  await button(page, "Start Edit").click();
  await expect(button(page, "Save Copy")).toBeEnabled();
}

const read = page => page.evaluate(() => window.routeProbe.read());
const command = (page, type, values) => page.evaluate(command => window.routeEditorSession.editRoute(command), { type, ...values });
const marker = (page, id) => page.locator(`[data-route-point-id="${id}"]`);
const routeIds = page => page.evaluate(() => window.routeEditorSession.draft.routes.map(({ id }) => id));
const pointIds = (page, routeId) => page.evaluate(id => window.routeEditorSession.draft.routes.find(route => route.id === id).points.map(point => point.id), routeId);

for (const renderer of ["svg", "canvas"]) {
  test(`Routes tabs, selection, validation and panel reopen (${renderer})`, async ({ page }) => {
    await prepare(page, renderer);
    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveText(["Waypoints", "Routes", "Tracks"]);
    await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
    await tab(page, "Waypoints").press("End");
    await expect(tab(page, "Tracks")).toBeFocused();
    await tab(page, "Tracks").press("ArrowLeft");
    await expect(tab(page, "Routes")).toBeFocused();
    await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
    await tab(page, "Routes").press("Enter");
    await expect(page.getByText(/Choose a GPX and press Start Edit/)).toBeVisible();

    await start(page);
    const [empty, single, multi] = await routeIds(page);
    const singlePoint = (await pointIds(page, single))[0];
    const [first, second] = await pointIds(page, multi);
    await expect(picker(page)).toHaveValue(empty);
    await expect(picker(page).locator("option")).toHaveText(["(Untitled)", "Scenic", "Scenic"]);
    await expect(markers(page)).toHaveCount(4);
    await expect(page.locator(".tilia-route-point-active")).toHaveCount(0);
    expect(await read(page)).toMatchObject({ leases: 1, originals: 0 });

    await picker(page).selectOption(multi);
    await expect(page.locator(".tilia-route-point-active")).toHaveCount(3);
    await expect(marker(page, singlePoint)).not.toHaveClass(/leaflet-interactive/);
    await marker(page, second).click();
    await expect(selected(page)).toHaveAttribute("data-route-point-id", second);
    await marker(page, first).press("Space");
    await expect(selected(page)).toHaveAttribute("data-route-point-id", first);
    await page.evaluate(id => window.routeProbe.layers(window.routeProbe.routeMarker)
      .find(layer => layer.getElement().dataset.routePointId === id).fire("click"), singlePoint);
    await expect(picker(page)).toHaveValue(multi);
    await expect(selected(page)).toHaveAttribute("data-route-point-id", first);
    const before = await read(page);
    await button(page, "Close").click();
    await expect(page.getByRole("tablist")).toHaveCount(0);
    await expect(page.locator(".tilia-route-point-active")).toHaveCount(0);
    expect((await read(page)).points.map(p => p.instance)).toEqual(before.points.map(p => p.instance));
    await button(page, "Track editor").click();
    await expect(tab(page, "Routes")).toHaveAttribute("aria-selected", "true");
    await expect(picker(page)).toHaveValue(multi);
    await expect(selected(page)).toHaveAttribute("data-route-point-id", first);
    await picker(page).selectOption(single);
    await expect(selected(page)).toHaveCount(0);
    await expect(page.locator(".tilia-route-point-active")).toHaveAttribute("data-route-point-id", singlePoint);
    await expect(button(page, "Undo")).toBeDisabled();

    await tab(page, "Tracks").click();
    await page.evaluate(() => {
      const [line] = window.routeProbe.layers(layer => layer.options.className === "tilia-track-editor-draft");
      line.fire("click", { latlng: line.getLatLngs()[0] });
    });
    await page.getByRole("button", { name: /Edit Lat:/ }).click();
    const lat = page.getByRole("spinbutton", { name: "Lat value" });
    await lat.fill("");
    await tab(page, "Routes").click();
    await expect(tab(page, "Tracks")).toHaveAttribute("aria-selected", "true");
    await expect(lat).toBeFocused();
    await expect(lat).toHaveAttribute("aria-invalid", "true");
    await lat.press("Escape");

    await tab(page, "Waypoints").click();
    await page.getByRole("button", { name: /Edit Longitude:/ }).click();
    const lon = page.getByRole("textbox", { name: "Longitude value" });
    await lon.fill("180");
    await tab(page, "Routes").click();
    await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
    await expect(lon).toHaveAttribute("aria-invalid", "true");
    await expect(lon).toBeFocused();
    await lon.fill("139.765");
    await tab(page, "Routes").click();
    await expect(tab(page, "Routes")).toHaveAttribute("aria-selected", "true");
    await button(page, "Undo").click();
    await expect(tab(page, "Routes")).toHaveAttribute("aria-selected", "true");
    await tab(page, "Tracks").click();
    await expect(page.locator(".tilia-route-point-active")).toHaveCount(0);
    await button(page, "Redo").click();
    await tab(page, "Routes").click();
    const after = await read(page);
    expect(after.points.map(p => p.instance)).toEqual(before.points.map(p => p.instance));
    expect(after.lines.map(line => line.instance)).toEqual(before.lines.map(line => line.instance));
    expect(after.lines[0].renderer).toBe(renderer === "canvas" ? "Canvas" : "SVG");
    await button(page, "Cancel").click();
    await expect(markers(page)).toHaveCount(0);
    await expect.poll(() => read(page)).toMatchObject({ points: [], lines: [], leases: 0, originals: 4 });
  });

  test(`route edits update only affected live resources and replay from every tab (${renderer})`, async ({ page }) => {
    await prepare(page, renderer);
    await start(page);
    await tab(page, "Routes").click();
    const [empty, single, multi] = await routeIds(page);
    await picker(page).selectOption(multi);
    const [first, second, third] = await pointIds(page, multi);
    await marker(page, second).click();
    const saved = await read(page);
    const instances = Object.fromEntries(saved.points.map(m => [m.id, m.instance]));
    const line = saved.lines[0].instance;
    expect(saved.lines[0]).toMatchObject({ dash: "8 6", coordinates: [[35.682, 139.756], [35.682, 139.760], [35.682, 139.764]] });
    await page.evaluate(() => window.routeProbe.watch());
    const calls = () => page.evaluate(() => window.routeGeometryCalls.splice(0));

    expect(await command(page, "route-patch", { routeId: multi, patch: { name: "Renamed" } })).toMatchObject({ applied: true });
    expect(await command(page, "route-point-patch", { routeId: multi, pointId: second, patch: { description: "Same geometry" } })).toMatchObject({ applied: true });
    await expect(picker(page).locator("option:checked")).toHaveText("Renamed");
    expect(await calls()).toEqual([]);
    expect((await read(page)).other).toEqual(saved.other);
    expect(await command(page, "route-point-patch", { routeId: multi, pointId: second, patch: { lat: 35.685 } })).toMatchObject({ applied: true });
    expect(await calls()).toEqual([[line, "setLatLngs"], [instances[second], "setLatLng"]]);
    expect(await command(page, "route-point-move", { routeId: multi, pointId: second, toIndex: 0 })).toMatchObject({ applied: true });
    expect(await calls()).toEqual([[line, "setLatLngs"], [instances[second], "setIcon"], [instances[first], "setIcon"]]);
    await expect(selected(page)).toHaveAttribute("data-route-point-id", second);
    await expect(marker(page, second)).toHaveText("1");
    await expect(marker(page, first)).toHaveAttribute("aria-label", "Route Point 2");
    await marker(page, first).click();
    await expect(selected(page)).toHaveAttribute("data-route-point-id", first);
    expect((await read(page)).lines[0].coordinates).toEqual([[35.685, 139.760], [35.682, 139.756], [35.682, 139.764]]);
    await button(page, "Undo").click();
    await expect(marker(page, first)).toHaveText("1");
    await expect(selected(page)).toHaveAttribute("data-route-point-id", first);
    await button(page, "Redo").click();
    await expect(marker(page, first)).toHaveText("2");

    const lone = await command(page, "route-point-insert", { routeId: empty, position: p(35.683, 139.755) });
    await expect(picker(page)).toHaveValue(empty);
    await expect(selected(page)).toHaveAttribute("data-route-point-id", lone.pointId);
    await expect(marker(page, lone.pointId)).toHaveText("1");
    expect((await read(page)).lines).toHaveLength(1);
    const another = await command(page, "route-point-insert", { routeId: empty, position: p(35.683, 139.757) });
    const two = await read(page);
    expect(two.lines).toHaveLength(2);
    const prior = two.points.find(point => point.id === lone.pointId).instance;
    await button(page, "Undo").click();
    await expect(marker(page, another.pointId)).toHaveCount(0);
    await expect(selected(page)).toHaveCount(0);
    expect((await read(page)).lines).toHaveLength(1);
    await button(page, "Redo").click();
    await expect(marker(page, another.pointId)).toHaveText("2");
    expect((await read(page)).points.find(point => point.id === lone.pointId).instance).toBe(prior);
    expect(await command(page, "route-point-delete", { routeId: empty, pointId: another.pointId })).toMatchObject({ applied: true });
    expect(await command(page, "route-point-delete", { routeId: empty, pointId: lone.pointId })).toMatchObject({ applied: true });
    await expect(picker(page)).toHaveValue(empty);
    await expect(marker(page, lone.pointId)).toHaveCount(0);
    expect((await read(page)).lines).toHaveLength(1);
    await button(page, "Undo").click();
    await expect(marker(page, lone.pointId)).toHaveCount(1);
    await button(page, "Redo").click();
    await expect(marker(page, lone.pointId)).toHaveCount(0);

    await picker(page).selectOption(single);
    await page.evaluate(() => {
      window.removedRouteMarker = window.routeProbe.layers(window.routeProbe.routeMarker)
        .find(layer => layer.options.interactive);
    });
    expect(await command(page, "route-delete", { routeId: single })).toMatchObject({ applied: true });
    await expect(picker(page)).toHaveValue(multi);
    await expect.poll(() => page.evaluate(() => window.removedRouteMarker.listens("click"))).toBe(false);
    for (let i = 0; i < 3; i++) {
      await button(page, "Undo").click();
      await expect(markers(page)).toHaveCount(4);
      await expect(picker(page)).toHaveValue(multi);
      await button(page, "Redo").click();
      await expect(markers(page)).toHaveCount(3);
    }
    expect(await command(page, "route-delete", { routeId: multi })).toMatchObject({ applied: true });
    await expect(picker(page)).toHaveValue(empty);
    await button(page, "Undo").click();
    await expect(markers(page)).toHaveCount(3);
    const rebuilt = await read(page);
    expect(rebuilt.lines[0].instance).not.toBe(line);
    expect(rebuilt.points.find(point => point.id === third).instance).not.toBe(instances[third]);

    const created = await command(page, "route-insert", { position: p(35.684) });
    await expect(picker(page)).toHaveValue(created.routeId);
    await expect(picker(page).locator("option:checked")).toHaveText("Route #3");
    await tab(page, "Waypoints").click();
    await button(page, "Undo").click();
    await expect(marker(page, created.pointId)).toHaveCount(0);
    await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
    await tab(page, "Tracks").click();
    await button(page, "Redo").click();
    await expect(marker(page, created.pointId)).toHaveCount(1);
    await expect(tab(page, "Tracks")).toHaveAttribute("aria-selected", "true");
    const untouched = (await read(page)).points.map(point => point.instance);
    await button(page, "Add Track").click();
    await tab(page, "Waypoints").click();
    await button(page, "Add Waypoint").click();
    await tab(page, "Routes").click();
    await button(page, "Undo").click();
    await button(page, "Undo").click();
    await button(page, "Redo").click();
    await button(page, "Redo").click();
    await expect(tab(page, "Routes")).toHaveAttribute("aria-selected", "true");
    expect((await read(page)).points.map(point => point.instance)).toEqual(untouched);

    await button(page, "Save Copy").click();
    await expect(button(page, "Start Edit")).toBeEnabled();
    await expect.poll(() => read(page)).toMatchObject({ points: [], lines: [], leases: 0 });
    expect(await page.evaluate(() => window.editorHarness.app.entries.list().length)).toBe(2);
  });
}

for (const renderer of ["svg", "canvas"]) {
  test(`document suppression gates Route publication and unuse withdraws the draft first (${renderer})`, async ({ page }) => {
    const id = await prepare(page, renderer);
    await expect.poll(() => read(page)).toMatchObject({ originals: 4, leases: 0 });
    const sameTurn = await button(page, "Start Edit").evaluate(button => {
      const { app, map } = window.editorHarness;
      const probe = window.routeProbe;
      window.routePublication = [];
      map.on("layeradd", ({ layer }) => {
        if (probe.routeMarker(layer) || probe.routeLine(layer)) {
          window.routePublication.push({ originals: probe.read().originals, leases: app.rendering.getSuppressionSnapshot().length });
        }
      });
      button.click();
      return probe.read();
    });
    expect(sameTurn).toMatchObject({ points: [], lines: [], leases: 1 });
    await expect(markers(page)).toHaveCount(4);
    expect(await page.evaluate(() => window.routePublication)).toEqual(Array.from({ length: 5 }, () => ({ originals: 0, leases: 1 })));
    await tab(page, "Routes").click();
    const last = (await routeIds(page)).at(-1);
    await picker(page).selectOption(last);
    const outcome = await page.evaluate(async id => {
      const { app, map } = window.editorHarness;
      const probe = window.routeProbe;
      const snapshot = app.domains.gpx.get(id).snapshot;
      const removed = probe.layers(probe.routeMarker);
      const overlap = [];
      map.on("layeradd", ({ layer }) => {
        if (!probe.routeMarker(layer) && layer.getElement?.()?.classList.contains("tilia-route-point-marker")) {
          overlap.push(probe.layers(probe.routeMarker).length + probe.layers(probe.routeLine).length);
        }
      });
      await app.unuse("x-track-editor");
      return { overlap, listeners: removed.map(marker => ["click", "keydown", "add"].filter(type => marker.listens(type))),
        sameSource: app.domains.gpx.get(id).snapshot === snapshot, ...probe.read() };
    }, id);
    expect(outcome).toMatchObject({ overlap: [0, 0, 0, 0], listeners: [[], [], [], []],
      points: [], lines: [], originals: 4, leases: 0, sameSource: true });
  });

  test(`synchronous Cancel during pane renderer publication leaves no pending Route path (${renderer})`, async ({ page }) => {
    await prepare(page, renderer, { name: "Singleton.gpx", routes: [{ points: [p(35.681)] }] });
    await start(page);
    await tab(page, "Routes").click();
    const result = await button(page, "Cancel").evaluate(async cancel => {
      const { app, map } = window.editorHarness;
      const { Renderer } = await import("leaflet");
      const session = window.routeEditorSession;
      let called = false;
      const stop = ({ layer }) => {
        if (!(layer instanceof Renderer) || !layer.options.pane.includes("editor-draft")) return;
        called = true;
        map.off("layeradd", stop);
        cancel.click();
      };
      map.on("layeradd", stop);
      session.editRoute({ type: "route-point-insert", routeId: session.draft.routes[0].id, position: { lat: 35.682, lon: 139.762 } });
      const interrupted = session.scope.signal.aborted;
      await session.scope.dispose();
      const result = window.routeProbe.read();
      await app.destroy();
      return { called, interrupted, ...result };
    });
    expect(result).toMatchObject({ called: true, interrupted: true, points: [], lines: [], leases: 0, originals: 1 });
  });

  for (const failWithdrawal of [false, true]) {
    test(`Route marker addition interrupted by shutdown (${renderer}, failure=${failWithdrawal})`, async ({ page }) => {
      await prepare(page, renderer, { name: "Empty route.gpx", routes: [{ points: [] }] });
      await start(page);
      await tab(page, "Routes").click();
      const outcome = await page.evaluate(async failWithdrawal => {
        const { app, map } = window.editorHarness;
        const { routeMarker, layers, routeLine } = window.routeProbe;
        const session = window.routeEditorSession;
        let marker, shutdown;
        const panel = document.querySelector(".tilia-track-editor-panel");
        const observer = new MutationObserver(() => {});
        observer.observe(panel, { childList: true, subtree: true });
        map.once("layeradd", ({ layer }) => {
          if (!routeMarker(layer)) throw new Error("Expected a Route Point marker");
          marker = layer;
          if (failWithdrawal) {
            const remove = marker.remove;
            marker.remove = function () {
              marker.remove = remove;
              throw new Error("injected Route Point withdrawal failure");
            };
          }
          shutdown = app.destroy().then(() => null, error => ({
            code: error.code,
            diagnostics: error.errors.map(cause => ({
              code: cause.code,
              errors: cause.errors?.map(error => error.message),
            })),
          }));
        });
        session.editRoute({ type: "route-point-insert", routeId: session.draft.routes[0].id, position: { lat: 35.682, lon: 139.762 } });
        const panelWrites = observer.takeRecords().length;
        observer.disconnect();
        const failure = await shutdown;
        marker.fire("click");
        return {
          failure, panelWrites, markerCount: layers(routeMarker).length, lineCount: layers(routeLine).length,
          listeners: ["click", "keydown", "add"].filter(type => marker.listens(type)),
        };
      }, failWithdrawal);
      expect(outcome).toEqual({
        failure: failWithdrawal ? { code: "APP_CLEANUP_FAILED",
          diagnostics: [{ code: "SCOPE_DISPOSAL_FAILED", errors: ["injected Route Point withdrawal failure"] }] } : null,
        panelWrites: 0, markerCount: 0, lineCount: 0, listeners: [],
      });
    });
  }
}

test("Routes supports an empty GPX and displays existing data above both advisory limits", async ({ page }) => {
  await prepare(page, "svg", {
    name: "Above advisory limits.gpx",
    routes: [{ points: Array.from({ length: 101 }, (_, index) => p(35.681 + index / 100000)) },
      ...Array.from({ length: 20 }, () => ({ points: [] }))],
  });
  await tab(page, "Routes").click();
  await button(page, "Create new GPX").click();
  await expect(page.getByText("This GPX has no routes.")).toBeVisible();
  await expect(picker(page)).toBeDisabled();
  await button(page, "Cancel").click();
  await start(page);
  await expect(picker(page).locator("option")).toHaveCount(21);
  await expect(markers(page)).toHaveCount(101);
  await expect(markers(page).last()).toHaveText("101");
  expect((await read(page)).lines[0].coordinates).toHaveLength(101);
});

for (const renderer of ["svg", "canvas"]) {
  test(`synchronous Cancel during Route removal or icon update stops further presentation (${renderer})`, async ({ page }) => {
    await prepare(page, renderer);
    for (const event of ["layerremove", "setIcon"]) {
      await start(page);
      await tab(page, "Routes").click();
      const outcome = await button(page, "Cancel").evaluate(async (cancel, event) => {
        const { map } = window.editorHarness;
        const probe = window.routeProbe;
        const session = window.routeEditorSession;
        const route = session.draft.routes.at(-1);
        const layers = probe.layers(probe.routeMarker).filter(marker => marker.getElement().dataset.routeId === route.id);
        let calls = 0;
        if (event === "layerremove") {
          const interrupt = ({ layer }) => {
            if (!layers.includes(layer)) return;
            map.off("layerremove", interrupt);
            calls++;
            cancel.click();
          };
          map.on("layerremove", interrupt);
          session.editRoute({ type: "route-delete", routeId: route.id });
        } else {
          for (const marker of layers) {
            const setIcon = marker.setIcon;
            marker.setIcon = function (icon) {
              calls++;
              setIcon.call(this, icon);
              cancel.click();
              return this;
            };
          }
          session.editRoute({ type: "route-point-move", routeId: route.id, pointId: route.points[0].id, toIndex: 2 });
        }
        const interrupted = session.scope.signal.aborted;
        await session.scope.dispose();
        return { calls, interrupted, ...probe.read() };
      }, event);
      expect(outcome).toMatchObject({ calls: 1, interrupted: true, points: [], lines: [], leases: 0, originals: 4 });
      await expect(markers(page)).toHaveCount(0);
    }
    await page.evaluate(() => window.editorHarness.destroy());
  });
}
