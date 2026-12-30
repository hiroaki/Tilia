import { expect, test } from "@playwright/test";

test("Fit uses individual point coordinates without renderers, independently of title clicks", async ({ page }) => {
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto("/tests/fixtures/gpx-photo-layers/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
  const ids = await page.evaluate(async () => {
    const { app, map } = window.phase4h;
    await app.unuse("tilia-gpx-renderer"); await app.unuse("tilia-photo-renderer");
    const gpx = await app.domains.gpx.create({ name: "navigation.gpx", tracks: [{ name: "A", segments: [
      { points: [{ lat: 1, lon: 10 }, { lat: 2, lon: 20 }] }, { points: [{ lat: 3, lon: 30 }] },
    ] }], routes: [{ name: "R", points: [{ lat: 5, lon: 50 }, { lat: 6, lon: 60 }] }],
      waypoints: [{ name: "W", lat: 7, lon: 70 }] });
    const photo = await app.domains.photo.create({ data: { name: "photo.jpg", coordinate: { lat: 35, lon: 135 } }, blob: new Blob(["photo"]) });
    await app.entries.setVisible(gpx.id, false); await app.entries.setVisible(photo.id, false);
    window.navigationCalls = { fits: [], pans: [], requests: [] };
    app.selection.subscribeRequests(({ ref }) => window.navigationCalls.requests.push(ref.kind));
    const fit = map.fitBounds, pan = map.panTo;
    map.fitBounds = function (bounds, options) { window.navigationCalls.fits.push({ bounds, options }); return fit.call(this, bounds, { ...options, animate: false }); };
    map.panTo = function (point, options) { window.navigationCalls.pans.push(point); return pan.call(this, point, { ...options, animate: false }); };
    return { gpx: gpx.id, photo: photo.id };
  });
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByRole("button", { name: "Toggle Tracks", exact: true }).click();
  await page.getByRole("button", { name: "Fit A", exact: true }).click();
  expect(await page.evaluate(() => window.navigationCalls.fits.at(-1))).toEqual({ bounds: [[1, 10], [3, 30]], options: { padding: [20, 20], maxZoom: 18 } });
  await expect(page.getByRole("button", { name: "Reveal W", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Toggle Waypoints", exact: true }).click();
  const waypoint = page.getByRole("button", { name: "W", exact: true });
  const readSelection = () => page.evaluate(() => window.phase4h.app.selection.getCurrent());
  const checkPointFit = async (lat, lng) => {
    const { fit, center, zoom } = await page.evaluate(() => {
      const { map } = window.phase4h;
      return { fit: window.navigationCalls.fits.at(-1), center: map.getCenter(), zoom: map.getZoom() };
    });
    expect(fit).toEqual({ bounds: [[lat, lng], [lat, lng]], options: { padding: [20, 20], maxZoom: 18 } });
    expect(center.lat).toBeCloseTo(lat, 4);
    expect(center.lng).toBeCloseTo(lng, 4);
    expect(zoom).toBe(18);
  };

  await waypoint.press("Enter");
  await expect(waypoint).toHaveAttribute("aria-pressed", "true");
  const waypointSelection = await readSelection();
  await page.keyboard.press("Tab");
  const waypointFit = page.getByRole("button", { name: "Fit W", exact: true });
  await expect(waypointFit).toBeFocused();
  await waypointFit.press("Enter");
  await checkPointFit(7, 70);
  expect(await readSelection()).toEqual(waypointSelection);
  await waypoint.press("Space");
  await expect(waypoint).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "Toggle Routes", exact: true }).click();
  await page.getByRole("button", { name: "Toggle R", exact: true }).click();
  await page.getByRole("button", { name: "Fit Point #2", exact: true }).click();
  await checkPointFit(6, 60);
  expect(await readSelection()).toBeNull();

  await page.getByRole("button", { name: "Fit photo.jpg", exact: true }).click();
  await checkPointFit(35, 135);
  await expect(page.getByRole("button", { name: "Reveal photo.jpg", exact: true })).toHaveCount(0);
  const photoName = page.getByRole("button", { name: "photo.jpg", exact: true });
  await photoName.click();
  await expect.poll(() => page.evaluate(() => window.phase4h.app.selection.getCurrent())).toMatchObject({ entryId: ids.photo, ref: { kind: "photo" } });
  expect(await page.evaluate(() => window.navigationCalls.pans)).toEqual([]);
  await photoName.click();
  await expect(photoName).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "Toggle A", exact: true }).click();
  await page.evaluate(() => { window.navigationCalls.requests.length = 0; });
  for (const name of ["navigation.gpx", "R", "A", "Segment #1 (2 points)", "W", "Point #2"]) {
    const title = page.getByRole("button", { name, exact: true });
    await title.dblclick();
    await expect(title).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => window.phase4h.app.selection.getCurrent())).toBeNull();
  }
  const calls = await page.evaluate(() => window.navigationCalls);
  expect(calls.fits).toHaveLength(4);
  expect(calls.pans).toEqual([]);
  expect(calls.requests).toEqual(["document", "route", "track", "segment", "waypoint", "route-point"]);
  expect(await page.evaluate(() => window.phase4h.app.entries.list().map(entry => entry.visible))).toEqual([false, false]);
  expect(errors).toEqual([]);
});
