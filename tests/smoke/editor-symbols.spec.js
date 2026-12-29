import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const reference = JSON.parse(readFileSync(new URL("../fixtures/gpx-symbols.json", import.meta.url), "utf8"));

const button = (root, name) => root.getByRole("button", { name, exact: true });
const chooser = page => page.getByRole("group", { name: "Choose symbol" });
const external = "M4 21V3H20V14H4";
const mask = el => el.evaluate(node => decodeURIComponent(getComputedStyle(node).maskImage));

async function start(page, route, xml) {
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.evaluate(async ({ external, xml }) => {
    if (matchMedia("(pointer: coarse)").matches) {
      const meta = document.createElement("meta");
      meta.name = "viewport";
      meta.content = "width=device-width,initial-scale=1";
      document.head.append(meta);
      document.body.style.margin = "0";
      window.lifecycle.container.style.width = "100%";
      window.lifecycle.container.style.height = "95dvh";
    }
    const app = window.lifecycle.create({ plugins: ["x-gpx-editor"] });
    await app.ready;
    const point = (name, symbol, offset) => ({ name, symbol, lat: 35.68 + offset, lon: 139.74 });
    const points = [point("Lake", "flag, BLUE", 0), point("Hill", "Local Hut", .01), point("Park", null, -.01)];
    const { parseGpxText } = await import("/src/gpx/parse.js");
    window.id = (await app.domains.gpx.create(xml ? parseGpxText(xml, { fileName: "Trip.gpx" }) : {
      name: "Trip.gpx", waypoints: points, routes: [
        { name: "Walk", points }, { name: "Other", points: [point("Passive", "Bridge", .02)] },
      ],
    })).id;
    const { gpxSymbolSetKey } = await import("/src/index.js");
    window.art = {
      id: "x-editor-symbols",
      setup(context) {
        const json = JSON.stringify({
          version: 1, id: "pins", name: "Pins", author: "Example", license: "MIT",
          icons: [{ id: "flag-blue", color: "#ff0000", paths: [{ d: external, strokeWidth: 2 }] }],
        });
        context.services.provide(gpxSymbolSetKey, { getSet: () => json });
      },
    };
  }, { external, xml });
  await button(page, "GPX Editor").click();
  await button(page, "Start Edit").click();
  await page.getByRole("tab", { name: route ? "Routes" : "Waypoints" }).click();
  const table = page.getByRole("table", { name: route ? "Route points" : "Waypoints" });
  const rows = table.locator("tbody tr");
  return {
    number: rows.first().locator("th button"),
    symbol: rows.first().locator(".tilia-symbol-cell"),
    other: rows.nth(1).locator(".tilia-symbol-cell"),
    dialog: page.getByRole("dialog", { name: route ? "Edit Route Point" : "Edit Waypoint" }),
    marker: page.locator(route ? "[data-route-point-id]" : ".tilia-waypoint-marker").first(),
    edit: button(page, route ? "Edit Point" : "Edit"),
    undo: button(page, "Undo"), picker: chooser(page),
  };
}

for (const route of [false, true]) {
  test.describe(route ? "Route Point symbols" : "Waypoint symbols", () => {
    test("number opens details, candidate changes are local until OK, map opens the same form", async ({ page }) => {
      const { number, symbol, dialog, marker, edit, undo, picker } = await start(page, route);
      if (route) {
        const passive = page.locator("[data-route-point-id]").last();
        await expect(passive).not.toHaveClass(/tilia-route-point-active/);
        await passive.dispatchEvent("dblclick");
        await expect(dialog).toHaveCount(0);
      }
      await number.click();
      await expect(number).toHaveAttribute("aria-pressed", "true");
      await expect(picker).toHaveCount(0);
      await number.dblclick();
      const input = dialog.getByLabel("Symbol", { exact: true });
      await expect(input).toHaveValue("flag, BLUE");
      const trigger = button(dialog, "Choose symbol");
      await trigger.press("Enter");
      await expect(picker.locator(".tilia-symbol-results button")).toHaveCount(310);
      if (!route) await page.screenshot({ path: test.info().outputPath("desktop-form.png") });
      await picker.getByRole("searchbox").press("Escape");
      await expect(trigger).toBeFocused();
      await expect(input).toHaveValue("flag, BLUE");
      await trigger.click();
      await expect(picker.locator('[aria-pressed="true"]')).toContainText("Flag, Blue");
      const search = picker.getByRole("searchbox");
      await search.fill("山頂");
      await expect(picker.getByText("No matching symbols")).toBeVisible();
      await expect(picker.getByRole("status")).toHaveText("0 / 310");
      await search.fill(" SuMm ");
      await search.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(input).toHaveValue("Summit");
      await expect(trigger).toBeFocused();
      await expect(marker).toHaveAttribute("aria-description", "Flag, Blue");
      await button(dialog, "Cancel").click();
      await expect(undo).toBeDisabled();
      const zoom = () => page.evaluate(() => window.lifecycle.app.getMap().getZoom());
      const before = await zoom();
      await marker.dblclick();
      await expect(dialog).toBeVisible();
      await expect(input).toHaveValue("flag, BLUE");
      await trigger.click();
      await picker.getByRole("searchbox").fill("bridge");
      await picker.getByRole("searchbox").press("Enter");
      await button(dialog, "OK").click();
      await expect(marker).toHaveAttribute("aria-description", "Bridge");
      expect(await zoom()).toBe(before);
      if (route) await expect(marker).toBeFocused();
      await edit.click();
      await trigger.click();
      await button(picker, "Clear").click();
      await expect(input).toHaveValue("");
      await input.press("Escape");
      await expect(symbol).toHaveAttribute("aria-label", /Bridge$/);
      await undo.click();
      await expect(symbol).toHaveAttribute("aria-label", /flag, BLUE$/);
      await expect(undo).toBeDisabled();
    });

    test("symbol cell stages changes, preserves raw input and follows provider lifetime", async ({ page }) => {
      const { symbol, number, other, dialog, marker, undo, picker } = await start(page, route);
      await other.click();
      await expect(picker).toHaveCount(0);
      await other.press("F2");
      const raw = picker.getByLabel("Symbol value");
      await expect(raw).toHaveValue("Local Hut");
      await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(0);
      await raw.fill("Discard");
      await raw.press("Escape");
      await expect(other).toBeFocused();
      await other.dblclick();
      await expect(raw).toHaveValue("Local Hut");
      await button(picker, "Apply").click();
      await expect(undo).toBeDisabled();
      await symbol.dblclick();
      await expect(dialog).toHaveCount(0);
      await expect(number).toHaveAttribute("aria-pressed", "true");
      if (route) await page.screenshot({ path: test.info().outputPath("desktop-direct.png") });
      await raw.fill("New value");
      await raw.evaluate(el => el.setSelectionRange(1, 4));
      await page.evaluate(() => window.lifecycle.app.use(window.art));
      await expect(raw).toBeFocused();
      await expect(raw).toHaveValue("New value");
      expect(await raw.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([1, 4]);
      const blue = picker.locator(".tilia-symbol-results button").filter({ hasText: "Flag, Blue" });
      for (const parent of [symbol, blue]) {
        const icon = parent.locator(".tilia-editor-symbol");
        await expect(icon).toBeVisible();
        expect(await icon.boundingBox()).toMatchObject({ width: 16, height: 16 });
        expect(await mask(icon)).toContain(external);
        await expect(icon).toHaveCSS("background-color", "rgb(255, 0, 0)");
      }
      await blue.click();
      await expect(raw).toHaveValue("Flag, Blue");
      await page.evaluate(() => window.lifecycle.app.unuse(window.art.id));
      expect(await mask(blue.locator(".tilia-editor-symbol"))).not.toContain(external);
      await expect(undo).toBeDisabled();
      await button(picker, "Apply").click();
      await expect(symbol).toBeFocused();
      await expect(symbol).toHaveAttribute("aria-label", /Flag, Blue$/);
      await symbol.press("F2");
      await button(picker, "Clear").click();
      await expect(marker).toHaveAttribute("aria-description", "Flag, Blue");
      await button(picker, "Apply").click();
      await expect(marker).toHaveAttribute("aria-description", "Default flag");
      await undo.click();
      await expect(marker).toHaveAttribute("aria-description", "Flag, Blue");
      await symbol.press("F2");
      await raw.fill("Custom Bridge");
      await raw.press("Enter");
      await expect(symbol).toHaveAttribute("aria-label", /Custom Bridge$/);
      await expect.poll(() => page.evaluate(() => window.lifecycle.app.domains.gpx.getDocument(window.id).document.waypoints[0].symbol)).toBe("flag, BLUE");
      await symbol.press("F2");
      await page.evaluate(() => window.lifecycle.app.unuse("x-gpx-editor"));
      await expect(picker).toHaveCount(0);
    });

    test("Apply preserves imported line breaks until a symbol is explicitly edited", async ({ page }) => {
      const points = tag => ["Bri\ndge", "Local\nHut"].map((value, i) =>
        `<${tag} lat="35.68" lon="139.7${i}"><sym>${value}</sym></${tag}>`).join("");
      const { symbol, other, picker, undo } = await start(page, route,
        `<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
          ${points("wpt")}<rte>${points("rtept")}</rte></gpx>`);
      const raw = picker.getByLabel("Symbol value");
      for (const [cell, value] of [[other, "Local\nHut"], [symbol, "Bri\ndge"]]) {
        await cell.press("F2");
        await expect(raw).toHaveValue(value.replace("\n", ""));
        await button(picker, "Apply").click();
        expect(await cell.getAttribute("aria-label")).toContain(value);
        await expect(undo).toBeDisabled();
      }
      await symbol.press("F2");
      await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(0);
      await picker.getByRole("button", { name: /Bridge/ }).click();
      await raw.press("Enter");
      await expect(symbol).toHaveAttribute("aria-label", /: Bridge$/);
      await undo.click();
      expect(await symbol.getAttribute("aria-label")).toContain("Bri\ndge");
      await expect(undo).toBeDisabled();
    });

    test("keyboard tab changes discard the direct picker without moving focus back", async ({ page }) => {
      const { symbol, picker, undo } = await start(page, route);
      const current = page.getByRole("tab", { name: route ? "Routes" : "Waypoints" });
      const raw = picker.getByLabel("Symbol value");
      for (const name of [route ? "Waypoints" : "Routes", "Tracks"]) {
        await symbol.press("F2");
        await expect(raw).toHaveValue("flag, BLUE");
        await raw.fill("Discard me");
        const cell = await symbol.elementHandle();
        const icon = await picker.getByRole("button", { name: /Flag, Blue/ }).locator(".tilia-editor-symbol").elementHandle();
        const original = await icon.getAttribute("style");
        await current.press(name === "Tracks" ? "End" : route ? "ArrowLeft" : "ArrowRight");
        const target = page.getByRole("tab", { name });
        await expect(target).toBeFocused();
        await expect(picker).toBeVisible();
        await page.keyboard.press("Enter");
        await expect(target).toHaveAttribute("aria-selected", "true");
        await expect(target).toBeFocused();
        await expect(page.locator(".tilia-symbol-picker")).toHaveCount(0);
        expect(await cell.getAttribute("aria-expanded")).toBe("false");
        expect(await cell.getAttribute("aria-controls")).toBeNull();
        await page.evaluate(() => window.lifecycle.app.use(window.art));
        expect(await icon.getAttribute("style")).toBe(original);
        await current.press("Enter");
        expect(await mask(symbol.locator(".tilia-editor-symbol"))).toContain(external);
        await page.evaluate(() => window.lifecycle.app.unuse(window.art.id));
        await expect(undo).toBeDisabled();
      }
    });

    test("invalid coordinates prevent switching to another symbol or map details", async ({ page }) => {
      const { number, other, marker, dialog, picker, undo } = await start(page, route);
      await number.locator("xpath=ancestor::tr").getByRole("button", { name: /Edit Latitude/ }).click();
      const input = page.getByLabel("Latitude value", { exact: true });
      await input.fill("91");
      await page.getByRole("tab", { name: "Tracks" }).press("Enter");
      await expect(page.getByRole("tab", { name: route ? "Routes" : "Waypoints" })).toHaveAttribute("aria-selected", "true");
      await expect(input).toHaveValue("91");
      await other.dblclick();
      await expect(picker).toHaveCount(0);
      await marker.dblclick();
      await expect(dialog).toHaveCount(0);
      await expect(input).toHaveValue("91");
      await input.press("Escape");
      await expect(undo).toBeDisabled();
    });

    test.describe("coarse pointer", () => {
      test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, isMobile: true });
      test("tap selects, second tap opens a bounded picker", async ({ page }) => {
        const { symbol, other, picker, dialog, edit } = await start(page, route);
        await other.tap();
        await expect(other).toHaveAttribute("aria-pressed", "true");
        await expect(picker).toHaveCount(0);
        await symbol.tap();
        await expect(picker).toHaveCount(0);
        await symbol.tap();
        await expect(picker).toBeVisible();
        await expect(dialog).toHaveCount(0);
        if (route) await page.screenshot({ path: test.info().outputPath("narrow-direct.png") });
        const box = await picker.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        await button(picker, "Clear").tap();
        await button(picker, "Apply").tap();
        await expect(symbol).toHaveAttribute("aria-label", /Not set$/);
        await edit.tap();
        await button(dialog, "Choose symbol").tap();
        if (!route) await page.screenshot({ path: test.info().outputPath("narrow-form.png") });
        await picker.getByRole("searchbox").fill("Water S");
        await page.setViewportSize({ width: 390, height: 380 });
        await expect(picker.getByRole("searchbox")).toHaveValue("Water S");
        await expect(button(picker, "Clear")).toBeInViewport();
        await picker.getByRole("button", { name: /Water Source/ }).tap();
        await expect(dialog.getByLabel("Symbol", { exact: true })).toHaveValue("Water Source");
        await button(dialog, "Cancel").tap();
        await expect(symbol).toHaveAttribute("aria-label", /Not set$/);
      });
    });
  });
}

const tripPoints = tag => ["Bri\ndge", "flag, BLUE", "Local\nHut", "Summit", "Local Hut", "Pin, Blue"].map((symbol, i) =>
  `<${tag} lat="35.68" lon="139.7${i}"><ele>${100 + i}</ele><time>2025-01-02T03:04:05Z</time>
    <name>Stop ${i}</name><desc>Note ${i}</desc><sym>${symbol}</sym></${tag}>`).join("");
const trip = `<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  ${tripPoints("wpt")}<rte><name>Walk</name>${tripPoints("rtept")}</rte></gpx>`;

const documents = page => page.evaluate(() => {
  const { app } = window.lifecycle;
  return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
});

for (const route of [false, true]) {
  const kind = route ? "Route Point" : "Waypoint";
  test(`${kind} symbol edits round-trip through history, Save Copy, export and file import`, async ({ page }, info) => {
    const { number, symbol, dialog, picker, undo } = await start(page, route, trip);
    const [original] = await documents(page);
    const expected = structuredClone(original);
    const points = route ? expected.routes[0].points : expected.waypoints;
    const rows = page.getByRole("table", { name: route ? "Route points" : "Waypoints" }).locator("tbody tr");
    const cell = i => rows.nth(i).locator(".tilia-symbol-cell");
    const redo = button(page, "Redo");
    const ok = button(dialog, "OK");
    const raw = picker.getByLabel("Symbol value");

    await number.dblclick();
    await ok.click();
    await expect(undo).toBeDisabled();
    expect(await symbol.getAttribute("aria-label")).toContain("Bri\ndge");
    for (const i of [1, 2, 4]) {
      await rows.nth(i).locator("th button").dblclick();
      points[i].name = "Renamed " + i;
      await dialog.getByLabel("Name", { exact: true }).fill(points[i].name);
      await ok.click();
      expect(await cell(i).getAttribute("aria-label")).toContain(points[i].symbol);
    }
    await number.dblclick();
    const field = dialog.getByLabel("Symbol", { exact: true });
    await expect(field).toHaveValue("Bridge");
    await expect(field).toHaveAttribute("aria-description", "Default flag");
    await button(dialog, "Choose symbol").press("Enter");
    await picker.getByRole("searchbox").fill("BRID");
    await page.keyboard.press("Enter");
    await ok.click();
    points[0].symbol = "Bridge";
    await expect(symbol).toHaveAttribute("aria-label", /: Bridge$/);

    await cell(3).press("F2");
    await button(picker, "Clear").click();
    await button(picker, "Apply").click();
    delete points[3].symbol;
    await expect(cell(3)).toHaveAttribute("aria-label", /: Not set$/);
    await cell(5).press("F2");
    points[5].symbol = "My & <Bridge>";
    await raw.fill(points[5].symbol);
    await raw.press("Enter");
    if (route) {
      await button(page, "Move Up").click();
      [points[4], points[5]] = [points[5], points[4]];
      await expect(cell(4)).toHaveAttribute("aria-label", /: My & <Bridge>$/);
      await undo.click();
    }
    await expect(cell(5)).toHaveAttribute("aria-label", /: My & <Bridge>$/);
    await undo.click();
    await expect(cell(5)).toHaveAttribute("aria-label", /: Pin, Blue$/);
    await undo.click();
    await expect(cell(3)).toHaveAttribute("aria-label", /: Summit$/);
    await undo.click();
    expect(await symbol.getAttribute("aria-label")).toContain("Bri\ndge");
    for (let i = 0; i < 3; i++) await undo.click();
    await expect(undo).toBeDisabled();
    for (let i = 0; i < (route ? 7 : 6); i++) await redo.click();
    await expect(redo).toBeDisabled();
    await cell(1).press("F2");
    await picker.getByRole("combobox").selectOption("Markers");
    await button(picker, "Null").click();
    await expect(raw).toHaveValue("Null");
    await button(picker, "Apply").click();
    points[1].symbol = "Null";
    await expect(cell(1)).toHaveAttribute("aria-label", /: Null$/);
    await expect(cell(3)).toHaveAttribute("aria-label", /: Not set$/);
    expect(await documents(page)).toEqual([original]);
    await button(page, "Save Copy").click();
    await expect(button(page, "Start Edit")).toBeEnabled();
    const [source, copy] = await documents(page);
    expect(source).toEqual(original);
    expect(copy.waypoints).toEqual(expected.waypoints);
    expect(copy.routes).toEqual(expected.routes);

    await page.evaluate(async () => {
      const { app } = window.lifecycle;
      for (const id of ["x-gpx-export", "tilia-gpx-input", "tilia-file-import"]) await app.use(id);
    });
    await button(page, "GPX export").click();
    await page.getByRole("combobox", { name: "Layer", exact: true }).selectOption({ label: "Trip (edited).gpx" });
    const pending = page.waitForEvent("download");
    await button(page, "Export GPX").click();
    const file = info.outputPath("roundtrip.gpx");
    await (await pending).saveAs(file);
    await page.locator('.tilia-file-import-control input[type="file"]').setInputFiles(file);
    await expect.poll(async () => (await documents(page)).length).toBe(3);
    const reloaded = (await documents(page))[2];
    expect(reloaded.waypoints).toEqual(copy.waypoints);
    expect(reloaded.routes).toEqual(copy.routes);
  });

  test(`${kind} session cancel discards accepted symbol edits`, async ({ page }) => {
    const { symbol, picker, undo } = await start(page, route, trip);
    const before = await documents(page);
    await symbol.press("F2");
    await picker.getByRole("button", { name: /Flag, Red/ }).click();
    await button(picker, "Apply").click();
    await expect(undo).toBeEnabled();
    await button(page, "Cancel").click();
    await button(page, "Start Edit").click();
    await page.getByRole("tab", { name: route ? "Routes" : "Waypoints" }).click();
    expect(await symbol.getAttribute("aria-label")).toContain("Bri\ndge");
    await expect(undo).toBeDisabled();
    expect(await documents(page)).toEqual(before);
  });
}

test("category and search intersect without changing the selected symbol or draft", async ({ page }) => {
  const { symbol, picker, undo } = await start(page, false);
  await symbol.dblclick();
  const search = picker.getByRole("searchbox");
  const category = picker.getByRole("combobox", { name: "Symbol category" });
  const raw = picker.getByLabel("Symbol value");
  const results = picker.locator(".tilia-symbol-results");
  await expect(category.locator("option")).toHaveCount(14);
  await expect(category.locator("option:disabled")).toHaveCount(0);
  await expect(results).not.toContainText(/[ぁ-んァ-ヶ一-龠]/);
  await expect(button(results, "Null")).toHaveCount(1);
  await search.press("Tab");
  await expect(category).toBeFocused();
  await category.press("Tab");
  await expect(button(results, "Flag, Blue")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(button(results, "Flag, Red")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(raw).toBeFocused();
  await category.selectOption("Services");
  await search.fill("water");
  await expect(picker.getByRole("status")).toHaveText("2 / 310");
  await expect(button(results, "Drinking Water")).toBeVisible();
  await expect(button(results, "Water Hydrant")).toBeVisible();
  await expect(raw).toHaveValue("flag, BLUE");
  await category.selectOption("Nature");
  await expect(picker.getByRole("status")).toHaveText("2 / 310");
  await expect(button(results, "Geographic place name, water")).toBeVisible();
  await expect(button(results, "Water Source")).toBeVisible();
  await search.fill("flag");
  await search.press("Enter");
  await expect(raw).toHaveValue("flag, BLUE");
  await category.selectOption("Markers");
  await search.focus();
  await page.evaluate(() => window.lifecycle.app.use(window.art));
  await expect(button(results, "Flag, Blue")).toHaveAttribute("aria-pressed", "true");
  await expect(search).toBeFocused();
  await expect(category).toHaveValue("Markers");
  await page.evaluate(() => window.lifecycle.app.unuse(window.art.id));
  await expect(search).toHaveValue("flag");
  await search.press("Escape");
  await expect(undo).toBeDisabled();
});

test("search and Enter follow the fixed table across categories and within a category", async ({ page }) => {
  const { symbol, picker, undo } = await start(page, false);
  await symbol.dblclick();
  const search = picker.getByRole("searchbox");
  const category = picker.getByRole("combobox");
  const matches = picker.locator(".tilia-symbol-results button:not([hidden])");
  const raw = picker.getByLabel("Symbol value");
  await search.fill("WaTeR");
  await expect(matches).toHaveText(["Drinking Water", "Geographic place name, water", "Water Hydrant", "Water Source", "Waterfowl"]);
  await search.press("Enter");
  await expect(raw).toHaveValue("Drinking Water");
  await category.selectOption("Nature");
  await expect(matches).toHaveText(["Geographic place name, water", "Water Source"]);
  await search.press("Enter");
  await expect(raw).toHaveValue("Geographic place name, water");
  await search.press("Escape");
  await expect(undo).toBeDisabled();
  await expect(symbol).toHaveAttribute("aria-label", /flag, BLUE$/);
});

test("Navaid choices keep the two colors in order and commit only on Apply", async ({ page }) => {
  const { symbol, marker, picker, undo } = await start(page, false);
  await symbol.dblclick();
  const search = picker.getByRole("searchbox");
  await search.fill("navaid");
  await expect(picker.getByRole("status")).toHaveText("14 / 310");
  for (const [pair, top, bottom] of [
    ["Green/Red", "#008564", "#CC2941"], ["Red/Green", "#CC2941", "#008564"],
    ["Green/White", "#008564", "#FFFFFF"], ["White/Green", "#FFFFFF", "#008564"],
    ["Red/White", "#CC2941", "#FFFFFF"], ["White/Red", "#FFFFFF", "#CC2941"],
  ]) {
    const candidate = button(picker, "Navaid, " + pair);
    await candidate.click();
    const svg = await candidate.locator(".tilia-editor-symbol").evaluate(el =>
      decodeURIComponent(getComputedStyle(el).backgroundImage));
    expect(svg).toContain('stroke="#263B50"');
    expect([...svg.matchAll(/fill="(#[0-9A-F]+)"/g)].map(m => m[1])).toEqual([top, bottom]);
  }
  await picker.screenshot({ path: test.info().outputPath("navaid.png") });
  await expect(undo).toBeDisabled();
  await button(picker, "Apply").click();
  await expect(marker).toHaveAttribute("aria-description", "Navaid, White/Red");
  expect(await marker.locator("svg path").evaluateAll(paths => paths.map(p => p.getAttribute("fill"))))
    .toEqual(["#FFFFFF", "#CC2941", "none"]);
  await undo.click();
  await expect(marker).toHaveAttribute("aria-description", "Flag, Blue");
});

test("all registered candidates set their literal name locally, including Null", async ({ page }) => {
  const { symbol, picker, undo } = await start(page, true);
  await symbol.dblclick();
  const results = picker.locator(".tilia-symbol-results");
  const chosen = await results.locator("button").evaluateAll(buttons => {
    const raw = document.querySelector('.tilia-symbol-actions input');
    return buttons.map(candidate => {
      candidate.click();
      return [raw.value, candidate.getAttribute("aria-pressed")];
    });
  });
  const category = picker.getByRole("combobox");
  const groups = new Map([
    ["Nature", 17], ["Services", 37], ["Food & Sights", 18], ["Outdoors", 12], ["Transport", 34],
    ["Aviation & Radio", 19], ["Marine", 37], ["Hunting & Fishing", 22], ["Contacts", 24], ["Geocaching", 11],
    ["Markers", 14], ["Shapes", 23], ["Letters & Numbers", 42],
  ]);
  expect(chosen).toEqual(reference.map(s => [s.name, "true"]));
  for (const [group, count] of groups) {
    await category.selectOption(group);
    expect(await results.locator("button:not([hidden])").allTextContents())
      .toEqual(reference.filter(s => s.category === group).map(s => s.name));
    await expect(results.getByRole("button")).toHaveCount(count);
    await picker.screenshot({ path: test.info().outputPath(group.split(" ")[0] + ".png") });
  }
  await picker.getByRole("searchbox").fill("Number 7");
  await button(results, "Number 7, Green").click();
  await button(picker, "Apply").click();
  await expect(symbol).toHaveAttribute("aria-label", /: Number 7, Green$/);
  await undo.click();
  await expect(undo).toBeDisabled();
  await expect(symbol).toHaveAttribute("aria-label", /flag, BLUE$/);
});

for (const mobile of [false, true]) {
  test.describe(mobile ? "narrow picker" : "desktop picker", () => {
    test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: mobile, hasTouch: mobile });
    for (const direct of [false, true]) {
      test(`bounded ${direct ? "direct" : "form"} picker with 310 names`, async ({ page }) => {
        const { symbol, number, picker, dialog, undo } = await start(page, direct);
        if (direct) await symbol.dblclick();
        else {
          await number.dblclick();
          await button(dialog, "Choose symbol").click();
        }
        const search = picker.getByRole("searchbox");
        const category = picker.getByRole("combobox");
        const results = picker.locator(".tilia-symbol-results");
        const raw = direct ? picker.getByLabel("Symbol value") : dialog.getByLabel("Symbol", { exact: true });
        await expect(picker.getByRole("status")).toHaveText("310 / 310");
        await expect(category.locator("option:disabled")).toHaveCount(0);
        const bounds = await picker.boundingBox();
        expect(bounds.width).toBe(mobile ? 374 : 392);
        expect(bounds.height).toBeLessThanOrEqual(635);
        expect(await picker.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
        expect(await results.evaluate(el => {
          const buttons = [...el.querySelectorAll("button")];
          return buttons[0].offsetTop === buttons[1].offsetTop &&
            buttons[2].offsetTop > buttons[0].offsetTop && el.scrollWidth <= el.clientWidth &&
            buttons.every(b => b.scrollHeight <= b.clientHeight && b.scrollWidth <= b.clientWidth);
        })).toBe(true);
        const controls = async () => Promise.all([search, category, button(picker, "Clear")].map(el => el.boundingBox()));
        const initial = await controls();
        await button(results, "Zoo").scrollIntoViewIfNeeded();
        await expect(button(results, "Zoo")).toBeInViewport();
        expect(await controls()).toEqual(initial);
        await button(results, "Zoo").click();
        if (direct) {
          await button(picker, "Apply").click();
          await symbol.press("F2");
        } else await button(dialog, "Choose symbol").click();
        await expect(button(results, "Zoo")).toBeInViewport();
        await category.selectOption("Geocaching");
        await expect(picker.getByRole("status")).toHaveText("11 / 310");
        expect(await results.evaluate(el => el.scrollTop)).toBe(0);
        await expect(button(results, "Locationless (Reverse) Cache")).toBeVisible();
        await expect(raw).toHaveValue("Zoo");
        await category.selectOption("");
        await search.fill("null");
        await search.press("Enter");
        await expect(raw).toHaveValue("Null");
        if (!direct) await button(dialog, "Choose symbol").click();
        await button(picker, "Clear").click();
        await expect(raw).toHaveValue("");
        if (direct) {
          await expect(picker.locator(".tilia-symbol-current")).toHaveText("Not set");
          await raw.press("Escape");
          await undo.click();
        } else await button(dialog, "Cancel").click();
        await expect(undo).toBeDisabled();
        await expect(symbol).toHaveAttribute("aria-label", /flag, BLUE$/);
      });
    }
  });
}
