import { expect, test } from "@playwright/test";

const documentName = "琵琶湖疏水をたどる春の散策記録東山から山科までのルート.gpx";
const trackName = "HigashiyamaAndLakeBiwaCanalCyclingTrackWithoutSeparators";
const photoName = "LakeBiwaCanalPhotoAtTheFirstLockWithoutSeparators.jpg";

test("Layers cards wrap long names and preserve visual and keyboard order", async ({ page }, testInfo) => {
  await page.route("https://**/*", route => route.abort());
  await page.goto("/tests/fixtures/gpx-photo-layers/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Layers", exact: true });
  const button = name => panel.getByRole("button", { name, exact: true });
  const card = name => panel.locator(".tilia-layer-item").filter({ has: page.getByRole("button", { name, exact: true }) });
  const list = panel.locator(".tilia-layer-list");
  await expect(button("Delete all")).toBeDisabled();
  await expect(button("Collapse all")).toBeDisabled();
  await expect(button("Expand all")).toBeDisabled();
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
  const photoDisclosure = button(`Toggle ${photoName}`);
  const mode = photoDetails.getByRole("combobox", { name: `${photoName} photo time mode` });
  await expect(photoHeading.getByRole("button", { name: photoName, exact: true })).toBeVisible();
  await expect(photoHeading.getByRole("button", { name: `Fit ${photoName}`, exact: true })).toBeDisabled();
  await expect(photoDetails.locator(".tilia-layer-thumbnail")).toBeVisible();
  await expect(photoDetails.locator(".tilia-layer-meta")).toContainText("+09:00");
  await expect(mode).toHaveValue("custom");
  await photoDisclosure.focus();
  for (const control of [photoCheckbox, button(photoName), photo.getByRole("button", { name: "Remove" }), mode]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
  await panel.screenshot({ path: testInfo.outputPath("layers-mixed.png") });
  await photo.screenshot({ path: testInfo.outputPath("photo-expanded.png") });
  await photoDisclosure.press("Space");
  await expect(photoDisclosure).toHaveAttribute("aria-expanded", "false");
  await expect(photoDetails).toBeHidden();
  await photo.screenshot({ path: testInfo.outputPath("photo-collapsed.png") });

  await page.setViewportSize({ width: 1280, height: 900 });
  const collapse = button("Collapse all"), expand = button("Expand all");
  const actions = panel.locator(".tilia-layer-actions");
  expect(await actions.getByRole("button").evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label") ?? button.textContent)))
    .toEqual(["Collapse all", "Expand all", "Delete all"]);
  await expect(collapse).toHaveAttribute("title", "Collapse all");
  await expect(expand).toHaveAttribute("title", "Expand all");
  await button("Close").focus();
  await page.keyboard.press("Tab");
  await expect(collapse).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(expand).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("Delete all")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(photoDisclosure).toHaveAttribute("aria-expanded", "true");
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
    await align(photoDisclosure, entryDisclosure, centerX);
    await checkLeafAlignment();
    expect(await list.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    const [clearBox, collapseBox, expandBox, barBox] = await Promise.all([button("Delete all"), collapse, expand, actions].map(control => control.boundingBox()));
    expect(endX(collapseBox)).toBeLessThanOrEqual(expandBox.x);
    expect(endX(expandBox)).toBeLessThanOrEqual(clearBox.x);
    expect(collapseBox.x).toBeCloseTo(barBox.x + 4, 0);
    expect(endX(clearBox)).toBeCloseTo(endX(barBox) - 4, 0);
    expect(barBox.height).toBe(37);
    await list.evaluate(node => { node.scrollTop = 0; });
    await panel.screenshot({ path: testInfo.outputPath(`layers-${name}.png`) });
  }
  for (const control of [button(documentName), button(trackName), photoHeading, mode, photoDetails.locator(".tilia-photo-time-offset")]) {
    expect(await control.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  await list.evaluate(node => { node.scrollTop = 0; });
  await panel.screenshot({ path: testInfo.outputPath("layers-expanded-mobile.png") });
  await page.setViewportSize({ width: 1280, height: 1050 });
  await collapse.press("Space");
  await expect(photoDetails).toBeHidden();
  await expect(button("Toggle Tracks")).toBeHidden();
  await panel.screenshot({ path: testInfo.outputPath("layers-collapsed.png") });
  await entryDisclosure.click();
  await expect(button("Toggle Tracks")).toHaveAttribute("aria-expanded", "false");
  await expect(segment).toBeHidden();
  await expand.click();
  await expect(segment).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize({ width: 320, height: 1050 });
  await page.evaluate(id => window.phase4h.app.entries.remove(id), gpxId);
  await expect(list.locator(".tilia-layer-item")).toHaveCount(1);
  await expect(mode).toHaveValue("custom");
  await panel.screenshot({ path: testInfo.outputPath("layers-photo-mobile.png") });
});

test("Layers bulk disclosure persists mixed entries without mutating map or selection", async ({ page }) => {
  await page.route("https://**/*", route => route.abort());
  await page.goto("/tests/fixtures/gpx-photo-layers/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
  const ids = await page.evaluate(async () => {
    const { app, map } = window.phase4h;
    const start = { lat: 35, lon: 135.8, name: "Start" };
    map.setView([start.lat, start.lon], 13);
    const route = await app.domains.gpx.create({ name: "Routes.gpx", routes: [{ name: "Route", points: [start] }] });
    const track = await app.domains.gpx.create({ name: "Tracks.gpx", tracks: [{ name: "Track", segments: [{ points: [start] }] }] });
    await app.entries.setVisible(route.id, false);
    const gps = await app.domains.photo.create({ data: { name: "GPS.jpg", coordinate: start, capturedAt: 0 } });
    await app.domains.photo.create({ data: { name: "Timestamp.jpg", capturedAt: 0 } });
    await app.selection.request(app.domains.photo.selection.createCandidate(gps.id));
    return { route: route.id, gps: gps.id };
  });
  const launch = page.getByRole("button", { name: "Layers", exact: true });
  await launch.click();
  const panel = page.getByRole("dialog", { name: "Layers" });
  const button = name => panel.getByRole("button", { name, exact: true });
  const popup = page.locator(".leaflet-popup").filter({ hasText: "GPS.jpg" });
  await expect(popup).toBeVisible();
  const readMap = () => page.evaluate(() => {
    const { app, map } = window.phase4h;
    const { lat, lng } = map.getCenter();
    return { zoom: map.getZoom(), lat, lng, selection: app.selection.getCurrent() };
  });
  const before = await readMap();
  await button("Toggle Routes.gpx").click();
  await button("Toggle Timestamp.jpg").click();
  await button("Expand all").click();
  await expect(button("Start")).toBeVisible();
  await expect(button("Segment #1 (1 points)")).toBeVisible();
  await expect(button("Toggle Timestamp.jpg")).toHaveAttribute("aria-expanded", "true");
  await button("Collapse all").click();
  for (const entry of ["Routes.gpx", "Tracks.gpx", "GPS.jpg", "Timestamp.jpg"]) {
    await expect(button(`Toggle ${entry}`)).toHaveAttribute("aria-expanded", "false");
  }
  await expect(button("GPS.jpg")).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("checkbox", { name: `Show entry ${ids.route}` })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: `Show entry ${ids.gps}` })).toBeChecked();
  await expect(popup).toBeVisible();
  expect(await readMap()).toEqual(before);
  await button("Close").click();
  await launch.click();
  await expect(button("Toggle GPS.jpg")).toHaveAttribute("aria-expanded", "false");
  await button("Toggle Tracks.gpx").click();
  await expect(button("Toggle Tracks")).toHaveAttribute("aria-expanded", "false");
  await button("Toggle Tracks").click();
  await expect(button("Toggle Track")).toHaveAttribute("aria-expanded", "false");
  await page.evaluate(async () => window.phase4h.app.domains.gpx.create({
    name: "New.gpx", waypoints: [{ lat: 35, lon: 135.8 }],
  }));
  await expect(button("Toggle New.gpx")).toHaveAttribute("aria-expanded", "true");
  await expect(button("Toggle Waypoints")).toHaveAttribute("aria-expanded", "false");
  let accepted = false;
  const dialogs = [];
  page.on("dialog", async dialog => {
    dialogs.push([dialog.type(), dialog.message()]);
    if (accepted) await dialog.accept();
    else await dialog.dismiss();
  });
  const readEntries = () => page.evaluate(() => window.phase4h.app.entries.list().map(({ id, visible }) => [id, visible]));
  const readExpansion = () => panel.locator(".tilia-layer-disclosure").evaluateAll(buttons => buttons.map(node => node.getAttribute("aria-expanded")));
  const entriesBefore = await readEntries();
  const expansionBefore = await readExpansion();
  const layersBefore = await page.evaluateHandle(() => {
    const layers = new Set();
    window.phase4h.map.eachLayer(layer => layers.add(layer));
    return layers;
  });
  await button("Delete all").press("Enter");
  expect(dialogs).toEqual([["confirm", "Remove all layers from the map?"]]);
  expect(await readEntries()).toEqual(entriesBefore);
  expect(await readExpansion()).toEqual(expansionBefore);
  expect(await readMap()).toEqual(before);
  expect(await layersBefore.evaluate(layers => {
    const { map } = window.phase4h;
    let count = 0;
    map.eachLayer(() => count++);
    return count === layers.size && [...layers].every(layer => map.hasLayer(layer));
  })).toBe(true);
  await layersBefore.dispose();
  await expect(popup).toBeVisible();
  await expect(button("Delete all")).toBeEnabled();

  const timestamp = panel.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Timestamp.jpg", exact: true }) });
  await timestamp.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(timestamp).toHaveCount(0);
  expect(dialogs).toHaveLength(1);

  accepted = true;
  await button("Delete all").click();
  expect(dialogs).toHaveLength(2);
  expect(dialogs[1]).toEqual(dialogs[0]);
  await expect(panel.getByText("No layers", { exact: true })).toBeVisible();
  await expect(popup).toHaveCount(0);
  await expect(button("Delete all")).toBeDisabled();
  await expect(button("Collapse all")).toBeDisabled();
  await expect(button("Expand all")).toBeDisabled();
});

test.describe("coarse pointer", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });

  test("Layers uses larger touch targets and keeps open and select separate", async ({ page }, testInfo) => {
    await page.route("https://**/*", route => route.abort());
    await page.goto("/tests/fixtures/gpx-photo-layers/");
    await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
    await page.evaluate(() => window.phase4h.app.domains.gpx.create({
      name: "Touch tree", waypoints: [{ name: "Start", lat: 35, lon: 135.8 }],
    }));
    await page.evaluate(async () => {
      const blob = await fetch("/tests/fixtures/photo-exif.jpg").then(response => response.blob());
      await window.phase4h.app.domains.photo.create({ data: { name: "Canal.jpg", capturedAt: 0 }, blob });
    });
    await page.getByRole("button", { name: "Layers", exact: true }).tap();
    const panel = page.getByRole("dialog", { name: "Layers" });
    const disclose = panel.getByRole("button", { name: "Toggle Waypoints" });
    const { width, height } = await disclose.boundingBox();
    expect(width).toBe(24);
    expect(height).toBe(40);
    const collapse = panel.getByRole("button", { name: "Collapse all" });
    const expand = panel.getByRole("button", { name: "Expand all" });
    const photo = panel.getByRole("button", { name: "Toggle Canal.jpg" });
    await photo.tap();
    await expect(photo).toHaveAttribute("aria-expanded", "false");
    await expand.tap();
    await expect(photo).toHaveAttribute("aria-expanded", "true");
    const point = panel.getByRole("button", { name: "Start", exact: true });
    await expect(point).toHaveAttribute("aria-pressed", "false");
    const check = panel.getByRole("checkbox", { name: "Touch tree waypoints" });
    const [leafBox, groupBox, checkBox] = await Promise.all([point.boundingBox(), disclose.boundingBox(), check.boundingBox()]);
    expect(leafBox.x + groupBox.width / 2).toBeCloseTo(checkBox.x + checkBox.width / 2 + groupBox.width, 0);
    await point.tap({ position: { x: 12, y: 20 } });
    await expect(point).toHaveAttribute("aria-pressed", "true");
    const clear = panel.getByRole("button", { name: "Delete all" });
    const actions = panel.locator(".tilia-layer-actions");
    for (const [width, panelWidth] of [[1280, 360], [624, 600], [320, 296]]) {
      await page.setViewportSize({ width, height: 700 });
      expect((await panel.boundingBox()).width).toBe(panelWidth);
      const [del, up, down, photoToggle, bar] = await Promise.all([clear, collapse, expand, photo, actions].map(control => control.boundingBox()));
      expect(up.x + up.width).toBeLessThanOrEqual(down.x);
      expect(down.x + down.width).toBeLessThanOrEqual(del.x);
      expect(bar.height).toBe(49);
      for (const box of [up, down]) {
        expect(box.width).toBe(40);
        expect(box.height).toBe(40);
      }
      expect(photoToggle.width).toBe(24);
      expect(photoToggle.height).toBe(40);
      expect(await panel.locator(".tilia-layer-list").evaluate(list => list.scrollWidth <= list.clientWidth)).toBe(true);
      await panel.screenshot({ path: testInfo.outputPath(`layers-touch-${panelWidth}.png`) });
    }
    await collapse.tap();
    await expect(photo).toHaveAttribute("aria-expanded", "false");
    await expect(disclose).toBeHidden();
    await expect(point).toHaveCount(0);
  });
});

for (const hasTouch of [false, true]) {
  const pointer = hasTouch ? "coarse" : "fine";
  test.describe(`GPX point Fit with a ${pointer} pointer`, () => {
    test.use({ hasTouch });

    test("keeps Fit aligned and reachable in a dense point list", async ({ page }, testInfo) => {
      await page.route(/^https?:/, route => new URL(route.request().url()).hostname === "127.0.0.1"
        ? route.continue() : route.abort());
      await page.setViewportSize({ width: 1280, height: 1050 });
      await page.goto("/tests/fixtures/gpx-photo-layers/");
      await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
      const names = {
        waypoint: "HigashiyamaAndLakeBiwaCanalViewpointAlongTheOldWaterwayWithoutSeparators",
        routePoint: "琵琶湖疏水沿いの旧水路と取水施設を見渡す散策路の曲がり角と道案内の地点",
      };
      await page.evaluate(async ({ waypoint, routePoint }) => {
        const { app, map } = window.phase4h;
        map.setView([35, 135.8], 13, { animate: false });
        const points = (prefix, first) => Array.from({ length: 10 }, (_, index) => ({
          name: index === 0 ? first : `${prefix} ${index + 1}`,
          lat: 35 + index * 0.001,
          lon: 135.8 + index * 0.002,
        }));
        await app.domains.gpx.create({
          name: "Canal walk.gpx",
          waypoints: points("Waypoint", waypoint),
          routes: [{ name: "Canal route", points: points("Route point", routePoint) }],
        });
      }, names);

      const launch = page.getByRole("button", { name: "Layers", exact: true });
      await (hasTouch ? launch.tap() : launch.click());
      const panel = page.getByRole("dialog", { name: "Layers" });
      const button = (name) => panel.getByRole("button", { name, exact: true });
      const expand = button("Expand all");
      await (hasTouch ? expand.tap() : expand.click());
      const list = panel.locator(".tilia-layer-list");
      const leafRows = panel.locator(".tilia-gpx-children > .tilia-gpx-row, .tilia-gpx-route-points > .tilia-gpx-row");
      await expect(leafRows.locator(".tilia-gpx-fit")).toHaveCount(20);
      const longTitles = [button(names.waypoint), button(names.routePoint)];
      const longFits = [button(`Fit ${names.waypoint}`), button(`Fit ${names.routePoint}`)];
      for (const fit of longFits) {
        await expect(fit).toBeVisible();
        await expect(fit).toBeEnabled();
        await expect(fit).toHaveAttribute("title", "Fit");
      }
      for (const title of longTitles) await expect(title).toHaveAttribute("aria-pressed", "false");

      const standardFit = button("Fit Canal route");
      const mask = await standardFit.evaluate(node => getComputedStyle(node, "::before").maskImage);
      expect(mask).toContain("data:image/svg+xml");
      const geometry = () => leafRows.evaluateAll(rows => rows.map(row => {
        const title = row.querySelector(".tilia-gpx-node"), fit = row.querySelector(".tilia-gpx-fit");
        const nameBox = title.getBoundingClientRect(), fitBox = fit.getBoundingClientRect();
        return {
          nameWidth: nameBox.width, nameHeight: nameBox.height,
          gap: fitBox.left - nameBox.right, startOffset: fitBox.top - nameBox.top, right: fitBox.right,
          width: fitBox.width, height: fitBox.height, mask: getComputedStyle(fit, "::before").maskImage,
        };
      }));
      for (const [viewportWidth, panelWidth] of [[1280, 360], [320, 296]]) {
        await page.setViewportSize({ width: viewportWidth, height: 1050 });
        expect((await panel.boundingBox()).width).toBe(panelWidth);
        const standardBounds = await standardFit.boundingBox();
        const before = await geometry();
        for (const box of before) {
          expect(box.width).toBe(hasTouch ? 40 : 28);
          expect(box.height).toBe(hasTouch ? 40 : 24);
          expect(box.mask).toBe(mask);
          expect(box.right).toBeCloseTo(standardBounds.x + standardBounds.width, 0);
          expect(box.startOffset).toBeCloseTo(0, 0);
          expect(box.gap).toBeGreaterThanOrEqual(0);
        }
        for (const title of longTitles) {
          expect((await title.boundingBox()).height).toBeGreaterThan(hasTouch ? 40 : 24);
        }
        expect(await list.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);

        await longTitles[1].press("Enter");
        await expect(longTitles[1]).toHaveAttribute("aria-pressed", "true");
        expect(await geometry()).toEqual(before);
        await page.keyboard.press("Tab");
        await expect(longFits[1]).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(button("Route point 2")).toBeFocused();
        await list.evaluate(node => { node.scrollTop = 0; });
        await panel.screenshot({ path: testInfo.outputPath(`point-fit-${pointer}-${panelWidth}.png`) });
        await longTitles[1].press("Space");
        await expect(longTitles[1]).toHaveAttribute("aria-pressed", "false");
      }
    });
  });
}

for (const hasTouch of [false, true]) {
  test.describe(`Layers selection with a ${hasTouch ? "coarse" : "fine"} pointer`, () => {
    test.use({ hasTouch });

    test("highlights only the selected heading or tree row and keeps its tools usable", async ({ page }) => {
      await page.route(/^https?:/, route => new URL(route.request().url()).hostname === "127.0.0.1"
        ? route.continue() : route.abort());
      await page.setViewportSize({ width: hasTouch ? 320 : 1280, height: 1200 });
      await page.goto("/tests/fixtures/gpx-photo-layers/");
      await expect(page.locator("body")).toHaveAttribute("data-phase4h-ready", "true");
      await page.evaluate(async ({ documentName, trackName, photoName }) => {
        const { app, map } = window.phase4h;
        map.setView([35, 135.8], 13);
        const point = { lat: 35, lon: 135.8 };
        const points = [{ ...point, name: "Lock" }, { lat: 35.01, lon: 135.81 }];
        await app.domains.gpx.create({
          name: documentName, waypoints: [{ ...point, name: "Start" }],
          routes: [{ name: "Canal", points }], tracks: [{ name: trackName, segments: [{ points }] }],
        });
        await app.domains.photo.create({ data: { name: photoName, capturedAt: Date.UTC(2026, 3, 18), coordinate: point } });
      }, { documentName, trackName, photoName });
      await page.getByRole("button", { name: "Layers", exact: true }).click();
      const panel = page.getByRole("dialog", { name: "Layers" });
      const button = name => panel.getByRole("button", { name, exact: true });
      await button("Expand all").click();
      const cards = panel.locator(".tilia-layer-card");
      const photo = cards.filter({ has: page.getByRole("button", { name: photoName, exact: true }) });
      const geometry = () => panel.locator(".tilia-layer-card, .tilia-gpx-row, button, input, select")
        .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      const before = await geometry();
      const highlighted = () => panel.evaluate(root => {
        const fill = "rgb(220, 232, 250)";
        return [...root.querySelectorAll(".tilia-layer-card, .tilia-gpx-row")]
          .filter(row => getComputedStyle(row, row.matches(".tilia-layer-card") ? "::before" : null).backgroundColor === fill)
          .map(row => row.querySelector("button[aria-pressed]").textContent);
      });
      const details = photo.locator(".tilia-layer-card-body");
      const normal = await details.evaluate(node => getComputedStyle(node).backgroundColor);
      for (const name of [documentName, "Start", "Canal", "Lock", trackName, "Segment #1 (2 points)", photoName]) {
        await button(name).click();
        await expect(button(name)).toHaveAttribute("aria-pressed", "true");
        expect(await highlighted()).toEqual([name]);
        const owner = name === photoName ? photo : cards.first();
        await expect(owner).toHaveCSS("border-top-color", "rgb(180, 198, 228)");
        if (name === documentName || name === photoName) {
          const fill = await owner.evaluate(card => {
            const style = getComputedStyle(card, "::before");
            return { width: parseFloat(style.width), height: parseFloat(style.height) };
          });
          const first = await owner.locator(".tilia-layer-adapter-leading").boundingBox();
          const last = await owner.getByRole("button", { name: "Remove", exact: true }).boundingBox();
          expect(fill.width).toBeCloseTo(last.x + last.width - first.x, 0);
          expect(fill.height).toBeCloseTo((await button(name).boundingBox()).height, 0);
        }
        expect(await geometry()).toEqual(before);
        await expect(details).toHaveCSS("background-color", normal);
        if (name === trackName) {
          const picker = panel.getByLabel(`Change color of ${trackName}`);
          await picker.click({ trial: true });
          await picker.fill("#ff3300");
          await expect(picker).toHaveValue("#ff3300");
          await expect(button(name)).toHaveAttribute("aria-pressed", "true");
        }
      }
      await button(photoName).press("Space");
      await expect(button(photoName)).toHaveAttribute("aria-pressed", "false");
      expect(await highlighted()).toEqual([]);
      await button(photoName).press("Enter");
      await page.keyboard.press("Tab");
      const fit = button(`Fit ${photoName}`);
      await expect(fit).toBeFocused();
      await expect(fit).toHaveCSS("outline-style", "solid");
      await fit.hover();
      await expect(fit).toHaveCSS("background-color", "rgb(238, 241, 244)");
      await fit.click();
      await button(`Toggle ${photoName}`).click();
      await expect(details).toBeHidden();
      await expect(button(photoName)).toHaveAttribute("aria-pressed", "true");
      await photo.getByRole("checkbox").uncheck();
      await expect(button(photoName)).toHaveAttribute("aria-pressed", "false");
      await button(photoName).click();
      await expect(button(photoName)).toHaveAttribute("aria-pressed", "true");
      const remove = photo.getByRole("button", { name: "Remove", exact: true });
      await remove.hover();
      await expect(remove).toHaveCSS("background-color", "rgb(253, 240, 239)");
      await remove.click();
      await expect(photo).toHaveCount(0);
    });
  });
}
