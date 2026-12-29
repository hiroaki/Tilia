import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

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
