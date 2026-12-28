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
  return { svg: decodeURIComponent(style.maskImage), color: style.backgroundColor, width: style.width, height: style.height };
});

test("overlapping GPX points show all catalog symbols, literal unknown text and unset values", async ({ page }) => {
  const names = [...symbols.map(item => item.name), unknown, null, "flag, BLUE"];
  await setup(page, names);
  const text = page.locator(field);
  for (const kind of ["waypoint", "route-point"]) {
    for (const [i, name] of names.entries()) {
      await page.evaluate(([k, i]) => window.selectPoint(k, i), [kind, i]);
      await expect(text).toHaveText(name ?? "Not set");
      await expect(text.locator("img")).toHaveCount(0);
      const icon = await mask(text);
      expect(icon).toMatchObject({ width: "16px", height: "16px" });
      const symbol = symbols[i] ?? (i === names.length - 1 ? blue : defaultFlag);
      for (const path of symbol.paths) expect(icon.svg).toContain(path.d);
      await expect(page.locator(".tilia-selection-crosshair")).toHaveCount(1);
      if (i === 1 || name === unknown || name === null) {
        await expect(page.locator(popup)).toHaveCSS("opacity", "1");
        await page.locator(popup).screenshot({ path: test.info().outputPath(kind + "-" + i + ".png") });
      }
    }
  }
  await page.evaluate(() => window.selectPoint("track-point", 0));
  await expect(page.locator(popup)).toContainText("Bridge");
  await expect(text).toHaveCount(0);
});

test("Layers, map, popup and editor share artwork without reopening or editing", async ({ page }) => {
  await setup(page, [blue.name, "Bridge"], [...standard, "tilia-layers", "x-gpx-editor"]);
  await button(page, "Layers").click();
  const panel = page.getByRole("dialog", { name: "Layers" });
  await button(panel, "Toggle Waypoints").click();
  const row = button(panel, "Stop 1");
  await row.click();
  const text = page.locator(field);
  await expect(text).toBeVisible();
  // Let the initial Layers placement complete before observing artwork changes.
  await expect.poll(() => page.evaluate(() =>
    document.querySelector(".tilia-side-panel").getBoundingClientRect().left -
    document.querySelector(".leaflet-popup").getBoundingClientRect().right)).toBeCloseTo(5, 0);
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
    expect((await mask(text)).color).toBe(original.color);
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
