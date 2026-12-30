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
