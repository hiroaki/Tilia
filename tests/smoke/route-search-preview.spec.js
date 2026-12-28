import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const preview = ".tilia-route-preview-point";
const gpxMarker = ".tilia-route-point-marker";

async function search(page, count = 3) {
  const fixture = new URL("../fixtures/route-search/phloem/elevation.json", import.meta.url);
  const { response } = JSON.parse(await readFile(fixture, "utf8"));
  const { instructions } = response.route;
  response.route.instructions = [instructions[0], ...Array(count - 2).fill(instructions[1]), instructions[2]];
  await page.route("http://127.0.0.1:3000/route", route => route.fulfill({
    json: { routes: [response.route] }, headers: { "access-control-allow-origin": "*" },
  }));
  await page.getByRole("button", { name: "Route search", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Route Search" });
  await panel.getByLabel("Start coordinates").fill("35.68,139.76");
  await panel.getByLabel("Goal coordinates").fill("35.69,139.77");
  await panel.getByRole("checkbox", { name: "Routes", exact: true }).check();
  await panel.getByRole("button", { name: "Search Routes", exact: true }).click();
  await expect(page.locator(preview)).toHaveText(Array.from({ length: count }, (_, i) => String(i + 1)));
}

test("Route Search alone previews numbered instructions and imports without GPX presentation", async ({ page }) => {
  const requests = new Set();
  page.on("request", request => requests.add(new URL(request.url()).pathname));
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.evaluate(async () => { await window.lifecycle.create({ plugins: ["x-route-search"] }).ready; });
  await search(page, 100);
  await expect(page.locator(gpxMarker)).toHaveCount(0);
  const point = page.locator(preview).last();
  await expect(point).toHaveCSS("background-color", "rgb(91, 33, 182)");
  await expect(point).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(point).toHaveCSS("pointer-events", "none");
  const paneZ = locator => locator.evaluate(el => Number(getComputedStyle(el.closest(".leaflet-pane")).zIndex));
  expect(await paneZ(point)).toBeGreaterThan(await paneZ(page.locator(".tilia-route-preview-line")));
  for (const [number, width] of [[1, 18], [9, 18], [10, 22], [99, 22], [100, 28]]) {
    const metrics = await page.locator(preview).nth(number - 1).evaluate(el => {
      const tip = getComputedStyle(el, "::after");
      const box = el.getBoundingClientRect();
      return {
        size: [box.width, box.height], offset: [el.style.marginLeft, el.style.marginTop],
        tip: [tip.bottom, tip.borderTop], tabIndex: el.tabIndex,
        hit: document.elementFromPoint(box.x + box.width / 2, box.y + 9) === el,
      };
    });
    // Leaflet's animated zoom can introduce subpixel rounding in DOMRect.
    const { size, ...presentation } = metrics;
    expect(size[0]).toBeCloseTo(width, 3);
    expect(size[1]).toBeCloseTo(18, 3);
    expect(presentation).toEqual({
      offset: [`-${width / 2}px`, "-24px"],
      tip: ["-6px", "6px solid rgb(91, 33, 182)"], tabIndex: -1, hit: false,
    });
  }
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.locator(preview)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => {
    const { app } = window.lifecycle;
    const [entry] = app.entries.list();
    return entry && app.domains.gpx.getDocument(entry.id).document.routes[0]?.points.length;
  })).toBe(100);
  expect(requests.has("/src/gpx/route-point-icon.js")).toBe(false);
  expect(requests.has("/src/gpx/styles.css")).toBe(false);
});

for (const first of ["x-route-search", "tilia-gpx-renderer"]) {
  test(`preview and GPX retain independent styles when removing ${first}`, async ({ page }) => {
    await page.goto("/tests/fixtures/application-lifecycle.html");
    await page.evaluate(async first => {
      const plugins = ["x-route-search", "tilia-gpx-renderer"];
      const app = window.lifecycle.create({ plugins: first === plugins[0] ? plugins : plugins.reverse() });
      await app.ready;
      await app.domains.gpx.create({ name: "Independent", tracks: [],
        routes: [{ points: [{ lat: 35.684, lon: 139.763 }] }] });
    }, first);
    await search(page);
    const retained = first === "x-route-search" ? gpxMarker : preview;
    const removed = retained === preview ? gpxMarker : preview;
    const marker = page.locator(retained).first();
    const appearance = () => marker.evaluate(el => {
      const style = getComputedStyle(el);
      return [el.textContent, style.width, style.height, style.backgroundColor, getComputedStyle(el, "::after").borderTop];
    });
    await expect(page.locator(gpxMarker)).toHaveCount(1);
    await expect(marker).toHaveCSS("display", "flex");
    const before = await appearance();
    await page.evaluate(id => window.lifecycle.app.unuse(id), first);
    await expect(page.locator(removed)).toHaveCount(0);
    expect(await appearance()).toEqual(before);
  });
}
