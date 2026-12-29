import { expect, test } from "@playwright/test";

test("late Photo images update Layers and the open popup in place", async ({ page }) => {
  await page.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    return url.hostname === "127.0.0.1" ? route.continue() : route.abort();
  });
  await page.goto("/tests/fixtures/gpx-photo-layers/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
  const ids = await page.evaluate(async () => {
    const { app, map } = window.phase4h;
    map.setView([35, 135], 13, { animate: false });
    const photo = app.domains.photo;
    const gps = await photo.create({ data: { name: "GPS photo", coordinate: { lat: 35, lon: 135 } } });
    const timestamp = await photo.create({ data: { name: "Timestamp photo", capturedAt: 0 } });
    const response = await fetch("/tests/fixtures/photo-exif.jpg");
    if (!response.ok) throw new Error(`Photo fixture request failed: ${response.status}`);
    const blob = await response.blob();
    window.phase4h.setPreview = (id, available = true) => {
      const { revision, snapshot: { data } } = photo.get(id);
      return photo.replaceData(id, { ...data, blob: available ? blob : null }, { expectedRevision: revision });
    };
    await app.selection.request(photo.selection.createCandidate(gps.id));
    return { gps: gps.id, timestamp: timestamp.id };
  });

  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Layers" });
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const row = (name) => panel.locator(".tilia-layer-item").filter({
    has: page.getByRole("button", { name, exact: true }),
  });
  const gpsImage = row("GPS photo").locator(".tilia-layer-thumbnail");
  const timestampImage = row("Timestamp photo").locator(".tilia-layer-thumbnail");
  const gpsDisclosure = button("Toggle GPS photo");
  const timestampDisclosure = button("Toggle Timestamp photo");
  const popup = page.locator(".leaflet-popup").filter({ hasText: "GPS photo" });
  const popupImage = popup.locator(".tilia-popup-thumbnail");
  await expect(popup).toBeVisible();
  const originalPopup = await popup.elementHandle();
  const popupTip = popup.locator(".leaflet-popup-tip-container");
  const [beforeBox, beforeTip] = await Promise.all([popup.boundingBox(), popupTip.boundingBox()]);
  const mapState = () => page.evaluate(() => {
    const { app, map } = window.phase4h;
    const { lat, lng } = map.getCenter();
    return { lat, lng, zoom: map.getZoom(), selection: app.selection.getCurrent(), visible: app.entries.list().map(({ visible }) => visible) };
  });

  await button("Collapse all").click();
  await expect(timestampDisclosure).toHaveAttribute("aria-expanded", "false");
  await expect(gpsDisclosure).toBeHidden();
  const before = await mapState();
  await page.evaluate(() => {
    const { map } = window.phase4h;
    window.phase4h.previewNavigation = [];
    for (const name of ["panTo", "panBy", "fitBounds", "setView", "setZoom"]) {
      const original = map[name];
      map[name] = function (...args) {
        window.phase4h.previewNavigation.push(name);
        return original.apply(this, args);
      };
    }
  });
  const update = (id, available = true) => page.evaluate(
    ([entryId, next]) => window.phase4h.setPreview(entryId, next), [id, available],
  );
  const decoded = (image) => expect.poll(() => image.evaluate((node) => node.naturalWidth)).toBeGreaterThan(0);

  await update(ids.gps);
  await decoded(gpsImage);
  await decoded(popupImage);
  await expect(gpsDisclosure).toHaveAttribute("aria-expanded", "true");
  expect(await popup.evaluate((node, original) => node === original, originalPopup)).toBe(true);
  expect((await popup.boundingBox()).height).toBeGreaterThan(beforeBox.height);
  const afterTip = await popupTip.boundingBox();
  expect(afterTip.x).toBeCloseTo(beforeTip.x, 0);
  expect(afterTip.y).toBeCloseTo(beforeTip.y, 0);
  await expect(popupImage).toBeVisible();
  await expect(button("GPS photo")).toHaveAttribute("aria-pressed", "true");
  expect(await mapState()).toEqual(before);
  expect(await page.evaluate(() => window.phase4h.previewNavigation)).toEqual([]);

  await button("Expand all").click();
  const offset = row("Timestamp photo").locator(".tilia-photo-time-offset");
  await row("Timestamp photo").locator(".tilia-photo-time-mode-select").selectOption("custom");
  await offset.fill("08:30");
  const draft = await offset.elementHandle();
  await update(ids.timestamp);
  await decoded(timestampImage);
  await expect(offset).toBeFocused();
  await expect(offset).toHaveValue("08:30");
  expect(await offset.evaluate((node, original) => node === original, draft)).toBe(true);

  await button("Collapse all").click();
  await expect(timestampDisclosure).toHaveAttribute("aria-expanded", "false");
  await expect(offset).toBeHidden();
  await update(ids.timestamp, false);
  await update(ids.timestamp);
  await decoded(timestampImage);
  await expect(timestampDisclosure).toHaveAttribute("aria-expanded", "false");
  await row("Timestamp photo").getByRole("button", { name: "Remove", exact: true }).focus();
  await page.keyboard.press("Tab");
  expect(await row("Timestamp photo").locator(".tilia-photo-layer-content").evaluate(
    (details) => details.contains(document.activeElement),
  )).toBe(false);
});
