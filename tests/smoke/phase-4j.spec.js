import { instrumentPointerListeners, pointerBaseline as recordPointerBaseline } from "../helpers/pointer-listeners.js";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";


test("4J-A exports rich immutable GPX and reimports its supported values", async ({ page }) => {
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  await page.evaluate(async () => {
    const data = { name: "Rich.GPX", metadata: { name: "Rich", description: "<&>", timestamp: 0 },
      tracks: [{ name: "Track", segments: [{ points: [{ lat: 35.68, lon: 139.76, elevation: 0, timestamp: 0 }, { lat: 35.69, lon: 179.8 }] }, { points: [] }] }],
      routes: [{ name: "Route", points: [{ lat: 35.70, lon: -179.7 }] }], waypoints: [{ name: "<&>", lat: 35.71, lon: 180 }] };
    const entry = await window.phase4j.app.domains.gpx.create(data, { visible: false });
    window.phase4j.original = window.phase4j.app.domains.gpx.getDocument(entry.id).document;
  });
  await page.getByRole("button", { name: "GPX export", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export GPX", exact: true }).click();
  const download = await pending; expect(download.suggestedFilename()).toBe("Rich.GPX");
  const xml = await readFile(await download.path(), "utf8");
  expect(xml).toContain("&lt;&amp;&gt;"); expect(xml).toContain("<ele>0</ele>");
  expect(xml).toContain('<bounds minlat="35.68" minlon="-180" maxlat="35.71" maxlon="179.8"/>');
  const result = await page.evaluate(async xml => {
    const { parseGpxText } = await import("/src/gpx/parse.js");
    const { app, original } = window.phase4j;
    const entry = await app.domains.gpx.create(parseGpxText(xml, { fileName: original.name }));
    const round = app.domains.gpx.getDocument(entry.id).document;
    await app.unuse("x-gpx-export");
    return { original, round, anchors: document.querySelectorAll(".tilia-gpx-export-download").length };
  }, xml);
  expect(result.original.waypoints[0].lon).toBe(180);
  expect(result.round).toEqual({ ...result.original, waypoints: [{ ...result.original.waypoints[0], lon: -180 }] });
  expect(result.anchors).toBe(0); expect(errors).toEqual([]);
});

test("GPX Export filters a real download and retains keyboard state across revisions without Editor", async ({ page }) => {
  const errors = [];
  const downloads = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("download", download => downloads.push(download.suggestedFilename()));
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.waitForFunction(() => window.fixtureReady);
  await page.evaluate(async () => {
    const app = window.lifecycle.create({ plugins: ["tilia-gpx-domain"] });
    await app.ready;
  });
  const launcher = page.getByRole("button", { name: "GPX export", exact: true });
  await expect(launcher).toHaveCount(0);
  await page.evaluate(() => window.lifecycle.app.use("x-gpx-export"));
  await launcher.click();
  const select = page.getByRole("combobox", { name: "Layer" });
  const include = page.getByRole("group", { name: "Include" });
  const waypoints = include.getByRole("checkbox", { name: /^Waypoints/ });
  const routes = include.getByRole("checkbox", { name: /^Routes/ });
  const tracks = include.getByRole("checkbox", { name: /^Tracks/ });
  const button = page.getByRole("button", { name: "Export GPX", exact: true });
  await expect(select).toBeDisabled();
  await expect(button).toBeDisabled();
  await expect(page.getByText("No GPX document is available.")).toBeVisible();
  const opacity = () => button.evaluate(node => Number(getComputedStyle(node).opacity));
  await expect.poll(opacity).toBeLessThan(1);
  const disabledOpacity = await opacity();
  await button.click({ force: true });
  await button.focus();
  await expect(button).not.toBeFocused();
  expect(downloads).toEqual([]);

  const id = await page.evaluate(async () => {
    const { gpx } = window.lifecycle.app.domains;
    await gpx.create({ name: "Empty document", metadata: { name: "Empty metadata" } });
    const entry = await gpx.create({
      name: "Hidden survey",
      metadata: { name: "Survey metadata" },
      waypoints: [{ lat: 35.68, lon: 180 }],
      tracks: [{ name: "Empty segment", segments: [{ points: [] }] }],
    }, { visible: false });
    return entry.id;
  });
  await select.selectOption({ label: "Hidden survey" });
  await expect(button).toBeEnabled();
  await expect.poll(opacity).toBeGreaterThan(disabledOpacity);
  await expect(waypoints).toHaveAccessibleName("Waypoints (1)");
  await expect(routes).toHaveAccessibleName("Routes (0)");
  await expect(tracks).toHaveAccessibleName("Tracks (1)");
  for (const box of [waypoints, routes, tracks]) await expect(box).toBeChecked();
  await expect(routes).toBeDisabled();
  await select.focus();
  await page.keyboard.press("Tab");
  await expect(waypoints).toBeFocused();
  await page.keyboard.press("Space");
  await expect(waypoints).not.toBeChecked();

  await page.evaluate(async id => {
    const { gpx } = window.lifecycle.app.domains;
    const { document, revision } = gpx.getDocument(id);
    await gpx.replaceData(id, { ...document, waypoints: [...document.waypoints, { lat: 35.69, lon: 139.77 }] }, { expectedRevision: revision });
  }, id);
  await expect(waypoints).toHaveAccessibleName("Waypoints (2)");
  await expect(waypoints).not.toBeChecked();
  await expect(waypoints).toBeFocused();
  await tracks.uncheck();
  await expect(button).toBeEnabled();
  await page.evaluate(async id => {
    const { gpx } = window.lifecycle.app.domains;
    const { document, revision } = gpx.getDocument(id);
    window.lifecycle.savedWaypoints = document.waypoints;
    await gpx.replaceData(id, { ...document, waypoints: [], routes: [{ name: "Latest route", points: [] }] }, { expectedRevision: revision });
  }, id);
  await expect(waypoints).toHaveAccessibleName("Waypoints (0)");
  await expect(waypoints).toBeDisabled();
  await expect(waypoints).toBeChecked();
  await expect(routes).toHaveAccessibleName("Routes (1)");
  await expect(routes).toBeEnabled();
  await expect(routes).toBeChecked();
  await page.evaluate(async id => {
    const { gpx } = window.lifecycle.app.domains;
    const { document, revision } = gpx.getDocument(id);
    await gpx.replaceData(id, { ...document, waypoints: window.lifecycle.savedWaypoints }, { expectedRevision: revision });
  }, id);
  await expect(waypoints).toBeEnabled();
  await expect(waypoints).not.toBeChecked();
  await expect(tracks).not.toBeChecked();

  const downloadGpx = async (filename, expectedChildren, metadata, activate = () => button.click()) => {
    const pending = page.waitForEvent("download");
    await activate();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(filename);
    const xml = await readFile(await download.path(), "utf8");
    const parsed = await page.evaluate(xml => {
      const { documentElement } = new DOMParser().parseFromString(xml, "application/xml");
      return {
        children: [...documentElement.children].map(node => node.localName),
        metadata: documentElement.querySelector("metadata > name")?.textContent,
      };
    }, xml);
    expect(parsed).toEqual({ children: expectedChildren, metadata });
    return xml;
  };
  expect(await downloadGpx("Hidden survey.gpx", ["metadata", "rte"], "Survey metadata")).toContain("Latest route");
  await routes.uncheck();
  for (const box of [waypoints, routes, tracks]) await expect(box).not.toBeChecked();
  await expect(button).toBeEnabled();
  const excluded = await downloadGpx("Hidden survey.gpx", ["metadata"], "Survey metadata", () => button.press("Enter"));
  expect(excluded).not.toContain("<bounds");

  await select.selectOption({ label: "Empty document" });
  for (const box of [waypoints, routes, tracks]) {
    await expect(box).toBeChecked();
    await expect(box).toBeDisabled();
  }
  await expect(waypoints).toHaveAccessibleName("Waypoints (0)");
  await expect(routes).toHaveAccessibleName("Routes (0)");
  await expect(tracks).toHaveAccessibleName("Tracks (0)");
  await expect(button).toBeEnabled();
  const empty = await downloadGpx("Empty document.gpx", ["metadata"], "Empty metadata");
  expect(empty).not.toContain("<bounds");
  await select.selectOption({ label: "Hidden survey" });
  await expect(waypoints).toHaveAccessibleName("Waypoints (2)");
  await expect(routes).toHaveAccessibleName("Routes (1)");
  await expect(tracks).toHaveAccessibleName("Tracks (1)");
  for (const box of [waypoints, routes, tracks]) {
    await expect(box).toBeEnabled();
    await expect(box).not.toBeChecked();
  }
  await waypoints.check();
  const waypointsOnly = await downloadGpx("Hidden survey.gpx", ["metadata", "wpt", "wpt"], "Survey metadata");
  expect(waypointsOnly).toContain('<wpt lat="35.68" lon="-180">');
  expect(waypointsOnly).toContain('<bounds minlat="35.68" minlon="-180" maxlat="35.69" maxlon="139.77"/>');
  await launcher.click();
  await expect(include).toHaveCount(0);
  await launcher.click();
  await expect(select.locator("option:checked")).toHaveText("Hidden survey");
  await expect(waypoints).toHaveAccessibleName("Waypoints (2)");
  await expect(routes).toHaveAccessibleName("Routes (1)");
  await expect(tracks).toHaveAccessibleName("Tracks (1)");
  await expect(waypoints).toBeChecked();
  await expect(routes).not.toBeChecked();
  await expect(tracks).not.toBeChecked();
  await downloadGpx("Hidden survey.gpx", ["metadata", "wpt", "wpt"], "Survey metadata");
  await waypoints.uncheck();
  await tracks.check();
  const emptyTrack = await downloadGpx("Hidden survey.gpx", ["metadata", "trk"], "Survey metadata");
  expect(emptyTrack).toContain("<trkseg>");
  expect(emptyTrack).not.toContain("<bounds");

  await page.evaluate(() => window.lifecycle.app.entries.clear());
  await expect(select).toBeDisabled();
  await expect(button).toBeDisabled();
  expect(downloads).toEqual([
    "Hidden survey.gpx", "Hidden survey.gpx", "Empty document.gpx",
    "Hidden survey.gpx", "Hidden survey.gpx", "Hidden survey.gpx",
  ]);

  await page.evaluate(() => window.lifecycle.app.unuse("x-gpx-export"));
  await expect(launcher).toHaveCount(0);
  await expect(include).toHaveCount(0);
  await expect(page.locator(".tilia-gpx-export-download")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("creates, cancels, saves, exports and reimports an empty GPX from the editor", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  const editor = page.getByRole("button", { name: "GPX Editor", exact: true });
  const create = page.getByRole("button", { name: "Create new GPX", exact: true });
  const start = page.getByRole("button", { name: "Start Edit", exact: true });
  const save = page.getByRole("button", { name: "Save Copy", exact: true });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  const inventory = () => page.evaluate(() => {
    const { app, context } = window.phase4j;
    return { entries: app.entries.list().length, leases: context.rendering.getSuppressionSnapshot().length };
  });

  await editor.click();
  await expect(start).toBeDisabled();
  await expect(save).toHaveCount(0);
  await create.focus();
  await create.press("Enter");
  await expect(create).toHaveCount(0);
  await expect(save).toBeEnabled();
  expect(await inventory()).toEqual({ entries: 0, leases: 0 });

  await page.getByRole("tab", { name: "Waypoints" }).click();
  await editor.click();
  await expect(save).toHaveCount(0);
  await editor.click();
  await expect(page.getByRole("tabpanel", { name: "Waypoints" })).toBeVisible();
  await cancel.click();
  await expect(create).toBeEnabled();
  expect(await inventory()).toEqual({ entries: 0, leases: 0 });

  await create.click();
  await save.click();
  await expect(create).toBeEnabled();
  expect(await inventory()).toEqual({ entries: 1, leases: 0 });
  const savedName = "Untitled.gpx";
  const expected = { name: savedName, metadata: { timestamp: null }, tracks: [], routes: [], waypoints: [] };
  const documents = () => page.evaluate(() => {
    const { app } = window.phase4j;
    return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
  });
  expect(await documents()).toEqual([expected]);

  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(page.getByText("Empty GPX", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `Fit ${savedName}`, exact: true })).toBeDisabled();
  const viewport = () => page.evaluate(() => {
    const { map } = window.phase4j;
    const { lat, lng } = map.getCenter();
    return { lat, lng, zoom: map.getZoom() };
  });
  const before = await viewport();
  await page.getByRole("button", { name: savedName, exact: true }).dblclick();
  expect(await viewport()).toEqual(before);

  await page.getByRole("button", { name: "GPX export", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export GPX", exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(savedName);
  await page.locator('.tilia-file-import-control input[type="file"]').setInputFiles({
    name: savedName,
    mimeType: "application/gpx+xml",
    buffer: await readFile(await download.path()),
  });
  await expect.poll(documents).toEqual([expected, expected]);

  await editor.click();
  await create.click();
  await page.evaluate(() => window.phase4j.app.unuse("x-gpx-editor"));
  await expect(create).toHaveCount(0);
  expect(await inventory()).toEqual({ entries: 2, leases: 0 });
  expect(errors).toEqual([]);
});

test("uses normal GPX selection as the source and keeps the active draft when selection changes", async ({ page }) => {
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  const cases = await page.evaluate(async () => {
    const { app } = window.phase4j;
    const point = { lat: 35.68, lon: 139.76 };
    const tracks = [{ segments: [{ points: [point] }] }];
    const routes = [{ points: [point] }];
    const waypoints = [point];
    const sources = [
      [{ name: "Track.gpx", tracks }, { kind: "track", trackIndex: 0 }],
      [{ name: "Waypoint.gpx", waypoints }, { kind: "waypoint", waypointIndex: 0 }],
      [{ name: "Route.gpx", routes }, { kind: "route", routeIndex: 0 }],
      [{ name: "Mixed.gpx", tracks, routes, waypoints }, { kind: "route-point", routeIndex: 0, pointIndex: 0 }],
      [{ name: "Empty.gpx" }, { kind: "document" }],
      [{ name: "Metadata.gpx", metadata: { name: "Survey", description: "Field notes", timestamp: 0 } }, { kind: "document" }],
    ];
    const entries = [];
    for (const [data, target] of sources) {
      const { id } = await app.domains.gpx.create(data);
      entries.push({ id, target, document: app.domains.gpx.getDocument(id).document });
    }
    return entries;
  });
  const select = ({ id, target }) => page.evaluate(({ id, target }) => {
    const { app } = window.phase4j;
    return app.selection.request(app.domains.gpx.selection.createCandidate(id, target));
  }, { id, target });
  await page.getByRole("button", { name: "GPX Editor", exact: true }).click();
  const source = page.getByRole("combobox", { name: "GPX" });
  const start = page.getByRole("button", { name: "Start Edit", exact: true });
  const save = page.getByRole("button", { name: "Save Copy", exact: true });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await source.selectOption({ label: cases.at(-1).document.name });
  for (const [index, entry] of cases.entries()) {
    await select(entry);
    await expect(source).toHaveValue(String(index));
    await start.click();
    await expect(source).toHaveCount(0);
    await expect(save).toBeEnabled();
    expect(await page.evaluate(() => {
      let count = 0;
      window.phase4j.map.eachLayer(layer => {
        if (layer.options.pane?.includes("editor-draft") && (layer.getLatLng || layer.getLatLngs)) count++;
      });
      return count;
    })).toBe([2, 1, 1, 4, 0, 0][index]);
    if (index < cases.length - 1) await cancel.click();
  }

  await select(cases[1]);
  await expect(source).toHaveCount(0);
  await save.click();
  await expect(start).toBeEnabled();
  const documents = await page.evaluate(() => {
    const { app } = window.phase4j;
    return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
  });
  expect(documents).toEqual([
    ...cases.map(entry => entry.document),
    { ...cases.at(-1).document, name: "Metadata (edited).gpx" },
  ]);
});

test("Save Copy exports and reimports the full GPX document after editing a Route", async ({ page }) => {
  await page.route("**/plugins/x-gpx-editor/session.js", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("export function createEditorSession(", "function createEditorSession(");
    await route.fulfill({ response, body: body + `
      export function captureSession(options) {
        return window.roundTripSession = createEditorSession(options);
      }
      export { captureSession as createEditorSession };
    ` });
  });
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  const { source, sourceId, sourceView } = await page.evaluate(async () => {
    const { app } = window.phase4j;
    const timestamp = Date.parse("2025-01-02T03:04:05.737Z");
    const point = { lat: 35.68, lon: 139.76, name: "Start", description: "Notes & details", symbol: "Flag", elevation: 0, timestamp };
    const data = {
      name: "Journey.gpx",
      metadata: { name: "Survey", description: "Field notes\r\nSecond line", timestamp: 0 },
      tracks: [
        { name: "Walk", description: "Path", segments: [{ points: [point, { lat: 35.69, lon: 139.77 }] }, { points: [] }] },
        { name: "Hidden walk", segments: [{ points: [{ lat: 35.67, lon: 139.75 }] }] },
        { name: "Empty track", segments: [] },
      ],
      routes: [
        { name: "Plan", description: "Alternate", points: [point, { lat: 35.70, lon: 139.78 }] },
        { name: "Planned", points: [point] },
        { name: "Planned", points: [] },
        { points: [{ lat: 35.72, lon: 139.8 }] },
      ],
      waypoints: [point, { lat: 35.71, lon: 139.79, name: "Finish" }],
    };
    const gpx = app.domains.gpx;
    const { id } = await gpx.create(data);
    await gpx.setTrackVisibility(id, { trackIndex: 1, visible: false }, { expectedRevision: gpx.get(id).revision });
    await gpx.setRouteVisibility(id, { routeIndex: 0, visible: false }, { expectedRevision: gpx.get(id).revision });
    await gpx.setStylePreset(id, "forest", { expectedRevision: gpx.get(id).revision });
    return { source: gpx.getDocument(id).document, sourceId: id, sourceView: gpx.get(id) };
  });

  const editor = page.getByRole("button", { name: "GPX Editor", exact: true });
  const save = page.getByRole("button", { name: "Save Copy", exact: true });
  await editor.click();
  await page.getByRole("button", { name: "Start Edit", exact: true }).click();
  await expect(page.locator(".tilia-gpx-editor-draft")).toHaveCount(2);
  await expect(page.locator(".tilia-gpx-editor-single-point")).toHaveCount(1);
  await editor.click();
  await expect(save).toHaveCount(0);
  await editor.click();
  await expect(save).toBeEnabled();

  await page.getByRole("tab", { name: "Routes", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Draft route" }).locator("option")).toHaveText([
    "Plan", "Planned", "Planned", "(Untitled)",
  ]);
  const firstRow = page.locator("[data-route-point-row-id]").first();
  await firstRow.getByRole("button", { name: /Select route point 1/ }).click();
  await page.getByRole("button", { name: "Move Down", exact: true }).click();
  await page.getByRole("button", { name: "Edit Route", exact: true }).click();
  const routeForm = page.getByRole("dialog", { name: "Edit Route", exact: true });
  await routeForm.getByLabel("Name", { exact: true }).fill("Edited plan");
  await routeForm.getByLabel("Description", { exact: true }).fill("New & revised");
  await routeForm.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Routes", exact: true })).toHaveAttribute("aria-selected", "true");

  const lastRow = page.locator("[data-route-point-row-id]").last();
  await lastRow.getByRole("button", { name: /Edit Name/ }).click();
  const input = page.getByRole("textbox", { name: "Name value" });
  await input.fill("Edited start");
  await input.press("Enter");

  const savedName = "Journey (edited).gpx";
  const [edited, ...otherRoutes] = source.routes;
  const [first, second] = edited.points;
  const expected = {
    ...source, name: savedName, routes: [
      { name: "Edited plan", description: "New & revised", points: [second, { ...first, name: "Edited start" }] },
      ...otherRoutes,
    ],
  };
  const draft = await page.evaluate(async name => {
    const { toGpxSource } = await import("/plugins/x-gpx-editor/draft.js");
    const { draft, scope } = window.roundTripSession;
    scope.assertAlive();
    return toGpxSource(draft, name);
  }, savedName);
  expect(draft).toEqual(expected);
  await save.click();
  await expect(page.getByRole("button", { name: "Start Edit", exact: true })).toBeEnabled();
  const saved = await page.evaluate(id => {
    const { app } = window.phase4j;
    const copy = app.entries.list().find(entry => entry.id !== id);
    return app.domains.gpx.getDocument(copy.id).document;
  }, sourceId);
  expect(saved).toEqual(draft);

  await page.getByRole("button", { name: "GPX export", exact: true }).click();
  await page.locator(".tilia-gpx-export-select").selectOption({ label: savedName });
  const pendingDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export GPX", exact: true }).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe(savedName);
  const buffer = await readFile(await download.path());
  const xml = buffer.toString("utf8");
  expect(xml).not.toContain("(Untitled)");
  expect(xml).not.toMatch(/\b(?:route-point|route|track-point|track|waypoint|segment)-\d+\b|\sid=/);
  await page.locator('.tilia-file-import-control input[type="file"]').setInputFiles({
    name: savedName,
    mimeType: "application/gpx+xml",
    buffer,
  });
  await expect.poll(() => page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(3);
  const documents = await page.evaluate(id => {
    const { app } = window.phase4j;
    return {
      original: app.domains.gpx.get(id),
      reimported: app.domains.gpx.getDocument(app.entries.list().at(-1).id).document,
    };
  }, sourceId);
  expect(documents).toEqual({ original: sourceView, reimported: saved });
});

test("4J-B form, draggable markers and context menu support explicit GPX import", async ({ page }) => {
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  let request;
  await page.route("http://127.0.0.1:3000/route", async route => {
    request = route.request().postDataJSON();
    await route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ route: {
      geometry: { type: "LineString", coordinates: [[139.76,35.68],[139.77,35.69]] }, distance_meters: 1000, duration_seconds: 100, provider: "controlled"
    } }) });
  });
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/"); await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  await page.getByRole("button", { name: "Route search", exact: true }).click();
  await page.getByRole("textbox", { name: "Start coordinates" }).fill("35.68,139.76");
  await page.getByRole("textbox", { name: "Goal coordinates" }).fill("35.69,139.77");
  const marker = page.locator(".tilia-route-search-marker-origin"); await expect(marker).toHaveCount(1);
  const box = await marker.boundingBox();
  await page.mouse.move(box.x + box.width/2, box.y + box.height/2); await page.mouse.down();
  await page.mouse.move(box.x + box.width/2 + 25, box.y + box.height/2 + 10, { steps: 5 }); await page.mouse.up();
  await expect(page.getByRole("textbox", { name: "Start coordinates" })).not.toHaveValue("35.68,139.76");
  const viaPoint = await page.evaluate(() => {
    const { map } = window.phase4j;
    const position = { x: 250, y: 250 };
    const { lat, lng } = map.containerPointToLatLng(position);
    return { position, text: `${lat}, ${lng}` };
  });
  await page.locator("#map").click({ button: "right", position: viaPoint.position });
  await page.getByRole("button", { name: "Add as Via" }).click();
  await expect(page.getByRole("textbox", { name: "Via 1 coordinates" })).toHaveValue(viaPoint.text);
  await page.getByRole("button", { name: "Search Routes", exact:true }).click();
  await expect(page.locator(".tilia-route-preview-line")).toHaveCount(1);
  expect(await page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(0);
  await page.locator("#map").click({ button: "right", position: { x: 220, y: 220 } });
  await page.getByRole("button", { name: "Set as Start" }).click();
  await expect(page.locator(".tilia-route-preview-line")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Search Routes", exact: true }).click();
  await expect(page.locator(".tilia-route-preview-line")).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Waypoints", exact: true }).check();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(1);
  await expect(page.locator(".tilia-route-preview-line")).toHaveCount(0);
  expect(request.points).toHaveLength(3);
  const result = await page.evaluate(async () => {
    const { app } = window.phase4j;
    const entry = app.entries.list()[0], document = app.domains.gpx.getDocument(entry.id).document;
    await app.unuse("x-route-search");
    return { document, entries:app.entries.list().length };
  });
  expect(result.document.tracks).toHaveLength(1); expect(result.document.routes).toHaveLength(0);
  expect(result.document.waypoints.map(point => point.name)).toEqual(["Start","Via 1","Goal"]);
  expect(result.entries).toBe(1); await expect(page.locator(".tilia-route-search-marker-icon")).toHaveCount(0); expect(errors).toEqual([]);
});

test("4J-B Route Search uses the shared panel and restores the search result and input", async ({ page }) => {
  await page.route("http://127.0.0.1:3000/route", route => route.fulfill({
    json: { route: { geometry: { type: "LineString", coordinates: [[139.76, 35.68], [139.77, 35.69]] } } },
    headers: { "access-control-allow-origin": "*" },
  }));
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  const launch = page.getByRole("button", { name: "Route search", exact: true });
  const dialog = page.getByRole("dialog", { name: "Route Search", exact: true });
  const start = dialog.getByRole("textbox", { name: "Start coordinates" });
  const goal = dialog.getByRole("textbox", { name: "Goal coordinates" });
  const menu = page.locator(".tilia-route-search-menu");
  const results = dialog.locator(".tilia-route-search-result");
  const markers = page.locator(".tilia-route-search-marker-icon");
  const rightClickMap = () => page.locator("#map").click({ button: "right", position: { x: 250, y: 250 } });

  await launch.click();
  await expect(dialog).toBeVisible();
  await launch.click();
  await expect(dialog).toBeHidden();
  await launch.click();
  await start.fill("  ,139  ");
  await start.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(launch).toBeFocused();
  await rightClickMap();
  await expect(menu).toBeHidden();
  await launch.click();
  await expect(start).toHaveValue("  ,139  ");
  await start.fill("35.68,139.76");
  await goal.fill("35.69,139.77");
  await dialog.getByRole("radio", { name: "Bike", exact: true }).check();
  await start.click({ button: "right" });
  await expect(menu).toBeHidden();
  await rightClickMap();
  await expect(menu).toBeVisible();
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const layers = page.getByRole("dialog", { name: "Layers", exact: true });
  await expect(layers).toBeVisible();
  await expect(menu).toBeHidden();
  await expect(menu.getByRole("button", { includeHidden: true })).toHaveCount(0);
  await expect(markers).toHaveCount(2);

  await launch.click();
  await expect(dialog).toBeVisible();
  await expect(start).toHaveValue("35.68,139.76");
  await expect(dialog.getByRole("radio", { name: "Bike", exact: true })).toBeChecked();
  await dialog.getByRole("button", { name: "Search Routes", exact: true }).click();
  await expect(results).toHaveCount(1);
  const preview = page.locator(".tilia-route-preview-line");
  await expect(preview).toHaveCount(1);
  await page.getByRole("button", { name: "GPX Editor", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "GPX Editor", exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  await launch.click();
  await expect(results).toHaveCount(1);
  await expect(preview).toHaveCount(1);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(1);
  await expect(preview).toHaveCount(0);
  await expect(results).toHaveCount(0);
  await dialog.getByRole("button", { name: "Clear Form", exact: true }).click();
  await expect(start).toHaveValue("");
  await expect(goal).toHaveValue("");
  await expect(markers).toHaveCount(0);
  await expect(results).toHaveCount(0);

  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await layers.getByRole("button", { name: "Remove", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(0);
  await launch.click();
  await expect(results).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("Route Search previews detailed candidates and imports only the chosen data", async ({ page }, testInfo) => {
  const fixture = async name => JSON.parse(await readFile(new URL(`../fixtures/route-search/phloem/${name}.json`, import.meta.url)));
  const [old, detailed, partial] = await Promise.all(["legacy", "elevation", "partial"].map(fixture));
  const warning = "<em>一部の案内のみ</em>";
  const requests = [];
  await page.route("http://127.0.0.1:3000/route", async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      json: { routes: [old.response.route, { ...partial.response.route, warnings: [warning] }, detailed.response.route] },
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await page.getByRole("button", { name: "Route search", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Route Search" });
  const preview = page.locator(".tilia-route-preview-line");
  const points = page.locator(".tilia-route-preview-point");
  const importButton = panel.getByRole("button", { name: "Import", exact: true });
  const value = (point) => `${point.lat}, ${point.lon}`;
  await panel.getByRole("textbox", { name: "Start coordinates" }).fill(value(detailed.request.points[0]));
  await panel.getByRole("textbox", { name: "Goal coordinates" }).fill(value(detailed.request.points[1]));
  await panel.getByLabel("Instruction language").selectOption("ja");
  const screenshot = async (name) => {
    if (testInfo.config.metadata.routePreviewScreenshots) {
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled" });
    }
  };
  await screenshot("before-search");
  await panel.getByRole("checkbox", { name: "Routes", exact: true }).check();
  await panel.getByRole("checkbox", { name: "Tracks", exact: true }).uncheck();
  await panel.getByRole("button", { name: "Search Routes" }).click();
  await expect(preview).toHaveCount(1);
  await expect(points).toHaveCount(0);
  await expect(importButton).toBeDisabled();
  await expect(panel.getByText("The routing service did not provide instructions.", { exact: false })).toBeVisible();

  await panel.getByLabel("Candidate").selectOption("1");
  await expect(points).toHaveCount(1);
  await expect(panel.getByText(warning, { exact: true })).toBeVisible();
  await expect(panel.locator("em")).toHaveCount(0);
  await expect(panel.getByRole("checkbox", { name: "Routes", exact: true })).toBeChecked();
  await panel.getByLabel("Candidate").selectOption("2");
  await expect(panel.getByText(warning, { exact: true })).toHaveCount(0);
  await expect(points).toHaveCount(3);
  await expect(preview).toHaveCount(1);
  await expect(page.locator(".tilia-route-search-marker-icon")).toHaveCount(2);
  expect(await page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(0);
  await panel.getByRole("checkbox", { name: "Tracks", exact: true }).check();
  await screenshot("route-preview");
  await panel.getByRole("checkbox", { name: "Tracks", exact: true }).uncheck();
  await importButton.click();
  await expect(panel.getByText("GPX imported.", { exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(points).toHaveCount(0);
  await expect(importButton).toBeDisabled();
  const document = await page.evaluate(() => {
    const { app } = window.phase4j;
    const [entry] = app.entries.list();
    return app.domains.gpx.getDocument(entry.id).document;
  });
  expect(document.routes[0].points.map(point => point.elevation)).toEqual([0, 0, -3.5]);
  expect(document.tracks).toEqual([]);
  expect(document.waypoints).toEqual([]);
  expect(requests).toHaveLength(1);
  expect(requests[0].options).toMatchObject({ include_details: true, locale: "ja" });
  await screenshot("after-import");
});

test("5-B1 round-trips all Route Search GPX types through the browser without Editor", async ({ page }) => {
  const { request, response } = JSON.parse(await readFile(new URL("../fixtures/route-search/phloem/via.json", import.meta.url)));
  // Add all elevation cases to the Via fixture response without changing the shared fixture.
  const route = response.route;
  const [start, via, goal] = route.geometry.coordinates;
  route.geometry.coordinates = [[...start, 12.5], [...via, 0], [139.768, 35.688, -3.5], goal];
  route.instructions[0].coordinate = [...start, 12.5];
  route.instructions[1].coordinate = [...via, 0];
  route.instructions[2].coordinate = [...via, 0];
  route.snapped_waypoints[1] = [...via, 0];

  const requests = [];
  await page.route("http://127.0.0.1:3000/route", async interception => {
    requests.push(interception.request().postDataJSON());
    await interception.fulfill({ json: response, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.waitForFunction(() => window.fixtureReady);
  await page.evaluate(async () => {
    const app = window.lifecycle.create({
      plugins: ["tilia-gpx-input", "tilia-file-import", "tilia-gpx-renderer", "x-route-search", "x-gpx-export"],
    });
    await app.ready;
  });
  await expect(page.getByRole("button", { name: "GPX Editor", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Route search", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Route Search" });
  await panel.getByRole("button", { name: "Add via point" }).click();
  for (const [i, label] of ["Start", "Via 1", "Goal"].entries()) {
    const { lat, lon } = request.points[i];
    await panel.getByRole("textbox", { name: `${label} coordinates` }).fill(`${lat}, ${lon}`);
  }
  await panel.getByRole("button", { name: "Search Routes" }).click();
  await expect(page.locator(".tilia-route-preview-line")).toHaveCount(1);
  await panel.getByRole("checkbox", { name: "Waypoints", exact: true }).check();
  await panel.getByRole("checkbox", { name: "Routes", exact: true }).check();
  await expect(panel.getByRole("checkbox", { name: "Tracks", exact: true })).toBeChecked();
  await panel.getByRole("button", { name: "Import", exact: true }).click();
  await expect(panel.getByText("GPX imported.", { exact: true })).toBeVisible();
  expect(requests.map(item => item.points)).toEqual([request.points]);

  const documents = () => page.evaluate(() => {
    const { app } = window.lifecycle;
    return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
  });
  const imported = await documents();
  expect(imported).toHaveLength(1);
  const [document] = imported;
  expect(document.waypoints).toEqual(request.points.map((point, i) => ({
    ...point, name: ["Start", "Via 1", "Goal"][i], elevation: null, timestamp: null,
    description: `Routing point (lat, lon): ${route.snapped_waypoints[i][1]}, ${route.snapped_waypoints[i][0]}`,
  })));
  expect(document.routes).toEqual([{ points: route.instructions.map(({ coordinate: [lon, lat, elevation], text, street_name }) => ({
    lat, lon, elevation: elevation ?? null, timestamp: null, name: street_name ?? "", description: text,
  })) }]);
  expect(document.tracks).toEqual([{ segments: [{ points: route.geometry.coordinates.map(([lon, lat, elevation]) => ({
    lat, lon, elevation: elevation ?? null, timestamp: null,
  })) }] }]);

  await page.getByRole("button", { name: "GPX export", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export GPX", exact: true }).click();
  const download = await pending;
  await page.locator('.tilia-file-import-control input[type="file"]').setInputFiles({
    name: download.suggestedFilename(), mimeType: "application/gpx+xml", buffer: await readFile(await download.path()),
  });
  await expect.poll(documents).toEqual([document, document]);
});

test("4J-B detached route menu buttons are inert during plugin uninstall", async ({ page }) => {
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  await page.getByRole("button", { name: "Route search", exact: true }).click();
  await page.getByRole("textbox", { name: "Start coordinates" }).fill("35.68,139.76");
  await page.locator("#map").click({ button: "right", position: { x: 250, y: 250 } });
  await expect(page.getByRole("button", { name: "Add as Via" })).toBeVisible();

  const result = await page.evaluate(async () => {
    const { app, map } = window.phase4j;
    const menu = document.querySelector(".tilia-route-search-menu");
    const surface = menu.parentElement;
    const oldButton = menu.querySelector(".tilia-route-search-menu-action-via");
    const form = document.querySelector(".tilia-route-search-content");
    const snapshot = () => ({
      inputs: Array.from(form.querySelectorAll(".tilia-route-search-point-input"), input => input.value),
      hidden: menu.classList.contains("tilia-route-search-menu-hidden"),
      buttonCount: menu.querySelectorAll("button").length,
    });
    const active = snapshot();
    let completed = false;
    let observation;
    const observer = new MutationObserver(() => {
      if (surface.isConnected || observation) return;
      observation = {
        duringUninstall: !completed && !app.hasPlugin("x-route-search"),
        formStillMounted: form.isConnected,
        buttonStillInMenu: menu.contains(oldButton),
        before: snapshot(),
      };
      oldButton.click();
      observation.after = snapshot();
    });
    observer.observe(map.getContainer(), { childList: true, subtree: true });
    try {
      await app.unuse("x-route-search").then(() => { completed = true; });
      return { active, ...observation };
    } finally {
      observer.disconnect();
    }
  });
  expect(result).toMatchObject({
    active: { inputs: ["35.68,139.76", ""], hidden: false, buttonCount: 3 },
    duringUninstall: true,
    formStillMounted: false,
    buttonStillInMenu: false,
    before: { inputs: ["35.68,139.76", ""], hidden: true, buttonCount: 0 },
  });
  expect(result.after).toEqual(result.before);
  await expect(page.locator(".tilia-route-search-menu, .tilia-route-search-content")).toHaveCount(0);
});

test("4J-B only the current route menu can set Start, Via and Goal", async ({ page }) => {
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  await page.getByRole("button", { name: "Route search", exact: true }).click();

  const result = await page.evaluate(() => {
    const { map } = window.phase4j;
    const menu = document.querySelector(".tilia-route-search-menu");
    const show = lat => map.fire("contextmenu", { latlng: { lat, lng: 139.76 }, containerPoint: { x: 250, y: 250 } });
    const action = kind => menu.querySelector(`.tilia-route-search-menu-action-${kind}`);
    const inputs = () => Array.from(document.querySelectorAll(".tilia-route-search-point-input"), input => input.value);
    const launch = label => document.querySelector(`button[aria-label="${label}"]`).click();
    const hidden = () => menu.classList.contains("tilia-route-search-menu-hidden");

    show(35.61);
    const firstStart = action("origin");
    map.fire("click");
    const closed = hidden() && !menu.contains(firstStart);
    show(35.62);
    firstStart.click();
    const afterStaleStart = inputs();
    const reopened = !hidden();
    action("origin").firstElementChild.click();

    show(35.63);
    const firstVia = action("via");
    launch("Layers");
    const switched = hidden() && !menu.contains(firstVia)
      && document.querySelector(".tilia-side-panel-title").textContent === "Layers";
    launch("Route search");
    show(35.64);
    firstVia.click();
    const afterStaleVia = inputs();
    const returned = !hidden();
    action("via").click();

    show(35.65);
    action("destination").click();
    return { closed, reopened, switched, returned, afterStaleStart, afterStaleVia, points: inputs(), closedAfterSelection: hidden() };
  });
  expect(result).toEqual({
    closed: true,
    reopened: true,
    switched: true,
    returned: true,
    afterStaleStart: ["", ""],
    afterStaleVia: ["35.62, 139.76", ""],
    points: ["35.62, 139.76", "35.64, 139.76", "35.65, 139.76"],
    closedAfterSelection: true,
  });
});

async function clickDraft(page) {
  const p = await page.evaluate(() => {
    const { map } = window.phase4j;
    map.setView([35.682, 139.765], 15, { animate: false });
    const p = map.latLngToContainerPoint([35.68, 139.76]);
    const r = map.getContainer().getBoundingClientRect();
    return { x: r.x + p.x, y: r.y + p.y };
  });
  await page.mouse.click(p.x, p.y);
}
async function editorSession(page, { overlap = false } = {}) {
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/"); await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready","true");
  const id = await page.evaluate(async overlap => {
    const track = { segments: [{ points: [{lat:35.68,lon:139.76,elevation:0},{lat:35.682,lon:139.765},{lat:35.684,lon:139.77}] }] };
    const entry = await window.phase4j.app.domains.gpx.create({name:"initial.gpx",tracks:overlap?[track,track]:[track],routes:[{points:[{lat:35.67,lon:139.75}]}],waypoints:[{lat:35.67,lon:139.75}]});
    return entry.id;
  }, overlap);
  await page.getByRole("button",{name:"GPX Editor",exact:true}).click();
  await page.getByRole("button",{name:"Start Edit",exact:true}).click();
  await page.getByRole("tab", { name: "Tracks" }).click();
  await clickDraft(page);
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(3);
  return id;
}
async function dragMarker(page, selector, dx, dy, { release = true } = {}) {
  const box = await page.locator(selector).first().boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+dx,box.y+box.height/2+dy,{steps:5});
  if (release) await page.mouse.up();
}
test("5-B1 Route Search and legacy Tracks import preserve a different active Editor draft", async ({ page }) => {
  const { request, response } = JSON.parse(await readFile(new URL("../fixtures/route-search/phloem/legacy.json", import.meta.url)));
  let requests = 0;
  await page.route("http://127.0.0.1:3000/route", async interception => {
    requests++;
    await interception.fulfill({ json: response, headers: { "access-control-allow-origin": "*" } });
  });
  const sourceId = await editorSession(page);
  const readDocuments = () => page.evaluate(id => {
    const { app } = window.phase4j;
    return {
      source: app.domains.gpx.getDocument(id).document,
      others: app.entries.list().filter(entry => entry.id !== id)
        .map(entry => app.domains.gpx.getDocument(entry.id).document),
    };
  }, sourceId);
  const original = (await readDocuments()).source;
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  await dragMarker(page, ".leaflet-partially-editable-polyline-point", 20, 10);
  await expect(undo).toBeEnabled();
  const draft = page.locator(".tilia-gpx-editor-draft").first();
  await draft.evaluate(layer => { window.phase5DraftLayer = layer; });

  await page.getByRole("button", { name: "Route search", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Route Search" });
  for (const [i, label] of ["Start", "Goal"].entries()) {
    const { lat, lon } = request.points[i];
    await panel.getByRole("textbox", { name: `${label} coordinates` }).fill(`${lat}, ${lon}`);
  }
  const tracks = panel.getByRole("checkbox", { name: "Tracks", exact: true });
  await expect(tracks).toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "Waypoints", exact: true })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "Routes", exact: true })).not.toBeChecked();
  await tracks.uncheck();
  await panel.getByRole("button", { name: "Search Routes" }).click();
  await expect(page.locator(".tilia-route-preview-line")).toHaveCount(1);
  expect(await draft.evaluate(layer => layer === window.phase5DraftLayer)).toBe(true);
  const importButton = panel.getByRole("button", { name: "Import", exact: true });
  await expect(importButton).toBeDisabled();
  expect(await page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(1);
  await tracks.check();
  await importButton.click();
  await expect(panel.getByText("GPX imported.", { exact: true })).toBeVisible();
  expect(await draft.evaluate(layer => layer === window.phase5DraftLayer)).toBe(true);
  expect(requests).toBe(1);
  const { source, others } = await readDocuments();
  expect(source).toEqual(original);
  expect(others).toHaveLength(1);
  expect(others[0]).toMatchObject({
    routes: [], waypoints: [],
    tracks: [{ segments: [{ points: response.route.geometry.coordinates.map(([lon, lat]) => ({
      lat, lon, elevation: null, timestamp: null,
    })) }] }],
  });

  await page.getByRole("button", { name: "GPX Editor", exact: true }).click();
  await undo.click();
  await expect(redo).toBeEnabled();
  await redo.click();
  await page.getByRole("button", { name: "Save Copy", exact: true }).click();
  await expect.poll(async () => (await readDocuments()).others.length).toBe(2);
  const saved = await readDocuments();
  expect(saved.source).toEqual(source);
  expect(saved.others[1].name).toBe("initial (edited).gpx");
  expect(saved.others[1].tracks[0].segments[0].points[0].lat).not.toBe(source.tracks[0].segments[0].points[0].lat);
});

test("4J-C continues initialized editing, Undo/Redo and Save Copy after source deletion and renderer removal",async({page})=>{
  const id=await editorSession(page);
  const original = await page.evaluate(id => window.phase4j.app.domains.gpx.getDocument(id).document, id);
  await page.evaluate(async id=>{const {app}=window.phase4j;await app.domains.gpx.replaceData(id,{name:"external",tracks:[]},{expectedRevision:1});await app.entries.remove(id);await app.unuse("tilia-gpx-renderer");},id);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",20,10);
  await page.getByRole("button",{name:"Undo",exact:true}).click(); await page.getByRole("button",{name:"Redo",exact:true}).click();
  await page.getByRole("button",{name:"Save Copy",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.phase4j.app.entries.list().length)).toBe(1);
  const result=await page.evaluate(()=>{const {app}=window.phase4j;return app.domains.gpx.getDocument(app.entries.list()[0].id).document;});
  expect(result.name).toBe("initial (edited).gpx"); expect(result.tracks[0].segments[0].points[0].lat).not.toBe(35.68); expect(result.routes).toEqual(original.routes); expect(result.waypoints).toEqual(original.waypoints);
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0);
});
test("4J-C editor-owned modal panes stack handles above overlapping draft geometry and clean real drag gestures",async({page})=>{
  await instrumentPointerListeners(page);
  await editorSession(page,{overlap:true});
  const pointerBaseline = await recordPointerBaseline(page);
  const placement = await page.evaluate(() => {
    const { map } = window.phase4j;
    const vertex = document.querySelector(".leaflet-partially-editable-polyline-point");
    const midpoint = document.querySelector(".leaflet-partially-editable-polyline-new-point");
    const draft = document.querySelector(".tilia-gpx-editor-draft");
    const draftPane = draft.closest(".leaflet-pane");
    const handlesPane = vertex.closest(".leaflet-pane");
    const siblings = [...draftPane.parentElement.children];
    const hitHandles = element => {
      const box = element.getBoundingClientRect();
      const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !!target && handlesPane.contains(target);
    };
    return {
      separateEditorPanes: handlesPane !== draftPane && handlesPane !== map.getPane("markerPane"),
      bothHandleTypesSharePane: midpoint.closest(".leaflet-pane") === handlesPane,
      bands: [draftPane.dataset.tiliaMapBand, handlesPane.dataset.tiliaMapBand],
      z: [getComputedStyle(draftPane).zIndex, getComputedStyle(handlesPane).zIndex],
      // Equal band z-index: later-created sibling panes paint above earlier ones.
      handlesAfterDraft: handlesPane.parentElement === draftPane.parentElement &&
        siblings.indexOf(handlesPane) > siblings.indexOf(draftPane),
      vertexHit: hitHandles(vertex),
      midpointHit: hitHandles(midpoint),
      pointer: getComputedStyle(draft).pointerEvents,
    };
  });
  expect(placement).toEqual({
    separateEditorPanes: true, bothHandleTypesSharePane: true,
    bands: ["modal", "modal"], z: ["660", "660"], handlesAfterDraft: true,
    vertexHit: true, midpointHit: true, pointer: "auto",
  });
  await page.locator(".leaflet-partially-editable-polyline-point").first().click();
  await expect(page.locator(".tilia-gpx-editor-selection-ring")).toHaveCount(1);
  // Selection indicators keep their separate, noninteractive selection band.
  expect(await page.locator(".tilia-gpx-editor-selection-ring").evaluate(ring => ({
    band: ring.closest(".leaflet-pane").dataset.tiliaMapBand,
    z: getComputedStyle(ring.closest(".leaflet-pane")).zIndex,
    pointer: getComputedStyle(ring).pointerEvents,
  }))).toEqual({ band: "selection", z: "640", pointer: "none" });
  await dragMarker(page,".leaflet-partially-editable-polyline-point",20,10);
  await expect(page.getByRole("button",{name:"Undo",exact:true})).toBeEnabled();
  await dragMarker(page,".leaflet-partially-editable-polyline-new-point",15,-10);
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(4);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",10,15,{release:false});
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).not.toHaveCount(0);
  expect(await page.evaluate(() => window.nativePointerCount())).toBeGreaterThan(pointerBaseline);
  const overlapImage = test.info().outputPath("vendor-overlap-active-drag.png");
  await page.screenshot({ path: overlapImage });
  await test.info().attach("vendor-overlap-active-drag", { path: overlapImage, contentType: "image/png" });
  // End editing during the native pointer gesture without fabricating pointerup first.
  await page.evaluate(()=>document.querySelectorAll(".tilia-gpx-editor-action").forEach(button=>{if(button.textContent==="Cancel")button.click();}));
  await page.mouse.up();
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0);
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).toHaveCount(0);
  await expect(page.locator(".leaflet-container")).not.toHaveClass(/leaflet-dragging/);
  expect(await page.evaluate(() => window.nativePointerCount())).toBe(pointerBaseline);
  await page.getByRole("button",{name:"Start Edit",exact:true}).click();
  await clickDraft(page);
  await dragMarker(page,".leaflet-partially-editable-polyline-new-point",10,-10,{release:false});
  await page.evaluate(()=>window.phase4j.app.unuse("x-gpx-editor")); await page.mouse.up();
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0); await expect(page.locator(".tilia-gpx-editor-draft")).toHaveCount(0);
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).toHaveCount(0);
  expect(await page.evaluate(() => window.nativePointerCount())).toBe(pointerBaseline);
  await page.evaluate(()=>window.phase4j.app.use("x-gpx-editor")); await expect(page.getByRole("button",{name:"GPX Editor",exact:true})).toBeVisible();
});
test("4J-C unresolved vendor helper residue quarantines uninstall and prohibits successful reinstall",async({page})=>{
  await editorSession(page); await dragMarker(page,".leaflet-partially-editable-polyline-point",10,10,{release:false});
  const result=await page.evaluate(async()=>{
    const {app,map}=window.phase4j, original=map.removeLayer;
    let attempts=0;
    // Test-only fault injection at Leaflet's public removal API; no vendor internals.
    map.removeLayer=function(layer){if(layer.options?.dashArray==="5,1"){attempts++;throw new Error("injected helper removal failure");}return original.call(this,layer);};
    let cleanup,reinstall,retry;
    try{await app.unuse("x-gpx-editor");}catch(error){cleanup=error.code;}
    try{await app.use("x-gpx-editor");}catch(error){reinstall=error.code;}
    const first=attempts; try{await app.unuse("x-gpx-editor");}catch(error){retry=error.code;}
    map.removeLayer=original;
    return {cleanup,reinstall,retry,first,attempts,discoverable:app.listPlugins().includes("x-gpx-editor"),residual:document.querySelectorAll(".leaflet-overlay-pane path[stroke-dasharray='5,1']").length};
  }); await page.mouse.up();
  expect(result).toMatchObject({cleanup:"PLUGIN_TEARDOWN_FAILED",reinstall:"PLUGIN_QUARANTINED",retry:"PLUGIN_TEARDOWN_FAILED",discoverable:false}); expect(result.first).toBe(result.attempts); expect(result.residual).toBeGreaterThan(0);
});

test("4J-C overlapping draft geometry preserves popup and shell-control interaction", async ({ page }) => {
  await editorSession(page, { overlap: true });
  const before = await page.evaluate(async () => {
    const { Popup } = await import("leaflet");
    const { map } = window.phase4j;
    const button = document.createElement("button");
    button.textContent = "Popup probe";
    window.popupClicks = 0;
    button.addEventListener("click", () => window.popupClicks++);
    new Popup({ autoPan: false, closeOnClick: false }).setLatLng([35.681, 139.761]).setContent(button).openOn(map);
    return map.getZoom();
  });
  await page.getByRole("button", { name: "Popup probe", exact: true }).click();
  expect(await page.evaluate(() => window.popupClicks)).toBe(1);
  await page.locator(".leaflet-control-zoom-in").click();
  await expect.poll(() => page.evaluate(() => window.phase4j.map.getZoom())).toBe(before + 1);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Popup probe", exact: true })).toBeVisible();
});

async function milestoneSource(page) {
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await page.waitForFunction(()=>document.body.dataset.phase4jReady==="true");
  return page.evaluate(async()=>{
    const {app,map}=window.phase4j;map.setMaxZoom(20);map.setView([35.68,139.761],20);
    const entry=await app.domains.gpx.create({tracks:[
      {segments:[{points:[{lat:35.68,lon:139.76},{lat:35.68,lon:139.762}]}]},
      {segments:[{points:[{lat:35.681,lon:139.76},{lat:35.681,lon:139.763}]}]},
    ]});return entry.id;
  });
}
test("4J-D uses overlays-band Milestone without renderer, observes overlapping suppression and current preferences",async({page})=>{
  const id=await milestoneSource(page), markers=page.locator(".tilia-milestone");
  await expect(markers).toHaveCount(3);
  expect(await markers.first().evaluate(node=>node.closest(".leaflet-pane").dataset.tiliaMapBand)).toBe("overlays");
  await page.evaluate(()=>window.phase4j.app.unuse("tilia-gpx-renderer"));await expect(markers).toHaveCount(3);
  await page.evaluate(async id=>{
    const {app,context}=window.phase4j, {gpxDomainKey}=await import("/src/domains/index.js");
    window.milestoneLeases=[context.scope.child(),context.scope.child()].map(scope=>context.rendering.suppress({entryId:id,domain:gpxDomainKey,target:{kind:"track",trackIndex:0},expectedRevision:1,scope}));
  },id);await expect(markers).toHaveCount(2);
  await page.evaluate(()=>window.milestoneLeases[0].dispose());await expect(markers).toHaveCount(2);
  await page.evaluate(id=>window.phase4j.app.domains.gpx.setTrackVisibility(id,{trackIndex:0,visible:false},{expectedRevision:1}),id);
  await page.evaluate(()=>window.milestoneLeases[1].dispose());await expect(markers).toHaveCount(2);
  await page.evaluate(()=>window.phase4j.app.use("tilia-gpx-renderer"));await expect(markers).toHaveCount(2);
  await page.evaluate(id=>window.phase4j.app.domains.gpx.setTrackVisibility(id,{trackIndex:0,visible:true},{expectedRevision:2}),id);await expect(markers).toHaveCount(3);
  await page.evaluate(()=>window.phase4j.map.setZoom(14));await expect(markers).toHaveCount(0);
  await page.evaluate(()=>window.phase4j.map.setZoom(20));await expect(markers).toHaveCount(3);
  await page.evaluate(()=>window.phase4j.app.unuse("x-milestone"));await expect(markers).toHaveCount(0);
  await page.evaluate(()=>window.phase4j.app.use("x-milestone"));await expect(markers).toHaveCount(3);
  await page.evaluate(id=>window.phase4j.app.entries.remove(id),id);await expect(markers).toHaveCount(0);
});
test("4J-D editing suppression and source deletion withdraw Milestone while the detached draft remains usable",async({page})=>{
  const id=await milestoneSource(page), markers=page.locator(".tilia-milestone");await expect(markers).toHaveCount(3);
  await page.getByRole("button",{name:"GPX Editor",exact:true}).click();await page.getByRole("button",{name:"Start Edit",exact:true}).click();await expect(markers).toHaveCount(0);
  await page.evaluate(id=>window.phase4j.app.entries.remove(id),id);
  await expect(page.locator(".tilia-gpx-editor-draft")).toHaveCount(2);
  await page.getByRole("button",{name:"Save Copy",exact:true}).click();await expect(markers).toHaveCount(3);
  await page.evaluate(()=>window.phase4j.app.entries.clear());await expect(markers).toHaveCount(0);
});
test("4J-D entry deletion withdraws real markers before held remaining entry cleanup and final removed",async({page})=>{
  const id=await milestoneSource(page);await expect(page.locator(".tilia-milestone")).toHaveCount(3);
  await page.evaluate(async id=>{
    const {app,context}=window.phase4j;window.removalOrder=[];
    const scope=context.scope.child();scope.defer(()=>new Promise(resolve=>window.finishPresentationCleanup=resolve));
    context.entries.bindPresentationLifetime(id,{scope});
    context.entries.subscribe(event=>{if(event.type==="removed")window.removalOrder.push("removed");},{emitCurrent:false});
    window.deleting=app.entries.remove(id);
  },id);
  await expect(page.locator(".tilia-milestone")).toHaveCount(0);
  await page.waitForFunction(()=>typeof window.finishPresentationCleanup==="function");
  expect(await page.evaluate(()=>window.removalOrder)).toEqual([]);
  await page.evaluate(async()=>{window.finishPresentationCleanup();await window.deleting;});
  expect(await page.evaluate(()=>window.removalOrder)).toEqual(["removed"]);
  await page.evaluate(()=>window.phase4j.app.unuse("x-milestone"));await page.evaluate(()=>window.phase4j.app.use("x-milestone"));await expect(page.locator(".tilia-milestone")).toHaveCount(0);
});

test("4J-C vendor point dragging remains usable under an unrelated noninteractive Milestone overlay", async ({ page }) => {
  await editorSession(page);
  await page.evaluate(async () => {
    const { app, map } = window.phase4j;
    map.setView([35.68, 139.76], 18);
    await app.domains.gpx.create({ tracks: [{ segments: [{ points: [{ lat:35.66,lon:139.74 },{ lat:35.68,lon:139.76 }] }] }] });
  });
  await expect(page.locator(".tilia-milestone")).not.toHaveCount(0);
  const overlayImage = test.info().outputPath("vendor-unrelated-overlay.png");
  await page.screenshot({ path: overlayImage });
  await test.info().attach("vendor-unrelated-overlay", { path: overlayImage, contentType: "image/png" });
  await page.locator(".leaflet-partially-editable-polyline-point").first().click();
  await expect(page.locator(".tilia-gpx-editor-selection-ring")).toHaveCount(1);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",15,12);
  await expect(page.getByRole("button",{name:"Undo",exact:true})).toBeEnabled();
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(page.locator(".tilia-milestone")).not.toHaveCount(0);
});


test("4J-C public outer-layer removal terminates an active gesture and releases native pointer handlers", async ({ page }) => {
  await instrumentPointerListeners(page);await editorSession(page);
  const baseline=await recordPointerBaseline(page);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",15,12,{release:false});
  expect(await page.evaluate(()=>window.nativePointerCount())).toBeGreaterThan(baseline);
  await page.evaluate(()=>{
    // Test-only public Leaflet inventory identifies the directly owned draft path.
    window.phase4j.map.eachLayer(layer=>{if(layer.options?.className==="tilia-gpx-editor-draft")layer.remove();});
  });
  await page.mouse.up();
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0);
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).toHaveCount(0);
  expect(await page.evaluate(()=>window.nativePointerCount())).toBe(baseline);
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  expect(await page.evaluate(()=>window.nativePointerCount())).toBe(baseline);
});
