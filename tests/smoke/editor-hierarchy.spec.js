import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

const point = (lat, lon, attributes = {}) => ({ lat, lon, ...attributes });
const center = point(35.68, 139.76);
const second = point(35.68, 139.762, { elevation: 8, timestamp: 1730615400737 });
const source = {
  name: "Survey.GPX",
  metadata: { name: "GPX metadata" },
  tracks: [
    { name: "Survey", description: "Original track", segments: [{ points: [] }, { points: [center, second] }] },
    { name: "Sibling", segments: [{ points: [point(35.677, 139.758), point(35.677, 139.762)] }] },
    { name: "Empty track", segments: [] },
  ],
  waypoints: [point(35.684, 139.759, { name: "Marker" })],
  routes: [{ name: "Route", points: [point(35.685, 139.758), point(35.685, 139.762)] }],
};

const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const picker = (page, kind) => page.getByRole("combobox", { name: `Draft ${kind}`, exact: true });
const rows = page => page.locator(".tilia-track-editor-inspector-row");
const handles = page => page.locator(".leaflet-partially-editable-polyline-point");
const rings = page => page.locator(".tilia-track-editor-selection-ring");

async function setup(page, { renderer = "svg", data = source, useExport = false, radius } = {}) {
  await page.route("**/plugins/x-track-editor/session.js", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("export function createEditorSession(", "function createEditorSession(");
    await route.fulfill({ response, body: body + `
      export function captureSession(options) {
        const createEntry = options.createEntry;
        return window.hierarchySession = createEditorSession({
          ...options,
          createEntry(...args) {
            if (window.failNextEditorSave) {
              window.failNextEditorSave = false;
              throw new Error("injected save failure");
            }
            return createEntry(...args);
          },
        });
      }
      export { captureSession as createEditorSession };
    ` });
  });
  await page.goto(`/tests/fixtures/editor.html?renderer=${renderer}`);
  await page.waitForFunction(() => window.editorHarness);
  return page.evaluate(async ({ data, useExport, radius }) => {
    const { app, map } = window.editorHarness;
    if (useExport) await app.use("x-gpx-export");
    if (radius !== undefined) {
      await app.unuse("x-track-editor");
      await app.use("x-track-editor", { editablePointRadius: radius });
    }
    const { id } = await app.domains.gpx.create(data);
    map.setView([35.68, 139.76], 16, { animate: false });
    return id;
  }, { data, useExport, radius });
}

function draft(page) {
  return page.evaluate(() => {
    const { name, metadata, tracks } = window.hierarchySession.draft;
    return { name, metadata, tracks };
  });
}

function segmentIds(page, trackIndex = 0) {
  return page.evaluate(index => window.hierarchySession.draft.tracks[index].segments.map(({ id }) => id), trackIndex);
}

async function start(page, tracks = false) {
  await button(page, "Track editor").click();
  await button(page, "Start Edit").click();
  await expect(button(page, "Save Copy")).toBeEnabled();
  if (tracks) await tab(page, "Tracks").click();
}

async function chooseTrackOnMap(page, lat) {
  await page.evaluate(lat => {
    const { map } = window.editorHarness;
    map.eachLayer(layer => {
      if (layer.getEditablePointRange && layer.getLatLngs()[0]?.lat === lat) {
        layer.fire("click", { latlng: layer.getLatLngs()[0] });
      }
    });
  }, lat);
}

test("entry and track dialogs edit exact names and normalized attributes through shared history", async ({ page }) => {
  const sourceId = await setup(page);
  const sharedName = "  Shared entry  ";
  const otherId = await page.evaluate(async name => {
    const { app } = window.editorHarness;
    return (await app.domains.gpx.create({ name, metadata: { name: "Other metadata" } })).id;
  }, sharedName);
  await start(page, true);
  const heading = page.locator(".tilia-editor-session-heading strong");
  const rename = button(page, "Edit GPX name");
  const undo = button(page, "Undo"), redo = button(page, "Redo");
  await expect(heading).toHaveText("Survey (edited).gpx");
  await expect(undo).toBeDisabled();
  await rename.click();
  const dialog = page.getByRole("dialog", { name: "Edit GPX name" });
  const name = dialog.getByLabel("Name", { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Survey (edited).gpx");
  await name.fill("   ");
  await button(dialog, "OK").click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toBeFocused();
  await name.fill(sharedName);
  await button(dialog, "OK").click();
  await expect(rename).toBeFocused();
  expect((await draft(page)).name).toBe(sharedName);

  // Record a Track patch without replacing either track controller or its editable layer.
  await picker(page, "track").selectOption({ label: "Survey" });
  await chooseTrackOnMap(page, center.lat);
  await page.evaluate(() => {
    const { map } = window.editorHarness;
    window.trackLayersBeforePatch = [];
    map.eachLayer(layer => { if (layer.getEditablePointRange) window.trackLayersBeforePatch.push(layer); });
  });
  const latitude = page.getByRole("spinbutton", { name: "Lat value" });
  await button(rows(page), /Edit Lat:/).click();
  await latitude.fill("");
  await rename.click();
  await expect(dialog).toHaveCount(0);
  await expect(latitude).toBeFocused();
  await latitude.press("Escape");

  const editTrack = button(page, "Edit Track");
  const trackDialog = page.getByRole("dialog", { name: "Edit Track" });
  await editTrack.click();
  await trackDialog.getByLabel("Name", { exact: true }).fill(" ");
  await trackDialog.getByLabel("Description", { exact: true }).fill("  Survey notes  ");
  await button(trackDialog, "OK").click();
  await expect(editTrack).toBeFocused();
  await expect(picker(page, "track").locator("option:checked")).toHaveText("(Untitled)");
  expect((await draft(page)).tracks[0]).not.toHaveProperty("name");
  expect((await draft(page)).tracks[0].description).toBe("Survey notes");
  await undo.click();
  await expect(picker(page, "track").locator("option:checked")).toHaveText("Survey");
  await editTrack.click();
  await button(trackDialog, "OK").click();
  await expect(redo).toBeEnabled();
  await editTrack.click();
  await trackDialog.getByLabel("Name", { exact: true }).fill("Discarded");
  await button(trackDialog, "Cancel").click();
  await expect(redo).toBeEnabled();
  expect(await page.evaluate(() => window.trackLayersBeforePatch.every(
    layer => window.editorHarness.map.hasLayer(layer)))).toBe(true);
  await undo.click();
  await expect(heading).toHaveText("Survey (edited).gpx");
  await rename.click();
  await button(dialog, "OK").click();
  await expect(redo).toBeEnabled();
  await redo.click();
  await redo.click();
  await expect(tab(page, "Tracks")).toHaveAttribute("aria-selected", "true");

  await page.evaluate(() => { window.failNextEditorSave = true; });
  await button(page, "Save Copy").click();
  await expect(button(page, "Save Copy")).toBeEnabled();
  expect((await draft(page)).name).toBe(sharedName);
  await expect(undo).toBeEnabled();
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  const docs = await page.evaluate(({ sourceId, otherId }) => {
    const { app } = window.editorHarness;
    const savedId = app.entries.list().at(-1).id;
    return [sourceId, otherId, savedId].map(id => ({ id, data: app.domains.gpx.getDocument(id).document }));
  }, { sourceId, otherId });
  expect(new Set(docs.map(({ id }) => id)).size).toBe(3);
  expect(docs[0].data).toMatchObject({ name: source.name, metadata: source.metadata, tracks: source.tracks });
  expect(docs[1].data).toMatchObject({ name: sharedName, metadata: { name: "Other metadata" } });
  expect(docs[2].data).toMatchObject({ name: sharedName, metadata: source.metadata });
  expect(docs[2].data.tracks[0].description).toBe("Survey notes");
  await button(page, "Create new GPX").click();
  await expect(heading).toHaveText("Untitled.gpx");
  await expect(undo).toBeDisabled();
  await expect(button(page, "Add Point")).toBeDisabled();
  await button(page, "Cancel").click();
  await expect(button(page, "Start Edit")).toBeFocused();
});

test("segment selectors, structural edits, and history preserve valid selection and unrelated layers", async ({ page }) => {
  await setup(page);
  await start(page, true);
  const track = picker(page, "track"), segment = picker(page, "segment");
  const [emptyId, lineId] = await segmentIds(page);
  await track.selectOption({ label: "Survey" });
  await expect(segment.locator("option")).toHaveText(["No segment selected", "Segment 1", "Segment 2"]);
  await segment.selectOption(emptyId);
  await expect(page.getByText("0 points in segment", { exact: true })).toBeVisible();
  await expect(page.getByText("This segment has no points.")).toBeVisible();
  await expect(button(page, "Add Point")).toBeEnabled();
  await expect(button(page, "Select area")).toBeDisabled();

  await chooseTrackOnMap(page, center.lat);
  await expect(segment).toHaveValue(lineId);
  await expect(rows(page)).toHaveCount(1);
  await chooseTrackOnMap(page, 35.677);
  await expect(track.locator("option:checked")).toHaveText("Sibling");
  await expect(segment).toHaveValue((await segmentIds(page, 1))[0]);
  await expect(handles(page)).toHaveCount(2);
  await page.evaluate(() => {
    const { map } = window.editorHarness;
    window.unrelatedHierarchyLayers = [];
    map.eachLayer(layer => {
      if (layer.getLatLngs?.()[0]?.lat === 35.677 ||
          layer.getElement?.()?.classList.contains("tilia-waypoint-marker") ||
          layer.options.className === "tilia-track-editor-draft-route") window.unrelatedHierarchyLayers.push(layer);
    });
  });
  await track.selectOption({ label: "Survey" });
  await expect(handles(page)).toHaveCount(0);
  await expect(rings(page)).toHaveCount(0);
  await segment.selectOption(emptyId);
  await button(page, "Delete Segment").click();
  await expect(segment).toHaveValue(lineId);
  await expect(rows(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(segment).toHaveValue(lineId);
  expect(await segmentIds(page)).toEqual([emptyId, lineId]);
  await button(page, "Add Segment").click();
  const added = (await draft(page)).tracks[0].segments.at(-1);
  expect(added.points).toHaveLength(2);
  expect(added.points.every(point => point.elevation === null && point.timestamp === null)).toBe(true);
  await expect(segment).toHaveValue(added.id);
  await button(page, "Undo").click();
  await expect(segment).toHaveValue(lineId);
  await button(page, "Redo").click();
  await expect(segment).toHaveValue(lineId);
  expect((await draft(page)).tracks[0].segments.at(-1)).toEqual(added);
  expect(await page.evaluate(() => window.unrelatedHierarchyLayers.length >= 3 &&
    window.unrelatedHierarchyLayers.every(layer => window.editorHarness.map.hasLayer(layer)))).toBe(true);

  await track.selectOption({ label: "Empty track" });
  await expect(segment).toBeDisabled();
  await button(page, "Add Segment").click();
  await expect(segment.locator("option:checked")).toHaveText("Segment 1");
  await button(page, "Delete Segment").click();
  await expect(track.locator("option:checked")).toHaveText("Empty track");
  expect((await draft(page)).tracks[2].segments).toEqual([]);
  await button(page, "Add Track").click();
  await expect(segment.locator("option:checked")).toHaveText("Segment 1");
  expect((await draft(page)).tracks.at(-1).segments[0].points).toHaveLength(2);

  // The added controls remain reachable in a short embedded map.
  await page.locator("#map").evaluate(node => { node.style.height = "330px"; });
  await expect(button(page, "Add Point")).toBeEnabled();
  await button(page, "Add Point").click();
  await expect(rows(page)).toHaveCount(1);
  await button(page, "Delete 1 point").click();
  await expect(rows(page)).toHaveCount(0);
  await button(page, "Cancel").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
});

for (const renderer of ["svg", "canvas"]) {
  for (const initialPoints of [[], [point(35.681, 139.757)], [point(35.681, 139.757), second]]) {
    test(`Add Point starts local editing from a selector-only segment with ${initialPoints.length} points (${renderer})`, async ({ page }) => {
      const data = { name: "Track.gpx", tracks: [{ name: "Track", segments: [{ points: initialPoints }] }] };
      await setup(page, { renderer, data, radius: 0 });
      await start(page, true);
      await picker(page, "track").selectOption({ label: "Track" });
      const segment = picker(page, "segment");
      await segment.selectOption({ label: "Segment 1" });
      const segmentId = await segment.inputValue();
      const snapshot = async () => (await draft(page)).tracks[0].segments[0].points;
      const view = () => page.evaluate(() => {
        const { map } = window.editorHarness;
        return { center: map.getCenter(), zoom: map.getZoom() };
      });
      const before = await snapshot();
      const beforeView = await view();
      await expect(handles(page)).toHaveCount(0);
      await button(page, "Add Point").click();
      const added = (await snapshot()).at(-1);
      expect(added).toMatchObject(center);
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page)).toHaveAttribute("data-point-id", added.id);
      await expect(rings(page)).toHaveCount(1);
      await expect(handles(page)).toHaveCount(1, { timeout: 2500 });
      expect(await view()).toEqual(beforeView);

      // Close keeps the live session. Reopening should not install another handle.
      const handle = await handles(page).elementHandle();
      await button(page, "Close").click();
      await expect(handles(page)).toHaveCount(1);
      await button(page, "Track editor").click();
      await expect(handles(page)).toHaveCount(1);
      expect(await handle.evaluate(node => node.isConnected)).toBe(true);
      await expect(segment).toHaveValue(segmentId);
      await expect(rows(page)).toHaveAttribute("data-point-id", added.id);
      const box = await handles(page).boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 24, y + 16, { steps: 5 });
      await page.mouse.up();
      const moved = (await snapshot()).at(-1);
      expect(moved.id).toBe(added.id);
      expect(moved.lat).not.toBe(added.lat);
      expect(moved.lon).not.toBe(added.lon);
      expect((await snapshot()).slice(0, -1)).toEqual(before);

      const undo = button(page, "Undo"), redo = button(page, "Redo");
      await undo.click();
      expect(await snapshot()).toEqual([...before, added]);
      await undo.click();
      expect(await snapshot()).toEqual(before);
      await expect(undo).toBeDisabled();
      await redo.click();
      expect(await snapshot()).toEqual([...before, added]);
      if (before.length === 0) await expect(handles(page)).toHaveCount(0);
      await redo.click();
      expect(await snapshot()).toEqual([...before, moved]);
      await expect(redo).toBeDisabled();

      await page.evaluate(() => {
        window.editorHarness.map.eachLayer(layer => {
          if (layer.getEditablePointRange) layer.fire("click", { latlng: layer.getLatLngs().at(-1) });
        });
      });
      await expect(rows(page)).toHaveAttribute("data-point-id", added.id);
      await button(page, "Delete 1 point").click();
      expect(await snapshot()).toEqual(before);
      await expect(segment).toHaveValue(segmentId);
      if (before.length === 0) await expect(handles(page)).toHaveCount(0);
      await button(page, "Add Point").click();
      await expect(handles(page)).toHaveCount(1);
      await button(page, before.length === 2 ? "Save Copy" : "Cancel").click();
      await expect(button(page, "Start Edit")).toBeEnabled();
      await expect(handles(page)).toHaveCount(0);
      await expect(rings(page)).toHaveCount(0);
      await expect(page.locator('[data-tilia-map-band="modal"]')).toHaveCount(0);
    });
  }

  test(`Add Point skips local editing when the session ends during layer sync (${renderer})`, async ({ page }) => {
    const data = { name: "Track.gpx", tracks: [{ name: "Track", segments: [{ points: [] }] }] };
    await setup(page, { renderer, data });
    await start(page, true);
    await picker(page, "track").selectOption({ label: "Track" });
    await picker(page, "segment").selectOption({ label: "Segment 1" });
    await page.evaluate(() => {
      const { map } = window.editorHarness;
      const cancel = document.querySelector(".tilia-editor-cancel");
      window.appendSync = { loaded: 0, started: 0 };
      const cancelOnDraftLayer = ({ layer }) => {
        if (layer.options.className !== "tilia-track-editor-draft") return;
        map.off("layeradd", cancelOnDraftLayer);
        window.appendSync.loaded++;
        layer.on("editingstart", () => window.appendSync.started++);
        cancel.click();
      };
      map.on("layeradd", cancelOnDraftLayer);
    });
    await button(page, "Add Point").click();
    await expect(button(page, "Start Edit")).toBeEnabled();
    expect(await page.evaluate(() => window.appendSync)).toEqual({ loaded: 1, started: 0 });
    await expect(handles(page)).toHaveCount(0);
    await expect(rings(page)).toHaveCount(0);
    await expect(page.locator('[data-tilia-map-band="modal"]')).toHaveCount(0);
  });

  test(`appends at the map center and edits the exact duplicate by ID (${renderer})`, async ({ page }) => {
    const data = { name: "Track.gpx", tracks: [{ name: "Track", segments: [{ points: [] }] }] };
    await setup(page, { renderer, data, radius: 0 });
    await start(page, true);
    await picker(page, "track").selectOption({ label: "Track" });
    const segment = picker(page, "segment");
    await segment.selectOption({ label: "Segment 1" });
    const segmentId = await segment.inputValue();
    const add = button(page, "Add Point");
    const undo = button(page, "Undo"), redo = button(page, "Redo");
    const snapshot = async () => (await draft(page)).tracks[0].segments[0].points;
    const drawing = () => page.evaluate(() => {
      const sizes = [], { map } = window.editorHarness;
      let singletons = 0;
      map.eachLayer(layer => {
        if (layer.options.className === "tilia-track-editor-draft") sizes.push(layer.getLatLngs().length);
        if (layer.options.className === "tilia-track-editor-single-point") singletons++;
      });
      return { sizes, singletons };
    });
    await expect.poll(drawing).toEqual({ sizes: [], singletons: 0 });
    await add.click();
    const [first] = await snapshot();
    expect(first).toMatchObject({ ...center, elevation: null, timestamp: null });
    await expect.poll(drawing).toEqual({ sizes: [1], singletons: 0 });
    await expect(handles(page)).toHaveCount(1);
    await expect(rows(page)).toHaveCount(1);
    await expect(rings(page)).toHaveCount(1);
    await undo.click();
    await expect.poll(drawing).toEqual({ sizes: [], singletons: 0 });
    await expect(segment).toHaveValue(segmentId);
    await redo.click();
    expect(await snapshot()).toEqual([first]);
    await expect.poll(drawing).toEqual({ sizes: [1], singletons: 1 });

    await chooseTrackOnMap(page, center.lat);
    await expect(handles(page)).toHaveCount(1);
    await add.click();
    const [, duplicate] = await snapshot();
    expect(duplicate).toEqual({ ...first, id: duplicate.id });
    expect(duplicate.id).not.toBe(first.id);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toHaveAttribute("data-point-id", duplicate.id);
    expect(await page.evaluate(() => {
      const ranges = [];
      window.editorHarness.map.eachLayer(layer => {
        const range = layer.getEditablePointRange?.();
        if (range) ranges.push(range);
      });
      return ranges;
    })).toEqual([{ startIndex: 0, endIndex: 0 }]);
    await expect.poll(drawing).toEqual({ sizes: [2], singletons: 0 });
    await button(rows(page), /Edit Lon:/).click();
    const lon = page.getByRole("spinbutton", { name: "Lon value" });
    await lon.fill("139.761");
    await lon.press("Enter");
    expect(await snapshot()).toEqual([first, { ...duplicate, lon: 139.761 }]);
    await button(page, "Delete 1 point").click();
    expect(await snapshot()).toEqual([first]);
    await undo.click();
    expect(await snapshot()).toEqual([first, { ...duplicate, lon: 139.761 }]);

    await page.evaluate(() => { window.editorHarness.map.setView([35.68, 180.1], 16, { animate: false }); });
    await add.click();
    const third = (await snapshot()).at(-1);
    expect(third.lat).toBeCloseTo(center.lat);
    expect(third.lon).toBeGreaterThanOrEqual(-180);
    expect(third.lon).toBeLessThan(180);
    await expect(rows(page)).toHaveAttribute("data-point-id", third.id);
    await undo.click();
    await redo.click();
    expect((await snapshot()).at(-1)).toEqual(third);
    await expect.poll(drawing).toEqual({ sizes: [3], singletons: 0 });
  });
}

test("Save Copy, actual Export, and standard Input preserve empty Track and Segment structure", async ({ page }) => {
  const data = {
    name: "For export.gpx", metadata: { name: "Original metadata" },
    tracks: [
      { name: "Retained segment", segments: [{ points: [center] }, { points: [{ ...second, lat: 35.681 }] }] },
      { name: "Retained track", segments: [{ points: [] }] },
    ],
  };
  const sourceId = await setup(page, { data, useExport: true });
  await start(page, true);
  await chooseTrackOnMap(page, center.lat);
  await expect(handles(page)).toHaveCount(1);
  await handles(page).click({ button: "right" });
  await expect(handles(page)).toHaveCount(0);
  await expect(rings(page)).toHaveCount(0);
  await expect(picker(page, "segment").locator("option:checked")).toHaveText("Segment 1");
  await expect(button(page, "Add Point")).toBeEnabled();
  await picker(page, "track").selectOption({ label: "Retained track" });
  await picker(page, "segment").selectOption({ label: "Segment 1" });
  await button(page, "Delete Segment").click();
  await button(page, "Edit GPX name").click();
  const dialog = page.getByRole("dialog", { name: "Edit GPX name" });
  const filename = "Round trip.gpx";
  await dialog.getByLabel("Name", { exact: true }).fill(filename);
  await button(dialog, "OK").click();
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();

  await button(page, "Layers").click();
  await expect(button(page, "Retained track").first()).toBeVisible();
  for (const name of ["Fit Retained track", "Fit Segment #1 (0 points)"]) {
    const fitButtons = page.getByRole("button", { name, exact: true });
    await expect(fitButtons).toHaveCount(2);
    for (const fit of await fitButtons.all()) await expect(fit).toBeDisabled();
  }
  await button(page, "GPX export").click();
  await page.locator(".tilia-gpx-export-select").selectOption({ label: filename });
  const downloadPromise = page.waitForEvent("download");
  await button(page, "Export GPX").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(filename);
  const buffer = await readFile(await download.path());
  await page.locator('.tilia-file-import-control input[type="file"]').setInputFiles({
    name: filename, mimeType: "application/gpx+xml", buffer,
  });
  await expect.poll(() => page.evaluate(() => window.editorHarness.app.entries.list().length)).toBe(3);
  const [original, saved, imported] = await page.evaluate(sourceId => {
    const { app } = window.editorHarness;
    return [sourceId, ...app.entries.list().slice(-2).map(({ id }) => id)].map(id => app.domains.gpx.getDocument(id).document);
  }, sourceId);
  expect(original).toMatchObject(data);
  expect(saved.tracks[0].segments.map(({ points }) => points.length)).toEqual([0, 1]);
  expect(saved.tracks[1]).toEqual({ name: "Retained track", segments: [] });
  expect(saved.metadata).toEqual(original.metadata);
  expect(imported).toEqual(saved);
});
