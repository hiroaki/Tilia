import { expect, test } from "@playwright/test";
import { symbols, defaultFlag } from "../../src/gpx/symbols/catalog.js";

const pin = ".tilia-waypoint-pin";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const external = "M3 21V3H19V12H3";
const blue = symbols.find(item => item.id === "flag-blue");

async function start(page, plugins, names = [blue.name]) {
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.evaluate(async ({ plugins, names, external }) => {
    const app = window.lifecycle.create({ plugins });
    await app.ready;
    const map = app.getMap();
    const waypoints = names.map((symbol, i) => {
      const { lat, lng } = map.containerPointToLatLng([(plugins.includes("x-gpx-editor") ? 140 : 450) + (i % 9) * 44, 280 + Math.floor(i / 9) * 64]);
      return { name: "Stop " + (i + 1), lat, lon: lng, symbol };
    });
    window.sourceId = (await app.domains.gpx.create({ name: "Pins.gpx", waypoints })).id;
    const { gpxSymbolSetKey } = await import("/src/index.js");
    window.artwork = {
      id: "x-pins",
      setup(context) {
        const json = JSON.stringify({
          version: 1, id: "pins", name: "Pins", author: "Example", license: "MIT",
          icons: [{ id: "flag-blue", color: "#ff0000", paths: [{ d: external, strokeWidth: 2 }] }],
        });
        context.services.provide(gpxSymbolSetKey, { getSet: () => json });
      },
    };
  }, { plugins, names, external });
}

async function edit(page) {
  await button(page, "GPX Editor").click();
  await button(page, "Start Edit").click();
  await page.getByRole("tab", { name: "Waypoints" }).click();
  await expect(page.locator(".tilia-waypoint-marker").first()).toBeVisible();
}

const swap = (page, on) => page.evaluate(async on => {
  const app = window.lifecycle.app;
  if (on) await app.use(window.artwork);
  else await app.unuse(window.artwork.id);
}, on);

async function checkAnchor(marker) {
  const metrics = await marker.evaluate(async el => {
    const map = window.lifecycle.app.getMap();
    let layer;
    map.eachLayer(item => { if (item.getElement?.() === el) layer = item; });
    const pos = map.latLngToContainerPoint(layer.getLatLng());
    const origin = map.getContainer().getBoundingClientRect();
    const box = el.getBoundingClientRect(), symbol = el.querySelector("svg").getBoundingClientRect();
    const bg = new Image();
    bg.src = getComputedStyle(el).backgroundImage.slice(5, -2);
    await bg.decode();
    // Sample the actual rendered pin, excluding the translucent shadow.
    const canvas = document.createElement("canvas");
    canvas.width = 250; canvas.height = 460;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bg, 0, 0, 250, 460);
    const pixels = ctx.getImageData(0, 0, 250, 460).data;
    const opaque = (x, y) => pixels[(y * 250 + x) * 4 + 3] > 127;
    let y = 459;
    while (y > 0 && !opaque(125, y)) y--;
    const tip = (y + 1) / 10;
    return {
      size: [box.width, box.height], tip,
      dx: box.x + box.width / 2 - origin.x - pos.x, dy: box.y + tip - origin.y - pos.y,
      symbol: [symbol.width, symbol.height, symbol.x - box.x, symbol.y - box.y],
      anchor: layer.getIcon().options.iconAnchor,
      hit: document.elementFromPoint(box.x + 12.5, box.y + 40) === el,
    };
  });
  expect(metrics).toMatchObject({ size: [25, 46], tip: 41, symbol: [16, 16, 4.5, 5.5], anchor: [12.5, 41], hit: true });
  expect(Math.abs(metrics.dx)).toBeLessThanOrEqual(.5);
  expect(Math.abs(metrics.dy)).toBeLessThanOrEqual(.5);
}

for (const editor of [false, true]) {
  test(`${editor ? "Editor" : "Renderer"} alone paints all waypoint symbols at the geographic tip`, async ({ page }) => {
    const items = [defaultFlag, blue, symbols.find(s => s.id === "bike-trail"),
      ...symbols.filter(s => s !== blue && s.id !== "bike-trail"), defaultFlag];
    await start(page, [editor ? "x-gpx-editor" : "tilia-gpx-renderer"], items.map((s, i) => i ? s.name ?? "Unknown" : null));
    if (editor) await edit(page);
    const pins = page.locator(pin);
    await expect(pins).toHaveCount(items.length);
    await expect(page.locator(".leaflet-marker-shadow, img.leaflet-marker-icon")).toHaveCount(0);
    for (const [i, item] of items.entries()) {
      const marker = pins.nth(i);
      await expect(marker).toHaveAttribute("title", "Stop " + (i + 1));
      await expect(marker).toHaveAttribute("aria-description", item.name ?? "Default flag");
      expect(await marker.locator("path").evaluateAll(paths => paths.map(p => p.getAttribute("d")))).toEqual(item.paths.map(p => p.d));
      await expect(marker.locator("svg")).toHaveCSS("pointer-events", "none");
    }
    await checkAnchor(pins.first());
    const box = await pins.first().boundingBox();
    await page.screenshot({ path: test.info().outputPath("catalog.png"),
      clip: { x: box.x - 8, y: box.y - 8, width: 396, height: 190 } });
    const marker = pins.nth(1);
    const old = await marker.elementHandle();
    if (!editor) {
      await expect(marker).toHaveRole("button");
      await expect(marker).toHaveAccessibleName("Waypoint: Stop 2");
      await marker.focus();
      await page.evaluate(() => { window.before = window.lifecycle.app.rendering.getStatus(window.sourceId); });
    }
    await swap(page, true);
    await expect(marker.locator("path")).toHaveAttribute("d", external);
    await expect(marker.locator("svg")).toHaveCSS("color", "rgb(24, 100, 189)");
    expect(await marker.evaluate((el, old) => old === el, old)).toBe(true);
    if (!editor) {
      await expect(marker).toBeFocused();
      expect(await page.evaluate(() => {
        const now = window.lifecycle.app.rendering.getStatus(window.sourceId);
        return now.currentToken === window.before.currentToken && now.semanticRevision === window.before.semanticRevision;
      })).toBe(true);
    }
    await marker.screenshot({ path: test.info().outputPath("external.png") });
    await swap(page, false);
    await expect(marker.locator("path")).toHaveAttribute("d", blue.paths[0].d);
  });
}

test("same-position edits keep the draft pin and restore current artwork after suppression", async ({ page }) => {
  await start(page, ["tilia-gpx-renderer", "x-gpx-editor"]);
  await edit(page);
  const marker = page.locator(pin);
  await marker.click();
  const old = await marker.elementHandle();
  async function change(value, action = "OK") {
    await button(page, "Edit").click();
    const dialog = page.getByRole("dialog", { name: "Edit Waypoint" });
    await dialog.getByLabel("Symbol", { exact: true }).fill(value);
    await button(dialog, action).click();
  }
  await change("Bridge", "Cancel");
  await expect(button(page, "Undo")).toBeDisabled();
  await change("Bridge");
  await expect(marker).toHaveAttribute("aria-description", "Bridge");
  await change("");
  await expect(marker).toHaveAttribute("aria-description", "Default flag");
  await button(page, "Undo").click();
  await expect(marker).toHaveAttribute("aria-description", "Bridge");
  await button(page, "Redo").click();
  await expect(marker).toHaveAttribute("aria-description", "Default flag");
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await swap(page, true);
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "Redo")).toBeEnabled();
  await expect(marker).toHaveClass(/tilia-waypoint-selected/);
  expect(await marker.evaluate((el, old) => el === old, old)).toBe(true);
  await button(page, "Cancel").click();
  await expect(marker).toHaveRole("button");
  await expect(marker.locator("path")).toHaveAttribute("d", external);
  await checkAnchor(marker);
});

test.describe("touch listener ownership", () => {
  test.use({ hasTouch: true });

  test("remount, cancel, second touch and removal release the exact capture targets", async ({ page }) => {
    await page.addInitScript(() => {
      const records = [];
      for (const method of ["addEventListener", "removeEventListener"]) {
        const native = EventTarget.prototype[method];
        EventTarget.prototype[method] = function(type, callback, options) {
          if (options === true && ["pointerdown", "pointercancel"].includes(type)) {
            if (method === "addEventListener") records.push({ target: this, type, callback });
            else {
              const index = records.findIndex(r => r.target === this && r.type === type && r.callback === callback);
              if (index >= 0) records.splice(index, 1);
            }
          }
          return native.call(this, type, callback, options);
        };
      }
      window.captures = () => {
        const map = window.lifecycle.app.getMap();
        const targets = records.filter(r => r.target.classList?.contains("tilia-waypoint-marker"));
        return [targets.filter(r => r.type === "pointerdown").length, targets.filter(r => r.type === "pointercancel").length,
          records.filter(r => r.target === map.getContainer() && r.type === "pointerdown").length];
      };
    });
    await start(page, ["x-gpx-editor"]);
    await edit(page);
    const marker = page.locator(pin);
    await marker.tap();
    const counts = () => page.evaluate(() => window.captures());
    const idle = await counts();
    expect(idle.slice(0, 2)).toEqual([1, 0]);
    const dragging = [1, 1, idle[2] + 1];
    const id = await marker.getAttribute("data-waypoint-id");
    await marker.evaluate(el => {
      const map = window.lifecycle.app.getMap();
      map.eachLayer(item => { if (item.getElement?.() === el) window.wpt = item; });
      window.remount = () => window.wpt.remove().addTo(map);
    });
    const position = () => page.evaluate(() => window.wpt.getLatLng());
    const initial = await position();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, touchPoints = []) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    for (const stop of ["cancel", "second", "remove", "finish"]) {
      const old = await marker.elementHandle();
      await page.evaluate(() => window.remount());
      expect(await old.evaluate(el => el.isConnected)).toBe(false);
      await expect(marker).toHaveAttribute("data-waypoint-id", id);
      await expect(marker).toHaveClass(/leaflet-marker-draggable/);
      expect(await counts()).toEqual(idle);
      const el = await marker.elementHandle();
      const box = await marker.boundingBox();
      const contact = offset => ({ id: 1, x: box.x + 12.5 + offset, y: box.y + 18 });
      await touch("touchStart", [contact(0)]);
      for (const step of [12, 24, 36]) await touch("touchMove", [contact(step)]);
      expect(await counts()).toEqual(dragging);
      // Wait for Chromium to deliver the final coalesced touchmove.
      await expect.poll(async () => Math.round((await marker.boundingBox()).x - box.x)).toBe(36);
      const moved = await position();
      expect(moved).not.toEqual(initial);
      await swap(page, true);
      await expect(marker.locator("path")).toHaveAttribute("d", external);
      expect(await marker.evaluate((node, old) => node === old, el)).toBe(true);
      expect(await counts()).toEqual(dragging);
      expect(await position()).toEqual(moved);
      await swap(page, false);
      if (stop === "remove") await page.evaluate(() => window.remount());
      if (stop === "second") await touch("touchStart", [contact(36), { ...contact(100), id: 2 }]);
      await touch(stop === "cancel" ? "touchCancel" : "touchEnd");
      expect(await counts()).toEqual(idle);
      if (stop === "finish") {
        expect(await position()).not.toEqual(initial);
        await button(page, "Undo").tap();
      }
      expect(await position()).toEqual(initial);
      await expect(button(page, "Undo")).toBeDisabled();
    }
    await page.getByRole("tab", { name: "Tracks" }).tap();
    await page.evaluate(() => window.remount());
    await expect(marker).not.toHaveClass(/leaflet-interactive/);
    await page.getByRole("tab", { name: "Waypoints" }).tap();
    await marker.tap();
    await button(page, "Delete").tap();
    expect((await counts()).slice(0, 2)).toEqual([0, 0]);
    await button(page, "Undo").tap();
    expect(await counts()).toEqual(idle);
    // Two quick taps on the same map position would open the details dialog.
    await button(page, "Select waypoint 1: Stop 1").click();
    await expect(marker).toHaveClass(/leaflet-marker-draggable/);
    const box = await marker.boundingBox();
    const contact = offset => ({ id: 1, x: box.x + 12.5 + offset, y: box.y + 18 });
    await touch("touchStart", [contact(0)]);
    for (const step of [12, 24, 36]) await touch("touchMove", [contact(step)]);
    await expect.poll(counts).toEqual(dragging);
    await page.evaluate(() => window.lifecycle.app.unuse("x-gpx-editor"));
    await touch("touchEnd");
    expect(await counts()).toEqual([0, 0, idle[2]]);
    await expect(marker).toHaveCount(0);
  });
});
