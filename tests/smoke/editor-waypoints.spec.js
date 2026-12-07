import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { setTimeout as waitForInputInterval } from "node:timers/promises";
import { instrumentPointerListeners, pointerBaseline } from "../helpers/pointer-listeners.js";

const sourcePoint = {
  name: "Bridge", lat: 35.6801234567, lon: 139.7581234567,
  elevation: 12.25, timestamp: Date.parse("2024-04-05T07:08:09.737Z"),
  description: "Original description", symbol: "Bridge",
};
const original = {
  name: "Mixed.gpx",
  waypoints: [sourcePoint, { name: "Cafe", lat: 35.682, lon: 139.760 }],
  routes: [{ points: [{ lat: 35.684, lon: 139.757 }, { lat: 35.684, lon: 139.759 }] }],
  tracks: [{ name: "Walk", segments: [{ points: [{ lat: 35.678, lon: 139.758 }, { lat: 35.678, lon: 139.760 }] }] }],
};

const button = (page, name) => page.getByRole("button", { name, exact: true });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const markers = page => page.locator(".tilia-waypoint-marker");
const rows = page => page.locator(".tilia-waypoint-row[data-waypoint-id]");
const dialog = page => page.getByRole("dialog", { name: "Edit Waypoint" });

async function setup(page, renderer, source = null, { observeLeases = false } = {}) {
  await page.goto(`/tests/fixtures/editor.html?renderer=${renderer}`);
  await page.waitForFunction(() => !!window.editorHarness);
  const id = await page.evaluate(async ({ source, observeLeases }) => {
    const { app, map } = window.editorHarness;
    if (observeLeases) {
      await app.unuse("x-gpx-editor");
      const leases = window.waypointShutdownLeases = [];
      await app.use({ id: "x-waypoint-shutdown-probe", setup(context) {
        context.rendering.subscribeSuppression(records => leases.push(records.length));
      } });
      await app.use("x-gpx-editor");
    }
    const entry = source && await app.domains.gpx.create(source);
    map.setView([35.68, 139.76], 16, { animate: false });
    return entry?.id ?? null;
  }, { source, observeLeases });
  await button(page, "GPX Editor").click();
  await button(page, id ? "Start Edit" : "Create new GPX").click();
  await expect(button(page, "Save Copy")).toBeEnabled();
  return id;
}

test("display names survive selection, history, and export without becoming GPX data", async ({ page }) => {
  const track = (lat, name) => ({ name, segments: [{ points: [{ lat, lon: 139.758 }, { lat, lon: 139.76 }] }] });
  const sourceId = await setup(page, "svg", {
    name: "Feature names.gpx",
    tracks: [track(35.679), track(35.678, "Track #2"), track(35.677, "Track #2"), track(35.676, "")],
    waypoints: [
      { lat: 35.681, lon: 139.758 },
      { lat: 35.682, lon: 139.758, name: "Shared" },
      { lat: 35.683, lon: 139.758, name: "Shared" },
      { lat: 35.684, lon: 139.758, name: "" },
    ],
    routes: [{ points: [{ lat: 35.685, lon: 139.758 }] }],
  });
  const documents = () => page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
  });
  const [before] = await documents();
  const undo = button(page, "Undo"), redo = button(page, "Redo");
  await tab(page, "Tracks").click();
  const picker = page.getByRole("combobox", { name: "Draft track" });
  const options = picker.locator('option:not([value=""])');
  await expect(options).toHaveText(["(Untitled)", "Track #2", "Track #2", "(Untitled)"]);
  const editedId = await options.nth(1).getAttribute("value");
  const removedId = await options.nth(2).getAttribute("value");
  expect(removedId).not.toBe(editedId);
  await picker.selectOption(editedId);
  await page.evaluate(() => {
    window.editorHarness.map.eachLayer(layer => {
      if (!layer.getEditablePointRange || layer.getLatLngs()[0].lat !== 35.678) return;
      layer.fire("click", { latlng: layer.getLatLngs()[0] });
      layer.fire("pointchange", { index: 0, latlng: { lat: 35.6785, lng: 139.758 } });
    });
  });
  await expect(picker).toHaveValue(editedId);
  await picker.selectOption(removedId);
  await button(page, "Delete Track").click();
  await expect(options).toHaveText(["(Untitled)", "Track #2", "(Untitled)"]);
  await expect(options.nth(1)).toHaveAttribute("value", editedId);
  await undo.click();
  await expect(options.nth(2)).toHaveAttribute("value", removedId);
  await redo.click();
  await expect(options).toHaveText(["(Untitled)", "Track #2", "(Untitled)"]);

  await tab(page, "Waypoints").click();
  const nameCells = rows(page).getByRole("button", { name: /^Edit Name:/ });
  await expect(nameCells).toHaveText(["(Untitled)", "Shared", "Shared", "(Untitled)"]);
  await expect(button(page, "Select waypoint 1: (Untitled)")).toBeVisible();
  const waypointIds = await rows(page).evaluateAll(elements => elements.map(row => row.dataset.waypointId));
  await button(page, "Select waypoint 2: Shared").click();
  await expect(button(page, "Select waypoint 2: Shared")).toHaveAttribute("aria-pressed", "true");
  await nameCells.nth(1).click();
  const name = page.getByRole("textbox", { name: "Name value" });
  await name.fill("Renamed");
  await name.press("Enter");
  await expect(button(page, "Select waypoint 2: Renamed")).toHaveAttribute("aria-pressed", "true");
  await undo.click();
  await expect(nameCells).toHaveText(["(Untitled)", "Shared", "Shared", "(Untitled)"]);
  await redo.click();
  await expect(nameCells).toHaveText(["(Untitled)", "Renamed", "Shared", "(Untitled)"]);
  await undo.click();
  await button(page, "Select waypoint 3: Shared").click();
  await button(page, "Delete").click();
  await expect(nameCells).toHaveText(["(Untitled)", "Shared", "(Untitled)"]);
  await expect(rows(page).nth(1)).toHaveAttribute("data-waypoint-id", waypointIds[1]);
  await undo.click();
  await expect(rows(page).nth(2)).toHaveAttribute("data-waypoint-id", waypointIds[2]);
  await redo.click();
  await expect(nameCells).toHaveText(["(Untitled)", "Shared", "(Untitled)"]);

  await tab(page, "Routes").click();
  await expect(page.getByRole("combobox", { name: "Draft route" }).locator("option")).toHaveText(["(Untitled)"]);
  await tab(page, "Tracks").click();
  await expect(options).toHaveText(["(Untitled)", "Track #2", "(Untitled)"]);
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  const [original, copy] = await documents();
  expect(original).toEqual(before);
  expect(copy.tracks.map(({ name }) => name || null)).toEqual([null, "Track #2", null]);
  expect(copy.tracks.map(({ segments }) => segments[0].points[0].lat)).toEqual([35.679, 35.6785, 35.676]);
  expect(copy.waypoints).toEqual([before.waypoints[0], before.waypoints[1], before.waypoints[3]]);
  expect(copy.routes).toEqual(before.routes);

  await page.evaluate(() => window.editorHarness.app.use("x-gpx-export"));
  await button(page, "GPX export").click();
  await page.getByRole("combobox", { name: "Layer", exact: true }).selectOption({ label: copy.name });
  const download = page.waitForEvent("download");
  await button(page, "Export GPX").click();
  const xml = await readFile(await (await download).path(), "utf8");
  expect(xml).not.toContain("(Untitled)");
  expect(xml).toContain("<name>Track #2</name>");
  expect(xml).toContain("<name>Shared</name>");
});

function positions(page, id = null, recordUndoRead = false) {
  return page.evaluate(({ id, recordUndoRead }) => {
    const result = [];
    window.editorHarness.map.eachLayer(layer => {
      const element = layer.getElement?.();
      if (element?.classList.contains("tilia-waypoint-marker") && (!id || element.dataset.waypointId === id)) {
        const { lat, lng } = layer.getLatLng();
        result.push({ lat, lon: lng });
      }
    });
    if (recordUndoRead) window.__tiliaTouchUndo.state("coordinate.read", result);
    return result;
  }, { id, recordUndoRead });
}

// Temporary probe for the SVG pinch case on the investigation branch.
function installTouchUndoProbe() {
  const events = [];
  const windowErrors = new Set();
  let dropped = 0;
  const control = label => document.querySelector(`button[aria-label="${label}"]`);
  const probe = window.__tiliaTouchUndo = {
    active: false,
    mark(name, detail) {
      if (!probe.active) return;
      if (events.length === 96) {
        dropped++;
        return;
      }
      events.push({ ms: performance.now(), name, detail });
    },
    state(name, detail) {
      if (!probe.active) return;
      try {
        const { map } = window.editorHarness;
        const { draft, selectedWaypointId, history } = probe.session;
        const point = draft.waypoints.find(point => point.id === selectedWaypointId);
        let layer = null;
        map.eachLayer(item => {
          if (item.getElement?.()?.dataset.waypointId !== selectedWaypointId) return;
          const { lat, lng } = item.getLatLng();
          layer = [lat, lng];
        });
        probe.mark(name, {
          detail,
          history: history.diagnosticCounts(),
          draft: point ? [point.lat, point.lon] : null,
          layer,
          undoDisabled: control("Undo")?.disabled ?? null,
          redoDisabled: control("Redo")?.disabled ?? null,
        });
      } catch (error) {
        probe.mark("probe.error", String(error).slice(0, 200));
      }
    },
    arm() {
      const undo = control("Undo");
      const record = (name, event) => {
        const target = event.target.closest?.("button, [data-waypoint-id]") ?? event.target;
        probe.mark(name, {
          target: target.getAttribute?.("aria-label") ?? target.dataset?.waypointId ?? target.nodeName,
          undo: undo?.contains(event.target) ?? false,
          disabled: undo?.disabled ?? null,
          pointerType: event.pointerType,
          pointerId: event.pointerId,
          trusted: event.isTrusted,
          prevented: event.defaultPrevented,
          touches: event.touches?.length,
        });
      };
      for (const type of ["pointerdown", "pointerup", "pointercancel", "touchstart", "touchmove", "touchend", "touchcancel", "click"]) {
        document.addEventListener(type, event => record(`document.${type}`, event), { capture: true, passive: true });
      }
      undo?.addEventListener("click", event => record("undo.target.click", event), { capture: true, passive: true });
      window.addEventListener("error", event => {
        const message = event.message.slice(0, 200);
        if (windowErrors.has(message) || windowErrors.size >= 4) return;
        windowErrors.add(message);
        probe.mark("window.error", message);
      });
      probe.active = true;
    },
    finish() {
      probe.state("observation.end");
      probe.active = false;
      return { events, dropped };
    },
  };
}

async function logTouchUndo(page, node, before, actual, immediateError) {
  let browser;
  let timer;
  const observeFailure = immediateError && node.compareStart !== undefined;
  try {
    const observation = page.evaluate(async delay => {
      const probe = window.__tiliaTouchUndo;
      probe.mark("observation.begin");
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return probe.finish();
    }, observeFailure ? 1750 : 0);
    browser = observeFailure ? await Promise.race([observation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("diagnostic observation timed out")),
        Math.max(0, 1950 - (performance.now() - node.failure)));
    })]) : await observation;
  } catch (error) {
    browser = { error: String(error).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
  const repeat = test.info().repeatEachIndex;
  const json = JSON.stringify({ repeat, node, before, actual, immediatePassed: !immediateError, browser });
  const line = Buffer.byteLength(json) <= 20_000 ? json : JSON.stringify({ repeat, error: "diagnostic cap exceeded" });
  console.log(`TOUCH_UNDO ${line}`);
}

async function moveMarker(page, marker, { end = true } = {}) {
  const box = await marker.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 36, box.y + box.height / 2 - 22, { steps: 6 });
  if (end) await page.mouse.up();
}

for (const renderer of ["svg", "canvas"]) {
  test(`edits Waypoints and Tracks in one history (${renderer})`, async ({ page }) => {
    const sourceId = await setup(page, renderer, original);
    const undo = button(page, "Undo"), redo = button(page, "Redo");
    await tab(page, "Tracks").click();
    await page.evaluate(() => {
      const { map } = window.editorHarness;
      window.initialRoute = [];
      map.eachLayer(layer => {
        if (layer.options.className === "tilia-gpx-editor-draft-route" ||
            layer.options.icon?.options.className === "tilia-route-point-marker") window.initialRoute.push(layer);
        if (layer.getEditablePointRange) window.initialTrack = layer;
      });
      const track = window.initialTrack;
      track.fire("click", { latlng: track.getLatLngs()[0] });
      track.fire("pointchange", { index: 0, latlng: { lat: 35.677, lng: 139.758 } });
    });
    await tab(page, "Waypoints").click();
    await page.evaluate(() => {
      window.editorHarness.map.eachLayer(layer => {
        if (layer.options.className === "tilia-gpx-editor-draft") window.initialTrack = layer;
      });
    });
    const first = rows(page).nth(0), second = rows(page).nth(1);
    await first.getByRole("button", { name: /Select waypoint 1/ }).click();
    await expect(markers(page).first()).toHaveClass(/tilia-waypoint-selected/);
    await markers(page).nth(1).click();
    await expect(second.getByRole("button", { name: /Select waypoint 2/ })).toHaveAttribute("aria-pressed", "true");
    await button(page, "Add Waypoint").click();
    await expect(rows(page)).toHaveCount(3);
    await expect(markers(page).nth(2)).toHaveClass(/tilia-waypoint-selected/);
    await expect(positions(page)).resolves.toContainEqual({ lat: 35.68, lon: 139.76 });

    await first.getByRole("button", { name: /Edit Name:/ }).click();
    const name = page.getByRole("textbox", { name: "Name value" });
    await name.fill("Footbridge");
    await name.press("Enter");
    await expect(first.getByRole("button", { name: "Edit Name: Footbridge" })).toBeFocused();
    const originalRowId = await first.getAttribute("data-waypoint-id");
    await button(page, "Delete").click();
    await expect(rows(page)).toHaveCount(2);
    await undo.click();
    await expect(first).toHaveAttribute("data-waypoint-id", originalRowId);
    await expect(first).toContainText("Footbridge");
    await redo.click();
    await undo.click();

    expect(await page.evaluate(() => {
      const { map } = window.editorHarness;
      return [window.initialTrack, ...window.initialRoute].every(layer => map.hasLayer(layer));
    })).toBe(true);
    await tab(page, "Tracks").click();
    await button(page, "Delete Track").click();
    await undo.click();
    await undo.click(); // Rename
    await expect(tab(page, "Tracks")).toHaveAttribute("aria-selected", "true");
    await undo.click(); // Add waypoint
    await expect(markers(page)).toHaveCount(2);
    await undo.click(); // Move track point
    await expect(undo).toBeDisabled();
    const firstTrackLat = () => page.evaluate(() => {
      let lat;
      window.editorHarness.map.eachLayer(layer => {
        if (layer.options.className === "tilia-gpx-editor-draft") lat = layer.getLatLngs()[0].lat;
      });
      return lat;
    });
    await expect(firstTrackLat()).resolves.toBe(35.678);
    await tab(page, "Waypoints").click();
    await redo.click();
    await expect(firstTrackLat()).resolves.toBe(35.677);
    await redo.click();
    await redo.click();
    await redo.click();
    await expect(firstTrackLat()).resolves.toBeUndefined();
    await expect(first).toContainText("Footbridge");
    await expect(markers(page)).toHaveCount(3);
    await undo.click();
    await expect(button(page, "Edit")).toBeDisabled();
    const bridgeMarker = markers(page).and(page.locator(`[data-waypoint-id="${originalRowId}"]`));
    await bridgeMarker.dblclick();
    await expect(dialog(page)).toBeVisible();
    const form = dialog(page);
    await expect(form.getByLabel("Elevation")).toHaveValue("12.25");
    await expect(form.getByLabel("Description")).toHaveValue("Original description");
    await form.getByLabel("Name", { exact: true }).fill("Discarded");
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(button(page, "Edit")).toBeFocused();
    await button(page, "Edit").click();
    await form.getByLabel("Name", { exact: true }).fill("Also discarded");
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await expect(first).toContainText("Footbridge");

    await button(page, "Edit").click();
    await form.getByLabel("Name", { exact: true }).fill("River crossing");
    await form.getByLabel("Latitude", { exact: true }).fill("35.6811234567");
    await form.getByLabel("Longitude", { exact: true }).fill("139.7571234567");
    await form.getByLabel("Elevation").fill("");
    await form.getByLabel("Description").fill("First line\nSecond line");
    await form.getByLabel("Symbol").fill("Crossing");
    await form.getByRole("button", { name: "OK" }).click();
    await expect(redo).toBeDisabled();
    await undo.click();
    await expect(first).toContainText("Footbridge");
    expect((await positions(page, originalRowId))[0]).toEqual({ lat: sourcePoint.lat, lon: sourcePoint.lon });
    await redo.click();
    await expect(first).toContainText("River crossing");
    expect((await positions(page, originalRowId))[0]).toEqual({ lat: 35.6811234567, lon: 139.7571234567 });

    await moveMarker(page, bridgeMarker);
    const moved = (await positions(page, originalRowId))[0];
    expect(moved.lat).toBeGreaterThan(35.6811234567);
    await undo.click();
    expect((await positions(page, originalRowId))[0]).toEqual({ lat: 35.6811234567, lon: 139.7571234567 });
    await redo.click();
    expect((await positions(page, originalRowId))[0]).toEqual(moved);
    await button(page, "Save Copy").click();
    await expect(button(page, "Start Edit")).toBeEnabled();

    await page.evaluate(async () => {
      const { default: exportPlugin } = await import("/plugins/x-gpx-export/loader.js");
      await window.editorHarness.app.use(exportPlugin);
    });
    await button(page, "GPX export").click();
    await page.getByRole("combobox", { name: "Layer", exact: true }).selectOption({ label: "Mixed (edited).gpx" });
    const pending = page.waitForEvent("download");
    await button(page, "Export GPX").click();
    const downloaded = await pending;
    expect(downloaded.suggestedFilename()).toBe("Mixed (edited).gpx");
    const xml = await readFile(await downloaded.path(), "utf8");
    const saved = await page.evaluate(async ({ sourceId, xml }) => {
      const { app } = window.editorHarness;
      const copyId = app.entries.list().find(entry => entry.id !== sourceId).id;
      const copy = app.domains.gpx.getDocument(copyId).document;
      const source = app.domains.gpx.getDocument(sourceId).document;
      const { parseGpxText } = await import("/src/gpx/parse.js");
      const reloaded = await app.domains.gpx.create(parseGpxText(xml, { fileName: "Reimported.gpx" }));
      return { copy: copy.waypoints, source: source.waypoints[0],
        reloaded: app.domains.gpx.getDocument(reloaded.id).document.waypoints };
    }, { sourceId, xml });
    expect(saved.source).toEqual(sourcePoint);
    expect(saved.copy[0]).toEqual({
      ...moved, name: "River crossing", elevation: null, timestamp: sourcePoint.timestamp,
      description: "First line\nSecond line", symbol: "Crossing",
    });
    expect(saved.copy[2]).toEqual({ lat: 35.68, lon: 139.76, name: "Waypoint #3", elevation: null, timestamp: null });
    expect(saved.reloaded).toEqual(saved.copy);
    await page.evaluate(() => window.editorHarness.destroy());
  });
}

test("validates pending input across controls, preserves it across panel closure, and cancels gestures", async ({ page }) => {
  await instrumentPointerListeners(page);
  const sourceId = await setup(page, "svg", original);
  await tab(page, "Waypoints").click();
  const baseline = await pointerBaseline(page);
  const add = button(page, "Add Waypoint"), undo = button(page, "Undo"), redo = button(page, "Redo");
  await add.click();
  await add.click();
  await undo.click();
  const row = rows(page).first();
  await row.getByRole("button", { name: /Edit Longitude:/ }).click();
  const input = page.getByRole("textbox", { name: "Longitude value" });
  await input.fill("180");
  await page.keyboard.press("Enter");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  for (const action of [rows(page).nth(1).getByRole("button", { name: /Select waypoint 2/ }),
    add, button(page, "Edit"), button(page, "Delete"), tab(page, "Tracks"), undo, redo, button(page, "Save Copy")]) {
    await action.evaluate(element => element.click());
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("180");
    await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
    await expect(markers(page)).toHaveCount(3);
  }
  await markers(page).nth(1).click();
  await expect(row.getByRole("button", { name: /Select waypoint 1/ })).toHaveAttribute("aria-pressed", "true");
  const bridge = markers(page).first();
  expect(await bridge.evaluate(element => element.classList.contains("leaflet-marker-draggable"))).toBe(false);
  const before = await positions(page);
  await moveMarker(page, bridge);
  expect(await positions(page)).toEqual(before);
  const editor = button(page, "GPX Editor");
  await editor.click();
  await expect(tab(page, "Waypoints")).toHaveCount(0);
  await editor.click();
  await expect(input).toHaveValue("180");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(row.getByRole("button", { name: /Edit Longitude:/ })).toBeFocused();
  await expect(redo).toBeEnabled();

  await moveMarker(page, bridge, { end: false });
  expect(await positions(page)).not.toEqual(before);
  await tab(page, "Tracks").evaluate(element => element.click());
  await page.mouse.up();
  expect(await positions(page)).toEqual(before);
  await tab(page, "Waypoints").click();
  await expect(redo).toBeEnabled();
  await moveMarker(page, bridge, { end: false });
  await editor.evaluate(element => element.click());
  await page.mouse.up();
  await editor.click();
  expect(await positions(page)).toEqual(before);
  await expect(redo).toBeEnabled();

  await button(page, "Edit").click();
  await dialog(page).getByLabel("Description").fill("Discard when the panel closes");
  await editor.evaluate(element => element.click());
  await expect(dialog(page)).toHaveCount(0);
  await editor.click();
  await button(page, "Edit").click();
  await expect(dialog(page).getByLabel("Description")).toHaveValue(sourcePoint.description);
  await page.keyboard.press("Escape");
  await page.evaluate(async sourceId => {
    const { app, map } = window.editorHarness;
    const gpx = app.domains.gpx;
    map.eachLayer(layer => {
      if (layer.getElement?.()?.classList.contains("tilia-waypoint-selected")) window.oldWaypoint = layer;
    });
    await gpx.replaceData(sourceId, { waypoints: [{ lat: 1, lon: 2 }] }, { expectedRevision: gpx.get(sourceId).revision });
    await app.entries.remove(sourceId);
  }, sourceId);
  expect(await positions(page)).toEqual(before);
  await button(page, "Delete").click();
  await page.evaluate(() => window.oldWaypoint.fire("dragend").fire("click"));
  await expect(button(page, "Edit")).toBeDisabled();
  await expect(markers(page)).toHaveCount(2);
  await undo.click();
  await expect(markers(page)).toHaveCount(3);
  expect(await page.evaluate(() => window.nativePointerCount())).toBe(baseline);
  await button(page, "Cancel").click();
  await expect(markers(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.editorHarness.app.rendering.getSuppressionSnapshot())).toEqual([]);
  await page.evaluate(() => window.editorHarness.destroy());
});

test("adds from an empty draft at the antimeridian and saves after removing its last waypoint", async ({ page }) => {
  await setup(page, "canvas");
  await tab(page, "Waypoints").click();
  const setCenter = lon => page.evaluate(lon => {
    window.editorHarness.map.setView([35.68, lon], 5, { animate: false });
  }, lon);
  const longitude = () => page.evaluate(() => window.editorHarness.map.getCenter().lng);
  await setCenter(180.1);
  await button(page, "Add Waypoint").click();
  expect((await positions(page))[0].lon).toBeLessThan(180);
  expect((await positions(page))[0].lon).toBeGreaterThan(179.9);
  expect(await longitude()).toBeCloseTo(180.1);
  const east = (await positions(page))[0];
  await moveMarker(page, markers(page).first());
  const dragged = (await positions(page))[0];
  expect(dragged.lat).toBeGreaterThan(east.lat);
  expect(dragged.lon).toBe(east.lon);
  await button(page, "Undo").click();
  expect(await positions(page)).toEqual([east]);
  await button(page, "Undo").click();
  await setCenter(540.5);
  await button(page, "Add Waypoint").click();
  expect((await positions(page))[0].lon).toBeCloseTo(-179.5);
  expect(await longitude()).toBeCloseTo(-179.5);
  await expect(rows(page).first()).toContainText("Waypoint #1");

  await rows(page).first().getByRole("button", { name: /Edit Longitude:/ }).click();
  const input = page.getByRole("textbox", { name: "Longitude value" });
  await input.fill("-180");
  await input.press("Enter");
  expect((await positions(page))[0].lon).toBe(-180);
  await rows(page).first().getByRole("button", { name: /Edit Latitude:/ }).click();
  await page.getByRole("textbox", { name: "Latitude value" }).fill("34.125");
  await tab(page, "Tracks").click();
  expect(await positions(page)).toEqual([{ lat: 34.125, lon: -180 }]);
  await tab(page, "Waypoints").click();
  await button(page, "Edit").click();
  const form = dialog(page);
  await form.getByLabel("Latitude", { exact: true }).fill("91");
  await form.getByRole("button", { name: "OK" }).click();
  await expect(form.getByLabel("Latitude", { exact: true })).toBeFocused();
  await expect(form).toContainText("Enter a latitude");
  await form.getByLabel("Latitude", { exact: true }).fill("90");
  await form.getByLabel("Date / Time").fill("2026-11-29T19:00:09");
  await form.getByRole("button", { name: "OK" }).click();
  expect(await positions(page)).toEqual([{ lat: 90, lon: -180 }]);

  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  expect(await page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.domains.gpx.getDocument(app.entries.list()[0].id).document.waypoints[0];
  })).toEqual({ lat: 90, lon: -180, name: "Waypoint #1", elevation: null,
    timestamp: await page.evaluate(() => new Date("2026-11-29T19:00:09").getTime()) });

  await button(page, "Start Edit").click();
  await rows(page).first().getByRole("button", { name: /Select waypoint 1/ }).click();
  await button(page, "Delete").click();
  await expect(markers(page)).toHaveCount(0);
  await expect(button(page, "Save Copy")).toBeEnabled();
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  expect(await page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.domains.gpx.getDocument(app.entries.list().at(-1).id).document.waypoints;
  })).toEqual([]);
  await page.evaluate(() => window.editorHarness.destroy());
});

for (const termination of ["unuse", "destroy"]) {
  test(`withdraws an open Waypoint dialog and session on ${termination}`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await setup(page, "canvas", original);
    await tab(page, "Waypoints").click();
    await markers(page).first().click();
    await button(page, "Edit").click();
    await expect(dialog(page)).toBeVisible();
    await page.evaluate(async termination => {
      const { app, map } = window.editorHarness;
      let staleMarker;
      map.eachLayer(layer => {
        if (layer.getElement?.()?.classList.contains("tilia-waypoint-marker")) staleMarker = layer;
      });
      if (termination === "destroy") await app.destroy();
      else {
        await app.unuse("x-gpx-editor");
        if (app.rendering.getSuppressionSnapshot().length !== 0) throw new Error("Document lease leaked");
      }
      staleMarker.fire("dragend").fire("click");
    }, termination);
    await expect(dialog(page)).toHaveCount(0);
    await expect(markers(page)).toHaveCount(0);
    await expect(page.locator("[class*='editor-draft-pane'], [class*='editor-handles-pane']")).toHaveCount(0);
    expect(errors).toEqual([]);
    if (termination === "unuse") await page.evaluate(() => window.editorHarness.destroy());
  });
}

test.describe("touch waypoint editing", () => {
  test.use({ hasTouch: true });

  test("taps to select, discards a cancelled drag, and commits a completed drag", async ({ page }) => {
    await setup(page, "canvas", original);
    await tab(page, "Waypoints").tap();
    const marker = markers(page).first();
    await marker.tap();
    await expect(marker).toHaveClass(/tilia-waypoint-selected/);
    const before = await positions(page);
    const cdp = await page.context().newCDPSession(page);
    async function touchMove(finish) {
      const box = await marker.boundingBox();
      const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
      const dispatch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
      await dispatch("touchStart", [{ x, y }]);
      for (const offset of [12, 24, 36]) {
        await dispatch("touchMove", [{ x: x + offset, y: y - offset }]);
      }
      expect(await positions(page)).not.toEqual(before);
      await dispatch(finish, []);
    }
    await touchMove("touchCancel");
    expect(await positions(page)).toEqual(before);
    await expect(button(page, "Undo")).toBeDisabled();
    await touchMove("touchEnd");
    expect(await positions(page)).not.toEqual(before);
    await button(page, "Undo").tap();
    expect(await positions(page)).toEqual(before);
    await cdp.detach();
    await page.evaluate(() => window.editorHarness.destroy());
  });
});

test("preserves unchanged legacy longitude and timestamp when editing a waypoint name", async ({ page }) => {
  const point = { ...sourcePoint, lon: 180, timestamp: Date.parse("2024-04-05T07:08:00.737Z") };
  await setup(page, "svg", { name: "Legacy.gpx", waypoints: [point] });
  await tab(page, "Waypoints").click();
  await rows(page).first().getByRole("button", { name: /Select waypoint 1/ }).click();
  await button(page, "Edit").click();
  await dialog(page).getByLabel("Name", { exact: true }).fill("East edge");
  await dialog(page).getByRole("button", { name: "OK" }).click();
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  expect(await page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.domains.gpx.getDocument(app.entries.list().at(-1).id).document.waypoints[0];
  })).toEqual({ ...point, name: "East edge" });
  await page.evaluate(() => window.editorHarness.destroy());
});

test.describe("waypoint drag to pinch", () => {
  test.use({ hasTouch: true });

  for (const renderer of ["svg", "canvas"]) {
    test(`discards waypoint movement when a touch becomes a pinch (${renderer})`, async ({ page }) => {
      const diagnose = renderer === "svg" && process.env.TILIA_TOUCH_UNDO_DIAGNOSTICS === "1";
      // Run C first so one local execution exercises both frame callbacks.
      const conditions = ["C", "A", "B", "D"];
      const condition = diagnose ? conditions[test.info().repeatEachIndex % conditions.length] : null;
      const node = { startedAt: Date.now(), condition, dragMoves: 0 };
      if (diagnose) await page.addInitScript(installTouchUndoProbe);
      await setup(page, renderer, original);
      await tab(page, "Waypoints").tap();
      const marker = markers(page).first();
      await marker.tap();
      const before = await positions(page);
      const cdp = await page.context().newCDPSession(page);
      const dispatch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
      const zoom = () => page.evaluate(() => window.editorHarness.map.getZoom());
      const undo = button(page, "Undo");
      for (const preview of [false, true]) {
        await page.evaluate(() => window.editorHarness.map.setView([35.68, 139.76], 16, { animate: false }));
        const box = await marker.boundingBox();
        const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
        const previousZoom = await zoom();
        await page.evaluate(() => {
          window.pinchComplete = new Promise(resolve => window.editorHarness.map.once("zoomend", () => resolve()));
        });
        await dispatch("touchStart", [{ id: 1, x, y }]);
        const offset = preview ? 28 : 0;
        if (preview) {
          for (const step of [10, 20, offset]) {
            await dispatch("touchMove", [{ id: 1, x: x + step, y }]);
          }
          await expect.poll(() => positions(page)).not.toEqual(before);
        }
        await dispatch("touchStart", [{ id: 1, x: x + offset, y }, { id: 2, x: x + 95, y }]);
        for (const spread of [18, 36, 60, 90]) {
          await dispatch("touchMove", [{ id: 1, x: x + offset - spread, y }, { id: 2, x: x + 95 + spread, y }]);
        }
        await dispatch("touchEnd", []);
        await page.evaluate(() => window.pinchComplete);
        await expect.poll(zoom).toBeGreaterThan(previousZoom);
        expect(await positions(page)).toEqual(before);
        await expect(undo).toBeDisabled();
      }
      node.clockStart = performance.now();
      const browserClock = await page.evaluate(diagnose => {
        window.editorHarness.map.setView([35.68, 139.76], 16, { animate: false });
        if (diagnose) {
          window.__tiliaTouchUndo.arm();
          return performance.now();
        }
      }, diagnose);
      node.clockEnd = performance.now();
      node.browserClock = browserClock;
      const box = await marker.boundingBox();
      const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
      const move = (dx, dy) => {
        node.dragMoves++;
        return dispatch("touchMove", [{ x: x + dx, y: y + dy }]);
      };
      await dispatch("touchStart", [{ x, y }]);
      if (condition === "B" || condition === "D") {
        await move(12, -7);
        await waitForInputInterval(30);
        await move(24, -15);
        await waitForInputInterval(30);
      }
      await move(36, -22);
      if (condition === "A" || condition === "D") await waitForInputInterval(100);
      node.dragEndSend = performance.now();
      await dispatch("touchEnd", []);
      node.dragEndReturn = performance.now();
      await expect.poll(() => positions(page)).not.toEqual(before);
      if (diagnose) {
        let actual;
        try {
          if (condition === "C") {
            await page.evaluate(() => new Promise(resolve => {
              const probe = window.__tiliaTouchUndo;
              probe.mark("raf.begin");
              requestAnimationFrame(() => {
                probe.mark("raf.first");
                requestAnimationFrame(() => {
                  probe.mark("raf.second");
                  resolve();
                });
              });
            }));
          }
          node.tapStart = performance.now();
          await undo.tap();
          node.tapReturn = performance.now();
          actual = await positions(page, null, true);
          node.compareStart = performance.now();
          expect(actual).toEqual(before);
          node.compareEnd = performance.now();
        } catch (error) {
          node.failure = performance.now();
          await logTouchUndo(page, node, before, actual, error);
          throw error;
        }
        await logTouchUndo(page, node, before, actual);
      } else {
        await undo.tap();
        expect(await positions(page)).toEqual(before);
      }
      await expect(undo).toBeDisabled();
      await expect(button(page, "Redo")).toBeEnabled();
      await cdp.detach();
      await button(page, "Save Copy").tap();
      await expect(button(page, "Start Edit")).toBeEnabled();
      expect(await page.evaluate(() => {
        const { app } = window.editorHarness;
        return app.domains.gpx.getDocument(app.entries.list().at(-1).id).document.waypoints[0];
      })).toEqual(sourcePoint);
      await page.evaluate(() => window.editorHarness.destroy());
    });
  }
});

for (const renderer of ["svg", "canvas"]) {
  for (const failWithdrawal of [false, true]) {
    test(`waypoint addition interrupted by shutdown (${renderer}, failure=${failWithdrawal})`, async ({ page }) => {
      await setup(page, renderer, original, { observeLeases: true });
      await tab(page, "Waypoints").click();
      const result = await button(page, "Add Waypoint").evaluate(async (button, failWithdrawal) => {
        const { app, map } = window.editorHarness;
        const isDraft = layer => layer.options.pane?.includes("editor-draft") && layer.getIcon && layer.options.alt === "";
        const editorPanel = document.querySelector(".tilia-gpx-editor-panel");
        const mutations = new MutationObserver(() => {});
        mutations.observe(editorPanel, { childList: true, subtree: true });
        let marker, outcome, panelWrites;
        map.once("layeradd", ({ layer }) => {
          if (!isDraft(layer)) throw new Error("Expected a draft waypoint");
          marker = layer;
          mutations.takeRecords();
          if (failWithdrawal) {
            const remove = marker.remove;
            marker.remove = function () {
              marker.remove = remove;
              throw new Error("injected waypoint withdrawal failure");
            };
          }
          outcome = app.destroy().then(() => null, error => ({
            code: error.code,
            diagnostics: error.details.failures.map(({ cause }) => cause.code ?? cause.message),
          }));
        });
        button.click();
        panelWrites = mutations.takeRecords().length;
        mutations.disconnect();
        const failure = await outcome;
        const beforeLate = marker.getLatLng();
        marker.fire("click").fire("dragstart").fire("dragend");
        let leftovers = 0;
        map.eachLayer(layer => { if (isDraft(layer)) leftovers++; });
        return { failure, panelWrites, leftovers, beforeLate, afterLate: marker.getLatLng(),
          leases: window.waypointShutdownLeases,
          listeners: ["click", "dblclick", "dragstart", "dragend"].filter(type => marker.listens(type)),
          panes: Object.keys(map.getPanes()).filter(name => /editor-(draft|handles)/.test(name)) };
      }, failWithdrawal);
      expect(result.failure).toEqual(failWithdrawal ? {
        code: "APP_CLEANUP_FAILED", diagnostics: ["injected waypoint withdrawal failure"],
      } : null);
      expect(result).toMatchObject({
        leftovers: 0, panelWrites: 0, panes: [], leases: [0, 1, 0], listeners: [], afterLate: result.beforeLate,
      });
      await expect(markers(page)).toHaveCount(0);
      await expect(rows(page)).toHaveCount(0);
    });
  }

  test(`panel closure preserves valid waypoint input (${renderer})`, async ({ page }) => {
    await setup(page, renderer, original);
    await tab(page, "Waypoints").click();
    await rows(page).first().getByRole("button", { name: /Edit Name:/ }).click();
    const name = page.getByRole("textbox", { name: "Name value" });
    const editor = button(page, "GPX Editor");
    await name.fill("Pending name");
    for (const closer of [editor, button(page, "Close")]) {
      await closer.click();
      await expect(rows(page)).toHaveCount(0);
      await editor.click();
      await expect(name).toHaveValue("Pending name");
      await expect(name).toBeFocused();
      await expect(button(page, "Undo")).toBeDisabled();
    }
    await name.press("Enter");
    await expect(rows(page).first()).toContainText("Pending name");
    await button(page, "Undo").click();
    await expect(rows(page).first()).toContainText("Bridge");
    await expect(button(page, "Undo")).toBeDisabled();

    await rows(page).first().getByRole("button", { name: /Edit Longitude:/ }).click();
    const longitude = page.getByRole("textbox", { name: "Longitude value" });
    await longitude.fill("180");
    await longitude.press("Enter");
    await button(page, "Close").click();
    await editor.click();
    await expect(longitude).toHaveValue("180");
    await expect(longitude).toHaveAttribute("aria-invalid", "true");
    await expect(button(page, "Undo")).toBeDisabled();
    await longitude.press("Escape");
    await expect(rows(page).first().getByRole("button", { name: /Edit Longitude:/ })).toBeFocused();
    await page.evaluate(() => window.editorHarness.destroy());
  });

  test(`waypoint cell editing moves across rows and exits the table (${renderer})`, async ({ page }) => {
    await setup(page, renderer, original);
    await tab(page, "Waypoints").click();
    const row = rows(page).first();
    await row.getByRole("button", { name: /Edit Name:/ }).click();
    const name = page.getByRole("textbox", { name: "Name value" });
    await name.fill("Via Tab");
    await name.press("Tab");
    const latitude = page.getByRole("textbox", { name: "Latitude value" });
    const longitude = page.getByRole("textbox", { name: "Longitude value" });
    await expect(latitude).toBeFocused();
    expect(await latitude.evaluate(input => input.selectionEnd - input.selectionStart)).toBe(String(sourcePoint.lat).length);
    await expect(row).toContainText("Via Tab");
    await latitude.press("Shift+Tab");
    await expect(name).toBeFocused();
    await name.fill("Via Shift Tab");
    await name.press("Shift+Tab");
    await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel", { name: "Waypoints" })).toBeFocused();
    await row.getByRole("button", { name: /Edit Longitude:/ }).click();
    await longitude.press("Tab");
    await expect(name).toBeFocused();
    await expect(rows(page).last()).toHaveClass(/-selected/);
    await name.press("Shift+Tab");
    await expect(longitude).toBeFocused();
    await expect(row).toHaveClass(/-selected/);

    const last = rows(page).last();
    await last.getByRole("button", { name: /Edit Longitude:/ }).click();
    await longitude.fill("180");
    await longitude.press("Tab");
    await expect(longitude).toHaveAttribute("aria-invalid", "true");
    await expect(longitude).toBeFocused();
    await expect(button(page, "Save Copy")).toBeDisabled();
    await longitude.fill("139.761");
    await longitude.press("Tab");
    await expect(longitude).toHaveCount(0);
    await expect(last).toContainText("139.76100");
    expect(await page.evaluate(() => document.activeElement?.closest(".tilia-waypoint-list") == null)).toBe(true);
    await page.keyboard.press("Shift+Tab");
    await expect(last.getByRole("button", { name: /Edit Longitude:/ })).toBeFocused();
    await page.evaluate(() => window.editorHarness.destroy());
  });
}
