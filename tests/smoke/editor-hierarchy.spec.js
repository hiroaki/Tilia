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
const rows = page => page.locator(".tilia-gpx-editor-inspector-row");
const handles = page => page.locator(".leaflet-partially-editable-polyline-point");
const midpoints = page => page.locator(".leaflet-partially-editable-polyline-new-point");
const rings = page => page.locator(".tilia-gpx-editor-selection-ring");

async function setup(page, { renderer = "svg", data = source, useExport = false, radius } = {}) {
  await page.route("**/plugins/x-gpx-editor/session.js", async route => {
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
      await app.unuse("x-gpx-editor");
      await app.use("x-gpx-editor", { editablePointRadius: radius });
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
  await button(page, "GPX Editor").click();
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
          layer.options.className === "tilia-gpx-editor-draft-route") window.unrelatedHierarchyLayers.push(layer);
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
      await button(page, "GPX Editor").click();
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
        if (layer.options.className !== "tilia-gpx-editor-draft") return;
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
        if (layer.options.className === "tilia-gpx-editor-draft") sizes.push(layer.getLatLngs().length);
        if (layer.options.className === "tilia-gpx-editor-single-point") singletons++;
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
  for (const tracks of await button(page, "Toggle Tracks").all()) await tracks.click();
  for (const track of await button(page, /^Toggle Retained (track|segment)$/).all()) await track.click();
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

const rangeInput = (page, field) => page.getByRole("textbox", { name: field, exact: true });
const pageStatus = page => page.locator(".tilia-editor-point-pages [role=status]");
const pointIds = page => rows(page).evaluateAll(elements => elements.map(row => row.dataset.pointId));

function rangeSource(count) {
  const points = Array.from({ length: count }, (_, index) =>
    point(35.68, 139.756 + 0.008 * index / Math.max(1, count - 1), {
      elevation: index / 10, timestamp: 1730615400737 + index,
    }));
  return { name: "Range.GPX", tracks: [{ name: "Range", segments: [
    { points }, { points: [] }, { points: [point(35.67, 139.76)] },
  ] }] };
}

async function selectRange(page, start, count) {
  await rangeInput(page, "Start").fill(String(start));
  await rangeInput(page, "Count").fill(String(count));
  await button(page, "Select").click();
}

test("range validation, page boundaries, and segment-local form values", async ({ page }) => {
  await setup(page, { data: rangeSource(201) });
  await start(page, true);
  await picker(page, "track").selectOption({ label: "Range" });
  await picker(page, "segment").selectOption({ label: "Segment 2" });
  await expect(button(page, "Select")).toBeDisabled();
  await picker(page, "segment").selectOption({ label: "Segment 3" });
  await expect(rangeInput(page, "Start")).toHaveValue("1");
  await expect(rangeInput(page, "Count")).toHaveValue("1");
  await rangeInput(page, "Start").press("Enter");
  await expect(rows(page)).toHaveCount(1);
  await expect(rings(page)).toHaveCount(1);
  await expect(handles(page)).toHaveCount(1);
  await expect(midpoints(page)).toHaveCount(0);

  await picker(page, "segment").selectOption({ label: "Segment 1" });
  const ids = (await draft(page)).tracks[0].segments[0].points.map(p => p.id);
  for (const [first, count] of [[201, 1], [51, 99], [102, 100], [101, 101], [2, 200], [1, 201]]) {
    await selectRange(page, first, count);
    await expect(button(page, `Delete ${count} ${count === 1 ? "point" : "points"}`)).toBeEnabled();
    const editable = count + Number(count % 2 === 0 && first + count <= 201);
    await expect(rings(page)).toHaveCount(count);
    await expect(handles(page)).toHaveCount(editable);
    await expect(midpoints(page)).toHaveCount(editable - 1);
    expect(await pointIds(page)).toEqual(ids.slice(first - 1, first - 1 + Math.min(100, count)));
    if (count <= 100) await expect(pageStatus(page)).toBeHidden();
    else await expect(pageStatus(page)).toHaveText(`1–100 of ${count} selected`);
  }

  await page.evaluate(() => {
    const body = document.querySelector(".tilia-gpx-editor-inspector-rows tbody");
    const insert = body.insertBefore;
    window.peakTrackRows = 0;
    body.insertBefore = function (row, before) {
      const result = insert.call(this, row, before);
      window.peakTrackRows = Math.max(window.peakTrackRows, this.querySelectorAll("[data-point-id]").length);
      return result;
    };
  });
  await button(page, "Next").click();
  await expect(button(page, "Next")).toBeFocused();
  await button(page, "Next").click();
  await expect(button(page, "Previous")).toBeFocused();
  await expect(pageStatus(page)).toHaveText("201–201 of 201 selected");
  expect(await pointIds(page)).toEqual(ids.slice(200));
  expect(await page.evaluate(() => window.peakTrackRows)).toBe(100);

  for (const [first, count, field] of [
    ["", 1, "Start"], [0, 1, "Start"], [-1, 1, "Start"], [1.5, 1, "Start"],
    ["9007199254740992", 1, "Start"], [202, 1, "Start"], [201, 2, "Count"],
    [1, "", "Count"], [1, "9007199254740992", "Count"],
  ]) {
    await selectRange(page, first, count);
    await expect(rangeInput(page, field)).toBeFocused();
    await expect(rangeInput(page, field)).toHaveAttribute("aria-invalid", "true");
    await expect(pageStatus(page)).toHaveText("201–201 of 201 selected");
  }
  await rangeInput(page, "Start").fill("24");
  await rangeInput(page, "Count").fill("6");
  await expect(pageStatus(page)).toHaveText("201–201 of 201 selected");
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "Redo")).toBeDisabled();

  // The pending edit belongs to the old page even when Select displays another range.
  await button(rows(page).first(), /Edit Lat:/).click();
  await page.getByRole("spinbutton", { name: "Lat value" }).fill("35.681");
  await button(page, "Select").click();
  expect(await pointIds(page)).toEqual(ids.slice(23, 29));
  expect((await draft(page)).tracks[0].segments[0].points[200].lat).toBe(35.681);
  await button(page, "Undo").click();
  expect(await pointIds(page)).toEqual(ids.slice(23, 29));
  await expect(button(page, "Undo")).toBeDisabled();

  await tab(page, "Waypoints").click();
  await tab(page, "Tracks").click();
  await expect(rows(page)).toHaveCount(0);
  await expect(rangeInput(page, "Start")).toHaveValue("24");
  await picker(page, "segment").selectOption({ label: "Segment 2" });
  await expect(rangeInput(page, "Start")).toHaveValue("1");
  await expect(rangeInput(page, "Count")).toHaveValue("1");
});

test("paging commits cells by ID, restores pending input, and deletes the full selection", async ({ page }) => {
  const sourceId = await setup(page, { data: rangeSource(201) });
  await start(page, true);
  await picker(page, "track").selectOption({ label: "Range" });
  await picker(page, "segment").selectOption({ label: "Segment 1" });
  const original = (await draft(page)).tracks[0].segments[0].points;
  await selectRange(page, 1, 201);
  await button(page, "Next").click();
  const latitude = page.getByRole("spinbutton", { name: "Lat value" });
  await button(rows(page).first(), /Edit Lat:/).click();
  await latitude.fill("");
  await button(page, "Next").click();
  await expect(latitude).toHaveAttribute("aria-invalid", "true");
  await expect(latitude).toBeFocused();
  await button(page, "Select").click();
  await expect(latitude).toBeFocused();
  await expect(pageStatus(page)).toHaveText("101–200 of 201 selected");
  await latitude.fill("35.681");
  await button(page, "Close").click();
  await button(page, "GPX Editor").click();
  await expect(pageStatus(page)).toHaveText("101–200 of 201 selected");
  await expect(rangeInput(page, "Count")).toHaveValue("201");
  await expect(latitude).toHaveValue("35.681");
  await expect(rings(page)).toHaveCount(201);
  await expect(handles(page)).toHaveCount(201);

  await page.evaluate(() => { window.failNextEditorSave = true; });
  await button(page, "Save Copy").click();
  await expect(button(page, "Save Copy")).toBeEnabled();
  await expect(pageStatus(page)).toHaveText("101–200 of 201 selected");
  expect((await draft(page)).tracks[0].segments[0].points[100]).toEqual({ ...original[100], lat: 35.681 });
  expect(await pointIds(page)).toEqual(original.slice(100, 200).map(point => point.id));
  expect(await page.evaluate(() => [...window.hierarchySession.selection.pointIds])).toEqual(original.map(point => point.id));
  await expect(rings(page)).toHaveCount(201);
  await expect(handles(page)).toHaveCount(201);
  await expect(midpoints(page)).toHaveCount(200);
  await button(page, "Undo").click();
  expect((await draft(page)).tracks[0].segments[0].points).toEqual(original);
  await expect(pageStatus(page)).toHaveText("101–200 of 201 selected");

  await button(rows(page).last(), /Edit Time:/).focus();
  await expect(rings(page)).toHaveCount(201);
  await expect(handles(page)).toHaveCount(201);
  await expect(page.locator(".tilia-gpx-editor-selection-ring-focused")).toHaveCount(1);
  await page.getByRole("button", { name: /Edit Time:/ }).last().press("Enter");
  await page.getByLabel("Time value", { exact: true }).press("Tab");
  await expect(button(page, "Previous")).toBeFocused();
  await expect(pageStatus(page)).toHaveText("101–200 of 201 selected");

  await button(rows(page).first(), /Edit Lat:/).click();
  await latitude.fill("35.682");
  await button(page, "Next").click();
  await expect(pageStatus(page)).toHaveText("201–201 of 201 selected");
  const edited = original.map((p, index) => index === 100 ? { ...p, lat: 35.682 } : p);
  expect((await draft(page)).tracks[0].segments[0].points).toEqual(edited);
  await button(page, "Delete 201 points").click();
  const empty = (await draft(page)).tracks[0].segments[0];
  expect(empty.points).toEqual([]);
  await button(page, "Undo").click();
  expect((await draft(page)).tracks[0].segments[0]).toEqual({ ...empty, points: edited });
  await expect(rows(page)).toHaveCount(0);
  await button(page, "Redo").click();
  expect((await draft(page)).tracks[0].segments[0]).toEqual(empty);
  await button(page, "Add Point").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(handles(page)).toHaveCount(1);
  await selectRange(page, 1, 1);
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  await expect(handles(page)).toHaveCount(0);
  await expect(rings(page)).toHaveCount(0);
  const documents = await page.evaluate(originalId => {
    const { app } = window.editorHarness;
    const copyId = app.entries.list().find(({ id }) => id !== originalId).id;
    return [originalId, copyId].map(id => app.domains.gpx.getDocument(id).document.tracks[0].segments[0].points.length);
  }, sourceId);
  expect(documents).toEqual([201, 1]);
});

for (const renderer of ["svg", "canvas"]) {
  test(`range and rectangle share pages and keep their map behavior (${renderer})`, async ({ page }) => {
    await setup(page, { data: rangeSource(201), renderer, radius: 110 });
    await start(page, true);
    await chooseTrackOnMap(page, 35.68);
    await expect(handles(page)).toHaveCount(111);
    await expect(rings(page)).toHaveCount(1);
    const viewport = () => page.evaluate(() => {
      const { map } = window.editorHarness;
      const { lat, lng } = map.getCenter();
      return [lat, lng, map.getZoom()];
    });
    const initialView = await viewport();
    await page.evaluate(() => {
      const { map } = window.editorHarness;
      map.eachLayer(layer => {
        if (layer.getEditablePointRange && layer.getLatLngs().length === 201) window.rangeTrackLayer = layer;
      });
    });
    await button(page, "Select area").click();
    await selectRange(page, 202, 1);
    await expect(button(page, "Select area")).toHaveAttribute("aria-pressed", "true");
    await expect(handles(page)).toHaveCount(111);
    await selectRange(page, 1, 201);
    await expect(handles(page)).toHaveCount(201);
    await expect(rings(page)).toHaveCount(201);
    await expect(button(page, "Select area")).toHaveAttribute("aria-pressed", "false");
    await page.evaluate(() => window.editorHarness.map.fire("click"));
    await expect(button(page, "Delete 201 points")).toBeEnabled();
    const oldLayers = await page.evaluateHandle(() => {
      const { map } = window.editorHarness;
      const layers = [];
      map.eachLayer(layer => {
        const name = layer.options?.icon?.options?.className;
        if (name?.startsWith("leaflet-partially-editable-polyline-") ||
            name?.startsWith("tilia-gpx-editor-selection-ring")) layers.push(layer);
      });
      return layers;
    });
    await button(page, "Next").click();
    expect(await oldLayers.evaluate(layers => layers.length === 602 &&
      layers.every(layer => window.editorHarness.map.hasLayer(layer)))).toBe(true);
    await expect(rings(page)).toHaveCount(201);
    await expect(handles(page)).toHaveCount(201);
    await expect(midpoints(page)).toHaveCount(200);
    expect(await pointIds(page)).toEqual((await draft(page)).tracks[0].segments[0].points.slice(100, 200).map(point => point.id));
    expect(await page.evaluate(() => window.editorHarness.map.hasLayer(window.rangeTrackLayer))).toBe(true);
    expect(await viewport()).toEqual(initialView);
    await button(rows(page).first(), /Edit Lat:/).focus();
    await expect(page.locator(".tilia-gpx-editor-selection-ring-focused")).toHaveCount(1);
    expect(await oldLayers.evaluate(layers => layers.every(layer => window.editorHarness.map.hasLayer(layer)))).toBe(true);
    await chooseTrackOnMap(page, 35.68);
    await expect(rows(page)).toHaveCount(1);
    await expect(handles(page)).toHaveCount(111);

    await button(page, "Select area").click();
    const positions = await page.evaluate(() => {
      const { map } = window.editorHarness;
      const line = window.rangeTrackLayer.getLatLngs();
      return [line[0], line[110]].map(ll => map.latLngToContainerPoint(ll));
    });
    await page.mouse.move(positions[0].x - 7, positions[0].y - 7);
    await page.mouse.down();
    await page.mouse.move(positions[1].x + 7, positions[1].y + 7, { steps: 4 });
    await page.mouse.up();
    await expect(pageStatus(page)).toHaveText("1–100 of 111 selected");
    await expect(rings(page)).toHaveCount(111);
    await button(page, "Next").click();
    await expect(pageStatus(page)).toHaveText("101–111 of 111 selected");
    await expect(rows(page)).toHaveCount(11);
    await expect(rings(page)).toHaveCount(111);
    const countRingCreations = await page.evaluateHandle(() => {
      const { map } = window.editorHarness;
      let added = 0;
      map.on("layeradd", event => {
        if (event.layer.options?.icon?.options?.className?.includes("tilia-gpx-editor-selection-ring")) added++;
      });
      return { get added() { return added; } };
    });
    await page.setViewportSize({ width: 850, height: 250 });
    await button(page, "Previous").click();
    await expect(pageStatus(page)).toHaveText("1–100 of 111 selected");
    await expect(button(rows(page).first(), /Edit Lat:/)).toBeFocused();
    await expect(page.locator(".tilia-gpx-editor-selection-ring-focused")).toHaveCount(1);
    expect(await countRingCreations.evaluate(counter => counter.added)).toBe(0);
    await selectRange(page, 1, 201);
    await expect(handles(page)).toHaveCount(201);
    await button(page, "Cancel").click();
    await expect(handles(page)).toHaveCount(0);
    await expect(rings(page)).toHaveCount(0);
  });
}

test("short panel reveals the new page and focuses its first cell when paging controls are below it", async ({ page }) => {
  await page.setViewportSize({ width: 850, height: 250 });
  await setup(page, { data: rangeSource(201) });
  await start(page, true);
  await picker(page, "track").selectOption({ label: "Range" });
  await picker(page, "segment").selectOption({ label: "Segment 1" });
  await selectRange(page, 1, 201);
  await button(page, "Next").click();
  await expect(pageStatus(page)).toHaveText("101–200 of 201 selected");
  await expect(button(rows(page).first(), /Edit Lat:/)).toBeFocused();
  const scroller = page.locator(".tilia-gpx-editor-inspector-rows");
  expect(await scroller.evaluate(element => element.scrollTop)).toBe(0);
  await page.evaluate(() => window.editorHarness.destroy());
  await expect(rows(page)).toHaveCount(0);
  await expect(handles(page)).toHaveCount(0);
  await expect(midpoints(page)).toHaveCount(0);
  await expect(rings(page)).toHaveCount(0);
});

test("Structural Undo and Redo clear form selection and paging without replaying Start and Count", async ({ page }) => {
  await setup(page, { data: rangeSource(100) });
  await start(page, true);
  await picker(page, "track").selectOption({ label: "Range" });
  await picker(page, "segment").selectOption({ label: "Segment 1" });
  await button(page, "Add Point").click();
  const [addedId] = await pointIds(page);
  await selectRange(page, 1, 101);
  await button(page, "Next").click();
  expect(await pointIds(page)).toEqual([addedId]);
  await button(page, "Undo").click();
  await expect(pageStatus(page)).toBeHidden();
  await expect(rows(page)).toHaveCount(0);
  await expect(rings(page)).toHaveCount(0);
  await expect(button(page, "Delete points")).toBeDisabled();
  await expect(rangeInput(page, "Count")).toHaveValue("101");
  expect((await draft(page)).tracks[0].segments[0].points).toHaveLength(100);

  await selectRange(page, 1, 100);
  await button(page, "Redo").click();
  await expect(rows(page)).toHaveCount(0);
  await expect(rings(page)).toHaveCount(0);
  await expect(button(page, "Delete points")).toBeDisabled();
  await expect(rangeInput(page, "Count")).toHaveValue("100");
  const points = (await draft(page)).tracks[0].segments[0].points;
  expect(points.at(-1).id).toBe(addedId);
  await button(page, "Select").click();
  expect(await pointIds(page)).toEqual(points.slice(0, 100).map(point => point.id));
  await button(page, "Delete 100 points").click();
  expect((await draft(page)).tracks[0].segments[0].points.map(({ id }) => id)).toEqual([addedId]);
});

function activeRanges(page) {
  return page.evaluate(() => {
    const ranges = [];
    window.editorHarness.map.eachLayer(layer => {
      const range = layer.getEditablePointRange?.();
      if (range) ranges.push(range);
    });
    return ranges;
  });
}

async function dragMarker(page, marker, deltaY) {
  const box = await marker.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + deltaY, { steps: 5 });
  await page.mouse.up();
}

for (const renderer of ["svg", "canvas"]) {
  test(`form selection keeps stable IDs through map edits and bulk deletion (${renderer})`, async ({ page }) => {
    const data = rangeSource(12);
    data.tracks[0].segments[0].points[5] = { ...data.tracks[0].segments[0].points[1] };
    await setup(page, { renderer, data, radius: 0 });
    await start(page, true);
    await picker(page, "track").selectOption({ label: "Range" });
    await picker(page, "segment").selectOption({ label: "Segment 1" });
    const initial = (await draft(page)).tracks[0].segments[0].points;
    await selectRange(page, 6, 1);
    expect(await activeRanges(page)).toEqual([{ startIndex: 5, endIndex: 5 }]);
    expect(await pointIds(page)).toEqual([initial[5].id]);
    await dragMarker(page, handles(page).first(), -24);
    const moved = (await draft(page)).tracks[0].segments[0].points;
    expect(moved[5].lat).toBeGreaterThan(initial[5].lat);
    expect(moved[1]).toEqual(initial[1]);
    await button(page, "Undo").click();
    expect((await draft(page)).tracks[0].segments[0].points).toEqual(initial);

    await selectRange(page, 4, 4);
    await selectRange(page, 4, 4);
    const selected = initial.slice(3, 7).map(point => point.id);
    expect(await pointIds(page)).toEqual(selected);
    expect(await activeRanges(page)).toEqual([{ startIndex: 3, endIndex: 7 }]);
    await expect(rings(page)).toHaveCount(4);
    await expect(handles(page)).toHaveCount(5);
    await expect(midpoints(page)).toHaveCount(4);
    await dragMarker(page, midpoints(page).last(), 21);
    const withInsertion = (await draft(page)).tracks[0].segments[0].points;
    expect(withInsertion).toHaveLength(13);
    await expect(rows(page)).toHaveCount(0);
    await expect(rings(page)).toHaveCount(0);
    await expect(button(page, "Delete points")).toBeDisabled();
    await expect(handles(page)).toHaveCount(5);
    const insertedId = withInsertion.find(point => !initial.some(original => original.id === point.id)).id;
    await button(page, "Undo").click();
    expect((await draft(page)).tracks[0].segments[0].points).toEqual(initial);
    await expect(rows(page)).toHaveCount(0);
    await button(page, "Redo").click();
    expect((await draft(page)).tracks[0].segments[0].points).toEqual(withInsertion);
    await expect(rows(page)).toHaveCount(0);

    await button(page, "Select").click();
    expect(await pointIds(page)).toEqual(selected);
    await button(page, "Delete 4 points").click();
    const survivingIds = (await draft(page)).tracks[0].segments[0].points.map(point => point.id);
    expect(survivingIds).toEqual(withInsertion.map(point => point.id).filter(id => !selected.includes(id)));
    expect(survivingIds).toContain(initial[7].id);
    expect(survivingIds).toContain(insertedId);
    await expect(rings(page)).toHaveCount(0);
    await expect(handles(page)).toHaveCount(0);
    await button(page, "Undo").click();
    expect((await draft(page)).tracks[0].segments[0].points).toEqual(withInsertion);
    await expect(rows(page)).toHaveCount(0);

    await selectRange(page, 4, 4);
    await handles(page).first().click();
    expect(await pointIds(page)).toEqual([initial[3].id]);
    await expect(rings(page)).toHaveCount(1);
    await selectRange(page, 4, 1);
    await handles(page).click({ button: "right" });
    await expect(rows(page)).toHaveCount(0);
    await expect(handles(page)).toHaveCount(1);
    await page.evaluate(() => window.editorHarness.map.fire("click"));
    await expect(handles(page)).toHaveCount(0);
    await selectRange(page, 4, 4);
    await picker(page, "segment").selectOption({ label: "Segment 2" });
    await expect(handles(page)).toHaveCount(0);
    await expect(rings(page)).toHaveCount(0);
  });

  test(`rectangle uses form handles and plugin removal releases markers (${renderer})`, async ({ page }) => {
    await setup(page, { renderer, data: rangeSource(12), radius: 0 });
    await start(page, true);
    await picker(page, "track").selectOption({ label: "Range" });
    await picker(page, "segment").selectOption({ label: "Segment 1" });
    await selectRange(page, 4, 4);
    await button(page, "Select area").click();
    const [left, right] = await page.evaluate(() => {
      const { map } = window.editorHarness;
      let pixels;
      map.eachLayer(layer => {
        if (layer.getEditablePointRange?.()) {
          const points = layer.getLatLngs();
          pixels = [3, 7].map(index => map.latLngToContainerPoint(points[index]));
        }
      });
      return pixels;
    });
    await page.mouse.move(left.x - 6, left.y - 6);
    await page.mouse.down();
    await page.mouse.move(right.x + 6, right.y + 6, { steps: 4 });
    await page.mouse.up();
    await expect(button(page, "Delete 5 points")).toBeEnabled();
    await expect(rings(page)).toHaveCount(5);
    await expect(handles(page)).toHaveCount(5);
    expect(await activeRanges(page)).toEqual([{ startIndex: 3, endIndex: 7 }]);
    await tab(page, "Routes").click();
    await expect(handles(page)).toHaveCount(0);
    await expect(rings(page)).toHaveCount(0);
    await tab(page, "Tracks").click();
    await selectRange(page, 1, 12);
    const markers = await page.evaluateHandle(() => {
      const found = [];
      window.editorHarness.map.eachLayer(layer => {
        const icon = layer.options?.icon?.options?.className;
        if (icon?.startsWith("leaflet-partially-editable-polyline-") ||
            icon?.startsWith("tilia-gpx-editor-selection-ring")) found.push(layer);
      });
      return found;
    });
    await page.evaluate(() => window.editorHarness.app.unuse("x-gpx-editor"));
    await expect(handles(page)).toHaveCount(0);
    await expect(midpoints(page)).toHaveCount(0);
    await expect(rings(page)).toHaveCount(0);
    expect(await markers.evaluate(items => items.length === 35 && items.every(marker => {
      const { map } = window.editorHarness;
      return !map.hasLayer(marker) && !map.listens("zoom", marker.update, marker);
    }))).toBe(true);
  });
}

for (const renderer of ["svg", "canvas"]) {
  test(`form selection clears after deleting a vertex while map editing continues (${renderer})`, async ({ page }) => {
    await setup(page, { renderer, data: rangeSource(12), radius: 0 });
    await start(page, true);
    await picker(page, "track").selectOption({ label: "Range" });
    await picker(page, "segment").selectOption({ label: "Segment 1" });
    const initial = (await draft(page)).tracks[0].segments[0].points;
    const cases = [
      { start: 4, count: 5, handle: 0, removed: 3, bounds: [1, 5] },
      { start: 4, count: 5, handle: 4, removed: 7, bounds: [5, 9] },
      { start: 4, count: 5, handle: 2, removed: 5, bounds: [3, 7] },
      { start: 4, count: 4, handle: 4, removed: 7, bounds: [5, 9] },
      { start: 1, count: 3, handle: 0, removed: 0, bounds: [0, 1] },
      { start: 11, count: 2, handle: 1, removed: 11, bounds: [9, 10] },
    ];
    for (const { start, count, handle, removed, bounds } of cases) {
      await selectRange(page, start, count);
      if (removed === 3) {
        const ids = await pointIds(page);
        await button(rows(page).first(), /Edit Lat:/).click();
        const cell = page.getByRole("spinbutton", { name: "Lat value" });
        await cell.fill("");
        await handles(page).nth(handle).click({ button: "right" });
        expect(await pointIds(page)).toEqual(ids);
        expect((await draft(page)).tracks[0].segments[0].points).toEqual(initial);
        await expect(cell).toHaveAttribute("aria-invalid", "true");
        await cell.press("Escape");
      }
      await page.evaluate(() => {
        const { map } = window.editorHarness;
        const counts = window.handleCreations = { vertex: 0, midpoint: 0 };
        map.on("layeradd", window.recordHandles = ({ layer }) => {
          const icon = layer.options?.icon?.options?.className;
          if (icon === "leaflet-partially-editable-polyline-point") counts.vertex++;
          if (icon === "leaflet-partially-editable-polyline-new-point") counts.midpoint++;
        });
      });
      await handles(page).nth(handle).click({ button: "right" });
      const [startIndex, endIndex] = bounds;
      expect({
        ids: await pointIds(page),
        range: await activeRanges(page),
      }).toEqual({ ids: [], range: [{ startIndex, endIndex }] });
      await expect(rings(page)).toHaveCount(0);
      await expect(button(page, "Delete points")).toBeDisabled();
      await expect(pageStatus(page)).toBeHidden();
      await expect(rangeInput(page, "Start")).toHaveValue(String(start));
      await expect(rangeInput(page, "Count")).toHaveValue(String(count));
      expect(await page.evaluate(() => {
        window.editorHarness.map.off("layeradd", window.recordHandles);
        return window.handleCreations;
      })).toEqual({ vertex: endIndex - startIndex + 1, midpoint: endIndex - startIndex });
      const remaining = initial.filter((_, index) => index !== removed);
      expect((await draft(page)).tracks[0].segments[0].points).toEqual(remaining);
      if (removed === 3) {
        await dragMarker(page, handles(page).last(), -25);
        const moved = (await draft(page)).tracks[0].segments[0].points;
        expect(moved[endIndex].lat).toBeGreaterThan(remaining[endIndex].lat);
        expect(moved).toEqual(remaining.map((point, index) => index === endIndex
          ? { ...point, lat: moved[index].lat, lon: moved[index].lon } : point));
        await button(page, "Undo").click();
        expect((await draft(page)).tracks[0].segments[0].points).toEqual(remaining);
      }
      await button(page, "Undo").click();
      expect((await draft(page)).tracks[0].segments[0].points).toEqual(initial);
      await expect(rows(page)).toHaveCount(0);
      await expect(rings(page)).toHaveCount(0);
    }

    await page.evaluate(() => {
      const { draft, history } = window.hierarchySession;
      const [track] = draft.tracks;
      const [segment] = track.segments;
      // The existing Point ID makes this injected Undo operation a rejected restoration.
      history.record({ type: "delete", trackId: track.id, segmentId: segment.id,
        pointIndex: 0, point: { ...segment.points[0] } });
    });
    await selectRange(page, 4, 5);
    const ids = await pointIds(page);
    await button(page, "Undo").click();
    expect(await pointIds(page)).toEqual(ids);
    expect((await draft(page)).tracks[0].segments[0].points).toEqual(initial);
    await expect(rings(page)).toHaveCount(5);
    await expect(handles(page)).toHaveCount(5);
  });
}
