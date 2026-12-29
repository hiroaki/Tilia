import { expect, test } from "@playwright/test";

async function fixture(page, kind, x, width = 1280) {
  await page.setViewportSize({ width, height: 800 });
  await page.route(/^https?:/, route => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort());
  await page.goto("/tests/fixtures/gpx-photo-layers/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
  await page.evaluate(async ({ kind, x }) => {
    const { app, map } = window.phase4h;
    map.setView([35, 135], 13, { animate: false });
    const { lat, lng: lon } = map.containerPointToLatLng([x, 420]);
    const point = { lat, lon, name: "Edge" };
    if (kind === "photo") {
      window.entry = await app.domains.photo.create({ data: { name: "Edge", coordinate: { lat, lon } } });
    } else {
      const data = kind === "route-point" ? { routes: [{ name: "Route", points: [point, { lat: lat + 0.01, lon }] }] } : { waypoints: [point] };
      window.entry = await app.domains.gpx.create({ name: "edge.gpx", ...data });
    }
    window.pans = [];
    const panBy = map.panBy;
    map.panBy = function (offset, options) {
      window.pans.push(Array.isArray(offset) ? offset : [offset.x, offset.y]);
      return panBy.call(this, offset, options);
    };
  }, { kind, x });
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Layers" });
  const button = name => panel.getByRole("button", { name, exact: true });
  if (kind === "waypoint") await button("Toggle Waypoints").click();
  if (kind === "route-point") {
    await button("Toggle Routes").click();
    await button("Toggle Route").click();
  }
  return button;
}

async function geometry(page) {
  return page.evaluate(() => {
    const { map, app } = window.phase4h;
    const panel = document.querySelector(".tilia-side-panel").getBoundingClientRect();
    const popup = document.querySelector(".leaflet-popup").getBoundingClientRect();
    return { gap: panel.left - popup.right, width: popup.width, zoom: map.getZoom(),
      center: map.getCenter(), pans: window.pans, kind: app.selection.getCurrent()?.ref.kind };
  });
}

async function paint(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

for (const kind of ["waypoint", "route-point", "photo"]) {
  test(`Layers ${kind} clears the side panel with one minimal animated pan`, async ({ page }) => {
    const button = await fixture(page, kind, 910);
    await button("Edge").click();
    await expect.poll(async () => (await geometry(page)).gap).toBeCloseTo(5, 0);
    const state = await geometry(page);
    expect(state).toMatchObject({ zoom: 13, kind, pans: [[157, 0]] });
    if (kind === "photo") {
      await page.evaluate(async () => {
        const photo = window.phase4h.app.domains.photo;
        const { revision, snapshot: { data } } = photo.get(window.entry.id);
        const blob = await (await fetch("/tests/fixtures/photo-exif.jpg")).blob();
        await photo.replaceData(window.entry.id, { ...data, blob }, { expectedRevision: revision });
      });
      await expect.poll(() => page.locator(".leaflet-popup img").evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
      await paint(page);
      expect(await geometry(page)).toEqual(state);
    }
  });
}

test("visible Layers selection stays put, Fit and row deselection remain independent", async ({ page }) => {
  const button = await fixture(page, "waypoint", 450);
  const center = await page.evaluate(() => window.phase4h.map.getCenter());
  await button("Edge").click();
  await paint(page);
  expect(await geometry(page)).toMatchObject({ center, pans: [], zoom: 13, kind: "waypoint" });
  await button("Fit Edge").click();
  await expect.poll(() => page.evaluate(() => window.phase4h.map.getZoom())).toBe(18);
  await expect(button("Edge")).toHaveAttribute("aria-pressed", "true");
  await button("Edge").click();
  await expect(page.locator(".leaflet-popup")).toHaveCount(0);
  expect(await page.evaluate(() => window.phase4h.app.selection.getCurrent())).toBeNull();
});

test("same Waypoint from a marker and a passive replacement keep ordinary placement", async ({ page }) => {
  const button = await fixture(page, "waypoint", 850);
  await button("Edge").click();
  await expect.poll(async () => (await geometry(page)).gap).toBeCloseTo(5, 0);
  // Restore the original center for both sources. Reopen the same selection
  // from its visible marker after dismissing just the popup.
  await page.locator(".leaflet-popup-close-button").click();
  await page.evaluate(() => { window.phase4h.map.setView([35, 135], 13, { animate: false }); window.pans.length = 0; });
  await page.locator('.tilia-waypoint-pin[title="Edge"]').click();
  await paint(page);
  expect(await geometry(page)).toMatchObject({ kind: "waypoint", gap: -92, zoom: 13, pans: [] });
  await page.evaluate(async () => {
    const gpx = window.phase4h.app.domains.gpx;
    await gpx.setStylePreset(window.entry.id, "magenta", { expectedRevision: gpx.get(window.entry.id).revision });
  });
  await expect.poll(() => page.evaluate(() => window.phase4h.app.selection.getCurrent().ref.revision)).toBe(2);
  await paint(page);
  expect(await geometry(page)).toMatchObject({ kind: "waypoint", gap: -92, zoom: 13, pans: [] });
});

test("narrow Layers cannot fit the popup and adds no pan", async ({ page }) => {
  const button = await fixture(page, "waypoint", 195, 390);
  await button("Edge").click();
  await paint(page);
  expect(await geometry(page)).toMatchObject({ pans: [], zoom: 13, kind: "waypoint" });
});

test("popup crossing both the map and panel edge moves once", async ({ page }) => {
  const button = await fixture(page, "waypoint", 1230);
  await button("Edge").click();
  await expect.poll(async () => (await geometry(page)).gap).toBeCloseTo(5, 0);
  expect(await geometry(page)).toMatchObject({ pans: [[477, 0]], zoom: 13 });
});

test("reentrant ordinary request for the same Waypoint supersedes pending Layers placement", async ({ page }) => {
  const button = await fixture(page, "waypoint", 850);
  await page.evaluate(() => {
    const { app } = window.phase4h;
    const sub = app.selection.subscribeRequests(current => {
      sub.unsubscribe();
      const target = { kind: "waypoint", waypointIndex: current.ref.waypointIndex };
      window.repeated = app.selection.request(app.domains.gpx.selection.createCandidate(current.entryId, target));
    });
  });
  await button("Edge").click();
  expect(await page.evaluate(async () => (await window.repeated)?.ref.kind)).toBe("waypoint");
  await paint(page);
  expect(await geometry(page)).toMatchObject({ kind: "waypoint", gap: -92, zoom: 13, pans: [] });
});

test("narrow selection still uses Leaflet's ordinary map-edge padding", async ({ page }) => {
  const button = await fixture(page, "waypoint", 365, 390);
  await button("Edge").click();
  const mapGap = () => page.evaluate(() => document.querySelector("#map").getBoundingClientRect().right
    - document.querySelector(".leaflet-popup").getBoundingClientRect().right);
  await expect.poll(mapGap).toBeCloseTo(5, 0);
  const state = await geometry(page);
  expect(state.zoom).toBe(13);
  expect(state.pans).toHaveLength(1);
});

test("later panel changes leave the settled map position alone", async ({ page }) => {
  const button = await fixture(page, "waypoint", 910);
  await button("Edge").click();
  await expect.poll(async () => (await geometry(page)).gap).toBeCloseTo(5, 0);
  const before = await geometry(page);
  await page.getByRole("dialog", { name: "Layers" }).evaluate(panel => { panel.style.width = "420px"; });
  await paint(page);
  expect(await geometry(page)).toEqual({ ...before, gap: -55 });
  await button("Close").click();
  await paint(page);
  const closed = await geometry(page);
  expect(closed).toMatchObject({ center: before.center, zoom: before.zoom, pans: before.pans });
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await paint(page);
  expect(await geometry(page)).toEqual({ ...before, gap: -55 });
});

for (const [side, anchor, gap, pan] of [
  ["right", 1600, 5, 847],
  ["left", -320, 603, -475],
]) {
  test(`fully offscreen ${side} Layers Waypoint arrives in one pan`, async ({ page }) => {
    const button = await fixture(page, "waypoint", anchor);
    const settled = page.evaluate(() => new Promise(resolve => window.phase4h.map.once("moveend", () => resolve())));
    await button("Edge").click();
    await settled;
    expect(await geometry(page)).toMatchObject({ gap, width: 300, zoom: 13, pans: [[pan, 0]] });
  });
}
