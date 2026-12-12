import { expect, test } from "@playwright/test";

const documentName = "琵琶湖疏水をたどる春の散策記録東山から山科までのルート.gpx";
const trackName = "HigashiyamaAndLakeBiwaCanalCyclingTrackWithoutSeparators";
const photoName = "LakeBiwaCanalPhotoAtTheFirstLockWithoutSeparators.jpg";

test("Layers cards wrap long names and preserve visual and keyboard order", async ({ page }, testInfo) => {
  await page.route("https://**/*", route => route.abort());
  await page.goto("/tests/fixtures/phase-4h/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Layers", exact: true });
  const button = name => panel.getByRole("button", { name, exact: true });
  const card = name => panel.locator(".tilia-layer-item").filter({ has: page.getByRole("button", { name, exact: true }) });
  const list = panel.locator(".tilia-layer-list");
  await expect(button("Delete all")).toBeDisabled();
  await expect(panel.getByText("No layers", { exact: true })).toBeVisible();
  await panel.screenshot({ path: testInfo.outputPath("layers-empty.png") });

  const gpxId = await page.evaluate(async ({ documentName, trackName }) => {
    const { app, map } = window.phase4h;
    map.setView([35, 135.8], 13);
    const point = (lat, lon, name) => ({ lat, lon, name });
    return (await app.domains.gpx.create({
      name: documentName,
      waypoints: [point(35, 135.8, "Start"), point(35.011, 135.81, "Goal")],
      routes: [{ name: "Canal path", points: [point(35, 135.8, "First lock"), point(35.003, 135.809, "Aqueduct")] }],
      tracks: [{ name: trackName, segments: [{ points: [point(35, 135.8), point(35.011, 135.81)] }] }],
    })).id;
  }, { documentName, trackName });
  await expect(card(documentName)).toBeVisible();
  await expect(button("Toggle Tracks")).toHaveAttribute("aria-expanded", "false");
  await expect(button("Delete all")).toBeEnabled();
  await panel.screenshot({ path: testInfo.outputPath("layers-gpx.png") });

  const photoId = await page.evaluate(async photoName => {
    const { app } = window.phase4h;
    const blob = await fetch("/tests/fixtures/photo-exif.jpg").then(response => response.blob());
    return (await app.domains.photo.create({
      data: { name: photoName, capturedAt: Date.UTC(2026, 3, 18, 8, 24), coordinate: null },
      preferences: { requestedTimeMode: "+09:00" }, blob,
    })).id;
  }, photoName);
  const photo = card(photoName), gpx = card(documentName);
  const photoHeading = photo.locator(".tilia-layer-card-heading");
  const photoDetails = photo.locator(".tilia-layer-card-body");
  const photoCheckbox = photo.getByRole("checkbox", { name: `Show entry ${photoId}` });
  const mode = photoDetails.getByRole("combobox", { name: `${photoName} photo time mode` });
  await expect(photoHeading.getByRole("button", { name: photoName, exact: true })).toBeVisible();
  await expect(photoHeading.getByRole("button", { name: `Fit ${photoName}`, exact: true })).toBeDisabled();
  await expect(photoDetails.locator(".tilia-layer-thumbnail")).toBeVisible();
  await expect(photoDetails.locator(".tilia-layer-meta")).toContainText("+09:00");
  await expect(mode).toHaveValue("custom");
  await photoCheckbox.focus();
  for (const control of [button(photoName), photo.getByRole("button", { name: "Remove" }), mode]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
  await panel.screenshot({ path: testInfo.outputPath("layers-mixed.png") });

  await page.setViewportSize({ width: 1280, height: 900 });
  await button("Toggle Waypoints").click();
  await button("Toggle Routes").click();
  await button("Toggle Canal path").click();
  await button("Toggle Tracks").click();
  await button(`Toggle ${trackName}`).click();
  const track = button(trackName);
  const picker = gpx.getByLabel(`Change color of ${trackName}`, { exact: true });
  const trackFit = button(`Fit ${trackName}`);
  const entryDisclosure = button(`Toggle ${documentName}`);
  const entryCheck = gpx.getByRole("checkbox", { name: /^Show entry / });
  const tracks = button("Toggle Tracks");
  const groupCheck = gpx.getByRole("checkbox", { name: `${documentName} tracks`, exact: true });
  const trackDisclosure = button(`Toggle ${trackName}`);
  const trackCheck = gpx.getByRole("checkbox", { name: `${documentName} show track 1`, exact: true });
  const segment = button("Segment #1 (2 points)");
  const segmentFit = button("Fit Segment #1 (2 points)");
  const align = async (first, second, property) => {
    const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
    expect(property(a)).toBeCloseTo(property(b), 0);
  };
  const centerX = box => box.x + box.width / 2;
  const centerY = box => box.y + box.height / 2;
  const endX = box => box.x + box.width;
  await align(entryCheck, tracks, centerX);
  await align(groupCheck, trackDisclosure, centerX);
  await align(trackCheck, trackDisclosure, centerY);
  const waypoint = button("Start");
  const routePoint = button("First lock");
  const textX = locator => locator.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects()[0].left;
  });
  const iconCenter = locator => locator.evaluate(node => {
    const style = getComputedStyle(node);
    const icon = getComputedStyle(node, "::before");
    const { left, top } = node.getBoundingClientRect();
    return {
      x: left + parseFloat(style.paddingInlineStart) + parseFloat(style.gridTemplateColumns) / 2,
      y: top + parseFloat(style.paddingBlockStart) + parseFloat(icon.marginBlockStart) + parseFloat(icon.height) / 2,
      justified: icon.justifySelf,
      mask: icon.maskImage,
    };
  });
  const checkLeafAlignment = async () => {
    const checkbox = await trackCheck.boundingBox();
    const disclosure = await trackDisclosure.boundingBox();
    for (const [leaf, depth] of [[waypoint, 0], [routePoint, 1], [segment, 1]]) {
      const icon = await iconCenter(leaf);
      const box = await leaf.boundingBox();
      expect(icon.mask).toContain("data:image/svg+xml");
      expect(icon.justified).toBe("center");
      expect(icon.x).toBeCloseTo(centerX(checkbox) + depth * disclosure.width, 0);
      expect(icon.y).toBeCloseTo(box.y + disclosure.height / 2, 0);
    }
    expect(await textX(waypoint)).toBeCloseTo(await textX(track), 0);
    expect(await textX(routePoint)).toBeCloseTo(await textX(segment), 0);
  };
  await checkLeafAlignment();
  await align(trackFit, segmentFit, endX);
  await align(entryDisclosure, gpx.getByRole("button", { name: "Remove" }), centerY);
  const [nameBox, pickerBox, fitBox] = await Promise.all([track.boundingBox(), picker.boundingBox(), trackFit.boundingBox()]);
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(pickerBox.x);
  expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(fitBox.x);
  await track.focus();
  await page.keyboard.press("Tab");
  await expect(picker).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(trackFit).toBeFocused();
  await expect(trackFit).toHaveText("");
  expect(await trackFit.evaluate(node => getComputedStyle(node, "::before").maskImage)).toContain("data:image/svg+xml");
  await segment.click({ position: { x: 12, y: 14 } });
  await segment.focus();
  await page.keyboard.press("Tab");
  await expect(segmentFit).toBeFocused();
  await expect(segment).toHaveAttribute("aria-pressed", "true");
  const routeName = button("Canal path");
  const visibleInk = await routeName.evaluate(node => getComputedStyle(node).color);
  await panel.getByRole("checkbox", { name: `${documentName} routes`, exact: true }).uncheck();
  await expect.poll(() => routeName.evaluate(node => getComputedStyle(node).color)).not.toBe(visibleInk);
  await expect(panel.getByRole("checkbox", { name: `${documentName} show route 1` })).toBeChecked();
  await expect(panel.getByRole("checkbox", { name: `${documentName} show route 1` })).toBeEnabled();
  await expect(gpx.getByRole("button", { name: "Fit Canal path" })).toBeEnabled();
  await expect(segment).toHaveAttribute("aria-pressed", "true");
  for (const [viewport, panelWidth, name] of [[1280, 360, "expanded"], [624, 600, "wide"], [320, 296, "narrow"]]) {
    await page.setViewportSize({ width: viewport, height: 1050 });
    expect((await panel.boundingBox()).width).toBe(panelWidth);
    await align(entryCheck, tracks, centerX);
    await align(groupCheck, trackDisclosure, centerX);
    await align(trackFit, segmentFit, endX);
    await checkLeafAlignment();
    expect(await list.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await list.evaluate(node => { node.scrollTop = 0; });
    await panel.screenshot({ path: testInfo.outputPath(`layers-${name}.png`) });
  }
  for (const control of [button(documentName), button(trackName), photoHeading, mode, photoDetails.locator(".tilia-photo-time-offset")]) {
    expect(await control.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  await list.evaluate(node => { node.scrollTop = 0; });
  await panel.screenshot({ path: testInfo.outputPath("layers-expanded-mobile.png") });

  await page.evaluate(id => window.phase4h.app.entries.remove(id), gpxId);
  await expect(list.locator(".tilia-layer-item")).toHaveCount(1);
  await expect(mode).toHaveValue("custom");
  await panel.screenshot({ path: testInfo.outputPath("layers-photo-mobile.png") });
});

test.describe("coarse pointer", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });

  test("Layers uses larger touch targets and keeps open and select separate", async ({ page }, testInfo) => {
    await page.route("https://**/*", route => route.abort());
    await page.goto("/tests/fixtures/phase-4h/");
    await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
    await page.evaluate(() => window.phase4h.app.domains.gpx.create({
      name: "Touch tree", waypoints: [{ name: "Start", lat: 35, lon: 135.8 }],
    }));
    await page.getByRole("button", { name: "Layers", exact: true }).tap();
    const panel = page.getByRole("dialog", { name: "Layers" });
    const disclose = panel.getByRole("button", { name: "Toggle Waypoints" });
    const { width, height } = await disclose.boundingBox();
    expect(width).toBe(24);
    expect(height).toBe(40);
    await disclose.tap();
    const point = panel.getByRole("button", { name: "Start", exact: true });
    await expect(point).toHaveAttribute("aria-pressed", "false");
    const check = panel.getByRole("checkbox", { name: "Touch tree waypoints" });
    const [leafBox, groupBox, checkBox] = await Promise.all([point.boundingBox(), disclose.boundingBox(), check.boundingBox()]);
    expect(leafBox.x + groupBox.width / 2).toBeCloseTo(checkBox.x + checkBox.width / 2 + groupBox.width, 0);
    await point.tap({ position: { x: 12, y: 20 } });
    await expect(point).toHaveAttribute("aria-pressed", "true");
    await panel.screenshot({ path: testInfo.outputPath("layers-touch.png") });
    await disclose.tap();
    await expect(disclose).toHaveAttribute("aria-expanded", "false");
    await expect(point).toHaveCount(0);
  });
});
