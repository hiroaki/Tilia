import { expect, test } from "@playwright/test";

const marker = ".tilia-route-point-marker";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const sheet = 'link[data-tilia-stylesheet="tilia-gpx-map"]';
const external = "M3 21V3H19V12H3";

async function start(page, plugins, symbols) {
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.evaluate(async ({ plugins, symbols }) => {
    const app = window.lifecycle.create({ plugins });
    await app.ready;
    const points = symbols.map((symbol, i) => ({ lat: 35.68, lon: 139.76 + (i % 10) * .004, symbol }));
    window.sourceId = (await app.domains.gpx.create({ name: "Signs.gpx", routes: [{ name: "Signs", points }] })).id;
    const { gpxSymbolSetKey } = await import("/src/index.js");
    window.artwork = {
      id: "x-flags",
      setup(context) {
        const json = JSON.stringify({
          version: 1, id: "flags", name: "Flags", author: "Example", license: "MIT",
          icons: [{ id: "flag-blue", paths: [{ d: "M3 21V3H19V12H3", strokeWidth: 2 }] }],
        });
        context.services.provide(gpxSymbolSetKey, { getSet: () => json });
      },
    };
  }, { plugins, symbols });
  await expect(page.locator(sheet)).toHaveCount(1);
  await expect(page.locator('link[data-tilia-stylesheet="tilia-gpx"]')).toHaveCount(0);
}

async function edit(page) {
  await button(page, "GPX Editor").click();
  await button(page, "Start Edit").click();
  await page.getByRole("tab", { name: "Routes" }).click();
  await expect(page.locator(".tilia-route-point-active").first()).toBeVisible();
}

async function expectAnchor(sign, width) {
  await expect(sign).toHaveCSS("width", width + "px");
  const result = await sign.evaluate(el => {
    const map = window.lifecycle.app.getMap();
    let target;
    map.eachLayer(layer => { if (layer.getElement?.() === el) target = layer.getLatLng(); });
    const origin = map.getContainer().getBoundingClientRect();
    const expected = map.latLngToContainerPoint(target);
    const box = el.getBoundingClientRect();
    const tip = getComputedStyle(el, "::after");
    const symbol = el.querySelector("svg").getBoundingClientRect();
    return {
      dx: box.x + box.width / 2 - origin.x - expected.x,
      dy: box.bottom - parseFloat(getComputedStyle(el).borderBottomWidth) - parseFloat(tip.bottom) - origin.y - expected.y,
      height: box.height, tipHeight: tip.borderTopWidth,
      symbol: [symbol.width, symbol.height, symbol.y - box.y, box.right - symbol.right],
    };
  });
  expect(result).toMatchObject({ height: 22, tipHeight: "6px", symbol: [18, 16, 3, 3] });
  expect(Math.abs(result.dx)).toBeLessThanOrEqual(1);
  expect(Math.abs(result.dy)).toBeLessThanOrEqual(1);
}

test("renderer-only signs retain geometry, marker and focus across palette changes and zoom", async ({ page }) => {
  await start(page, ["tilia-gpx-renderer"], ["Flag, Blue", null, "unlisted", "Campground"]);
  const signs = page.locator(marker);
  await expect(signs).toHaveText(["1", "2", "3", "4"]);
  const first = signs.first();
  const shape = first.locator("path");
  await expect(first.locator("svg")).toHaveCSS("pointer-events", "none");
  await expect(first.locator("svg")).toHaveCSS("color", "rgb(24, 100, 189)");
  for (const i of [1, 2]) {
    await expect(signs.nth(i).locator('path[fill="currentColor"]')).toHaveAttribute("d", "M5 3L22 9L5 15Z");
  }
  await expect(signs.last()).toHaveAttribute("aria-description", "Campground");
  await expectAnchor(first, 38);
  const original = await shape.getAttribute("d");
  const old = await first.elementHandle();
  await first.focus();
  await page.evaluate(async () => {
    const app = window.lifecycle.app;
    window.before = app.rendering.getStatus(window.sourceId);
    await app.use(window.artwork);
  });
  await expect(shape).toHaveAttribute("d", external);
  await expect(first).toBeFocused();
  expect(await first.evaluate((el, old) => old === el, old)).toBe(true);
  await page.evaluate(async () => {
    const app = window.lifecycle.app;
    await app.unuse(window.artwork.id);
    app.getMap().setZoom(10, { animate: false });
  });
  await expect(shape).toHaveAttribute("d", original);
  await expect(signs).toHaveCount(4);
  await expectAnchor(first, 38);
  expect(await page.evaluate(() => {
    const now = window.lifecycle.app.rendering.getStatus(window.sourceId);
    return now.currentToken === window.before.currentToken && now.semanticRevision === window.before.semanticRevision;
  })).toBe(true);
  await page.evaluate(() => window.lifecycle.app.destroy());
  await expect(page.locator(sheet)).toHaveCount(0);
});

test("editor alone updates a symbol through the existing dialog, history and Save Copy", async ({ page }) => {
  await start(page, ["x-gpx-editor"], ["Flag, Blue"]);
  await edit(page);
  const sign = page.locator(marker);
  const old = await sign.elementHandle();
  await sign.click();
  async function change(value) {
    await button(page, "Edit Point").click();
    const dialog = page.getByRole("dialog", { name: "Edit Route Point" });
    await dialog.getByLabel("Symbol", { exact: true }).fill(value);
    await dialog.getByRole("button", { name: "OK" }).click();
  }
  await change("Campground");
  await expect(sign).toHaveAttribute("aria-description", "Campground");
  await change("");
  await expect(sign.locator("path")).toHaveCount(2);
  await button(page, "Undo").click();
  await expect(sign).toHaveAttribute("aria-description", "Campground");
  await button(page, "Redo").click();
  await expect(sign).toHaveAttribute("aria-description", "Default flag");
  await button(page, "Undo").click();
  expect(await sign.evaluate((el, old) => old === el, old)).toBe(true);
  await expectAnchor(sign, 38);
  await button(page, "Save Copy").click();
  await expect(button(page, "Start Edit")).toBeEnabled();
  expect(await page.evaluate(() => {
    const app = window.lifecycle.app;
    return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document.routes[0].points[0].symbol);
  })).toEqual(["Flag, Blue", "Campground"]);
  await page.evaluate(() => window.lifecycle.app.destroy());
});

for (const first of ["tilia-gpx-renderer", "x-gpx-editor"]) {
  test(`map styles survive either load order and suppression with ${first} first`, async ({ page }) => {
    const second = first === "x-gpx-editor" ? "tilia-gpx-renderer" : "x-gpx-editor";
    await start(page, [first], ["Flag, Blue"]);
    await page.evaluate(id => window.lifecycle.app.use(id), second);
    await expect(page.locator(sheet)).toHaveCount(1);
    await edit(page);
    const sign = page.locator(marker);
    await expect(sign).toHaveCount(1);
    await sign.click();
    const old = await sign.elementHandle();
    await sign.focus();
    await page.evaluate(() => window.lifecycle.app.use(window.artwork));
    await expect(sign.locator("path")).toHaveAttribute("d", external);
    await expect(sign).toBeFocused();
    await expect(sign).toHaveAttribute("aria-pressed", "true");
    await expect(sign).toHaveCSS("outline-style", "solid");
    expect(await sign.evaluate((el, old) => old === el, old)).toBe(true);
    await expect(button(page, "Undo")).toBeDisabled();
    await button(page, "Cancel").click();
    await expect(page.locator("[data-route-point-id]")).toHaveCount(0);
    await expect(sign.locator("path")).toHaveAttribute("d", external);
    await page.evaluate(id => window.lifecycle.app.unuse(id), first);
    await expect(page.locator(sheet)).toHaveCount(1);
    if (second === "x-gpx-editor") await button(page, "Start Edit").click();
    await expectAnchor(sign, 38);
    await page.evaluate(id => window.lifecycle.app.unuse(id), second);
    await expect(page.locator(sheet)).toHaveCount(0);
    await page.evaluate(() => window.lifecycle.app.destroy());
  });
}

test("editor moves the same focused sign across digit boundaries and keeps its artwork", async ({ page }) => {
  await start(page, ["x-gpx-editor"], Array(100).fill("Campground"));
  await edit(page);
  for (const [i, width] of [[8, 38], [98, 44]]) {
    const sign = page.locator(marker).nth(i);
    const old = await sign.elementHandle();
    await sign.press("Enter");
    await expect(sign).toHaveAttribute("aria-pressed", "true");
    await expectAnchor(sign, width);
    await button(page, "Move Down").evaluate(el => el.click());
    await expect(sign).toBeFocused();
    await expect(sign).toHaveText(String(i + 2));
    await expect(sign).toHaveAttribute("aria-label", "Route Point " + (i + 2));
    await expect(sign).toHaveAttribute("aria-description", "Campground");
    await expectAnchor(sign, width + 6);
    expect(await sign.evaluate((el, old) => el === old, old)).toBe(true);
    await button(page, "Undo").click();
    await expectAnchor(sign, width);
    await button(page, "Redo").click();
    await expectAnchor(sign, width + 6);
  }
  await page.evaluate(() => window.lifecycle.app.destroy());
});

test("swapping artwork while dragging keeps the gesture and creates only the move history", async ({ page }) => {
  await start(page, ["x-gpx-editor"], ["Flag, Blue"]);
  await edit(page);
  const sign = page.locator(marker);
  await sign.click();
  const original = await sign.boundingBox();
  const old = await sign.elementHandle();
  const x = original.x + 10, y = original.y + 10;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y + 10, { steps: 5 });
  await expect.poll(async () => (await sign.boundingBox()).x).toBeGreaterThan(original.x + 10);
  await page.evaluate(() => window.lifecycle.app.use(window.artwork));
  await expect(sign.locator("path")).toHaveAttribute("d", external);
  expect(await sign.evaluate((el, old) => el === old, old)).toBe(true);
  await page.mouse.move(x + 55, y + 10, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await sign.boundingBox()).x).toBeGreaterThan(original.x + 45);
  await button(page, "Undo").click();
  await expect(button(page, "Undo")).toBeDisabled();
  await expect.poll(async () => (await sign.boundingBox()).x).toBeCloseTo(original.x, 0);
  await expect(sign.locator("path")).toHaveAttribute("d", external);
  await page.evaluate(() => window.lifecycle.app.destroy());
});

test("color and artwork updates preserve open selection and survive a marker remount", async ({ page }) => {
  await start(page, ["tilia-gpx-renderer", "tilia-map-selection-presenter"], ["Flag, Blue"]);
  await page.evaluate(async () => {
    const app = window.lifecycle.app;
    await app.use("tilia-gpx-ui");
    await app.use("tilia-layers");
  });
  const sign = page.locator(marker);
  const initial = await sign.elementHandle();
  await button(page, "Layers").click();
  await button(page, "Toggle Routes").click();
  await page.getByLabel("Change color of Signs", { exact: true }).evaluate(el => {
    el.value = "#5149af";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(sign).toHaveCSS("background-color", "rgb(81, 73, 175)");
  await button(page, "Close").click();
  await sign.click();
  const popup = page.locator(".leaflet-popup");
  await expect(popup).toBeVisible();
  const open = await popup.elementHandle();
  await page.evaluate(async () => {
    const app = window.lifecycle.app;
    window.selectionBefore = app.selection.getCurrent();
    await app.use(window.artwork);
  });
  expect(await sign.evaluate((el, old) => el === old, initial)).toBe(true);
  expect(await popup.evaluate((el, old) => el === old, open)).toBe(true);
  expect(await page.evaluate(() => window.lifecycle.app.selection.getCurrent() === window.selectionBefore)).toBe(true);
  await expect(page.locator(".tilia-selection-crosshair")).toHaveCount(1);
  await expect(sign.locator("path")).toHaveAttribute("d", external);
  await expect(sign).toHaveCSS("background-color", "rgb(81, 73, 175)");
  await sign.evaluate(el => {
    const map = window.lifecycle.app.getMap();
    let marker;
    map.eachLayer(layer => { if (layer.getElement?.() === el) marker = layer; });
    marker.remove();
    marker.addTo(map);
  });
  await expect(sign.locator("path")).toHaveAttribute("d", external);
  await expect(sign).toHaveCSS("background-color", "rgb(81, 73, 175)");
  await expectAnchor(sign, 38);
  await page.evaluate(() => window.lifecycle.app.destroy());
});

test("a structural edit cancels the gesture before resizing its sign", async ({ page }) => {
  await start(page, ["x-gpx-editor"], Array(10).fill("Flag, Blue"));
  await edit(page);
  const sign = page.locator(marker).nth(8);
  await page.evaluate(() => window.lifecycle.app.getMap().setView([35.68, 139.82], 14, { animate: false }));
  await sign.click();
  const box = await sign.boundingBox();
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 38, box.y + 8, { steps: 5 });
  await expect.poll(async () => (await sign.boundingBox()).x).toBeGreaterThan(box.x + 10);
  await sign.evaluate(el => {
    const map = window.lifecycle.app.getMap();
    map.eachLayer(layer => {
      if (layer.getElement?.() !== el) return;
      window.signEvents = [];
      layer.on("dragend", () => window.signEvents.push("end"));
      const icon = layer.getIcon(), resize = icon.setNumber;
      icon.setNumber = function (...args) {
        window.signEvents.push("resize");
        return resize.apply(this, args);
      };
    });
  });
  await button(page, "Move Down").evaluate(el => el.click());
  await page.mouse.up();
  expect(await page.evaluate(() => window.signEvents)).toEqual(["end", "resize"]);
  await expect(sign).toHaveText("10");
  await expectAnchor(sign, 44);
  await button(page, "Undo").click();
  await expect(sign).toHaveText("9");
  await expectAnchor(sign, 38);
  await expect(button(page, "Undo")).toBeDisabled();
  await page.evaluate(() => window.lifecycle.app.destroy());
});
