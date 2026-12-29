import { expect, test } from "@playwright/test";
import { symbols, defaultFlag } from "../../src/gpx/symbols/catalog.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const external = "M3 21V3H19V12H3";
const blue = "rgb(24, 100, 189)";
const blueFlag = symbols.find(s => s.id === "flag-blue");
const items = [blueFlag, defaultFlag, ...symbols.filter(s => s !== blueFlag), defaultFlag];

async function start(page, plugins) {
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.evaluate(async ({ plugins, names, external }) => {
    const app = window.lifecycle.create({ plugins });
    await app.ready;
    const points = prefix => names.map((symbol, i) => ({
      lat: 35.68, lon: 139.76 + i * .01, name: prefix + (i + 1), symbol,
    }));
    window.sourceId = (await app.domains.gpx.create({
      name: "Trail.gpx", routes: [{ name: "Trail", points: points("Stop ") }], waypoints: points("Place "),
    })).id;
    const { gpxSymbolSetKey } = await import("/src/index.js");
    window.artwork = {
      id: "x-flags",
      setup(context) {
        const json = JSON.stringify({
          version: 1, id: "flags", name: "Flags", author: "Example", license: "MIT",
          icons: [{ id: "flag-blue", color: "#ff0000", paths: [{ d: external, strokeWidth: 2 }] }],
        });
        context.services.provide(gpxSymbolSetKey, { getSet: () => json });
      },
    };
  }, { plugins, names: items.map((item, i) => i === 1 ? "Unknown" : item.name ?? null), external });
}

const swap = (page, on) => page.evaluate(async on => {
  const app = window.lifecycle.app;
  if (on) await app.use(window.artwork);
  else await app.unuse(window.artwork.id);
}, on);

const mask = locator => locator.evaluate(el => {
  const style = getComputedStyle(el, el.tagName === "BUTTON" ? "::before" : null);
  return { svg: decodeURIComponent(style.maskImage === "none" ? style.backgroundImage : style.maskImage), color: style.backgroundColor, width: style.width };
});

test("Layers alone keeps point artwork, selection and focus across provider changes", async ({ page }) => {
  await start(page, ["tilia-gpx-ui", "tilia-layers"]);
  for (const name of ["Layers", "Toggle Waypoints", "Toggle Routes", "Toggle Trail"]) await button(page, name).click();
  for (const prefix of ["Place ", "Stop "]) {
    const rows = page.locator(".tilia-gpx-node").filter({ hasText: new RegExp("^" + prefix) });
    await expect(rows).toHaveCount(items.length);
    for (const [i, item] of items.entries()) {
      const row = rows.nth(i);
      await expect(row).toHaveAccessibleDescription(item.name ?? "Default flag");
      const icon = await mask(row);
      expect(icon.width).toBe("16px");
      for (const path of item.paths) expect(icon.svg).toContain(path.d);
      if (!item.singleColor) {
        for (const path of item.paths) expect(icon.svg).toContain(path.color);
      } else expect(icon.color).toBe("rgb(" + item.color.slice(1).match(/../g).map(x => parseInt(x, 16)).join(", ") + ")");
    }
  }
  const row = button(page, "Place 1");
  await row.focus();
  await row.press("Enter");
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await expect(row).toHaveAttribute("title", "Flag, Blue");
  expect(await row.evaluate(el => getComputedStyle(el, "::after").content)).toBe("none");
  const original = await mask(row);
  expect(original.color).toBe(blue);
  const old = await row.elementHandle();
  const capture = async name => {
    const clip = await row.evaluate(el => {
      const box = el.closest(".tilia-gpx-row").getBoundingClientRect();
      return { x: box.x - 36, y: box.y, width: box.width + 36, height: box.height * 7 };
    });
    await page.screenshot({ clip, path: test.info().outputPath(name + ".png") });
  };
  await capture("standard");
  for (const on of [true, false, true]) {
    await swap(page, on);
    await expect(row).toBeFocused();
    await expect(row).toHaveAttribute("aria-pressed", "true");
    expect(await row.evaluate((el, old) => old === el, old)).toBe(true);
    if (on) expect(await mask(row)).toMatchObject({ color: "rgb(255, 0, 0)", svg: expect.stringContaining(external) });
    else expect(await mask(row)).toEqual(original);
    expect(await mask(button(page, "Stop 1"))).toEqual(await mask(row));
  }
  await capture("external");
  await page.emulateMedia({ forcedColors: "active" });
  expect((await mask(row)).svg).toContain(external);
  await expect(row).toHaveAccessibleDescription("Flag, Blue");
});

for (const route of [false, true]) {
  test(`Editor alone previews ${route ? "route points" : "waypoints"} without committing input`, async ({ page }) => {
    await start(page, ["x-gpx-editor"]);
    await button(page, "GPX Editor").click();
    await button(page, "Start Edit").click();
    await page.getByRole("tab", { name: route ? "Routes" : "Waypoints" }).click();
    await page.locator(route ? ".tilia-route-point-active" : ".tilia-waypoint-marker").first().click();
    const edit = button(page, route ? "Edit Point" : "Edit");
    await edit.click();
    const dialog = page.locator(".tilia-waypoint-dialog");
    const input = dialog.getByLabel("Symbol", { exact: true });
    const icon = dialog.locator(".tilia-symbol-preview");
    for (const item of [...items, blueFlag]) {
      await input.fill(item.name ?? "");
      const actual = await mask(icon);
      for (const path of item.paths) expect(actual.svg).toContain(path.d);
    }
    await input.fill("unknown");
    expect((await mask(icon)).svg).toContain(defaultFlag.paths[1].d);
    await input.fill(" Flag, Blue ");
    await input.evaluate(el => el.setSelectionRange(2, 6));
    const original = await mask(icon);
    await dialog.screenshot({ path: test.info().outputPath("standard.png") });
    await input.dispatchEvent("compositionstart");
    for (const on of [true, false, true]) {
      await swap(page, on);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(" Flag, Blue ");
      expect(await input.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([2, 6]);
      if (on) expect(await mask(icon)).toMatchObject({ color: "rgb(255, 0, 0)", svg: expect.stringContaining(external) });
      else expect(await mask(icon)).toEqual(original);
    }
    await input.dispatchEvent("compositionend");
    await dialog.screenshot({ path: test.info().outputPath("external.png") });
    await dialog.getByLabel("Latitude", { exact: true }).fill("1234");
    await button(dialog, "OK").click();
    const error = dialog.locator(".tilia-waypoint-error");
    await expect(error).not.toBeEmpty();
    const message = await error.textContent();
    await swap(page, false);
    await expect(error).toHaveText(message);
    await expect(input).toHaveValue(" Flag, Blue ");
    await input.fill("Bridge");
    await button(dialog, "Cancel").click();
    await expect(button(page, "Undo")).toBeDisabled();
    await edit.click();
    await expect(input).toHaveValue("Flag, Blue");
    await input.fill("Bridge");
    await button(dialog, "OK").click();
    await button(page, "Undo").click();
    await expect(button(page, "Undo")).toBeDisabled();
    await edit.click();
    await expect(input).toHaveValue("Flag, Blue");
  });
}

test("drafts stay local and provider changes do not affect another app or rendering revision", async ({ page, context }) => {
  const other = await context.newPage();
  const layers = ["tilia-gpx-ui", "tilia-layers"];
  await start(other, layers);
  await start(page, [...layers, "tilia-gpx-renderer", "x-gpx-editor"]);
  for (const target of [page, other]) {
    await button(target, "Layers").click();
    await button(target, "Toggle Waypoints").click();
  }
  const row = button(page, "Place 1");
  const original = await mask(row);
  const status = () => page.evaluate(() => {
    const { currentToken, semanticRevision } = window.lifecycle.app.rendering.getStatus(window.sourceId);
    return { currentToken, semanticRevision };
  });
  const before = await status();
  await swap(page, true);
  expect(await status()).toEqual(before);
  expect((await mask(row)).svg).toContain(external);
  expect(await mask(button(other, "Place 1"))).toEqual(original);
  await button(page, "GPX Editor").click();
  await button(page, "Start Edit").click();
  await page.getByRole("tab", { name: "Waypoints" }).click();
  await page.locator(".tilia-waypoint-marker").first().click();
  await button(page, "Edit").click();
  const dialog = page.locator(".tilia-waypoint-dialog");
  await dialog.getByLabel("Symbol", { exact: true }).fill("Bridge");
  await button(dialog, "OK").click();
  await swap(page, false);
  await button(page, "Layers").click();
  await expect(row).toHaveAccessibleDescription("Flag, Blue");
  expect(await mask(row)).toEqual(original);
  await other.close();
});
