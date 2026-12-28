import { expect, test } from "@playwright/test";

test.use({ timezoneId: "America/New_York" });

const timestamp = Date.parse("2024-11-03T06:30:00.737Z");
const start = { lat: 35.6801234567, lon: 139.7581234567 };
const end = { lat: 35.681, lon: 139.76 };
const longName = "長いウェイポイント名称".repeat(12) + "LongUnbrokenName".repeat(8);
const source = {
  name: "Survey.gpx",
  waypoints: [{ ...start, name: longName }, end],
  routes: [{ name: "Survey Route", points: [start, { ...end, name: "Finish" }] }],
  tracks: [{ name: "Survey Track", segments: [
    { points: [{ lat: 35.677, lon: 139.757 }] },
    { points: [{ ...start, timestamp }, end] },
  ] }],
};

const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const input = (scope, name) => scope.locator(`input[aria-label="${name} value"]`);

async function openEditor(page, data = source) {
  await page.goto("/tests/fixtures/editor.html");
  await page.waitForFunction(() => window.editorHarness);
  await page.evaluate(async data => {
    const { app, map } = window.editorHarness;
    await app.domains.gpx.create(data);
    map.setView([35.68, 139.76], 16, { animate: false });
  }, data);
  await button(page, "GPX Editor").click();
}

async function readDocuments(page) {
  return page.evaluate(() => {
    const { app } = window.editorHarness;
    return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
  });
}

test("session controls follow the lifecycle and preserve a pending cell through panel replacement", async ({ page }) => {
  await openEditor(page);
  await expect(page.getByRole("tab")).toHaveText(["Waypoints", "Routes", "Tracks"]);
  await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
  const startEdit = button(page, "Start Edit");
  const save = button(page, "Save Copy");
  const undo = button(page, "Undo");
  const redo = button(page, "Redo");
  await expect(save).toHaveCount(0);
  await startEdit.click();
  await expect(tab(page, "Waypoints")).toBeFocused();
  await expect(startEdit).toHaveCount(0);
  await expect(page.getByText("Survey (edited).gpx", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await expect(page.getByText("Selected: none", { exact: true })).toBeVisible();
  await tab(page, "Routes").click();
  const first = page.getByRole("table", { name: "Route points" }).locator("tbody tr").first();
  await button(first, /Edit Latitude:/).click();
  const lat = input(page, "Latitude");
  await lat.fill("95.89128");
  await expect(save).toBeDisabled();
  await expect(lat).toHaveAccessibleDescription(/Enter a latitude/);
  await button(page, "Close").click();
  await button(page, "GPX Editor").click();
  await expect(tab(page, "Routes")).toHaveAttribute("aria-selected", "true");
  await expect(lat).toBeFocused();
  await expect(lat).toHaveValue("95.89128");
  await button(page, "Layers").click();
  await expect(page.getByRole("dialog", { name: "Layers" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Route points" })).toHaveCount(0);
  await button(page, "GPX Editor").click();
  await expect(lat).toBeFocused();
  await expect(lat).toHaveValue("95.89128");
  await button(page, "Cancel").click();
  await expect(startEdit).toBeFocused();
  await expect(save).toHaveCount(0);
  expect(await readDocuments(page)).toHaveLength(1);
  await button(page, "Close").click();
  await button(page, "GPX Editor").click();
  await expect(tab(page, "Waypoints")).toHaveAttribute("aria-selected", "true");
});

test("Route cells cross rows, keep invalid edits open, and record each valid edit once", async ({ page }) => {
  await openEditor(page);
  await button(page, "Start Edit").click();
  await tab(page, "Routes").click();
  const rows = page.getByRole("table", { name: "Route points" }).locator("tbody tr");
  const first = rows.first(), last = rows.last();
  const name = input(page, "Name"), lat = input(page, "Latitude"), lon = input(page, "Longitude");
  const undo = button(page, "Undo"), redo = button(page, "Redo"), save = button(page, "Save Copy");
  const names = () => button(page, /Edit Name:/).allTextContents();

  await button(first, /Edit Name:/).press("Enter");
  await expect(name).toHaveValue("");
  await name.press("Shift+Tab");
  await expect(button(page, "Delete Route")).toBeFocused();
  await expect(undo).toBeDisabled();
  await button(first, /Edit Longitude:/).click();
  await lon.fill("180");
  await lon.press("Shift+Tab");
  await expect(lon).toBeFocused();
  await expect(save).toBeDisabled();
  await lon.fill("139.759");
  await lon.press("Tab");
  await expect(name).toBeFocused();
  await expect(last).toHaveClass(/-selected/);
  await expect(page.locator(".tilia-route-point-selected")).toHaveText("2");
  await name.press("Shift+Tab");
  await expect(lon).toBeFocused();
  await expect(first).toHaveClass(/-selected/);
  await lon.press("Enter");
  await expect(button(first, /Edit Longitude:/)).toBeFocused();
  await button(last, /Edit Name:/).click();
  await name.fill("Finish revised");
  await button(last, /Edit Latitude:/).click();
  await expect(lat).toBeFocused();
  await lat.fill("45");
  await lat.press("Escape");
  await expect(button(last, /Edit Latitude:/)).toBeFocused();
  await button(last, /Edit Longitude:/).click();
  await lon.press("Tab");
  await expect(button(page, "Add Point")).toBeFocused();
  expect(await names()).toEqual(["—", "Finish revised"]);
  await undo.click();
  expect(await names()).toEqual(["—", "Finish"]);
  await undo.click();
  await expect(undo).toBeDisabled();
  await redo.click();
  await redo.click();
  await expect(redo).toBeDisabled();
  await save.click();
  await expect(button(page, "Start Edit")).toBeFocused();
  const [original, copy] = await readDocuments(page);
  expect(copy.routes[0].points).toEqual([
    { ...original.routes[0].points[0], lon: 139.759 },
    { ...original.routes[0].points[1], name: "Finish revised" },
  ]);
});

async function selectTrackPoints(page) {
  await page.evaluate(() => {
    const { map } = window.editorHarness;
    map.eachLayer(layer => {
      if (!layer.getEditablePointRange || layer.getLatLngs().length !== 2) return;
      layer.fire("click", { latlng: layer.getLatLngs()[0] });
    });
  });
  await button(page, "Select area").click();
  const positions = await page.evaluate(points => {
    const { map } = window.editorHarness;
    const rect = map.getContainer().getBoundingClientRect();
    return points.map(point => {
      const pixel = map.latLngToContainerPoint([point.lat, point.lon]);
      return { x: pixel.x + rect.x, y: pixel.y + rect.y };
    });
  }, [start, end]);
  const [left, right] = positions;
  await page.mouse.move(left.x - 10, right.y - 10);
  await page.mouse.down();
  await page.mouse.move(right.x + 10, left.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect(button(page, "Delete 2 points")).toBeEnabled();
}

test("Track cells preserve high precision, empty fields, DST fold, and the selected point set", async ({ page }) => {
  await openEditor(page);
  await button(page, "Start Edit").click();
  await tab(page, "Tracks").click();
  await selectTrackPoints(page);
  await expect(page.getByRole("combobox", { name: "Draft segment" }).locator("option:checked")).toHaveText("Segment 2");
  const rows = page.getByRole("table", { name: "Selected track points" }).locator("tbody tr");
  const first = rows.first(), last = rows.last();
  const lat = input(page, "Lat"), lon = input(page, "Lon"), ele = input(page, "Ele"), time = input(page, "Time");
  const undo = button(page, "Undo"), redo = button(page, "Redo"), save = button(page, "Save Copy");

  await button(first, /Edit Lat:/).press("Space");
  await expect(lat).toBeFocused();
  await lat.press("Shift+Tab");
  await expect(button(page, "Select")).toBeFocused();
  await button(first, /Edit Lat:/).press("Enter");
  await expect(lat).toHaveValue(String(start.lat));
  await lat.press("Tab");
  await expect(lon).toBeFocused();
  await lon.press("Tab");
  await expect(ele).toBeFocused();
  await ele.pressSequentially("-");
  await expect(ele).toHaveAttribute("aria-invalid", "true");
  await ele.press("Tab");
  await expect(ele).toBeFocused();
  await expect(save).toBeDisabled();
  await ele.press("Escape");
  await expect(button(first, /Edit Ele:/)).toBeFocused();
  await button(first, /Edit Ele:/).press("Enter");
  await ele.press("Tab");
  await expect(time).toBeFocused();
  await expect(time).toHaveValue("2024-11-03T01:30");
  await time.press("Tab");
  await expect(input(last, "Lat")).toBeFocused();
  await lat.press("Shift+Tab");
  await expect(input(first, "Time")).toBeFocused();
  await time.press("Enter");
  await expect(button(first, /Edit Time:/)).toBeFocused();
  await expect(undo).toBeDisabled();
  await expect(button(page, "Delete 2 points")).toBeEnabled();

  await button(last, /Edit Lat:/).press("Enter");
  await lat.pressSequentially("35.682");
  await expect(lat).toHaveValue("35.682");
  await lat.press("Tab");
  await expect(lon).toBeFocused();
  await lon.fill("139.761");
  await button(last, /Edit Time:/).click();
  await expect(time).toBeFocused();
  await time.press("Tab");
  await expect(button(page, "Add Point")).toBeFocused();
  await undo.click();
  await undo.click();
  await expect(undo).toBeDisabled();
  await button(first, /Edit Time:/).press("Enter");
  await time.press("Tab");
  await lat.press("Escape");
  await expect(redo).toBeEnabled();
  await redo.click();
  await redo.click();
  await expect(redo).toBeDisabled();
  await expect(button(page, "Delete 2 points")).toBeEnabled();
  await save.click();
  await expect(button(page, "Start Edit")).toBeFocused();
  const [original, copy] = await readDocuments(page);
  expect(copy.tracks[0].segments[1].points).toEqual([
    original.tracks[0].segments[1].points[0],
    { ...original.tracks[0].segments[1].points[1], lat: 35.682, lon: 139.761 },
  ]);
  expect(copy.tracks[0].segments[1].points[0].timestamp).toBe(timestamp);
});

test("Waypoint layout scrolls only the table until the actual panel becomes short", async ({ page }) => {
  await openEditor(page, {
    ...source, waypoints: Array.from({ length: 100 }, (_, index) =>
      ({ lat: 35.68 + index * 0.00001, lon: 139.76, name: index === 99 ? longName : `Waypoint ${index + 1}` })),
  });
  await button(page, "Start Edit").click();
  const list = page.locator(".tilia-waypoint-list:visible");
  const panelBody = page.locator(".tilia-side-panel-body");
  const add = button(page, "Add Waypoint");
  const footer = page.locator(".tilia-editor-footer:visible");
  const rows = list.locator("tbody tr");
  const header = list.locator("thead");
  await expect(rows).toHaveCount(100);
  await expect(add).toBeInViewport();
  await expect(footer).toBeInViewport();
  expect(await list.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  expect(await panelBody.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);

  await add.focus();
  await page.evaluate(() => {
    window.editorHarness.map.eachLayer(layer => {
      if (layer.getElement?.()?.classList.contains("tilia-waypoint-marker") &&
        Math.abs(layer.getLatLng().lat - 35.68099) < 1e-8) layer.fire("click");
    });
  });
  await expect(add).toBeFocused();
  await expect(rows.last()).toBeInViewport();
  await expect(header).toBeInViewport();
  await expect(footer).toContainText(longName);
  await expect(button(rows.last(), /Edit Name:/)).toHaveAccessibleName(`Edit Name: ${longName}`);
  await button(rows.last(), /Edit Latitude:/).press("Enter");
  const latitude = input(page, "Latitude");
  await latitude.fill("91");
  const originalHeight = await rows.last().evaluate(node => node.offsetHeight);
  await expect(button(page, "Save Copy")).toBeDisabled();

  await page.locator("#map").evaluate(node => { node.style.height = "360px"; });
  await expect.poll(() => list.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
  expect(await panelBody.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  await expect(latitude).toBeFocused();
  await expect(latitude).toHaveValue("91");
  await latitude.press("Escape");
  expect(await rows.last().evaluate(node => node.offsetHeight)).toBe(originalHeight);
  await add.scrollIntoViewIfNeeded();
  await expect(add).toBeInViewport();
  await expect(footer).toBeInViewport();
  await page.locator("#map").evaluate(node => { node.style.height = "100%"; });
  await expect.poll(() => list.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
});

async function verticalGeometry(locator) {
  return locator.evaluate(node => {
    const { top, height } = node.getBoundingClientRect();
    return { top, height };
  });
}

async function expectStableGeometry(locator, initial) {
  const current = await verticalGeometry(locator);
  expect(Math.abs(current.top - initial.top)).toBeLessThan(1);
  expect(Math.abs(current.height - initial.height)).toBeLessThan(1);
}

test("session actions keep the tab position and empty tables reserve three data rows", async ({ page }) => {
  await openEditor(page, { ...source, waypoints: [], routes: [] });
  const tabList = page.getByRole("tablist");
  const originalTabGeometry = await verticalGeometry(tabList);
  await button(page, "Start Edit").click();
  await expectStableGeometry(tabList, originalTabGeometry);

  const waypoints = page.getByRole("table", { name: "Waypoints", exact: true });
  const tableFrame = page.locator(".tilia-waypoint-list:visible");
  const add = button(page, "Add Waypoint");
  const footer = page.locator(".tilia-editor-footer:visible");
  const addGeometry = await verticalGeometry(add);
  const footerGeometry = await verticalGeometry(footer);
  const emptyFrame = await verticalGeometry(tableFrame);
  await expect(waypoints.getByRole("columnheader")).toHaveText(["#", "Sym", "Name", "Lat", "Lon"]);
  await expect(waypoints.getByText("This GPX has no waypoints.")).toBeVisible();

  for (let count = 1; count <= 3; count++) {
    await add.click();
    await expect(waypoints.locator("[data-waypoint-id]")).toHaveCount(count);
    await expectStableGeometry(tableFrame, emptyFrame);
    await expectStableGeometry(add, addGeometry);
    await expectStableGeometry(footer, footerGeometry);
  }
  const row = waypoints.locator("[data-waypoint-id]").first();
  const heading = waypoints.getByRole("columnheader").first();
  const expectedMinimum = 3 * (await verticalGeometry(row)).height + (await verticalGeometry(heading)).height;
  expect(emptyFrame.height).toBeGreaterThanOrEqual(expectedMinimum);
  await add.click();
  expect((await verticalGeometry(tableFrame)).height).toBeGreaterThan(emptyFrame.height);

  const undo = button(page, "Undo");
  for (let count = 3; count >= 0; count--) {
    await undo.click();
    await expect(waypoints.locator("[data-waypoint-id]")).toHaveCount(count);
    await expectStableGeometry(add, addGeometry);
    await expectStableGeometry(footer, footerGeometry);
  }

  await tab(page, "Routes").click();
  const routePoints = page.getByRole("table", { name: "Route points" });
  await expect(routePoints.getByRole("columnheader")).toHaveText(["#", "Sym", "Name", "Lat", "Lon"]);
  await expect(routePoints.getByText("This GPX has no routes.")).toBeVisible();
  const addPoint = button(page, "Add Point");
  const addPointGeometry = await verticalGeometry(addPoint);
  await button(page, "Add Route").click();
  await expect(routePoints.locator("[data-route-point-row-id]")).toHaveCount(1);
  await expectStableGeometry(addPoint, addPointGeometry);
  await button(routePoints, /Select route point 1/).click();
  await button(page, "Delete Point").click();
  await expect(routePoints.getByText("This route has no points.")).toBeVisible();
  await expectStableGeometry(addPoint, addPointGeometry);
  for (let count = 1; count <= 3; count++) {
    await addPoint.click();
    await expect(routePoints.locator("[data-route-point-row-id]")).toHaveCount(count);
    await expectStableGeometry(addPoint, addPointGeometry);
  }

  await button(page, "Cancel").click();
  await expectStableGeometry(tabList, originalTabGeometry);
  await button(page, "Start Edit").click();
  await expectStableGeometry(tabList, originalTabGeometry);
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  await expectStableGeometry(tabList, originalTabGeometry);
});

test("row number focus and selection are independent for keyboard and mouse", async ({ page }) => {
  await openEditor(page);
  await button(page, "Start Edit").click();
  const panel = page.getByRole("tabpanel", { name: "Waypoints", exact: true });
  const first = button(panel, /Select waypoint 1/), second = button(panel, /Select waypoint 2/);
  const edit = button(panel, "Edit"), remove = button(panel, "Delete");
  const editPosition = await verticalGeometry(edit);
  const isFocusVisible = button => button.evaluate(node => node.matches(":focus-visible"));

  await panel.focus();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  expect(await isFocusVisible(first)).toBe(true);
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expectStableGeometry(edit, editPosition);
  await edit.focus();
  await page.keyboard.press("Tab");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(edit).toBeFocused();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Edit Waypoint" }).getByLabel("Name", { exact: true })).toHaveValue(longName);
  await page.keyboard.press("Escape");

  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  expect(await isFocusVisible(second)).toBe(false);
  expect(await second.evaluate(node => getComputedStyle(node).borderTopColor)).toBe("rgba(0, 0, 0, 0)");
  await expectStableGeometry(edit, editPosition);

  await tab(page, "Routes").click();
  const route = page.getByRole("table", { name: "Route points" });
  const last = button(route, /Select route point 2/);
  await button(route, /Edit Longitude:/).first().focus();
  await page.keyboard.press("Tab");
  await expect(last).toBeFocused();
  await expect(last).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Space");
  await expect(last).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  await expect(button(route, /Symbol for route point 2/)).toBeFocused();
  for (let index = 0; index < 7; index++) await page.keyboard.press("Tab");
  await expect(button(page, "Move Up")).toBeFocused();
  await expect(last).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(button(route, /Select route point 1: Finish/)).toHaveAttribute("aria-pressed", "true");
});

test("track segment controls stay put and the time cell displays a local date and time", async ({ page }) => {
  await openEditor(page);
  await button(page, "Start Edit").click();
  await tab(page, "Tracks").click();
  const selectArea = button(page, "Select area");
  const segmentControls = await verticalGeometry(selectArea);
  const table = page.getByRole("table", { name: "Selected track points" });
  await expect(table.getByRole("columnheader")).toHaveText(["Lat", "Lon", "Ele", "Time"]);
  await expect(table.getByText("Click a draft track segment to edit its points.")).toBeVisible();
  await expect(selectArea).toBeDisabled();
  await selectTrackPoints(page);
  await expectStableGeometry(selectArea, segmentControls);
  const timeButton = button(table, /^Edit Time: 2024-/);
  await expect(timeButton).toHaveText("2024-11-03 01:30:00");
  const time = input(page, "Time");
  await timeButton.click();
  await expect(time).toHaveAttribute("type", "datetime-local");
  await time.fill("2024-11-05T12:34:56");
  await time.press("Escape");
  await expect(timeButton).toBeFocused();
  await timeButton.click();
  await time.fill("2024-11-05T12:34:56");
  await time.press("Enter");
  await expect(button(table, "Edit Time: 2024-11-05 12:34:56")).toBeFocused();
  await button(page, "Undo").click();
  await expect(timeButton).toHaveText("2024-11-03 01:30:00");
});

test("clicking the native time indicator opens Chromium's picker without committing the edit", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Calendar indicator location uses Chromium's user-agent shadow tree");
  await openEditor(page);
  await button(page, "Start Edit").click();
  await tab(page, "Tracks").click();
  await selectTrackPoints(page);
  await button(page, /^Edit Time: 2024-/).click();
  const time = input(page, "Time");
  const devtools = await page.context().newCDPSession(page);
  const { root } = await devtools.send("DOM.getDocument", { depth: -1, pierce: true });
  function findCalendar(node) {
    if (node.attributes?.includes("-webkit-calendar-picker-indicator")) return node;
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
      const indicator = findCalendar(child);
      if (indicator) return indicator;
    }
  }
  const indicator = findCalendar(root);
  const { model: { border } } = await devtools.send("DOM.getBoxModel", { nodeId: indicator.nodeId });
  await page.mouse.click((border[0] + border[2]) / 2, (border[1] + border[5]) / 2);
  await expect.poll(() => time.evaluate(node => node.matches(":open"))).toBe(true);
  await expect(button(page, "Undo")).toBeDisabled();
  await devtools.detach();
});
