import { expect, test } from "@playwright/test";
import { symbols, defaultFlag } from "../../src/gpx/symbols/catalog.js";

const field = ".tilia-gpx-popup-symbol";
const popup = ".tilia-info-popup-window";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const blue = symbols.find(s => s.id === "flag-blue");
const custom = "M4 21V3H19V13H4";
const unknown = '<img src=x onerror="alert(1)">';
const standard = ["tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter"];

async function setup(page, names, plugins = standard) {
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.evaluate(async ({ names, plugins, custom }) => {
    const { createDefaultTiliaApp, gpxSymbolSetKey } = await import("/src/index.js");
    const point = (symbol, i) => ({ lat: 35.68, lon: 139.76, symbol, name: "Stop " + (i + 1) });
    const points = names.map(point);
    const data = {
      name: "Trail.gpx", waypoints: points,
      routes: [{ name: "Trail", points }],
      tracks: [{ name: "Walk", segments: [{ points: [point("Bridge", 0)] }] }],
    };
    const app = window.lifecycle.create({ plugins });
    await app.ready;
    const entry = await app.domains.gpx.create(data);
    window.entryId = entry.id;
    window.selectPoint = (kind, i, target = app, id = entry.id) => {
      const ref = kind === "waypoint" ? { kind, waypointIndex: i }
        : kind === "route-point" ? { kind, routeIndex: 0, pointIndex: i }
        : { kind, trackIndex: 0, segmentIndex: 0, pointIndex: i };
      target.selection.request(target.domains.gpx.selection.createCandidate(id, ref));
    };
    window.secondApp = async ids => {
      const node = document.createElement("div");
      node.id = "second";
      node.style.cssText = "width:700px;height:600px";
      document.body.append(node);
      const second = window.other = createDefaultTiliaApp(node, {
        plugins: ids, baseMapOptions: { tileUrl: "/tiles/{z}/{x}/{y}.png", center: [35.68, 139.76], zoom: 13 },
      });
      await second.ready;
      const { id } = await second.domains.gpx.create(data);
      window.selectPoint("waypoint", 0, second, id);
    };
    window.artwork = {
      id: "x-popup-symbol-test",
      setup(context) {
        const json = JSON.stringify({
          version: 1, id: "pins", name: "Pins", author: "Example", license: "MIT",
          icons: [
            { id: "flag-blue", color: "#ff0000", paths: [{ d: custom, strokeWidth: 2 }] },
            { id: "bridge", paths: [{ d: "M0 0L99 99", strokeWidth: 2 }] },
          ],
        });
        context.services.provide(gpxSymbolSetKey, { getSet: () => json });
      },
    };
  }, { names, plugins, custom });
}

const swap = (page, on) => page.evaluate(async on => {
  const app = window.lifecycle.app;
  if (on) await app.use(window.artwork);
  else await app.unuse(window.artwork.id);
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}, on);

const mask = element => element.evaluate(el => {
  const style = getComputedStyle(el, "::before");
  return { svg: decodeURIComponent(style.maskImage === "none" ? style.backgroundImage : style.maskImage), color: style.backgroundColor, width: style.width, height: style.height };
});

for (const kind of ["waypoint", "route-point"]) {
  test(`overlapping ${kind} popups show all catalog symbols, literal unknown text and unset values`, async ({ page }) => {
    const names = [...symbols.map(item => item.name), unknown, null, "flag, BLUE"];
    await setup(page, names);
    const text = page.locator(field);
    for (const [i, name] of names.entries()) {
      await page.evaluate(([k, i]) => window.selectPoint(k, i), [kind, i]);
      await expect(text).toHaveText(name ?? "Not set");
      await expect(text.locator("img")).toHaveCount(0);
      const icon = await mask(text);
      expect(icon).toMatchObject({ width: "16px", height: "16px" });
      const symbol = symbols[i] ?? (i === names.length - 1 ? blue : defaultFlag);
      for (const path of symbol.paths) expect(icon.svg).toContain(path.d);
      await expect(page.locator(".tilia-selection-crosshair")).toHaveCount(1);
      if (name === blue.name || name === unknown || name === null) {
        await expect(page.locator(popup)).toHaveCSS("opacity", "1");
        await page.locator(popup).screenshot({ path: test.info().outputPath(kind + "-" + i + ".png") });
      }
    }
    await page.evaluate(() => window.selectPoint("track-point", 0));
    await expect(page.locator(popup)).toContainText("Bridge");
    await expect(text).toHaveCount(0);
  });
}

async function waitForPlacement(page) {
  // Let the initial Layers placement complete before observing artwork changes.
  await expect.poll(() => page.evaluate(() =>
    document.querySelector(".tilia-side-panel").getBoundingClientRect().left -
    document.querySelector(".leaflet-popup").getBoundingClientRect().right)).toBeCloseTo(5, 0);
  await expect(page.locator(popup)).toHaveCSS("opacity", "1");
}

test("Layers, map, popup and editor share artwork without reopening or editing", async ({ page }) => {
  await setup(page, [blue.name, "Bridge"], [...standard, "tilia-layers", "x-gpx-editor"]);
  await button(page, "Layers").click();
  const panel = page.getByRole("dialog", { name: "Layers" });
  await button(panel, "Toggle Waypoints").click();
  const row = button(panel, "Stop 1");
  await row.click();
  const text = page.locator(field);
  await expect(text).toBeVisible();
  await waitForPlacement(page);
  const original = await mask(text);
  await expect(row).toHaveAttribute("aria-pressed", "true");
  const close = page.locator(".leaflet-popup-close-button");
  await close.focus();
  await page.evaluate(() => {
    const app = window.lifecycle.app, map = app.getMap();
    const layer = document.querySelector(".leaflet-popup");
    const selection = app.selection.getCurrent(), before = app.rendering.getStatus(window.entryId);
    const documentBefore = app.domains.gpx.get(window.entryId);
    const cross = document.querySelector(".tilia-selection-crosshair");
    let opened, pans = 0;
    map.eachLayer(l => { if (l.getElement?.() === layer) opened = l; });
    map.on("movestart", () => pans++);
    const rect = layer.getBoundingClientRect();
    window.unchanged = () => {
      const after = app.rendering.getStatus(window.entryId);
      const view = app.domains.gpx.get(window.entryId);
      return {
        popup: map.hasLayer(opened) && opened.getElement() === layer,
        crosshair: cross === document.querySelector(".tilia-selection-crosshair"),
        selection: app.selection.getCurrent() === selection,
        stationary: pans === 0 && JSON.stringify(rect) === JSON.stringify(layer.getBoundingClientRect()),
        rendering: before.currentToken === after.currentToken && before.semanticRevision === after.semanticRevision,
        data: view.revision === documentBefore.revision && view.snapshot === documentBefore.snapshot,
      };
    };
  });
  const pin = page.locator(".tilia-waypoint-pin").first();
  const sign = page.locator(".tilia-route-point-marker").first();
  for (const on of [true, false, true]) {
    await swap(page, on);
    const path = on ? custom : blue.paths[0].d;
    expect(await mask(text)).toEqual(await mask(row));
    expect((await mask(text)).svg).toContain(path);
    expect((await mask(text)).color).toBe(on ? "rgb(255, 0, 0)" : original.color);
    for (const item of [pin, sign]) await expect(item.locator("path")).toHaveAttribute("d", path);
    await expect(close).toBeFocused();
    expect(await page.evaluate(() => window.unchanged())).toEqual({
      popup: true, crosshair: true, selection: true, stationary: true, rendering: true, data: true,
    });
  }
  await page.locator(popup).screenshot({ path: test.info().outputPath("external.png") });
  await text.evaluate(el => { window.retired = el; window.oldStyle = el.style.cssText; });
  await close.click();
  await swap(page, false);
  await expect(text).toHaveCount(0);
  expect(await page.evaluate(() => !window.retired.isConnected && window.retired.style.cssText === window.oldStyle)).toBe(true);
  await swap(page, true);
  await button(panel, "Stop 2").click();
  const bridge = symbols.find(s => s.id === "bridge").paths[0].d;
  expect((await mask(text)).svg).toContain(bridge);
  expect(await mask(text)).toEqual(await mask(button(panel, "Stop 2")));
  await expect(page.locator(".tilia-waypoint-pin").last().locator("path")).toHaveAttribute("d", bridge);
  await button(panel, "Stop 2").click();
  await expect(text).toHaveCount(0);
  await button(page, "GPX Editor").click();
  await button(page, "Start Edit").click();
  await page.getByRole("tab", { name: "Waypoints" }).click();
  await button(page, "Select waypoint 1: Stop 1").click();
  await button(page, "Edit").click();
  const input = page.locator(".tilia-waypoint-dialog").getByLabel("Symbol", { exact: true });
  const preview = page.locator(".tilia-symbol-preview");
  const artwork = () => preview.evaluate(el => decodeURIComponent(getComputedStyle(el).maskImage));
  expect(await artwork()).toContain(custom);
  await input.fill("Bridge");
  expect(await artwork()).toContain(bridge);
  await input.fill(blue.name);
  await swap(page, false);
  expect(await artwork()).toContain(blue.paths[0].d);
  await input.press("Escape");
  await expect(button(page, "Undo")).toBeDisabled();
});

test("separate apps and provider-first popup remounts preserve their own sets", async ({ page }) => {
  await setup(page, [blue.name], ["tilia-gpx-renderer", "tilia-map-selection-presenter"]);
  await page.evaluate(ids => window.secondApp(ids), standard);
  await swap(page, true);
  await page.evaluate(async () => {
    await window.lifecycle.app.use("tilia-gpx-ui");
    window.selectPoint("route-point", 0);
  });
  const first = page.locator("#map " + field), other = page.locator("#second " + field);
  expect((await mask(first)).svg).toContain(custom);
  expect((await mask(other)).svg).toContain(blue.paths[0].d);
  await page.evaluate(() => window.lifecycle.app.unuse("tilia-gpx-ui"));
  await expect(first).toHaveCount(0);
  await swap(page, false);
  await page.evaluate(() => window.lifecycle.app.use("tilia-gpx-ui"));
  expect(await mask(first)).toEqual(await mask(other));
  await swap(page, true);
  await page.evaluate(() => window.lifecycle.app.destroy());
  await expect(first).toHaveCount(0);
  expect((await mask(other)).svg).toContain(blue.paths[0].d);
  await page.evaluate(() => window.other.destroy());
});

async function provideColors(page, same = false) {
  await page.evaluate(async same => {
    const { gpxSymbolSetKey } = await import("/src/index.js");
    const json = JSON.stringify({
      version: 1, id: "split", name: "Split", author: "Example", license: "MIT",
      icons: [{ id: "flag-blue", color: same ? "#000000" : "#008564", paths: [
        { d: "M2 12L12 2L22 12Z", fill: true, color: same ? "#cc2941" : undefined },
        { d: "M2 12L12 22L22 12Z", fill: true, color: "#CC2941" },
      ] }],
    });
    const id = same ? "x-same-color" : "x-split";
    if (window.artwork.id !== id) {
      window.artwork = {
        id,
        setup(context) { context.services.provide(gpxSymbolSetKey, { getSet: () => json }); },
      };
    }
  }, same);
  await swap(page, true);
}

async function expectSplit(item, forced = false) {
  const actual = await item.evaluate(el => {
    const pseudo = el.matches("button, .tilia-gpx-popup-symbol") ? "::before" : null;
    const style = getComputedStyle(el, pseudo);
    return {
      image: decodeURIComponent(style.backgroundImage), mask: decodeURIComponent(style.maskImage),
      color: style.backgroundColor, stale: ["--gpx-symbol-color", "--gpx-symbol-mask"].some(k => el.style.getPropertyValue(k)),
    };
  });
  expect(actual.stale).toBe(false);
  expect(forced ? actual.image : actual.mask).toBe("none");
  const svg = forced ? actual.mask : actual.image;
  expect(svg).toContain('fill="#008564"');
  expect(svg).toContain('fill="#CC2941"');
  if (forced) expect(actual.color).not.toBe("rgba(0, 0, 0, 0)");
}

async function expectMapColors(marker, colors) {
  await expect(marker).toHaveAttribute("aria-description", blue.name);
  await expect.poll(() => marker.locator("svg path").evaluateAll(paths =>
    paths.map(p => getComputedStyle(p).fill))).toEqual(colors);
}

const splitColors = ["rgb(0, 133, 100)", "rgb(204, 41, 65)"];

test("mixed path colors and forced colors agree across map, Layers and open Popup", async ({ page }) => {
  await setup(page, [blue.name], [...standard, "tilia-layers"]);
  for (const name of ["Layers", "Toggle Waypoints", "Toggle Routes", "Toggle Trail"]) await button(page, name).click();
  const rows = page.locator(".tilia-gpx-node").filter({ hasText: /^Stop 1$/ });
  await expect(rows).toHaveCount(2);
  await rows.first().click();
  const text = page.locator(field);
  await expect(text).toHaveText(blue.name);
  const markers = [page.locator(".tilia-waypoint-pin"), page.locator(".tilia-route-point-marker")];
  const targets = [rows.first(), rows.last(), text];
  await waitForPlacement(page);
  const original = await mask(text);
  await page.screenshot({ path: test.info().outputPath("before.png") });
  await provideColors(page);
  for (const target of targets) await expectSplit(target);
  for (const marker of markers) await expectMapColors(marker, splitColors);
  await expect(rows.first()).toHaveAccessibleDescription(blue.name);
  await expect(rows.first()).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: test.info().outputPath("split.png") });
  await page.emulateMedia({ forcedColors: "active" });
  for (const target of targets) await expectSplit(target, true);
  for (const marker of markers) {
    const paint = await marker.locator("svg path").first().evaluate(el => getComputedStyle(el).fill);
    expect(["none", ...splitColors]).not.toContain(paint);
    await expectMapColors(marker, [paint, paint]);
  }
  await page.screenshot({ path: test.info().outputPath("forced.png") });
  await page.emulateMedia({ forcedColors: "none" });
  await swap(page, false);
  await provideColors(page, true);
  for (const target of targets) {
    expect(await mask(target)).toMatchObject({ color: splitColors[1], svg: expect.stringContaining("M2 12L12 22") });
    expect(await target.evaluate(el => el.style.getPropertyValue("--gpx-symbol-image"))).toBe("");
  }
  for (const marker of markers) await expectMapColors(marker, [splitColors[1], splitColors[1]]);
  await swap(page, false);
  for (const target of targets) expect(await mask(target)).toEqual(original);
});

for (const route of [false, true]) {
  test(`Editor alone switches ${route ? "route point" : "waypoint"} artwork in place during both edits`, async ({ page }) => {
    await setup(page, [blue.name], ["x-gpx-editor"]);
    await button(page, "GPX Editor").click();
    await button(page, "Start Edit").click();
    await page.getByRole("tab", { name: route ? "Routes" : "Waypoints" }).click();
    const cell = page.locator(".tilia-symbol-cell:visible");
    const icon = cell.locator(".tilia-editor-symbol");
    const marker = page.locator(route ? "[data-route-point-id]" : ".tilia-waypoint-marker");
    await cell.click();
    const picker = page.locator(".tilia-symbol-picker");
    for (const direct of [false, true]) {
      if (direct) await cell.press("F2");
      else await button(page, route ? "Edit Point" : "Edit").click();
      const input = direct ? picker.getByLabel("Symbol value") : page.getByLabel("Symbol", { exact: true });
      await input.fill(" flag, BLUE ");
      if (!direct) await button(page, "Choose symbol").click();
      const search = picker.getByRole("searchbox");
      await search.fill("flag");
      const candidate = picker.getByRole("button", { name: /Flag, Blue/ }).locator(".tilia-editor-symbol");
      const targets = [icon, candidate, picker.locator(".tilia-symbol-bar .tilia-editor-symbol")];
      if (!direct) targets.push(page.locator(".tilia-symbol-preview"));
      await provideColors(page);
      for (const target of targets) await expectSplit(target);
      await expectMapColors(marker, splitColors);
      if (direct) {
        await input.fill("Bridge");
        const current = picker.locator(".tilia-symbol-bar .tilia-editor-symbol");
        await expect(current).toHaveCSS("background-image", "none");
        await expect(current).toHaveCSS("background-color", "rgb(51, 71, 91)");
        await input.fill(" flag, BLUE ");
        await expectSplit(current);
        await search.focus();
      }
      await page.emulateMedia({ forcedColors: "active" });
      for (const target of targets) await expectSplit(target, true);
      await page.emulateMedia({ forcedColors: "none" });
      await swap(page, false);
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("flag");
      await expect(input).toHaveValue(" flag, BLUE ");
      for (const target of targets) {
        await expect(target).toHaveCSS("background-image", "none");
        await expect(target).toHaveCSS("background-color", "rgb(24, 100, 189)");
      }
      await search.press("Escape");
      if (!direct) await input.press("Escape");
      await expect(button(page, "Undo")).toBeDisabled();
    }
  });
}
