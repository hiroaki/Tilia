import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { instrumentPointerListeners, pointerBaseline } from "../helpers/pointer-listeners.js";
import { dragTouch } from "../helpers/touch-drag.js";
import { logTouchUndoFailure, observeTouchUndo } from "../helpers/touch-undo-diagnostics.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const picker = page => page.getByRole("combobox", { name: "Draft route" });
const rows = page => page.locator("[data-route-point-row-id]");
const markers = page => page.locator(".tilia-route-point-marker[data-route-point-id]");
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const p = (lat, lon) => ({ lat, lon });
const first = { ...p(35.681, 139.757), name: "First", elevation: 12,
  timestamp: Date.parse("2025-01-02T03:04:05.737Z"), description: "Original", symbol: "Flag" };
const source = {
  name: "Route UI.gpx",
  routes: [{ name: "River", points: [first, { ...p(35.682, 139.762), name: "Second" }] },
    { name: "Empty", points: [] }],
  waypoints: [{ ...p(35.676, 139.758), name: "Waypoint" }],
};

async function start(page, renderer, input = source, limits) {
  if (limits) {
    await page.route("**/tests/fixtures/editor.html?*", async interception => {
      const response = await interception.fetch();
      const source = (await response.text()).replace('"tilia-gpx-input",',
        `["tilia-gpx-domain", { advisoryLimits: ${JSON.stringify(limits)} }], "tilia-gpx-input",`);
      await interception.fulfill({ response, body: source });
    });
  }
  await page.goto(`/tests/fixtures/editor.html?renderer=${renderer}`);
  await page.waitForFunction(() => window.editorHarness);
  await page.evaluate(async input => {
    const { app, map } = window.editorHarness;
    map.setView([35.68, 139.76], 15, { animate: false });
    await app.domains.gpx.create(input);
    await app.use({ id: "x-close-editor-probe", async setup(context) {
      const { panelServiceKey } = await import("/src/plugins/contracts/panel.js");
      window.closeEditorPanel = () => context.services.require(panelServiceKey).close("gpx-editor");
    } });
  }, input);
  await button(page, "GPX Editor").click();
  await button(page, "Start Edit").click();
  await expect(button(page, "Save Copy")).toBeEnabled();
  await tab(page, "Routes").click();
}

function routeDrawing(page) {
  return page.evaluate(async () => {
    const { map } = window.editorHarness;
    const { Canvas, SVG } = await import("leaflet");
    const result = { markers: [], lines: [] };
    const location = ({ lat, lng }) => [lat, lng];
    map.eachLayer(layer => {
      const element = layer.getElement?.();
      if (element?.dataset.routePointId) {
        result.markers.push({ id: element.dataset.routePointId, num: Number(element.textContent),
          aria: element.getAttribute("aria-label"), position: location(layer.getLatLng()), drag: layer.dragging?.enabled() });
      } else if (layer.options.className === "tilia-gpx-editor-draft-route") {
        const renderer = map.getRenderer(layer);
        result.lines.push({ kind: renderer instanceof Canvas ? "canvas" : renderer instanceof SVG ? "svg" : "other",
          positions: layer.getLatLngs().map(location) });
      }
    });
    return result;
  });
}

const rowFor = (page, id) => rows(page).and(page.locator(`[data-route-point-row-id="${id}"]`));
const markerFor = (page, id) => markers(page).and(page.locator(`[data-route-point-id="${id}"]`));
const rowControl = (row, name) => row.getByRole("button", { name });

async function routeTouch(page) {
  const client = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
  const contact = async marker => {
    await marker.click({ trial: true }); // Wait for the icon to settle after a zoom.
    const box = await marker.boundingBox();
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), id: 1 };
  };
  return { client, send, contact };
}

const shift = (point, dx, dy = 0) => ({ ...point, x: point.x + dx, y: point.y + dy });

async function watchZoomEnd(page) {
  await page.evaluate(() => {
    window.routeZoomEnded = false;
    window.editorHarness.map.once("zoomend", () => { window.routeZoomEnded = true; });
  });
  return () => expect.poll(() => page.evaluate(() => window.routeZoomEnded)).toBe(true);
}

test("route names stay intact and same-named routes can be edited and deleted by ID", async ({ page }) => {
  await page.goto("/tests/fixtures/editor.html?renderer=svg");
  await page.waitForFunction(() => window.editorHarness);
  await button(page, "GPX Editor").click();
  await button(page, "Create new GPX").click();
  await tab(page, "Routes").click();
  await button(page, "Add Route").click();
  const options = picker(page).locator("option");
  await expect(options).toHaveText(["Route #1"]);
  await button(page, "Add Route").click();
  await expect(options).toHaveText(["Route #1", "Route #2"]);
  const survivorId = await picker(page).inputValue();
  await picker(page).selectOption({ label: "Route #1" });
  await button(page, "Delete Route").click();
  await expect(picker(page)).toHaveValue(survivorId);
  await expect(options).toHaveText(["Route #2"]);
  await button(page, "Add Route").click();
  const newId = await picker(page).inputValue();
  expect(newId).not.toBe(survivorId);
  await expect(options).toHaveText(["Route #2", "Route #2"]);

  await picker(page).selectOption(survivorId);
  await button(page, "Edit Route").click();
  const modal = dialog(page, "Edit Route");
  await modal.getByLabel("Name", { exact: true }).fill("Renamed");
  await modal.getByRole("button", { name: "OK" }).click();
  await expect(picker(page)).toHaveValue(survivorId);
  await expect(options).toHaveText(["Renamed", "Route #2"]);
  await button(page, "Undo").click();
  await expect(options).toHaveText(["Route #2", "Route #2"]);
  await button(page, "Redo").click();
  await expect(options).toHaveText(["Renamed", "Route #2"]);
  await button(page, "Undo").click();
  await picker(page).selectOption(newId);
  await button(page, "Delete Route").click();
  await expect(picker(page)).toHaveValue(survivorId);
  await expect(options).toHaveText(["Route #2"]);
  await button(page, "Undo").click();
  await expect(options).toHaveText(["Route #2", "Route #2"]);
  await expect(options.last()).toHaveAttribute("value", newId);
  await button(page, "Redo").click();
  await expect(options).toHaveText(["Route #2"]);
  await expect(options.first()).toHaveAttribute("value", survivorId);
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  expect(await page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.domains.gpx.get(app.entries.list()[0].id).snapshot.data.routes.map(route => route.name);
  })).toEqual(["Route #2"]);
});

test("unnamed routes display Untitled without storing it in Save Copy", async ({ page }) => {
  await start(page, "svg", { name: "Names.gpx", routes: [
    { points: [] },
    { name: "", points: [] },
    { name: "Named", points: [] },
  ] });
  const options = picker(page).locator("option");
  await expect(options).toHaveText(["(Untitled)", "(Untitled)", "Named"]);
  const namedId = await options.last().getAttribute("value");
  await picker(page).selectOption(namedId);
  await button(page, "Edit Route").click();
  const modal = dialog(page, "Edit Route");
  await modal.getByLabel("Name", { exact: true }).fill("");
  await modal.getByRole("button", { name: "OK" }).click();
  await expect(options).toHaveText(["(Untitled)", "(Untitled)", "(Untitled)"]);
  await expect(picker(page)).toHaveValue(namedId);
  await button(page, "Undo").click();
  await expect(options.last()).toHaveText("Named");
  await button(page, "Redo").click();
  await expect(options.last()).toHaveText("(Untitled)");
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  expect(await page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.domains.gpx.get(app.entries.list().at(-1).id).snapshot.data.routes;
  })).toEqual([{ points: [] }, { points: [] }, { points: [] }]);
});

for (const renderer of ["svg", "canvas"]) {
  test(`Route controls, inline focus, dialogs, order and common history (${renderer})`, async ({ page }) => {
    await start(page, renderer);
    const [a, b] = (await routeDrawing(page)).markers.map(marker => marker.id);
    await markerFor(page, a).click();
    await expect(rowControl(rowFor(page, a), /Select route point 1/)).toHaveAttribute("aria-pressed", "true");
    await rowControl(rowFor(page, b), /Select route point 2/).click();
    await expect(markerFor(page, b)).toHaveAttribute("aria-pressed", "true");
    await expect(button(page, "Move Down")).toBeDisabled();
    await button(page, "Move Up").click();
    await expect(rows(page).first()).toHaveAttribute("data-route-point-row-id", b);
    await expect(markerFor(page, b)).toHaveAttribute("aria-label", "Route Point 1");
    await expect(markerFor(page, b)).toHaveText("1");
    await expect(markerFor(page, b)).toHaveAttribute("aria-pressed", "true");
    await expect(button(page, "Move Up")).toBeDisabled();
    expect((await routeDrawing(page)).lines).toEqual([{ kind: renderer, positions: [[35.682, 139.762], [35.681, 139.757]] }]);
    await button(page, "Undo").click();
    await expect(rows(page).first()).toHaveAttribute("data-route-point-row-id", a);
    await button(page, "Redo").click();
    await expect(rows(page).first()).toHaveAttribute("data-route-point-row-id", b);

    const row = rowFor(page, a);
    await rowControl(row, /Edit Name/).click();
    const name = page.getByRole("textbox", { name: "Name value" });
    await name.fill("Changed");
    await name.press("Tab");
    await expect(page.getByRole("textbox", { name: "Latitude value" })).toBeFocused();
    await expect(rowControl(row, /Edit Name: Changed/)).toBeVisible();
    await rowControl(row, /Edit Longitude/).click();
    const lon = page.getByRole("textbox", { name: "Longitude value" });
    await lon.fill("180");
    await lon.press("Shift+Tab");
    await expect(lon).toBeFocused();
    await expect(lon).toHaveAttribute("aria-invalid", "true");
    const selectedRoute = await picker(page).inputValue();
    await picker(page).selectOption({ index: 1 });
    await expect(picker(page)).toHaveValue(selectedRoute);
    await button(page, "Move Up").click();
    await expect(rows(page).first()).toHaveAttribute("data-route-point-row-id", b);
    await tab(page, "Waypoints").click();
    await expect(tab(page, "Routes")).toHaveAttribute("aria-selected", "true");
    const save = button(page, "Save Copy");
    await expect(save).toBeDisabled();
    await save.dispatchEvent("click");
    await expect(lon).toHaveAttribute("aria-invalid", "true");
    expect(await page.evaluate(() => window.editorHarness.app.entries.list().length)).toBe(1);
    await button(page, "Close").click();
    await button(page, "GPX Editor").click();
    await expect(lon).toBeFocused();
    await expect(lon).toHaveValue("180");
    await lon.fill("139.758");
    await button(page, "Close").click();
    expect((await routeDrawing(page)).markers.find(marker => marker.id === a).position).toEqual([35.681, 139.757]);
    await button(page, "GPX Editor").click();
    await expect(lon).toBeFocused();
    await expect(lon).toHaveValue("139.758");
    await lon.press("Shift+Tab");
    await expect(page.getByRole("textbox", { name: "Latitude value" })).toBeFocused();
    expect((await routeDrawing(page)).markers.find(marker => marker.id === a).position).toEqual([35.681, 139.758]);

    await button(page, "Edit Route").click();
    let modal = dialog(page, "Edit Route");
    await modal.getByLabel("Name", { exact: true }).fill("Riverside");
    await modal.getByLabel("Description", { exact: true }).fill("Quiet river");
    await modal.getByRole("button", { name: "OK" }).click();
    await expect(picker(page).locator("option:checked")).toContainText("Riverside");
    await button(page, "Edit Route").click();
    await modal.getByLabel("Name", { exact: true }).fill("Discarded");
    await modal.getByLabel("Name", { exact: true }).press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(picker(page).locator("option:checked")).toContainText("Riverside");

    await button(page, "Edit Point").click();
    modal = dialog(page, "Edit Route Point");
    await modal.getByLabel("Latitude", { exact: true }).fill("");
    await modal.getByRole("button", { name: "OK" }).click();
    await expect(modal.getByLabel("Latitude", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await modal.getByLabel("Latitude", { exact: true }).fill("35.683");
    await modal.getByLabel("Elevation", { exact: true }).fill("");
    await modal.getByLabel("Description", { exact: true }).fill("");
    await modal.getByLabel("Symbol", { exact: true }).fill("Crossing");
    await modal.getByRole("button", { name: "OK" }).click();
    await button(page, "Undo").click();
    expect((await routeDrawing(page)).markers.find(marker => marker.id === a).position[0]).toBe(35.681);
    await button(page, "Edit Point").click();
    await modal.getByRole("button", { name: "OK" }).click();
    await expect(button(page, "Redo")).toBeEnabled();
    await button(page, "Redo").click();

    await button(page, "Edit Point").click();
    await modal.getByLabel("Name", { exact: true }).fill("Discarded by close");
    await page.evaluate(() => window.closeEditorPanel());
    await expect(modal).toHaveCount(0);
    await button(page, "GPX Editor").click();
    await expect(rowControl(row, /Edit Name: Changed/)).toBeVisible();
    await button(page, "Edit Point").click();
    await modal.getByLabel("Name", { exact: true }).fill("Discarded by Cancel");
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(rowControl(row, /Edit Name: Changed/)).toBeVisible();

    await tab(page, "Waypoints").click();
    await button(page, "Add Waypoint").click();
    await tab(page, "Tracks").click();
    await button(page, "Add Track").click();
    await tab(page, "Routes").click();
    for (let i = 0; i < 3; i += 1) await button(page, "Undo").click();
    await expect(tab(page, "Routes")).toHaveAttribute("aria-selected", "true");
    expect((await routeDrawing(page)).markers.find(marker => marker.id === a).position[0]).toBe(35.681);
    for (let i = 0; i < 3; i += 1) await button(page, "Redo").click();
    await button(page, "Save Copy").click();
    await expect(button(page, "Start Edit")).toBeEnabled();
    const docs = await page.evaluate(() => {
      const { app } = window.editorHarness;
      return app.entries.list().map(({ id }) => app.domains.gpx.get(id).snapshot.data);
    });
    expect(docs[0].routes[0].points[0]).toEqual(first);
    expect(docs[1].routes[0]).toEqual({ name: "Riverside", description: "Quiet river", points: [
      { name: "Second", ...p(35.682, 139.762), elevation: null, timestamp: null },
      { name: "Changed", ...p(35.683, 139.758), timestamp: first.timestamp, elevation: null, symbol: "Crossing" },
    ] });
    expect(docs[1].tracks).toHaveLength(1);
    expect(docs[1].waypoints).toHaveLength(2);
  });

  test(`Route and point creation, empty routes and deletion replay (${renderer})`, async ({ page }) => {
    await start(page, renderer, { name: "Empty routes.gpx", routes: [{ points: [] }] });
    await expect(page.getByText("This route has no points.")).toBeVisible();
    await button(page, "Edit Route").click();
    const modal = dialog(page, "Edit Route");
    await modal.getByLabel("Name", { exact: true }).fill("Empty route");
    await modal.getByRole("button", { name: "OK" }).click();
    await button(page, "Add Point").click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rowControl(rows(page).first(), /Edit Name: Route Point #1/)).toBeVisible();
    const [point] = (await routeDrawing(page)).markers;
    expect(point.position).toEqual([35.68, 139.76]);
    await button(page, "Delete Point").click();
    await expect(page.getByText("This route has no points.")).toBeVisible();
    await expect(markers(page)).toHaveCount(0);
    await button(page, "Undo").click();
    await expect(markerFor(page, point.id)).toHaveCount(1);
    await button(page, "Redo").click();
    await expect(markerFor(page, point.id)).toHaveCount(0);
    await page.evaluate(() => window.editorHarness.map.setView([0, 180], 14, { animate: false }));
    await button(page, "Add Route").click();
    await expect(picker(page).locator("option:checked")).toHaveText("Route #2");
    const [created] = (await routeDrawing(page)).markers;
    expect(created.position[1]).toBeGreaterThanOrEqual(-180);
    expect(created.position[1]).toBeLessThan(180);
    expect((await routeDrawing(page)).lines).toEqual([]);
    await expect(page.locator("dialog")).toHaveCount(0);
    await button(page, "Delete Route").click();
    await expect(picker(page).locator("option")).toHaveCount(1);
    await button(page, "Undo").click();
    await expect(markerFor(page, created.id)).toHaveCount(1);
    await button(page, "Redo").click();
    await button(page, "Delete Route").click();
    await expect(page.getByText("This GPX has no routes.")).toBeVisible();
    await expect(button(page, "Save Copy")).toBeEnabled();
    await button(page, "Cancel").click();
    await expect.poll(() => page.evaluate(() => window.editorHarness.app.rendering.getSuppressionSnapshot())).toEqual([]);
    const appState = await page.evaluate(() => {
      const { app } = window.editorHarness;
      return { routes: app.domains.gpx.get(app.entries.list()[0].id).snapshot.data.routes,
        suppression: app.rendering.getSuppressionSnapshot() };
    });
    expect(appState).toEqual({ routes: [{ points: [] }], suppression: [] });
  });

  test(`selected Route marker drag previews and cancels safely (${renderer})`, async ({ page }) => {
    await start(page, renderer);
    const initial = await routeDrawing(page);
    const [a, b] = initial.markers.map(marker => marker.id);
    await markerFor(page, a).click();
    expect((await routeDrawing(page)).markers.map(marker => marker.drag)).toEqual([true, false]);
    async function begin() {
      const box = await markerFor(page, a).boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 35, y - 20, { steps: 4 });
      const preview = await routeDrawing(page);
      expect(preview.markers[0].position).not.toEqual(initial.markers[0].position);
      expect(preview.lines[0].positions[0]).toEqual(preview.markers[0].position);
      expect(preview.markers.find(marker => marker.id === b).position).toEqual(initial.markers[1].position);
      await expect(button(page, "Undo")).toBeDisabled();
    }

    for (const interrupt of ["pointercancel", "route", "tab", "panel"]) {
      await begin();
      if (interrupt === "pointercancel") {
        await markerFor(page, a).dispatchEvent("pointercancel", { bubbles: true, pointerId: 1, pointerType: "mouse" });
      } else if (interrupt === "route") {
        await picker(page).selectOption({ index: 1 });
      } else if (interrupt === "tab") {
        await tab(page, "Waypoints").evaluate(tab => tab.click());
      } else {
        await page.evaluate(() => window.closeEditorPanel());
      }
      await page.mouse.up();
      await page.evaluate(id => {
        const { map } = window.editorHarness;
        map.eachLayer(layer => { if (layer.getElement?.()?.dataset.routePointId === id) layer.fire("dragend", { distance: 35 }); });
      }, a);
      const restored = await routeDrawing(page);
      expect(restored.lines).toEqual(initial.lines);
      expect(restored.markers.map(marker => marker.position)).toEqual(initial.markers.map(marker => marker.position));
      if (interrupt === "route") await picker(page).selectOption({ index: 0 });
      if (interrupt === "tab") await tab(page, "Routes").click();
      if (interrupt === "panel") await button(page, "GPX Editor").click();
      await expect(button(page, "Undo")).toBeDisabled();
      await markerFor(page, a).click();
    }

    await begin();
    await page.mouse.up();
    const final = await routeDrawing(page);
    expect(final.lines[0].positions[0]).toEqual(final.markers[0].position);
    await expect(button(page, "Undo")).toBeEnabled();
    await button(page, "Undo").click();
    expect((await routeDrawing(page)).lines).toEqual(initial.lines);
    await expect(button(page, "Undo")).toBeDisabled();
    await button(page, "Redo").click();
    expect((await routeDrawing(page)).lines).toEqual(final.lines);
    await button(page, "Undo").click();
    await begin();
    await page.evaluate(() => window.editorHarness.app.unuse("x-gpx-editor"));
    await page.mouse.up();
    expect(await routeDrawing(page)).toEqual({ lines: [], markers: [] });
    expect(await page.evaluate(() => window.editorHarness.app.rendering.getSuppressionSnapshot())).toEqual([]);
  });
}

test.describe("Route touch gestures", () => {
  test.afterEach(logTouchUndoFailure);
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 900, height: 700 } });
  for (const renderer of ["svg", "canvas"]) {
    test(`pinch and native touchcancel discard Route preview (${renderer})`, async ({ page }) => {
      await start(page, renderer);
      const initial = await routeDrawing(page);
      const initialZoom = await page.evaluate(() => window.editorHarness.map.getZoom());
      const id = initial.markers[0].id;
      await markerFor(page, id).tap();
      const { client, send: dispatch, contact } = await routeTouch(page);
      const expectPreview = async () => {
        const preview = await routeDrawing(page);
        expect(preview.lines[0].positions[0]).not.toEqual(initial.lines[0].positions[0]);
        expect(preview.lines[0].positions[0]).toEqual(preview.markers[0].position);
      };
      async function begin() {
        const a = await contact(markerFor(page, id));
        await dispatch("touchStart", [a]);
        for (const delta of [12, 25, 37]) {
          await dispatch("touchMove", [{ ...a, x: a.x + delta, y: a.y - delta }]);
        }
        await expectPreview();
        return { ...a, x: a.x + 37, y: a.y - 37 };
      }
      await begin();
      await dispatch("touchCancel", []);
      expect((await routeDrawing(page)).lines).toEqual(initial.lines);
      await expect(button(page, "Undo")).toBeDisabled();
      const a = await begin();
      const b = { x: a.x + 48, y: a.y + 46, id: 2 };
      const waitForZoomEnd = await watchZoomEnd(page);
      await dispatch("touchStart", [a, b]);
      expect((await routeDrawing(page)).lines).toEqual(initial.lines);
      for (const offset of [20, 38, 65]) {
        await dispatch("touchMove", [{ ...a, x: a.x - offset }, { ...b, x: b.x + offset }]);
      }
      await dispatch("touchEnd", []);
      await waitForZoomEnd();
      await expect.poll(() => page.evaluate(() => window.editorHarness.map.getZoom())).toBeGreaterThan(initialZoom);
      await expect(button(page, "Undo")).toBeDisabled();
      await page.evaluate(zoom => window.editorHarness.map.setView([35.68, 139.76], zoom, { animate: false }), initialZoom);
      const { x, y, id: touchId } = await contact(markerFor(page, id));
      await observeTouchUndo(markerFor(page, id));
      await dragTouch(client, { x, y }, { x: x + 37, y: y - 37 }, { id: touchId, beforeRelease: expectPreview });
      await expect(button(page, "Undo")).toBeEnabled();
      await button(page, "Undo").tap();
      expect((await routeDrawing(page)).lines).toEqual(initial.lines);
      await expect(button(page, "Undo")).toBeDisabled();
      await client.detach();
    });

    for (const pinch of [false, true]) {
      test(`pre-drag Route cancellation preserves draft, icon and Redo (${renderer}, pinch=${pinch})`, async ({ page }) => {
        const errors = [];
        page.on("pageerror", error => errors.push(error.stack));
        await page.route("**/plugins/x-gpx-editor/session.js", async route => {
          const response = await route.fetch();
          await route.fulfill({ response, body: (await response.text())
            .replace("export function createEditorSession(", "function createEditorSession(") +
            "\nexport { capture as createEditorSession }; function capture(options) { return window.routeSession = createEditorSession(options); }" });
        });
        await start(page, renderer);
        const initial = await routeDrawing(page);
        const id = initial.markers[0].id;
        const marker = markerFor(page, id);
        const waypoint = tab(page, "Waypoints");
        await waypoint.click();
        await button(page, "Add Waypoint").click();
        await button(page, "Undo").click();
        await tab(page, "Routes").click();
        await marker.tap();
        const originalDraft = await page.evaluate(() => window.routeSession.draft.routes);
        const { client, send, contact } = await routeTouch(page);
        const cancelled = async () => {
          expect.soft(errors).toEqual([]);
          const drawing = await routeDrawing(page);
          expect.soft(drawing.lines).toEqual(initial.lines);
          expect.soft(drawing.markers.map(({ position }) => position)).toEqual(initial.markers.map(({ position }) => position));
          expect.soft(await page.evaluate(() => window.routeSession.draft.routes)).toEqual(originalDraft);
          const offset = await marker.evaluate((icon, [lat, lon]) => {
            const { map } = window.editorHarness;
            const expected = map.latLngToContainerPoint([lat, lon]);
            const rect = icon.getBoundingClientRect(), bounds = map.getContainer().getBoundingClientRect();
            return [rect.x + rect.width / 2 - bounds.x - expected.x,
              rect.y + rect.height / 2 - bounds.y - expected.y];
          }, initial.markers[0].position);
          expect.soft(Math.abs(offset[0])).toBeLessThan(1);
          expect.soft(Math.abs(offset[1] + 15)).toBeLessThan(1); // The icon anchor is below its center.
          await expect.soft(button(page, "Undo")).toBeDisabled();
          await expect.soft(button(page, "Redo")).toBeEnabled();
        };
        const a = await contact(marker), b = { ...shift(a, 100), id: 2 };
        await send("touchStart", [a]);
        const waitForZoomEnd = pinch && await watchZoomEnd(page);
        await send("touchStart", [a, b]);
        const spread = pinch ? 50 : 0;
        if (pinch) {
          for (const dx of [14, 30, spread]) await send("touchMove", [shift(a, -dx), shift(b, dx)]);
        }
        // A nonempty touchEnd names the contact to release, leaving the other down.
        await send("touchEnd", [shift(b, spread)]);
        if (waitForZoomEnd) await waitForZoomEnd();
        for (const dx of [14, 30, 46]) await send("touchMove", [shift(a, dx - spread, -16)]);
        await send("touchEnd", []);
        await cancelled();
        if (errors.length || test.info().errors.length) return;

        const c = await contact(marker);
        const d = { ...shift(c, 75), id: 2 };
        await send("touchStart", [c]);
        await send("touchStart", [c, d]);
        await send("touchEnd", [c]);
        await send("touchMove", [shift(d, 40)]);
        await send("touchEnd", []);
        if (!pinch) {
          // A mouse pointer is also primary. It must not replace the pending touch.
          await send("touchStart", [c]);
          await page.mouse.click(180, 490);
          await send("touchStart", [c, d]);
          await send("touchEnd", [d]);
          await send("touchMove", [shift(c, 40)]);
          await send("touchEnd", []);
          await cancelled();
        }
        await send("touchStart", [await contact(marker)]);
        await send("touchCancel", []);
        const captured = await contact(marker);
        await marker.evaluate(icon => icon.addEventListener("pointerdown", event => {
          window.routePointerId = event.pointerId;
        }, { once: true }));
        await send("touchStart", [captured]);
        await send("touchMove", [shift(captured, 1)]);
        await marker.evaluate(icon => icon.releasePointerCapture(window.routePointerId));
        await send("touchMove", [shift(captured, 6)]);
        await send("touchEnd", []);
        await cancelled();

        const blank = { x: 180, y: 490, id: 1 }, second = { ...shift(blank, 90), id: 2 };
        const zoom = await page.evaluate(() => window.editorHarness.map.getZoom());
        const mapZoomEnded = await watchZoomEnd(page);
        await send("touchStart", [blank]);
        await send("touchStart", [blank, second]);
        for (const dx of [18, 38, 65]) await send("touchMove", [shift(blank, -dx), shift(second, dx)]);
        await send("touchEnd", []);
        await mapZoomEnded();
        expect(await page.evaluate(() => window.editorHarness.map.getZoom())).toBeGreaterThan(zoom);
        const center = () => page.evaluate(() => window.editorHarness.map.getCenter());
        const beforePan = await center();
        await page.evaluate(() => {
          window.routePanEnded = false;
          window.editorHarness.map.once("moveend", () => { window.routePanEnded = true; });
        });
        await send("touchStart", [blank]);
        for (const dx of [18, 36, 64]) await send("touchMove", [shift(blank, dx, -22)]);
        await send("touchEnd", []);
        // Leaflet can schedule inertial pan after touchEnd returns.
        await page.waitForFunction(() => window.routePanEnded);
        expect(await center()).not.toEqual(beforePan);
        await page.evaluate(() => window.editorHarness.map.setView([35.68, 139.76], 15, { animate: false }));
        await cancelled();

        const mouse = await contact(marker);
        await page.mouse.move(mouse.x, mouse.y);
        await page.mouse.down();
        await page.mouse.move(mouse.x + 35, mouse.y - 22, { steps: 4 });
        await page.mouse.up();
        await expect(button(page, "Undo")).toBeEnabled();
        await button(page, "Undo").click();
        await cancelled();
        await client.detach();
      });
    }

    for (const group of ["selection", "Save Copy", "Cancel", "unuse", "destroy"]) {
      test(`Route touch input is released on ${group} (${renderer})`, async ({ page }) => {
        const errors = [];
        page.on("pageerror", error => errors.push(error.stack));
        await instrumentPointerListeners(page);
        for (const preview of [false, true]) {
          await test.step(preview ? "during preview" : "before dragstart", async () => {
            await start(page, renderer);
            const [id, nextId] = (await routeDrawing(page)).markers.map(marker => marker.id);
            const marker = markerFor(page, id);
            const idleListeners = await pointerBaseline(page);
            const { client, send, contact } = await routeTouch(page);
            let committedPoint = first;
            if (group === "Save Copy" && preview) {
              await marker.tap();
              const start = await contact(marker);
              await send("touchStart", [start]);
              await send("touchMove", [shift(start, 22, -12)]);
              await send("touchEnd", []);
              const [lat, lon] = (await routeDrawing(page)).markers.find(marker => marker.id === id).position;
              expect([lat, lon]).not.toEqual([first.lat, first.lon]);
              committedPoint = { ...first, lat, lon };
              await expect(button(page, "Undo")).toBeEnabled();
              await button(page, "Undo").click();
              await button(page, "Redo").click();
            }
            const initial = await routeDrawing(page);
            const interruptions = group === "selection" ? ["point", "route", "tab", "panel"] : [group];
            for (const end of interruptions) {
              await rowControl(rowFor(page, id), /Select route point/).click();
              await expect(marker).toHaveAttribute("aria-pressed", "true");
              const selectedListeners = await pointerBaseline(page);
              expect(selectedListeners).toBeGreaterThan(idleListeners);
              await page.evaluate(id => {
                const { map } = window.editorHarness;
                map.eachLayer(layer => {
                  if (layer.getElement?.()?.dataset.routePointId === id) window.interruptedRouteMarker = layer;
                });
              }, id);
              const a = await contact(marker);
              await send("touchStart", [a]);
              if (preview) await send("touchMove", [shift(a, 35, -20)]);
              expect(await pointerBaseline(page)).toBeGreaterThan(selectedListeners);
              const during = await routeDrawing(page);
              expect(during.lines[0].positions[0]).toEqual(preview ? during.markers[0].position : initial.markers[0].position);
              if (preview) expect(during.lines).not.toEqual(initial.lines);

              if (end === "point") await rowControl(rowFor(page, nextId), /Select route point/).evaluate(el => el.click());
              else if (end === "route") await picker(page).selectOption({ index: 1 });
              else if (end === "tab") await tab(page, "Waypoints").evaluate(el => el.click());
              else if (end === "panel") await page.evaluate(() => window.closeEditorPanel());
              else if (end === "Save Copy") {
                await button(page, "Save Copy").evaluate(el => el.click());
                await expect(button(page, "Start Edit")).toBeEnabled();
              } else if (end === "Cancel") await button(page, "Cancel").evaluate(el => el.click());
              else if (end === "unuse") await page.evaluate(() => window.editorHarness.app.unuse("x-gpx-editor"));
              else await page.evaluate(() => window.editorHarness.destroy());

              await send("touchMove", [shift(a, 46, -20)]);
              await send("touchEnd", []);
              const enabled = () => page.evaluate(() => window.interruptedRouteMarker.dragging?.enabled() ?? false);
              expect(await enabled()).toBe(false);
              await page.evaluate(() => window.interruptedRouteMarker.fire("dragend", { distance: 35 }));
              expect(await enabled()).toBe(false);
              const count = await pointerBaseline(page);
              if (group === "selection") {
                expect(count).toBe(end === "point" ? selectedListeners : idleListeners);
                const drawing = await routeDrawing(page);
                expect(drawing.lines.map(line => line.positions)).toEqual(initial.lines.map(line => line.positions));
                expect(drawing.markers.map(marker => marker.position)).toEqual(initial.markers.map(marker => marker.position));
                if (end === "route") await picker(page).selectOption({ index: 0 });
                if (end === "tab") await tab(page, "Routes").click();
                if (end === "panel") await button(page, "GPX Editor").click();
                await expect(button(page, "Undo")).toBeDisabled();
              } else {
                expect(count).toBeLessThanOrEqual(idleListeners);
                expect(await routeDrawing(page)).toEqual({ lines: [], markers: [] });
                if (end !== "destroy") {
                  expect(await page.evaluate(() => window.editorHarness.app.rendering.getSuppressionSnapshot())).toEqual([]);
                }
              }
              if (end === "Save Copy") {
                const documents = await page.evaluate(() => {
                  const { app } = window.editorHarness;
                  return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
                });
                expect(documents.map(document => document.name)).toEqual(["Route UI.gpx", "Route UI (edited).gpx"]);
                expect(documents[0].routes[0].points[0]).toEqual(first);
                expect(documents[1].routes[0].points[0]).toEqual(committedPoint);
              }
              expect(errors).toEqual([]);
            }
            await client.detach();
          });
        }
      });
    }
  }
});

test("Save Copy distinguishes the last point, the last Route and the last GPX feature", async ({ page }) => {
  await start(page, "svg", {
    name: "Deletion.gpx",
    routes: [{ name: "Last route", points: [first] }],
    waypoints: source.waypoints,
  });
  async function saveCopy() {
    await button(page, "Save Copy").click();
    await expect(button(page, "Start Edit")).toBeEnabled();
    return page.evaluate(() => {
      const { app } = window.editorHarness;
      return app.domains.gpx.getDocument(app.entries.list().at(-1).id).document;
    });
  }
  async function editCopy(copy) {
    await page.getByRole("combobox", { name: "GPX", exact: true }).selectOption({ label: copy.name });
    await button(page, "Start Edit").click();
  }

  await rowControl(rows(page).first(), /Select route point 1/).click();
  await button(page, "Delete Point").click();
  const emptyRoute = await saveCopy();
  expect(emptyRoute.routes).toEqual([{ name: "Last route", points: [] }]);
  expect(emptyRoute.waypoints).toHaveLength(1);

  await editCopy(emptyRoute);
  await button(page, "Delete Route").click();
  const withoutRoutes = await saveCopy();
  expect(withoutRoutes.routes).toEqual([]);
  expect(withoutRoutes.waypoints).toEqual(emptyRoute.waypoints);

  await editCopy(withoutRoutes);
  await tab(page, "Waypoints").click();
  await page.getByRole("button", { name: /Select waypoint 1/ }).click();
  await button(page, "Delete").click();
  const empty = await saveCopy();
  expect(empty).toEqual({
    name: "Deletion (edited) (edited) (edited).gpx", metadata: { timestamp: null },
    routes: [], tracks: [], waypoints: [],
  });
});

test("over-limit routes remain editable and exportable while standard Input applies its own limits", async ({ page }) => {
  const routes = [
    { name: "Long route", points: [first, ...Array.from({ length: 100 }, () => p(35.682, 139.762))] },
    ...Array.from({ length: 20 }, () => ({ points: [] })),
  ];
  const dialogs = [];
  page.on("dialog", async dialog => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await start(page, "svg", { name: "Over limit.gpx", routes }, { maxRoutes: 20, maxRoutePointsPerRoute: 1 });
  await expect(button(page, "Add Route")).toBeDisabled();
  await expect(button(page, "Add Point")).toBeDisabled();
  await expect(page.getByText(/limited to 20 routes per GPX/)).toBeVisible();
  const lastRow = rows(page).last();
  await rowControl(lastRow, /Edit Longitude/).press("Enter");
  await page.getByRole("textbox", { name: "Longitude value" }).press("Tab");
  await expect(button(page, "Edit Point")).toBeFocused();
  await expect(button(page, "Undo")).toBeDisabled();
  const firstRow = rows(page).first();
  await rowControl(firstRow, /Select route point 1/).click();
  await button(page, "Move Down").click();
  await expect(rowControl(rows(page).nth(1), /Edit Name: First/)).toBeVisible();
  await button(page, "Delete Point").click();
  await expect(rows(page)).toHaveCount(100);
  await expect(button(page, "Add Point")).toBeDisabled();
  await button(page, "Undo").click();
  await expect(rows(page)).toHaveCount(101);
  await button(page, "Redo").click();
  await expect(rows(page)).toHaveCount(100);
  await button(page, "Undo").click();

  await picker(page).selectOption({ index: 1 });
  await button(page, "Delete Route").click();
  await expect(picker(page).locator("option")).toHaveCount(20);
  await button(page, "Undo").click();
  await expect(picker(page).locator("option")).toHaveCount(21);
  await picker(page).selectOption({ index: 1 });
  await expect(button(page, "Add Point")).toBeEnabled();
  await button(page, "Add Point").click();
  await expect(button(page, "Add Point")).toBeDisabled();

  await picker(page).selectOption({ index: 0 });
  await rowControl(rows(page).nth(1), /Edit Name/).click();
  await page.getByRole("textbox", { name: "Name value" }).fill("Edited above the limit");
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  const saved = await page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.domains.gpx.getDocument(app.entries.list().at(-1).id).document;
  });
  expect(saved.name).toBe("Over limit (edited).gpx");
  expect(saved.routes).toHaveLength(21);
  expect(saved.routes[0].points).toHaveLength(101);
  expect(saved.routes[0].points.slice(0, 2)).toEqual([
    { ...p(35.682, 139.762), name: "", elevation: null, timestamp: null },
    { ...first, name: "Edited above the limit" },
  ]);
  expect(saved.routes[1].points).toHaveLength(1);

  await page.evaluate(() => window.editorHarness.app.use("x-gpx-export"));
  await button(page, "GPX export").click();
  await page.getByRole("combobox", { name: "Layer", exact: true }).selectOption({ label: saved.name });
  const pendingDownload = page.waitForEvent("download");
  await button(page, "Export GPX").click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe(saved.name);
  await expect(page.locator(".tilia-gpx-export-message")).toHaveText(`Downloaded ${saved.name}`);
  expect(dialogs).toEqual([]);
  const xml = await readFile(await download.path(), "utf8");

  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.waitForFunction(() => window.fixtureReady);
  const attempts = await page.evaluate(async ({ xml, name }) => {
    const results = [];
    for (const advisoryLimits of [undefined, { maxRoutes: 21 }, { maxRoutes: 21, maxRoutePointsPerRoute: 101 }]) {
      const app = window.lifecycle.create({
        plugins: [["tilia-gpx-domain", { advisoryLimits }], "tilia-gpx-input"],
      });
      try {
        await app.ready;
        const result = await app.load(new File([xml], name, { type: "application/gpx+xml" })).then(
          ({ entry }) => ({ document: app.domains.gpx.getDocument(entry.id).document }),
          error => ({ error: error.details?.handlerError?.message ?? error.message }),
        );
        results.push({ ...result, entries: app.entries.list().length });
      } finally {
        await app.destroy();
      }
    }
    return results;
  }, { xml, name: saved.name });
  expect(attempts).toEqual([
    { error: expect.stringMatching(/Too many GPX routes.*21 > 20/), entries: 0 },
    { error: expect.stringMatching(/Too many route points.*101 > 100/), entries: 0 },
    { document: saved, entries: 1 },
  ]);
});

test("Route controls explain zero and allow unlimited route counts", async ({ page }) => {
  await start(page, "svg", { name: "Zero.gpx", routes: [{ points: [] }] }, { maxRoutes: null, maxRoutePointsPerRoute: 0 });
  await expect(button(page, "Add Route")).toBeDisabled();
  await expect(button(page, "Add Point")).toBeDisabled();
  await expect(page.getByText(/requires room for its first point/)).toBeVisible();
  await expect(button(page, "Edit Route")).toBeEnabled();
});

test("Route Point dialog batches all fields, preserves unchanged legacy values and closes on destroy", async ({ page }) => {
  const legacy = { ...first, lon: 180 };
  await start(page, "svg", { name: "Legacy route.gpx", routes: [{ points: [legacy] }] });
  await rowControl(rows(page).first(), /Select route point 1/).click();
  const modal = dialog(page, "Edit Route Point");
  await button(page, "Edit Point").click();
  await modal.getByLabel("Name", { exact: true }).fill("New");
  await modal.getByRole("button", { name: "OK" }).click();
  await expect(rowControl(rows(page).first(), /Edit Longitude: 180/)).toBeVisible();
  await button(page, "Edit Point").click();
  for (const [field, value] of Object.entries({ Name: "All changed", Latitude: "30", Longitude: "100",
    Elevation: "85", "Date / Time": "", Description: "Other", Symbol: "Star" })) {
    await modal.getByLabel(field, { exact: true }).fill(value);
  }
  await modal.getByRole("button", { name: "OK" }).click();
  await button(page, "Undo").click();
  await expect(rowControl(rows(page).first(), /Edit Name: New/)).toBeVisible();
  expect((await routeDrawing(page)).markers[0].position).toEqual([legacy.lat, 180]);
  await button(page, "Redo").click();
  expect((await routeDrawing(page)).markers[0].position).toEqual([30, 100]);
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  const saved = await page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.domains.gpx.get(app.entries.list().at(-1).id).snapshot.data.routes[0].points[0];
  });
  expect(saved).toEqual({ name: "All changed", ...p(30, 100), elevation: 85, timestamp: null, description: "Other", symbol: "Star" });
  await button(page, "Start Edit").click();
  await expect(button(page, "Save Copy")).toBeEnabled();
  await rowControl(rows(page).first(), /Select route point 1/).click();
  await button(page, "Edit Point").click();
  await modal.getByLabel("Name", { exact: true }).fill("Discard");
  await modal.evaluate(dialog => dialog.close());
  await expect(modal).toHaveCount(0);
  await expect(rowControl(rows(page).first(), /Edit Name: First/)).toBeVisible();
  await button(page, "Edit Point").click();
  await modal.getByLabel("Name", { exact: true }).fill("Discard on destroy");
  await page.evaluate(() => window.editorHarness.destroy());
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(markers(page)).toHaveCount(0);
});
