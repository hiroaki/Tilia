import { test, expect } from "@playwright/test";
import { snapshot } from "../helpers/live-transit.js";
import { zipSync, strToU8 } from "../../plugins/x-live-transit/vendor/fflate/browser.js";

function gtfs(secondary = false, headsign = "東") {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries({
    routes: "route_id,route_short_name\nR," + (secondary ? "別01" : "都01") + "\n",
    trips: "route_id,trip_id,direction_id,trip_headsign,shape_id\nR,A,0," + headsign + ",S\nR,B,1,西,\n",
    stops: 'stop_id,stop_name,stop_lat,stop_lon\nX,"東,入口",35.68,139.76\nY,西口,35.69,139.77\n',
    stop_times: "trip_id,stop_id,stop_sequence\nA,Y,20\nA,X,10\nB,Y,1\n",
    shapes: "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,35.68,139.76,1\nS,35.69,139.77,2\n",
  }).map(([name, text]) => [name + ".txt", strToU8(text)]))));
}
const location = "/samples/live-transit/index.html";

async function setup(page, two = false, secondaryLive = false) {
  await page.route("https://tile.openstreetmap.org/**", route => route.fulfill({ status: 204 }));
  await page.route("**/samples/live-transit/index.html", async route => {
    const response = await route.fetch();
    let body = (await response.text()).replace("await app.ready;", "await app.ready; window.testApp = app;");
    if (two) body = body.replace("intervalMs: 60000,", "intervalMs: 60000,")
      .replace("        }],", '        }, {label:"試験バス", staticUrl:"/secondary.zip"'+(secondaryLive ? ', url:"/secondary-live"' : "")+'}],');
    await route.fulfill({ response, body });
  });
  await page.goto(location);
  await page.getByRole("button", { name: "ライブ交通" }).click();
}

async function toolsMenu(page) {
  await page.getByRole("button",{name:"探索と表示"}).click();
}

async function add(page, label) {
  const tab = page.getByRole("tab", { name: "データ" });
  await tab.click();
  if (label) await page.getByLabel("追加する路線データ").selectOption({ label });
  await page.getByRole("button", { name: "路線データを追加" }).click();
  await expect(page.getByText("路線データを更新しました。")).toBeVisible();
}

test("fullscreen, no background acquisition, install, reload, failed bulk update and selective removal", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  let first = 0, second = 0, live = 0;
  await page.route("**/ToeiBus-GTFS.zip", route => ++first === 1 ?
    route.fulfill({ body: gtfs() }) : route.fulfill({ status: 503 }));
  await page.route("**/secondary.zip", route => { second++; return route.fulfill({ body: gtfs(true) }); });
  await page.route("**/realtime/ToeiBus", route => { live++; return route.abort(); });
  await setup(page, true);
  await expect(page.locator("header, footer")).toHaveCount(0);
  expect(await page.locator("#map").boundingBox()).toMatchObject({ x: 0, y: 0, width: 1100, height: 750 });
  await expect(page.getByRole("button", { name: "データタブを開く" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "ライブ車両", exact: true })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "選択経路のみ", exact: true })).toBeDisabled();
  expect([first, second, live]).toEqual([0, 0, 0]);
  await add(page, "都営バス");
  await add(page, "試験バス");
  await expect(page.getByText(/ZIP [\d,]+ bytes/)).toHaveCount(2);
  if (process.env.TILIA_V3_CAPTURE) {
    await page.getByText("出典・ライセンス", {exact:true}).first().click();
    await page.screenshot({path:process.env.TILIA_V3_CAPTURE+"/tilia-v3-data.png", animations:"disabled"});
  }
  await page.getByRole("tab", { name: "路線" }).click();
  await expect(page.getByRole("checkbox", { name: "このエリアの路線・停留所を表示" })).not.toBeChecked();
  await expect(page.locator(".transit-network-shape")).toHaveCount(0);
  await toolsMenu(page);
  await expect(page.getByText("このエリアに追加できる路線データ：1件")).toBeVisible();
  await page.getByText("このエリアに追加できる路線データ：1件").click();
  const pane = page.locator(".leaflet-map-pane");
  const before = await pane.getAttribute("style");
  await page.getByRole("checkbox", { name: "試験バス" }).check();
  await page.getByRole("checkbox", { name: "このエリアの路線・停留所を表示" }).check();
  await expect(page.locator(".transit-network-shape")).toHaveCount(1);
  await expect(pane).toHaveAttribute("style", before);
  const attribution = page.locator(".leaflet-control-attribution");
  await expect(attribution).toContainText("都営バス GTFS");
  await expect(attribution).toContainText("試験バス GTFS");
  await expect(attribution).toContainText("OpenStreetMap");
  await page.getByRole("button",{name:"Close", exact:true}).click();
  await expect(attribution).toContainText("都営バス GTFS");
  await page.getByRole("button",{name:"ライブ交通"}).click();
  await toolsMenu(page);
  await page.getByLabel("メインの路線データ").selectOption({ label: "試験バス" });
  await expect(page.getByRole("checkbox", { name: "ライブ車両", exact: true })).toBeDisabled();
  await page.getByRole("tab", { name: "データ" }).click();
  await page.getByRole("checkbox", { name: "都営バス" }).check();
  await page.getByRole("button", { name: "選択したデータを更新" }).click();
  await expect(page.getByText(/路線データを読み込めませんでした/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "ライブ交通" }).click();
  await toolsMenu(page);
  await page.getByLabel("系統").and(page.locator("select")).selectOption("都01");
  await expect(page.locator(".static-transit-stop")).toHaveCount(2);
  expect([first, second, live]).toEqual([2, 1, 0]);
  await page.getByRole("tab", { name: "データ" }).click();
  page.once("dialog", dialog => { expect(dialog.message()).toContain("都営バス"); return dialog.accept(); });
  await page.getByRole("checkbox", { name: "都営バス" }).check();
  await page.getByRole("button", { name: "選択したデータを削除" }).click();
  await expect(page.getByRole("checkbox", { name: "都営バス" })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "試験バス" })).toHaveCount(1);
  await expect(page.locator(".static-transit-stop")).toHaveCount(0);
});

test("numbered stops toggle and live filter, overlap chooser and lifecycle", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({ body: gtfs() }));
  let count = 0;
  await page.route("**/realtime/ToeiBus", route => {
    count++;
    return route.fulfill({ body: Buffer.from(snapshot([
      ["busA", 35.685, 139.75, { trip: "A", sequence: 20, status: 2, stop: "Y" }],
      ["busB", 35.685, 139.7501, { trip: "A", sequence: 10, status: 1, stop: "X" }],
      ["unmatched", 35.695, 139.74, { trip: "other", sequence: 10, status: 2, stop: "X" }],
    ], Math.floor(Date.now() / 1000))) });
  });
  await setup(page);
  await add(page);
  await page.getByRole("tab", { name: "路線" }).click();
  await page.getByRole("checkbox", { name: "ライブ車両", exact: true }).check();
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(0);
  await toolsMenu(page);
  await page.getByLabel("系統").and(page.locator("select")).selectOption("都01");
  await expect(page.locator(".transit-stop-rail button .transit-ordinal")).toHaveText(["1", "2"]);
  await expect(page.locator(".transit-stop-ordinal")).toHaveText(["1", "2"]);
  const east = page.getByRole("button", { name: "東,入口", exact: true });
  const dot = page.locator(".static-transit-stop").nth(0);
  await dot.click();
  await expect(east).toHaveAttribute("aria-pressed", "true");
  await east.press("Enter");
  await expect(east).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(2);
  await expect(page.locator(".transit-vehicle-count")).toHaveText("2");
  await expect(page.locator(".leaflet-control-attribution")).toContainText("都営バス GTFS-RT");
  await expect(page.locator(".leaflet-control-attribution")).toContainText("CC BY 4.0");
  await page.locator(".live-transit-vehicle").last().click();
  const choices = page.locator(".transit-vehicle-chooser");
  await expect(choices.getByText("この位置の車両：2")).toBeVisible();
  await choices.getByRole("button", { name: /busA/ }).click();
  await expect(page.locator("ol [aria-current=true]")).toContainText("西口");
  await expect(page.locator(".transit-vehicle-info")).toContainText("次の停留所：西口");
  await page.getByRole("button", { name:"西口", exact:true }).press("Enter");
  await expect(page.locator('ol [aria-current=true] button[aria-pressed=true] .transit-next-label')).toHaveText("次");
  await expect(page.locator(".transit-next-cue")).toHaveCount(1);
  await expect(page.locator(".transit-next-stop")).toHaveCount(1);
  await toolsMenu(page);
  await page.getByRole("checkbox", { name: "このエリアの路線・停留所を表示" }).check();
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(2);
  await expect(page.locator(".transit-live-status")).toHaveText("受信中");
  await page.getByRole("checkbox", { name: "選択経路のみ" }).uncheck();
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(3);
  await page.locator(".leaflet-popup:has(.transit-vehicle-info) .leaflet-popup-close-button").click();
  await page.locator(".live-transit-vehicle").last().click();
  await expect(page.locator(".transit-vehicle-info")).toContainText("次の停留所：不明");
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  await page.locator(".leaflet-popup:has(.transit-vehicle-info) .leaflet-popup-close-button").click();
  await page.locator(".live-transit-vehicle").nth(1).click();
  await page.locator(".transit-vehicle-chooser").getByRole("button", { name: /busB/ }).click();
  await expect(page.locator(".transit-vehicle-info")).toHaveCount(1);
  await expect(page.locator(".transit-vehicle-info")).toContainText("東,入口に停車中");
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  await page.evaluate(() => window.testApp.unuse("x-live-transit"));
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(0);
  await expect(page.locator(".leaflet-control-attribution")).not.toContainText("都営バス");
  expect(count).toBe(1);
});

test("shared paths compare then narrow, exact coincident marker stays above, pan retains scroll", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1200, height: 800 });
  const rows = Array.from({ length: 25 }, (_, i) => i === 0 || i === 24
    ? "A,X," + (i + 1) : "A,Y," + (i + 1));
  const tables = {
    routes: "route_id,route_short_name\nR,RH01\nQ,都02\n",
    trips: "route_id,trip_id,trip_headsign,shape_id\nR,A,循環,S\nQ,B,別方面,T\n",
    stops: "stop_id,stop_name,stop_lat,stop_lon\nX,始終点,35.68,139.76\nY,途中,35.69,139.77\n",
    stop_times: "trip_id,stop_id,stop_sequence\n" + rows.join("\n") + "\nB,X,1\nB,Y,2\n",
    shapes: "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,35.68,139.76,1\nS,35.69,139.77,2\nS,35.72,139.78,3\nT,35.68,139.76,1\nT,35.69,139.77,2\nT,35.70,139.73,3\n",
  };
  const ZIP = Buffer.from(zipSync(Object.fromEntries(Object.entries(tables).map(([k,v]) => [k + ".txt", strToU8(v)]))));
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({ body: ZIP }));
  let polls = 0;
  await page.route("**/realtime/ToeiBus", route => {
    polls++;
    return route.fulfill({ body: Buffer.from(snapshot([
      ["bus", 35.685, 139.75, { trip: "A", sequence: 25, status: 0, stop: "X" }],
      ["other", 35.691, 139.754, { trip: "B", route: "Q", sequence: 2, status: 2, stop: "Y" }],
    ], Math.floor(Date.now() / 1000))) });
  });
  await setup(page);
  await add(page);
  await page.getByRole("tab", {name:"路線"}).click();
  await page.getByRole("checkbox", {name:"このエリアの路線・停留所を表示"}).check();
  const first = page.locator(".transit-network-shape").first();
  const points = await first.evaluate(line => [10, line.getTotalLength()-15].map(value => {
    const local = line.getPointAtLength(value);
    const pt = local.matrixTransform(line.getScreenCTM());
    return { x: pt.x, y: pt.y };
  }));
  await page.mouse.click(points[0].x, points[0].y);
  await expect(page.getByRole("list", { name: "比較中の経路" }).locator(".transit-route-focus")).toHaveCount(2);
  // Both IDs are shared with the focused path. Each has one interactive marker.
  await expect(page.locator(".transit-compared-stop")).toHaveCount(0);
  await expect(page.locator(".static-transit-stop")).toHaveCount(2);
  // Direct hits precede nearby paths, independently of route names.
  await expect(page.locator(".transit-search-title")).toContainText("乗車地点未指定");
  await expect(page.locator(".transit-path-modes")).toHaveCount(0);
  const firstCompare = page.locator(".transit-compare-item").filter({hasText:"RH01"});
  await firstCompare.getByRole("button",{name:"停留所を見る"}).click();
  await expect(page.locator(".transit-stops-inline li")).toHaveCount(25);
  await page.locator(".transit-comparison").evaluate(el=>{el.scrollTop=215;});
  const sticky = await firstCompare.locator(".transit-compare-row").evaluate(el=>{
    const frame=el.closest(".transit-comparison").getBoundingClientRect();
    return Math.abs(el.getBoundingClientRect().top-frame.top) <= 1;
  });
  expect(sticky).toBe(true);
  if (process.env.TILIA_V3_CAPTURE) await page.screenshot({path:process.env.TILIA_V3_CAPTURE+"/tilia-v3-comparison.png", animations:"disabled"});
  const rail = page.locator(".transit-comparison");
  const railOffset = () => rail.evaluate(el => el.scrollTop);
  await firstCompare.getByRole("button",{name:"停留所を閉じる"}).click();
  const heading = firstCompare.locator(".transit-compare-row");
  const headingTop = () => heading.evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
    return el.getBoundingClientRect().top;
  });
  const closedTop = await headingTop();
  expect(closedTop).toBeGreaterThan((await rail.boundingBox()).y + 1);
  await firstCompare.getByRole("button",{name:"停留所を見る"}).click();
  expect(Math.abs(await headingTop()-closedTop)).toBeLessThanOrEqual(1);
  expect(await railOffset()).toBe(0);
  // Resume reading before testing independent panel, tab and history restoration.
  // scrollTop changes synchronously, but the panel saves its anchor on scroll.
  await rail.evaluate(el => new Promise(resolve => {
    el.addEventListener("scroll", () => resolve(), {once:true});
    el.scrollTop = 215;
  }));
  await expect.poll(railOffset).toBe(215);
  await page.evaluate(() => window.testApp.use({id:"x-transit-panel-test", async setup(context) {
    const {panelServiceKey} = await import("/src/plugins/contracts/panel.js");
    context.services.require(panelServiceKey).open({id:"other",title:"Other panel",mount() {}});
  }}));
  await expect(page.getByRole("dialog",{name:"Other panel"})).toBeVisible();
  await page.getByRole("button",{name:"ライブ交通"}).click();
  await expect.poll(railOffset).toBe(215);
  await page.getByRole("tab",{name:"データ"}).click();
  await page.getByRole("tab",{name:"路線"}).click();
  await expect.poll(railOffset).toBe(215);
  await page.mouse.click(125,145);
  await expect(rail).toHaveCount(0);
  await page.locator(".transit-back").press("Enter");
  await expect.poll(railOffset).toBe(215);
  const assertEnd = async (file) => {
    const comparison = page.locator(".transit-comparison");
    await comparison.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await comparison.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect.poll(() => firstCompare.locator(".transit-compare-row").evaluate(row => {
      const b = row.getBoundingClientRect();
      const frame = row.closest(".transit-comparison").getBoundingClientRect();
      const final = row.parentElement.querySelector(".transit-stop-rail li:last-child").getBoundingClientRect();
      const action = row.querySelector(".transit-compare-stops");
      const button = action.getBoundingClientRect();
      return b.top >= frame.top - 1 && b.top <= frame.top + 1 &&
        final.top >= b.bottom && final.bottom <= frame.bottom + 1 &&
        action.contains(document.elementFromPoint(button.x+button.width/2, button.y+button.height/2));
    })).toBe(true);
    if (process.env.TILIA_V3_CAPTURE) {
      const bounds = await comparison.boundingBox();
      await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
      await page.mouse.wheel(0, 1000);
      await comparison.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({path:process.env.TILIA_V3_CAPTURE+"/"+file});
    }
  };
  const badge = firstCompare.locator(".transit-route-number");
  await expect(badge).toHaveText("RH01");
  expect(await badge.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
  })).toBe(1);
  await assertEnd("tilia-v3-comparison-end.png");
  const device = await page.context().newCDPSession(page);
  await device.send("Emulation.setTouchEmulationEnabled", {enabled:true, maxTouchPoints:1});
  await page.setViewportSize({width:390,height:720});
  await expect.poll(() => page.evaluate(() => matchMedia("(pointer:coarse)").matches)).toBe(true);
  await expect(page.locator(".tilia-side-panel-layout-bottom")).toBeVisible();
  await assertEnd("tilia-v3-comparison-touch.png");
  await firstCompare.getByRole("button",{name:"停留所を閉じる"}).click();
  await device.send("Emulation.setTouchEmulationEnabled", {enabled:false});
  await page.setViewportSize({width:1200,height:800});
  await expect(firstCompare.getByRole("button",{name:"停留所を見る"})).toBeFocused();
  await expect(page.locator(".transit-stops-inline")).toHaveCount(0);
  const legend = page.getByRole("list", { name: "比較中の経路" });
  await legend.locator(".transit-route-focus").filter({hasText:"都02"}).click();
  await expect(legend.locator(".transit-route-focus").filter({hasText:"都02"})).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator(".transit-compared-shape").evaluate(el =>
    !!(el.compareDocumentPosition(document.querySelector(".static-transit-shape")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await legend.locator(".transit-compare-item").filter({hasText:"都02"}).getByRole("button",{name:"停留所を見る"}).click();
  await expect(legend.locator(".transit-route-focus")).toHaveCount(2);
  await expect(legend.locator(".transit-stops-inline")).toHaveCount(1);
  await expect(legend.locator(".is-expanded")).toHaveCSS("position","sticky");
  await legend.locator(".transit-compare-item").filter({hasText:"都02"}).getByRole("button",{name:"この経路だけ"}).click();
  await expect(legend).toHaveCount(0);
  await toolsMenu(page);
  await expect(page.getByRole("checkbox", {name:"このエリアの路線・停留所を表示"})).toBeChecked();
  await page.mouse.click(points[0].x, points[0].y);
  await expect(legend.locator(".transit-route-focus")).toHaveCount(2);
  const mapBefore = await page.locator(".leaflet-map-pane").getAttribute("style");
  await page.mouse.click(points[1].x, points[1].y);
  await expect(page.locator(".transit-compared-shape")).toHaveCount(0);
  await expect(page.locator(".leaflet-map-pane")).toHaveAttribute("style", mapBefore);
  const firstVisit = page.getByRole("button", { name: "始終点", exact: true }).first();
  await firstVisit.click();
  await expect(firstVisit).toHaveAttribute("aria-pressed", "true");
  const firstOnTop = await page.locator(".static-transit-stop").evaluateAll(paths => {
    const selected = paths.find(p => p.getAttribute("fill") === "#ffd36a");
    const box = selected?.getBoundingClientRect();
    return !!box && document.elementsFromPoint(box.x+box.width/2, box.y+box.height/2)
      .find(el => el.classList.contains("static-transit-stop")) === selected;
  });
  expect(firstOnTop).toBe(true);
  const firstOrdinal = page.locator(".transit-stop-ordinal").filter({hasText:/^1$/});
  await expect(firstOrdinal).toHaveCount(1);
  await expect(firstOrdinal).toHaveCSS("opacity", "1");
  await expect(page.locator(".transit-stop-ordinal").filter({hasText:/^25$/})).toHaveCount(0);
  const list = page.getByRole("list", { name: "停留所一覧" });
  await list.evaluate(el => { el.scrollTop = 110; });
  expect(await list.evaluate(el => el.scrollTop)).toBe(110);
  await page.mouse.move(300, 350);
  await page.mouse.down();
  await page.mouse.move(350, 390, { steps: 5 });
  await page.mouse.up();
  expect(await list.evaluate(el => el.scrollTop)).toBe(110);
  await page.getByRole("checkbox", { name: "ライブ車両", exact: true }).check();
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(1);
  await list.focus();
  await page.clock.fastForward(61000);
  await expect.poll(() => polls).toBe(2);
  await expect(list).toBeFocused();
  expect(await list.evaluate(el => el.scrollTop)).toBe(110);
  const overlap = await page.locator(".transit-network-shape").first().evaluate(line => {
    const point = line.getPointAtLength(10).matrixTransform(line.getScreenCTM());
    return {x:point.x,y:point.y};
  });
  await page.mouse.click(overlap.x, overlap.y);
  await expect(legend.locator(".transit-route-focus")).toHaveCount(2);
  // The directly hit line controls initial focus when SVG strokes overlap.
  await legend.locator(".transit-route-focus").filter({hasText:"RH01"}).click();
  await page.locator(".transit-bus-icon").click();
  const popup = page.locator(".transit-vehicle-info");
  const pollsBeforeFocus = polls;
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(1);
  await expect(page.locator(".live-transit-vehicle")).toHaveAttribute("title", /車両 bus/);
  await expect(popup).toBeVisible();
  await legend.locator(".transit-route-focus").filter({hasText:"都02"}).click();
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(1);
  await expect(page.locator(".live-transit-vehicle")).toHaveAttribute("title", /車両 other/);
  await expect(popup).toHaveCount(0);
  await expect(legend.locator(".transit-route-focus")).toHaveCount(2);
  await expect(page.locator(".transit-compared-shape")).toHaveCount(1);
  await page.getByRole("checkbox",{name:"選択経路のみ"}).uncheck();
  await expect(page.locator(".live-transit-vehicle")).toHaveCount(2);
  await page.getByRole("checkbox",{name:"選択経路のみ"}).check();
  await legend.locator(".transit-route-focus").filter({hasText:"RH01"}).click();
  await expect(page.locator(".live-transit-vehicle")).toHaveAttribute("title", /車両 bus/);
  expect(polls).toBe(pollsBeforeFocus);
  await page.locator(".transit-bus-icon").click();
  const popupNarrow = popup.getByRole("button",{name:"この経路を表示"});
  await expect(popupNarrow).toBeVisible();
  await popupNarrow.click();
  await expect(popup).toBeVisible();
  await expect(popupNarrow).toHaveCount(0);
  await expect(legend).toHaveCount(0);
});

test("bus and stop are independently clickable and blank clicks clear focus only", async ({page}) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({ body: gtfs(false, "東京ビッグサイト") }));
  await page.route("**/realtime/ToeiBus", route => route.fulfill({body: Buffer.from(snapshot([
    ["exact", 35.68, 139.76, { trip:"A", sequence:20, status:2, stop:"Y" }],
    ["unknown", 35.67, 139.75, { trip:"n/a", sequence:20, status:2, stop:"Y" }],
  ], Math.floor(Date.now()/1000)))}));
  await setup(page);
  await add(page);
  await page.getByRole("tab", {name:"路線"}).click();
  const area = page.getByRole("checkbox", {name:"このエリアの路線・停留所を表示"});
  await area.check();
  const live = page.getByRole("checkbox", {name:"ライブ車両", exact:true});
  await live.check();
  await toolsMenu(page);
  await page.getByLabel("系統").and(page.locator("select")).selectOption("都01");
  const displaced = page.locator(".transit-bus-shifted");
  await expect(displaced).toHaveCount(1);
  await expect(page.locator(".transit-bus-origin .transit-bus-anchor")).toBeVisible();
  const displacedBy = await displaced.evaluate(el => {
    const icon=el.querySelector(".transit-bus-icon").getBoundingClientRect();
    return Math.abs(icon.x-el.getBoundingClientRect().x) + Math.abs(icon.y-el.getBoundingClientRect().y);
  });
  expect(displacedBy).toBeGreaterThan(18);
  await page.getByRole("button", {name:"Zoom in"}).click();
  await expect(displaced).toHaveCount(1);
  await page.locator(".static-transit-stop").first().click();
  await expect(page.getByRole("button",{name:"東,入口",exact:true})).toHaveAttribute("aria-pressed","true");
  await displaced.locator(".transit-bus-icon").click();
  const info = page.locator(".transit-vehicle-info");
  await expect(info.locator("small.transit-vehicle-meta")).toHaveText("都営バス · 車両 exact");
  const title = info.locator(".transit-vehicle-title");
  await expect(title).toHaveText("都01 · 東京ビッグサイト");
  expect(await title.evaluate(el => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))).toBe(true);
  await expect(info.getByRole("button",{name:"この経路を表示"})).toHaveCount(0);
  await expect(info).toBeVisible();
  await expect(page.getByLabel("系統").and(page.locator("select"))).toHaveValue("都01");
  const pane = page.locator(".leaflet-map-pane");
  const before = await pane.getAttribute("style");
  await page.mouse.click(150,150);
  await expect(info).toHaveCount(0);
  await expect(page.locator(".static-transit-stop")).toHaveCount(0);
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  await expect(displaced).toHaveCount(0);
  await expect(area).toBeChecked();
  await expect(live).toBeChecked();
  await expect(pane).toHaveAttribute("style", before);
  await page.locator(".transit-bus-icon").last().click();
  await expect(info).toContainText("次の停留所：不明");
  await expect(title).toHaveText("都営バス");
  await expect(info.locator(".transit-vehicle-meta")).toHaveText("車両 unknown");
  await expect(info.getByRole("button",{name:"この経路を表示"})).toHaveCount(0);
});

test("vehicle clock ages without a poll, keeps exact narrowing, and clears on recovery", async ({ page }) => {
  const start = Date.UTC(2026, 11, 16, 4, 30, 0) / 1000;
  await page.clock.install({ time: new Date(start * 1000) });
  await page.setViewportSize({ width: 1200, height: 800 });
  let polls = 0;
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({ body: gtfs() }));
  await page.route("**/realtime/ToeiBus", route => {
    const poll = polls++;
    if (poll === 2) return route.fulfill({ status: 503 });
    const t = poll ? start + 60 : start;
    const observation = { trip: "A", sequence: 20, status: 2, stop: "Y", observed: t === start ? t - 75 : t };
    return route.fulfill({ body: Buffer.from(snapshot([
      ["aging", 35.685, 139.75, observation],
      ["not-selected", 35.686, 139.71, observation],
      ["missing-clock", 35.67, 139.73, { ...observation, observed: null }],
      ["missing-stop", 35.67, 139.79, { trip: "A", observed: t }],
      ["future", 35.66, 139.70, { ...observation, observed: t + 600 }],
    ], t)) });
  });
  await setup(page);
  await add(page);
  await page.getByRole("tab", { name: "路線" }).click();
  await page.getByRole("checkbox", {name:"このエリアの路線・停留所を表示"}).check();
  await page.getByRole("checkbox", { name: "ライブ車両", exact: true }).check();
  const marker = id => page.locator(".live-transit-vehicle").filter({has: page.locator(".transit-bus-icon")})
    .and(page.locator('[title*="車両 ' + id + ' ·"]'));
  const info = page.locator(".transit-vehicle-info");
  await expect(marker("aging")).toHaveAttribute("title", /最終測位 13:28:45 JST/);
  await marker("aging").locator(".transit-bus-icon").click();
  await expect(info).toContainText("次の停留所：西口");
  await expect(page.locator(".transit-next-cue")).toHaveCount(1);
  await expect(info).toHaveAttribute("data-freshness", "fresh");
  const elapsed = info.locator(".transit-vehicle-elapsed");
  await expect(elapsed).toHaveText(/^\+\d+秒$/);
  await expect(info).not.toContainText(/JST|破線/);
  const elapsedNode = await elapsed.elementHandle();
  const elapsedBefore = await elapsed.textContent();
  const nowTime = info.locator(".transit-vehicle-times dd").last();
  const nowBefore = await nowTime.textContent();
  const narrow = info.getByRole("button", {name:"この経路を表示"});
  await narrow.focus();
  const buttonNode = await narrow.elementHandle();
  await page.clock.fastForward(3000);
  expect(polls).toBe(1);
  await expect(elapsed).not.toHaveText(elapsedBefore);
  await expect(nowTime).not.toHaveText(nowBefore);
  expect(await elapsedNode.evaluate(el=>el.isConnected)).toBe(true);
  expect(await buttonNode.evaluate(el=>el === document.activeElement)).toBe(true);
  await expect(elapsed).not.toHaveAttribute("aria-live", /.+/);
  await page.clock.fastForward(16000);
  expect(polls).toBe(1);
  await expect(page.locator(".transit-live-status")).toContainText("受信中");
  await expect(marker("aging").locator(".transit-vehicle-clock")).toBeVisible();
  await expect(marker("not-selected").locator(".transit-vehicle-clock")).toBeVisible();
  await expect(marker("not-selected")).toHaveAttribute("aria-label", /位置情報が古い/);
  await expect(page.locator(".transit-live-status")).toContainText("測位遅延");
  await expect(info).toHaveAttribute("data-freshness", "stale");
  await expect(info).toContainText("古い位置情報");
  await expect(info.locator(".transit-vehicle-times dd").first()).toHaveText("13:28:45");
  await expect(info.locator(".transit-historical-stop")).not.toContainText("13:28:45");
  await expect(info.getByRole("button", { name: "この経路を表示" })).toBeVisible();
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  await page.clock.fastForward(43000);
  await expect.poll(() => polls).toBe(2);
  await expect(marker("aging").locator(".transit-vehicle-clock")).toBeHidden();
  await expect(marker("not-selected").locator(".transit-vehicle-clock")).toBeHidden();
  await expect(info.locator(".transit-vehicle-times dd").first()).toHaveText("13:31:00");
  await expect(info).toContainText("次の停留所：西口");
  await expect(page.locator(".transit-next-cue")).toHaveCount(1);
  await page.getByRole("button", { name: "Close popup" }).click();
  await marker("missing-clock").locator(".transit-bus-icon").click();
  await expect(info).toHaveCount(1);
  await expect(info).toHaveAttribute("data-freshness", "missing");
  await expect(info).toContainText("測位時刻なし");
  await expect(info.locator(".transit-vehicle-times dd").first()).toHaveText("なし");
  await expect(info.getByRole("button", { name: "この経路を表示" })).toBeVisible();
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  await page.getByRole("button", { name: "Close popup" }).click();
  await marker("future").locator(".transit-bus-icon").click();
  await expect(info).toHaveCount(1);
  await expect(info).toHaveAttribute("data-freshness", "future");
  await expect(info.locator(".transit-vehicle-elapsed")).toHaveText("測位時刻が現在より先");
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  await page.getByRole("button", {name:"Close popup"}).click();
  await marker("missing-stop").locator(".transit-bus-icon").click();
  await expect(info).toHaveCount(1);
  await expect(info.locator(".transit-vehicle-times dd").first()).toHaveText("13:31:00");
  await expect(info).toContainText("次の停留所：不明");
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  await page.clock.fastForward(61000);
  await expect.poll(() => polls).toBe(3);
  await expect(page.locator(".transit-live-status")).toContainText("取得失敗");
  await expect(info).toContainText("配信エラー");
  await expect(info.locator(".transit-vehicle-times dd").first()).toHaveText("13:31:00");
  await expect(info.getByRole("button", { name: "この経路を表示" })).toBeVisible();
});

test("coincident approaching bus keeps the genuine anchor and stale context never carries across trip dates", async ({page}) => {
  const t = Date.UTC(2026, 11, 17, 4, 30, 0) / 1000;
  await page.clock.install({time:new Date(t*1000)});
  await page.setViewportSize({width:1200,height:800});
  let polls = 0;
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({body:gtfs()}));
  await page.route("**/realtime/ToeiBus", route => {
    const poll = polls++, ts = t + poll * 60;
    const lat = poll === 0 ? 35.69 : 35.685;
    const lon = poll === 0 ? 139.77 : 139.765;
    const detail = poll < 2
      ? {trip:"A", tripDate:"20261217", observed: poll ? ts : ts-75, sequence:20, status:2, stop:"Y"}
      : {trip:"A", tripDate:"20261218", observed:ts-91};
    return route.fulfill({body:Buffer.from(snapshot([["cue",lat,lon,detail]],ts))});
  });
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  await toolsMenu(page);
  await page.getByLabel("系統").and(page.locator("select")).selectOption("都01");
  await page.getByRole("button", {name:"Zoom in"}).click();
  await page.getByRole("checkbox",{name:"ライブ車両",exact:true}).check();
  const bus = page.locator(".live-transit-vehicle");
  const anchor = page.locator(".transit-bus-origin");
  await expect(bus).toHaveClass(/transit-bus-approach/);
  await expect(anchor).toHaveCount(1);
  const offset = await bus.evaluate(el => {
    const root = el.getBoundingClientRect(), icon = el.querySelector(".transit-bus-icon").getBoundingClientRect();
    const origin = document.querySelector(".transit-bus-origin").getBoundingClientRect();
    const originPane = document.querySelector(".transit-bus-origin").closest(".leaflet-pane");
    const stopPane = document.querySelector(".static-transit-stop").closest(".leaflet-pane");
    return {dx:icon.x-root.x, dy:icon.y-root.y,
      trueAnchor:root.x===origin.x && root.y===origin.y,
      leaderBehind:!!(originPane.compareDocumentPosition(stopPane)&Node.DOCUMENT_POSITION_FOLLOWING)};
  });
  expect(offset).toMatchObject({trueAnchor:true, leaderBehind:true});
  expect(offset.dx).toBeLessThan(0);
  expect(offset.dy).toBeGreaterThan(0);
  await bus.locator(".transit-bus-icon").click();
  const info = page.locator(".transit-vehicle-info");
  await expect(info).toContainText("西口（接近）");
  await expect(page.locator(".transit-stop-rail button .transit-next-label")).toHaveText("次");
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
  const anchored = await bus.evaluate(el => el.style.transform);
  await page.clock.fastForward(16000);
  expect(polls).toBe(1);
  await expect(info.locator(".transit-historical-stop")).toContainText("過去の配信：西口へ接近");
  await expect(page.locator(".transit-next-label")).toHaveCount(0);
  await expect(page.locator(".transit-next-stop")).toHaveCount(0);
  expect(await bus.evaluate(el=>el.style.transform)).toBe(anchored);
  await page.clock.fastForward(46000);
  await expect.poll(()=>polls).toBe(2);
  await expect(bus).not.toHaveClass(/transit-bus-approach/);
  await expect(anchor).toHaveCount(0);
  await expect(info.locator(".transit-historical-stop")).toHaveCount(0);
  await expect(page.locator(".transit-next-cue")).toHaveCount(1);
  await page.clock.fastForward(61000);
  await expect.poll(()=>polls).toBe(3);
  await expect(info).toContainText("古い位置情報");
  await expect(info.locator(".transit-historical-stop")).toHaveCount(0);
  await expect(page.locator(".transit-next-cue")).toHaveCount(0);
});

function loopTables() {
  return {
    routes:"route_id,route_short_name\nR,循環01\nO,反対02\nF,遠方03\nN,降車04\n",
    trips:"route_id,trip_id,trip_headsign\nR,A,循環\nO,B,北方面（都庁経由）\nF,C,遠方\nN,D,枝線\n",
    stops:"stop_id,stop_name,stop_lat,stop_lon,parent_station\nX,中央,35.6800,139.7600,P\nY,中央,35.6802,139.7600,P\nZ,中央,35.7100,139.7600,\nW,東,35.685,139.765,\n",
    stop_times:"trip_id,stop_id,stop_sequence,pickup_type\nA,X,10,0\nA,W,20,0\nA,X,30,0\nB,Y,1,0\nB,W,2,0\nC,Z,1,0\nD,X,1,1\nD,W,2,0\n",
  };
}

test("stop explorer keeps related platform and loop visit, rejects far names and non-boarding branches", async ({page}) => {
  await page.setViewportSize({width:1100,height:750});
  const zip = t => Buffer.from(zipSync(Object.fromEntries(Object.entries(t).map(([k,v]) => [k + ".txt", strToU8(v)]))));
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({body:zip(loopTables())}));
  await page.route("**/secondary.zip", route => route.fulfill({body:zip({
    routes:"route_id,route_short_name\nS,共同05\n",
    trips:"route_id,trip_id,trip_headsign\nS,E,共同\n",
    stops:"stop_id,stop_name,stop_lat,stop_lon\nS,中央,35.6801,139.7601\n",
    stop_times:"trip_id,stop_id,stop_sequence\nE,S,100\n",
  })}));
  await setup(page, true);
  await add(page, "都営バス");
  await add(page, "試験バス");
  await page.getByRole("tab",{name:"路線"}).click();
  await toolsMenu(page);
  await page.getByLabel("系統").and(page.locator("select")).selectOption("循環01");
  const getView = () => page.evaluate(() => window.testApp.map.getZoom());
  const before = await getView();
  await page.getByRole("button",{name:"中央から経路を探す"}).last().click();
  const after = await getView();
  expect(after).toBe(before);
  const chosen = page.locator('.transit-compared-stop[fill="#ffd36a"]');
  const map = await page.locator("#map").boundingBox();
  const centered = await chosen.boundingBox();
  const panelLeft = (await page.locator(".tilia-side-panel").boundingBox()).x;
  expect(Math.abs(centered.x + centered.width/2 - (map.x+panelLeft)/2)).toBeLessThan(2);
  expect(Math.abs(centered.y + centered.height/2 - map.height/2)).toBeLessThan(2);
  const header = page.getByRole("heading",{name:/停留所：\s*中央から/});
  await expect(header.locator(".transit-search-stop svg[aria-hidden=true]")).toBeVisible();
  await expect(header.getByRole("button",{name:"経路全体を表示"}).locator("svg[aria-hidden=true]")).toBeVisible();
  const results = page.locator(".transit-departures");
  await expect(results.locator(".transit-route-focus")).toHaveCount(2);
  await expect(results.locator(".transit-route-focus").filter({hasText:/循環01.*次は東/})).toHaveCount(1);
  await expect(results.locator(".transit-route-focus").filter({hasText:/反対02.*都庁経由/})).toContainText("次は東");
  await expect(results).not.toContainText(/共同05|遠方03|降車04/);
  await page.getByRole("button",{name:"終点",exact:true}).click();
  const arrivals = page.locator(".transit-terminals");
  await expect(arrivals.locator(".transit-route-focus")).toHaveCount(2);
  await expect(arrivals).toContainText(/共同05.*1停留所のみ.*試験バス/);
  await arrivals.locator(".transit-route-focus").filter({hasText:"循環01"}).click();
  await expect(arrivals.locator(".transit-stop-rail")).toHaveCount(0);
  await expect(page.locator(".transit-ordinal-active")).toHaveText("3");
  await expect(arrivals).not.toContainText("乗車");
  await page.getByRole("button",{name:"出発",exact:true}).click();
  await page.locator(".transit-back").press("Enter");
  await expect(page.locator(".transit-stop-search").last()).toBeFocused();
  await expect(page.locator(".transit-ordinal-active")).toHaveText("3");
  await page.keyboard.press("Enter");
  await results.locator(".transit-route-focus").filter({hasText:"循環01"}).click();
  await expect(page.locator(".transit-stop-rail")).toHaveCount(0);
  await page.locator(".is-focused .transit-compare-stops").click();
  await expect(page.locator(".transit-stop-rail [aria-pressed=true]")).toHaveText(/^1中央地点[A-Z].*乗車$/);
  await expect(page.locator(".transit-ordinal-active")).toHaveText("1");
  await expect(results.locator(".transit-route-focus")).toHaveCount(2);
  const exploreCentral = page.getByRole("button",{name:/中央から経路を探す/});
  await expect(exploreCentral.first()).toHaveAccessibleName(/地点A.*1番目.*1回目/);
  await expect(exploreCentral.last()).toHaveAccessibleName(/3番目.*2回目/);
  // Inspect the return visit, keeping boarding on the first visit.
  const visit = page.locator(".transit-stop-rail [aria-pressed=true]");
  await page.getByRole("button",{name:"中央",exact:true}).last().click();
  await expect(visit).toHaveText("3中央2回目 · 終点");
  await results.locator(".is-focused").getByRole("button",{name:"この経路だけ"}).click();
  await expect(visit).toHaveText("3中央2回目 · 終点");
  await expect(page.locator(".transit-stop-rail li").first()).toContainText("1中央地点A1回目 · 始発乗車");
  await expect(page.locator(".transit-ordinal-active")).toHaveText("3");
  await page.locator(".transit-back").click();
  await expect(visit).toHaveText("3中央2回目 · 終点");
  await results.locator(".transit-route-focus").filter({hasText:"反対02"}).click();
  await expect(page.locator(".transit-stop-rail")).toHaveCount(0);
  await page.locator(".is-focused .transit-compare-stops").click();
  await expect(page.locator(".transit-stop-rail [aria-pressed=true]")).toHaveText(/^1中央地点[A-Z].*乗車$/);
  await expect(page.locator(".transit-ordinal-active")).toHaveText("1");
  await page.getByRole("button",{name:"Zoom in"}).click();
  await page.getByRole("button",{name:"Zoom in"}).click();
  if (process.env.TILIA_V3_CAPTURE) await page.screenshot({path:process.env.TILIA_V3_CAPTURE+"/tilia-v3-single.png", animations:"disabled"});
  const chosenMarker = page.locator('.static-transit-stop[fill="#ffd36a"]');
  const stopPoint = await chosenMarker.getAttribute("d");
  await page.getByRole("button",{name:"中央から経路を探す"}).click();
  await results.locator(".transit-route-focus").filter({hasText:"循環01"}).first().click();
  await expect(chosenMarker).not.toHaveAttribute("d", stopPoint);
});

test.describe("compact panel with coarse pointer and reduced motion", () => {
  test.use({ viewport:{width:320,height:640}, hasTouch:true, reducedMotion:"reduce" });
  test("live states keep the first route heading in place",async ({page}) => {
    await page.clock.install();
    await page.route("**/ToeiBus-GTFS.zip", route=>route.fulfill({body:gtfs()}));
    let polls=0;
    await page.route("**/realtime/ToeiBus", route => ++polls === 1 ?
      route.fulfill({body:Buffer.from(snapshot([["B",35.685,139.76,{trip:"A",sequence:20,status:2,stop:"Y"}]],
        Math.floor(Date.now()/1000)))}) : route.fulfill({status:503}));
    await setup(page);
    await add(page);
    await page.getByRole("tab",{name:"路線"}).click();
    await toolsMenu(page);
    await page.getByLabel("系統").and(page.locator("select")).selectOption("都01");
    const header = page.locator(".transit-single-heading"), live = page.locator(".transit-live-row");
    const edit = page.getByRole("button",{name:/都01.*行先・経路を変更/});
    await edit.press("Enter");
    await expect(page.getByRole("combobox",{name:"行先・経路"})).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    const position = (await header.boundingBox()).y;
    const height = (await live.boundingBox()).height;
    const search = page.getByRole("button",{name:"西口から経路を探す"});
    expect((await search.boundingBox()).height).toBeGreaterThanOrEqual(40);
    await page.getByRole("checkbox",{name:"ライブ車両",exact:true}).check();
    await expect(page.locator(".transit-live-status")).toHaveText("受信中");
    expect((await header.boundingBox()).y).toBe(position);
    expect((await live.boundingBox()).height).toBe(height);
    await page.clock.fastForward(61000);
    await expect(page.locator(".transit-live-status")).toContainText("取得失敗");
    expect((await header.boundingBox()).y).toBe(position);
    expect((await live.boundingBox()).height).toBe(height);
  });
});

test("full-width signs, keyboard transitions, wheel and touch at the end of an inline list", async ({page}) => {
  const ids = ["ＣＨ０１", "ＲＨ０１", "RH01", "とても長い系統名の折り返し確認線"];
  const tables = {
    routes: "route_id,route_short_name\n" + ids.map((name,i) => i + "," + name).join("\n"),
    trips: "route_id,trip_id,trip_headsign,shape_id\n" + ids.map((_,i) =>
      i + ",T" + i + "," + (i === 3 ? "国際展示場正門駅前方面（長い名称）" : "東口") + ",S").join("\n"),
    shapes: "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,35.68,139.76,1\nS,35.69,139.77,2\n",
    stops: "stop_id,stop_name,stop_lat,stop_lon\nX,始点,35.68,139.76\nY,東京海洋大学越中島校舎前（長い停留所名の表示例）,35.69,139.77\n",
    stop_times: "trip_id,stop_id,stop_sequence\n" + ids.flatMap((name,i) =>
      Array.from({length:name === "ＲＨ０１" ? 44 : 3}, (_,j) => "T" + i + (j === 1 ? ",Y," : ",X,") + (j+1))).join("\n"),
  };
  const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([name,value]) => [name+".txt",strToU8(value)])));
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({body:Buffer.from(zip)}));
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  await page.getByLabel("このエリアの路線・停留所を表示").check();
  const [x,y] = await page.locator(".transit-network-shape").evaluate(line => {
    const point = line.getPointAtLength(10).matrixTransform(line.getScreenCTM());
    return [point.x,point.y];
  });
  await page.mouse.click(x,y);
  const rows = page.locator(".transit-compare-row");
  const positions = () => rows.evaluateAll(els => els.map(el => el.getBoundingClientRect().top));
  const initial = await positions();
  await expect(rows).toHaveCount(4);
  for (const id of ids.slice(0,3)) {
    const row = rows.filter({hasText:id});
    await row.locator(".transit-route-focus").click();
    expect(await positions()).toEqual(initial);
    const color = await page.locator(".static-transit-shape").getAttribute("stroke");
    expect(await row.locator(".transit-route-number").evaluate((el,color) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const reference = document.createElement("span");
      reference.style.color = color;
      return range.getClientRects().length === 1 && reference.style.color === el.style.backgroundColor;
    },color)).toBe(true);
  }
  const target = rows.filter({hasText:"ＲＨ０１"});
  const toggle = target.locator(".transit-compare-stops");
  // Trigger successive renders without waiting for animations to settle.
  const toggleRapidly = () => page.locator(".transit-comparison").evaluate(legend => {
    const section = legend.parentElement;
    let count = 0;
    for (let i=0; i<6; i++) {
      section.querySelector(".transit-compare-stops").click();
      count += section.getAnimations({subtree:true}).length;
    }
    return count;
  });
  await page.emulateMedia({reducedMotion:"no-preference"});
  expect(await toggleRapidly()).toBeGreaterThan(0);
  await page.emulateMedia({reducedMotion:"reduce"});
  expect(await toggleRapidly()).toBe(0);
  await expect(page.locator(".transit-stops-inline")).toHaveCount(0);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await toggle.press("Enter");
  for (const id of ["RH01", "ＲＨ０１"]) {
    await rows.filter({hasText:id}).locator(".transit-route-focus").press("Enter");
    await expect(page.locator(".transit-stop-rail")).toHaveCount(0);
    await page.locator(".is-focused .transit-compare-stops").press("Enter");
    await expect(page.locator(".transit-stop-rail li")).toHaveCount(id === "RH01" ? 3 : 44);
  }
  const frame = page.locator(".transit-comparison");
  const device = await page.context().newCDPSession(page);
  async function tap(control) {
    const box = await control.boundingBox();
    const touchPoints = [{x:box.x+box.width/2, y:box.y+box.height/2}];
    await device.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints});
    await device.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  }
  for (const touch of [false,true]) {
    await page.setViewportSize({width:280,height:560});
    await expect(page.locator(".tilia-side-panel-layout-bottom .transit-comparison")).toBeVisible();
    await device.send("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:1});
    if (touch) await tap(toggle);
    await expect(page.locator(".transit-stops-inline li")).toHaveCount(44);
    const box = await frame.boundingBox();
    expect(await frame.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const bottom = Math.floor(box.y + box.height - 12);
    if (touch) {
      const dispatch = (type,y) => device.send("Input.dispatchTouchEvent", {type, touchPoints:y ? [{x:120,y}] : []});
      for (let i=0;i<24;i++) {
        await dispatch("touchStart",bottom);
        for (let delta=20;delta<box.height-20;delta+=25) await dispatch("touchMove",bottom-delta);
        await dispatch("touchEnd");
      }
    } else {
      await page.mouse.move(125,bottom);
      await page.mouse.wheel(0,5000);
    }
    // Following candidates can exceed a bottom panel's entire height.
    // Verify real scrolling to the end, then keyboard access to the final visit.
    await expect.poll(() => frame.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
    const following = rows.last().locator(".transit-route-focus");
    // Test the actual input destination before focus scrolls back to a visit.
    expect(await following.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+10,r.top+10));
    })).toBe(true);
    const last = page.locator(".transit-stop-rail li").last();
    await last.locator("button").first().focus();
    await expect(last).toBeInViewport({ratio:.98});
    await expect(toggle).toBeInViewport({ratio:.98});
    expect(await page.locator(".tilia-side-panel-body").evaluate(el => el.scrollTop)).toBe(0);
    expect(await toggle.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })).toBe(true);
    if (touch) await tap(toggle); else await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded","false");
    await expect(target).toBeInViewport({ratio:.98});
    await expect(toggle).toBeFocused();
  }
  await tap(target.locator(".transit-panel-action").last());
  await expect(page.locator(".transit-change")).not.toHaveAttribute("open","");
  const visits = page.locator(".transit-stop-rail li");
  await expect(visits.first()).toBeInViewport({ratio:.98});
  await visits.nth(3).locator("button").first().focus();
  await expect(visits.nth(3)).toBeInViewport({ratio:.98});
  await expect(page.locator(".transit-stop-search").first()).toHaveCSS("height","44px");
});

test("live strip reserves space for empty, stale, retry and terminal responses", async ({page}) => {
  await page.clock.install();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let poll = 0;
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({body:gtfs()}));
  await page.route("**/realtime/ToeiBus", async route => {
    await gate;
    poll++;
    if (poll > 1) return route.fulfill({status:poll === 2 ? 503 : 403});
    return route.fulfill({body:Buffer.from(snapshot([],Math.floor(Date.now()/1000)-50))});
  });
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  const live = page.getByLabel("ライブ車両",{exact:true});
  const output = page.locator(".transit-live-status");
  const field = page.locator(".transit-network-control");
  const top = (await field.boundingBox()).y;
  const strip = page.locator(".transit-live-row");
  const bounds = await strip.boundingBox();
  const host = await page.locator(".transit-live-host").boundingBox();
  expect(Math.abs(bounds.y+bounds.height-host.y-host.height)).toBeLessThan(1);
  async function verify(text) {
    await expect(output).toHaveText(text);
    expect(await strip.boundingBox()).toEqual(bounds);
    expect((await field.boundingBox()).y).toBe(top);
    expect(await page.locator(".transit-live-indicator span").evaluateAll(list =>
      list.every(el => el.scrollWidth <= el.clientWidth && parseFloat(getComputedStyle(el).fontSize) >= 12))).toBe(true);
  }
  await verify("停止中");
  await live.check();
  await verify("対象なし");
  await page.getByLabel("このエリアの路線・停留所を表示").check();
  await verify("取得中…");
  release();
  await verify("車両なし");
  await page.clock.fastForward(45000);
  await verify("古い配信");
  await page.clock.fastForward(20000);
  await verify("取得失敗 再試行");
  await page.clock.fastForward(121000);
  await verify("取得停止");
  await live.uncheck();
  await verify("停止中");
});

test("repair, storage failures and pending actions keep the dataset usable", async ({page}) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/ToeiBus-GTFS.zip", async route => {
    await gate;
    await route.fulfill({body:gtfs()});
  });
  await setup(page);
  await page.evaluate(async () => {
    const {routeCache} = await import("/plugins/x-live-transit/cache.js");
    await routeCache("https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip",{registered:true});
  });
  await page.reload();
  await page.getByRole("button",{name:"ライブ交通"}).click();
  await page.getByRole("tab",{name:"データ"}).click();
  const repair = page.getByRole("button",{name:"修復"});
  const choice = page.getByRole("checkbox",{name:/都営バス/});
  await choice.check();
  await repair.click();
  await expect(choice).toBeDisabled();
  await expect(repair).toBeDisabled();
  await expect(page.getByRole("button",{name:/選択したデータを更新/})).toBeDisabled();
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = IDBObjectStore.prototype.delete = function () {
      this.transaction.abort();
      throw new DOMException("Storage unavailable");
    };
  });
  release();
  await expect(page.getByText(/端末には保存できません/)).toBeVisible();
  await expect(repair).toHaveCount(0);
  await page.getByText("出典・ライセンス",{exact:true}).click();
  await expect(page.getByRole("link",{name:"CC BY 4.0"})).toHaveAttribute("href",/creativecommons.org/);
  page.once("dialog",dialog => dialog.accept());
  await page.getByRole("button",{name:/選択したデータを削除/}).click();
  await expect(page.getByText(/削除できませんでした/)).toBeVisible();
  await expect(choice).toBeEnabled();
  await page.getByRole("tab",{name:"路線"}).click();
  await toolsMenu(page);
  await page.getByLabel("系統").and(page.locator("select")).selectOption("都01");
  await expect(page.locator(".transit-stop-rail li")).toHaveCount(2);
});

test("static overlay and live feed retain separate credits through filtering and deletion", async ({page}) => {
  await page.route("**/ToeiBus-GTFS.zip", route => route.fulfill({body:gtfs()}));
  await page.route("**/secondary.zip", route => route.fulfill({body:gtfs(true)}));
  await page.route("**/realtime/ToeiBus", route => route.fulfill({body:Buffer.from(snapshot([
    ["A",35.68,139.76,{trip:"A",sequence:20,status:2,stop:"Y"}],
  ],Math.floor(Date.now()/1000)))}));
  await setup(page,true);
  await add(page,"都営バス");
  await add(page,"試験バス");
  await page.getByRole("tab",{name:"路線"}).click();
  await toolsMenu(page);
  await page.getByText(/このエリアに追加できる路線データ/).click();
  await page.getByLabel("試験バス",{exact:true}).check();
  await page.getByLabel("このエリアの路線・停留所を表示").check();
  const live = page.getByLabel("ライブ車両",{exact:true});
  await live.check();
  const credits = page.locator(".leaflet-control-attribution");
  await expect(credits).toContainText("都営バス GTFS-RT");
  await expect(credits).toContainText("試験バス GTFS");
  await expect(credits.locator("a[href*='creativecommons']")).toHaveCount(1);
  await page.setViewportSize({width:280,height:560});
  await expect(credits).toBeInViewport({ratio:.98});
  expect((await credits.boundingBox()).y).toBeGreaterThanOrEqual(496);
  await live.uncheck();
  await expect(credits).not.toContainText("GTFS-RT");
  await expect(credits).toContainText("都営バス GTFS");
  await page.getByRole("tab",{name:"データ"}).click();
  await page.getByRole("checkbox",{name:/試験バス/}).check();
  page.once("dialog",dialog => dialog.accept());
  await page.getByRole("button",{name:/選択したデータを削除/}).click();
  await expect(credits).not.toContainText("試験バス");
  await expect(credits).toContainText("OpenStreetMap");
});

function comparisonZip() {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries({
    routes:"route_id,route_short_name\nR,東16\nQ,門33",
    trips:"route_id,trip_id,trip_headsign,shape_id\nR,A,東,S\nQ,B,南,S",
    stops:"stop_id,stop_name,stop_lat,stop_lon\nX,月島,35.68,139.76\nY,東京,35.69,139.78\nZ,勝どき,35.685,139.77\nW,晴海,35.67,139.78",
    stop_times:"trip_id,stop_id,stop_sequence\nA,X,10\nA,Y,20\nB,X,1\nB,Z,2\nB,W,3",
    shapes:"shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,35.68,139.76,1\nS,35.69,139.78,2",
  }).map(([key,value]) => [key+".txt",strToU8(value)]))));
}

for (const [width,height] of [[1280,800],[390,844],[320,568]]) {
  test.describe("comparison at "+width, () => {
    test.use({viewport:{width,height},hasTouch:width<640,reducedMotion:"reduce"});
    test("white stops on and off the line keep comparison, blank restores once, new search discards history",async ({page}) => {
      await page.route("**/ToeiBus-GTFS.zip",r => r.fulfill({body:comparisonZip()}));
      let live = 0;
      await page.route("**/realtime/ToeiBus",r => { live++; return r.abort(); });
      await setup(page);
      await add(page);
      await page.getByRole("tab",{name:"路線"}).click();
      await page.getByLabel("このエリアの路線・停留所を表示").check();
      const touch = width < 640;
      const press = locator => touch ? locator.tap() : locator.click();
      const hit = (x,y) => touch ? page.touchscreen.tap(x,y) : page.mouse.click(x,y);
      const close = page.getByRole("button",{name:"Close",exact:true});
      await close.click();
      const line = page.locator(".transit-network-shape");
      const {x,y} = await line.evaluate(el => {
        const p = el.getPointAtLength(8).matrixTransform(el.getScreenCTM());
        return {x:p.x,y:p.y};
      });
      await hit(x,y);
      await expect(page.locator(".tilia-side-panel")).toHaveAttribute("data-tilia-panel-layout",touch?"bottom":"side");
      const rows = page.locator(".transit-route-focus");
      const white = page.locator(".transit-compared-stop");
      const check = page.locator(".transit-inspection");
      await expect(white).toHaveCount(2);
      if (touch) await page.evaluate(() => window.testApp.map.panBy([0,175],{animate:false}));
      const active = rows.first();
      await expect(active).toHaveAttribute("aria-pressed","true");
      const boxes = await white.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
      for (const [i,name] of [[0,"勝どき"],[1,"晴海"]]) {
        const box = boxes[i];
        await hit(box.x+box.width/2,box.y+box.height/2+(touch && i ? 12 : 0));
        await expect(check).toContainText(name);
        await expect(rows).toHaveCount(2);
        await expect(active).toHaveAttribute("aria-pressed","true");
      }
      await hit(boxes[0].x+5,boxes[0].y+5);
      await press(check.getByText("ここからの経路"));
      await expect(rows).toHaveCount(1);
      await expect(rows).toHaveAttribute("aria-pressed","false");
      await press(rows);
      await expect(page.locator(".transit-stop-rail")).toHaveCount(0);
      await press(page.locator(".transit-compare-stops"));
      await expect(page.locator(".transit-board-label")).toHaveText("乗車");
      await expect(page.getByRole("button",{name:/この経路だけ|比較に戻る/})).toHaveCount(0);
      await press(page.locator(".transit-compare-stops"));
      await expect(page.locator(".transit-stops-inline")).toHaveCount(0);
      await press(page.locator(".transit-compare-stops"));
      await expect(page.locator(".transit-board-label")).toHaveText("乗車");
      const back = page.locator(".transit-back");
      await expect(rows).toHaveCount(1);
      await hit(90,55);
      await page.evaluate(() => {
        const map = window.testApp.map;
        map.panBy([10,10],{animate:false});
        map.setZoom(map.getZoom()+1,{animate:false});
      });
      // Separate the two taps so Leaflet does not recognize a double-tap zoom.
      if (touch) await page.waitForTimeout(400);
      const manual = await page.evaluate(() => [window.testApp.map.getZoom(),window.testApp.map.getCenter()]);
      await hit(90,55);
      await expect(rows).toHaveCount(0);
      await close.click();
      await page.getByRole("button",{name:"ライブ交通"}).click();
      await press(back);
      await expect(rows).toHaveCount(1);
      await press(back);
      await expect(rows).toHaveCount(2);
      await expect(check).toContainText("勝どき");
      expect(await page.evaluate(() => [window.testApp.map.getZoom(),window.testApp.map.getCenter()])).toEqual(manual);
      await hit(90,55);
      await toolsMenu(page);
      await page.getByLabel("系統").and(page.locator("select")).selectOption("東16");
      await expect(back).toHaveCount(0);
      expect(live).toBe(0);
    });
  });
}

test("stop comparison suspends filtered live sessions, resumes on focus and invalidates only after successful update",async ({page}) => {
  let calls=0, polls=0;
  await page.route("**/ToeiBus-GTFS.zip",r => ++calls===2 ? r.fulfill({status:503}) : r.fulfill({body:comparisonZip()}));
  await page.route("**/realtime/ToeiBus",r => {
    polls++;
    return r.fulfill({body:Buffer.from(snapshot([
      ["a",35.685,139.75,{trip:"A",sequence:20,status:2,stop:"Y"}],
      ["b",35.691,139.754,{trip:"B",route:"Q",sequence:2,status:2,stop:"Z"}],
    ],Math.floor(Date.now()/1000)))});
  });
  await setup(page);
  await add(page);
  const routes = page.getByRole("tab",{name:"路線"});
  await routes.click();
  await page.getByLabel("このエリアの路線・停留所を表示").check();
  await page.getByLabel("ライブ車両",{exact:true}).check();
  const vehicles = page.locator(".live-transit-vehicle");
  await expect(vehicles).toHaveCount(2);
  await toolsMenu(page);
  await page.getByLabel("系統").and(page.locator("select")).selectOption("東16");
  await expect(vehicles).toHaveCount(1);
  await page.getByRole("button",{name:"月島から経路を探す"}).click();
  await expect(vehicles).toHaveCount(0);
  await expect(page.locator(".transit-live-status")).toHaveText("注目待ち");
  await page.locator(".transit-live-indicator").click();
  await expect(page.locator(".transit-feed-details")).toContainText("経路を選ぶと車両を表示");
  await page.keyboard.press("Escape");
  await expect(page.locator(".transit-live-indicator")).toBeFocused();
  expect(polls).toBe(1);
  const filter = page.getByLabel("選択経路のみ");
  await filter.uncheck();
  await expect(vehicles).toHaveCount(2);
  await filter.check();
  await expect(vehicles).toHaveCount(0);
  await page.mouse.click(90,55);
  await expect(vehicles).toHaveCount(2);
  await page.locator(".transit-back").click();
  await expect(vehicles).toHaveCount(0);
  await expect(page.locator(".transit-live-status")).toHaveText("注目待ち");
  await page.locator(".transit-live-indicator").click();
  await expect(page.locator(".transit-feed-details")).toContainText("経路を選ぶと車両を表示");
  await page.keyboard.press("Escape");
  await expect(page.locator(".transit-live-indicator")).toBeFocused();
  await page.locator(".transit-route-focus").filter({hasText:"門33"}).click();
  await page.locator(".is-focused .transit-compare-stops").click();
  await expect(vehicles).toHaveAttribute("title",/車両 b/);
  await page.getByRole("button",{name:"勝どき",exact:true}).click();
  await expect(vehicles).toHaveAttribute("title",/車両 b/);
  expect(polls).toBe(4);
  const update = page.getByRole("button",{name:"選択したデータを更新"});
  const data = page.getByRole("tab",{name:"データ"});
  await data.click();
  await page.getByRole("checkbox",{name:/都営バス/}).check();
  await update.click();
  await expect(page.getByText(/読み込めませんでした/)).toBeVisible();
  await routes.click();
  await expect(page.locator(".transit-inspection")).toContainText("勝どき");
  await expect(page.locator(".transit-back")).toBeVisible();
  await data.click();
  await update.click();
  await expect(page.getByText("路線データを更新しました。")).toBeVisible();
  await routes.click();
  await expect(page.locator(".transit-back, .transit-comparison")).toHaveCount(0);
  await expect(page.getByText(/探索をリセット/)).toBeVisible();
});

test("name discovery waits for composition, pages results, restores search and keeps comparison on cancel",async ({page}) => {
  const ids = Array.from({length:21},(_,i)=>"P"+i);
  const data = {
    routes:"route_id,route_short_name\nR,Test",
    trips:"route_id,trip_id,trip_headsign\nR,T,終着",
    stops:"stop_id,stop_name,stop_lat,stop_lon,parent_station,location_type,platform_code\nA,駅名,35.68,139.76,,1,\n" +
      ids.map((id,i)=>[id,"広場"+i,i===20?"":35.68+i/10000,i===20?"":139.76,"A",0,i===0?"03":""].join(",")).join("\n"),
    stop_times:"trip_id,stop_id,stop_sequence,stop_headsign,pickup_type\n" +
      ids.map((id,i)=>["T",id,i+1,i===0?"西回り":"",i===0?"2":""].join(",")).join("\n"),
  };
  const zip = zipSync(Object.fromEntries(Object.entries(data).map(([k,v])=>[k+".txt",strToU8(v)])));
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  const find = page.getByRole("button",{name:"停留所名で探す"});
  const input = page.getByRole("searchbox");
  const results = page.locator(".transit-picker-result");
  await find.click();
  await input.dispatchEvent("compositionstart");
  await input.fill("駅名");
  await expect(results).toHaveCount(0);
  await input.dispatchEvent("compositionend");
  await expect(results).toHaveCount(20);
  await expect(page.locator(".transit-area-stop")).toHaveCount(0);
  await page.getByText("続きを表示").click();
  await expect(results).toHaveCount(21);
  await results.last().press("Enter");
  await expect(page.getByRole("button",{name:/を中心に移動/})).toBeDisabled();
  await find.click();
  await expect(input).toHaveValue("駅名");
  await expect(results).toHaveCount(21);
  await input.fill("不存在");
  await expect(page.locator(".transit-picker")).toContainText("該当なし");
  await input.fill("広場０");
  await results.first().press("Enter");
  await expect(page.locator(".transit-area-stop")).toHaveCount(1);
  await expect(page.locator(".transit-network-control input")).not.toBeChecked();
  await page.getByRole("button",{name:"ここからの経路"}).click();
  const candidate = page.locator(".transit-route-focus").first();
  await expect(candidate).toContainText("西回り");
  await expect(candidate).toHaveAccessibleName(/乗り場 03/);
  await expect(page.locator(".transit-place").first()).toContainText("乗り場 03");
  await expect(candidate).toContainText("要電話予約");
  await candidate.click();
  await expect(candidate).toContainText("便の行先 終着");
  const selected = page.locator(".transit-route-focus[aria-pressed=true]");
  await find.click();
  await input.fill("広場7");
  await input.press("Escape");
  await expect(selected).toContainText("西回り");
  await expect(find).toBeFocused();
  await page.locator(".transit-back").click();
  await expect(page.locator(".transit-comparison")).toHaveCount(0);
  await expect(page.locator(".transit-inspection")).toContainText("広場0");
});

test("area stops start at 16, persist by selection and share results with search across feeds",async ({page}) => {
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:gtfs()}));
  await page.route("**/secondary.zip",r=>r.fulfill({body:gtfs(true)}));
  await setup(page,true);
  await add(page,"都営バス");
  await add(page,"試験バス");
  await page.getByRole("tab",{name:"路線"}).click();
  const area = page.locator(".transit-network-control input");
  const zoom = z=>page.evaluate(z=>window.testApp.map.setView([35.68,139.76],z,{animate:false}) && null,z);
  const dots=page.locator(".transit-area-stop");
  await zoom(16);
  await expect(dots).toHaveCount(0);
  await area.check();
  await expect(dots).toHaveCount(1);
  await zoom(15);
  await expect(dots).toHaveCount(0);
  await zoom(16);
  const areaSvg = await dots.evaluateHandle(el => el.ownerSVGElement);
  const selectedDot = page.locator('.transit-check-ring ~ .transit-area-stop[fill="#ffd36a"]');
  await dots.click();
  await expect(selectedDot).toHaveCount(1);
  await selectedDot.click();
  await expect(page.locator(".transit-check-ring")).toHaveCount(0);
  expect(await dots.evaluate((el, svg) => el.ownerSVGElement === svg, areaSvg)).toBe(true);
  await dots.click();
  await expect(selectedDot).toHaveCount(1);
  await toolsMenu(page);
  await area.uncheck();
  await toolsMenu(page);
  await expect(dots).toHaveCount(1);
  const start=page.getByRole("button",{name:"ここからの経路"});
  await start.click();
  const rows=page.locator(".transit-route-focus");
  await expect(rows).toHaveCount(2);
  // Both feeds use X at the same coordinates. Selecting the second
  // provider must not rename either point in the current comparison.
  await expect(rows.filter({hasText:"別01"})).toHaveAccessibleName(/地点B/);
  await page.locator(".transit-place").filter({hasText:"試験バス"}).click();
  await page.locator(".transit-related").click();
  const relatedRows=page.locator(".transit-picker-result");
  await expect(relatedRows.filter({hasText:"試験バス"})).toContainText("地点B");
  await expect(relatedRows.filter({hasText:"都営バス"})).toContainText("地点A");
  await page.getByRole("button",{name:"キャンセル"}).click();
  const fromMap=await rows.allTextContents();
  await page.locator(".transit-back").click();
  await page.getByRole("button",{name:"停留所名で探す"}).click();
  await page.getByRole("searchbox").fill("東,入口");
  await page.locator(".transit-picker-result").filter({hasText:"試験バス"}).click();
  await expect(page.locator(".leaflet-control-attribution")).toContainText("試験バス GTFS");
  await expect(area).not.toBeChecked();
  await start.click();
  expect((await rows.allTextContents()).map(t=>t.replace(/地点[A-Z]/g,"")).sort())
    .toEqual(fromMap.map(t=>t.replace(/地点[A-Z]/g,"")).sort());
  await page.mouse.click(150,120);
  await expect(page.locator(".transit-home")).toBeVisible();
  await expect(page.locator(".transit-back")).toHaveAccessibleName("東,入口に戻る");
  await expect(page.locator(".leaflet-control-attribution")).not.toContainText("試験バス GTFS");
});

function nearbyZip() {
  // P shares the public label but has a different route ID. F overlaps
  // on screen at z12 only. C crosses the central segment between vertices.
  const data = {
    routes:"route_id,route_short_name\nR,中央\nP,中央\nC,交差\nF,遠方",
    trips:"route_id,trip_id,trip_headsign,shape_id\nF,F,北,F\nP,P,別道,P\nC,C,南,C\nR,A,東,S\nR,B,東,T",
    stops:"stop_id,stop_name,stop_lat,stop_lon,platform_code\nX,起点,35.68,139.76,1\nY,起点,35.68,139.76,2\nM,手前,35.68,139.77,\nE,終着,35.68,139.78,",
    stop_times:"trip_id,stop_id,stop_sequence\nA,X,1\nA,M,2\nA,E,3\nB,X,1\nB,M,2\nP,Y,1\nP,E,2\nC,Y,1\nC,M,2\nF,Y,1\nF,E,2",
    shapes:"shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"+
      [["F",35.68045],["P",35.68014],["S",35.68],["T",35.68]].map(([id,y]) =>
        id+","+y+",139.76,1\n"+id+","+y+",139.78,2").join("\n")+
      "\nC,35.67,139.76512,1\nC,35.69,139.76512,2",
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(data).map(([k,v])=>[k+".txt",strToU8(v)]))));
}

for (const width of [1280,320]) test.describe("nearby lines at "+width, () => {
  test.use({viewport:{width,height:width===320?568:800},hasTouch:width===320,reducedMotion:"reduce"});
  test("direct, parallel, crossing, short turn and screen-only paths stay distinct", async ({page}) => {
    await page.route("**/ToeiBus-GTFS.zip", r=>r.fulfill({body:nearbyZip()}));
    await setup(page);
    await add(page);
    await page.getByRole("tab",{name:"路線"}).click();
    await page.getByLabel("このエリアの路線・停留所を表示").check();
    const hit = (x,y) => width===320 ? page.touchscreen.tap(x,y) : page.mouse.click(x,y);
    const rows = page.locator(".transit-route-focus");
    const screen = page.locator(".transit-screen-only");
    let paths;
    for (const zoom of [18,12]) {
      const [x,y] = await page.evaluate(zoom=>{
        const map=window.testApp.map;
        map.setView([35.68,139.765],zoom,{animate:false});
        if (innerWidth===320) map.panBy([0,155],{animate:false});
        const p=map.latLngToContainerPoint([35.68,139.765]);
        return [Math.round(p.x),Math.round(p.y)];
      },zoom);
      await hit(x,y);
      await expect(rows).toHaveCount(4);
      await expect(rows.first()).toHaveAttribute("aria-pressed","true");
      await expect(page.locator(".transit-line-band")).toHaveText(["この付近を通る経路"]);
      if (zoom === 12) {
        await expect(page.locator(".transit-compared-stop ~ .static-transit-shape")).toHaveCount(1);
        await expect(page.locator(".static-transit-shape ~ .static-transit-stop")).not.toHaveCount(0);
        await expect(page.locator(".static-transit-shape ~ .transit-compared-stop")).toHaveCount(0);
      }
      await expect(rows.filter({hasText:"中央"})).toHaveCount(3);
      await expect(rows.filter({hasText:"交差"})).toHaveCount(1);
      await expect(rows.filter({hasText:"終点：手前"})).toHaveCount(1);
      await expect(rows.filter({hasText:"終点：終着"})).toHaveCount(1);
      const keys=await page.locator(".transit-compare-item").evaluateAll(items=>items.map(i=>i.dataset.path));
      if (paths) expect(keys).toEqual(paths);
      paths=keys;
      await expect(screen).toHaveCount(zoom===12 ? 1 : 0);
    }
    await screen.click();
    await expect(page.locator(".transit-route-sign").filter({hasText:"遠方"}).first()).toBeVisible();
    await page.locator(".transit-back").click();
    await expect(rows).toHaveCount(4);
    const pos = await page.evaluate(()=>{
      const map=window.testApp.map;
      map.setView([35.68,139.76],18,{animate:false});
      if (innerWidth===320) map.panBy([0,155],{animate:false});
      const p=map.latLngToContainerPoint([35.68,139.76]);
      return [Math.round(p.x),Math.round(p.y)];
    });
    await hit(...pos);
    const menu=page.locator(".transit-picker-list");
    await expect(menu.getByText(/乗り場 1/)).toBeVisible();
    await expect(menu.getByText(/乗り場 2/)).toBeVisible();
    await expect(menu.getByText("同じ位置の経路を比較")).toBeVisible();
    await page.getByRole("button",{name:"キャンセル"}).click();
    await expect(rows.first()).toHaveAttribute("aria-pressed","true");
    await hit(...pos);
    await menu.getByText(/乗り場 2/).click();
    await expect(page.locator(".transit-inspection")).toContainText("起点");
    await expect(rows).toHaveCount(4);
  });
});

test.describe("mixed map hits", () => {
  test.use({viewport:{width:1280,height:800},hasTouch:true});
  test("a shifted live vehicle beside coincident stops leaves both boarding points and the line accessible", async ({page}) => {
    await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:nearbyZip()}));
    await page.route("**/realtime/ToeiBus",r=>r.fulfill({body:Buffer.from(snapshot([
      ["bus",35.68,139.76,{trip:"A",sequence:1,status:1,stop:"X"}],
    ],Math.floor(Date.now()/1000)))}));
    await setup(page);
    await add(page);
    await page.getByRole("tab",{name:"路線"}).click();
    await page.evaluate(()=>{ window.testApp.map.setView([35.68,139.76],18,{animate:false}); });
    await page.getByLabel("このエリアの路線・停留所を表示").check();
    await page.getByLabel("ライブ車両",{exact:true}).check();
    // Wait for the animation-frame displacement, then tap where the visible
    // icon overlaps the stops' coarse pointer margin and the underlying line.
    const bus = page.locator(".transit-bus-shifted .transit-bus-icon");
    await expect(bus).toBeVisible();
    const rect = await bus.boundingBox();
    await page.touchscreen.tap(rect.x+3,rect.y+rect.height/2);
    await expect(page.locator(".transit-vehicle-info")).toBeVisible();
    await page.locator(".transit-alternative").click();
    const menu=page.locator(".transit-picker-list");
    await expect(menu.getByText(/乗り場 1/)).toBeVisible();
    await expect(menu.getByText(/乗り場 2/)).toBeVisible();
    await menu.getByText("同じ位置の経路を比較").click();
    await expect(page.locator(".transit-route-focus")).toHaveCount(3);
  });
});

test("a nearby road outside the visible map still belongs to a comparison at the edge", async ({page}) => {
  await page.setViewportSize({width:1280,height:800});
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:nearbyZip()}));
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  await page.getByLabel("このエリアの路線・停留所を表示").check();
  const [x,y] = await page.evaluate(()=>{
    const map = window.testApp.map;
    map.setView([35.68,139.767],18,{animate:false});
    map.panBy([0,394],{animate:false});
    const p=map.latLngToContainerPoint([35.68,139.767]);
    return [Math.round(p.x),Math.round(p.y)];
  });
  await expect(page.locator(".transit-network-shape")).toHaveCount(2);
  await page.mouse.click(x,y);
  const rows=page.locator(".transit-route-focus");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({hasText:"別道"})).toHaveCount(1);
});

for (const width of [1280,320]) test.describe("boarding branches at "+width, () => {
  test.use({viewport:{width,height:width===320?568:800},hasTouch:width===320,reducedMotion:"reduce"});
  test("distinguishes the short turn and same-name forks before expanding any row", async ({page}) => {
    const paths = [["A","B","C","D"],["A","B","C"],["A","B","X","Y"],["A","B","Z","W"]];
    const names = {A:"広尾",B:"日赤",C:"手前",D:"終着",X:"新宿三丁目",Z:"新宿三丁目",Y:"新宿追分",W:"新宿五丁目"};
    const tables = {
      routes:"route_id,route_short_name\nR,品97",
      trips:"route_id,trip_id,trip_headsign,shape_id\n"+paths.map((_,i)=>`R,T${i},新宿,S${i}`).join("\n"),
      stops:"stop_id,stop_name,stop_lat,stop_lon\n"+Object.entries(names).map(([id,name],i)=>
        [id,name,35.68+i/100,139.76].join(",")).join("\n"),
      stop_times:"trip_id,stop_id,stop_sequence\n"+paths.flatMap((path,i)=>
        path.map((id,j)=>[`T${i}`,id,j+1].join(","))).join("\n"),
    };
    const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
    await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
    await setup(page);
    await add(page);
    await page.getByRole("tab",{name:"路線"}).click();
    await page.getByRole("button",{name:"停留所名で探す"}).click();
    await page.getByRole("searchbox").fill("広尾");
    await page.locator(".transit-picker-result").click();
    await page.getByRole("button",{name:"ここからの経路"}).click();
    const rows = page.locator(".transit-route-focus");
    await expect(rows).toHaveCount(4);
    for (const label of ["経由 終着","終点 手前","経由 新宿追分","経由 新宿五丁目"]) {
      const detail = rows.getByText(label,{exact:true});
      await expect(detail).toBeVisible();
      await detail.scrollIntoViewIfNeeded();
      await expect(detail).toBeInViewport({ratio:0.95});
    }
    await expect(page.locator(".transit-stops-inline")).toHaveCount(0);
  });
});

test("point labels follow stop IDs across related lists, new neighbors and history", async ({page}) => {
  // Z is within 40 m of Y only. Both X and Y are named Central.
  const tables = {
    routes:"route_id,route_short_name\nR,01",
    trips:"route_id,trip_id,trip_headsign\nR,A,東\nR,B,西\nR,C,南",
    stops:"stop_id,stop_name,stop_lat,stop_lon,parent_station\nX,中央,35.68,139.76,P\nY,中央,35.68,139.76027,P\nZ,広場,35.68,139.7606,\nW,終点,35.69,139.77,",
    stop_times:"trip_id,stop_id,stop_sequence\nA,X,1\nA,W,2\nB,Y,1\nB,W,2\nC,Z,1\nC,W,2",
  };
  const zip=zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  const button = name => page.getByRole("button",{name,exact:true});
  const results = page.locator(".transit-picker-result");
  const place = page.locator(".transit-place");
  const tags = page.locator(".transit-location-tag");
  const activePlate = () => page.locator(".transit-location-active .transit-plate");
  const related = page.locator("button.transit-related, .transit-search-title:not(:has(~ .transit-inspection button.transit-related)) .transit-origin-detail");
  const start = button("ここからの経路");
  const back = page.locator(".transit-back");
  await button("停留所名で探す").click();
  await page.getByRole("searchbox").fill("中央");
  await page.locator('.transit-picker-result[title$="· X"]').click();
  await page.getByRole("button",{name:/地点を拡大/}).click();
  await start.click();
  const priority = async label => {
    const active = tags.filter({hasText:label});
    await expect(active).toHaveCSS("pointer-events","none");
    await expect.poll(() => tags.evaluateAll((list,text) => {
      const level = t => Number.parseInt(getComputedStyle(t).zIndex,10) || 0;
      const chosen = list.find(t=>t.textContent===text);
      return !!chosen && list.every(t=>t===chosen || level(t)<level(chosen));
    }, label)).toBe(true);
  };
  await priority("地点A");
  const check = async () => {
    await expect(tags).toHaveCount(2);
    await priority("地点B");
    const a = await tags.filter({hasText:"地点A"}).boundingBox();
    const b = await tags.filter({hasText:"地点B"}).boundingBox();
    expect(a.x).toBeLessThan(b.x);
    await expect(page.locator(".transit-route-focus").filter({hasText:"西"})).toHaveAccessibleName(/地点B/);
    await related.click();
    await expect(results).toHaveText([/地点B.*選択地点/, /地点A/, /地点C/]);
    expect(await results.evaluateAll(rows=>rows.map(b=>b.title.split(" · ").at(-1)))).toEqual(["Y","X","Z"]);
    await results.filter({hasText:"地点B"}).click();
    await page.locator(".transit-inspection").getByRole("button",{name:/を中心に移動/}).click();
    const error = await page.evaluate(()=>{
      const map = window.testApp.map;
      const frame = map.getContainer().getBoundingClientRect();
      const panel = document.querySelector(".tilia-side-panel").getBoundingClientRect();
      const p = map.latLngToContainerPoint([35.68,139.76027]);
      return [p.x-(panel.left-frame.left)/2,p.y-frame.height/2];
    });
    expect(Math.max(...error.map(Math.abs))).toBeLessThan(2);
    await expect(activePlate()).toHaveText("地点B");
  };
  await place.filter({hasText:"地点B"}).click();
  await check();
  await start.click();
  await expect(place.first()).toContainText("地点A");
  await back.click();
  await check();
  await page.mouse.click(120,130);
  await back.click();
  await check();

  // Click the other marker on the map, then select Y again from the list.
  await page.locator(".transit-compared-stop:not([fill='#ffd36a'])").click();
  await priority("地点A");
  await related.click();
  await expect(results.first()).toContainText("地点A");
  await page.locator('.transit-picker-result[title$="· Y"]').click();
  await check();

  const west = page.locator(".transit-compare-row").filter({hasText:"西"});
  await west.locator(".transit-route-focus").click();
  await expect(activePlate()).toHaveText("地点B");
  await expect(page.locator(".transit-ordinal-active")).toHaveText("1");
  const rings = page.locator(".transit-check-ring");
  await expect(rings).toHaveCount(2);
  await expect(rings.first()).toHaveCSS("pointer-events","none");
  await west.getByRole("button",{name:"この経路だけ"}).click();
  await related.click();
  await expect(results.first()).toContainText("地点B");
  await expect(results.first()).toHaveAttribute("title",/· Y$/);
  await button("キャンセル").click();
  await back.click();
  await related.click();
  await expect(results.first()).toContainText("地点B");
  await expect(results.first()).toHaveAttribute("title",/· Y$/);
  await button("キャンセル").click();

  // The next dataset generation must not inherit X's slot.
  await page.getByRole("tab",{name:"データ"}).click();
  await page.getByRole("checkbox",{name:/都営バス/}).check();
  await button("選択したデータを更新").click();
  await expect(page.getByText("路線データを更新しました。")).toBeVisible();
  await page.getByRole("tab",{name:"路線"}).click();
  await expect(back).toHaveCount(0);
  await button("停留所名で探す").click();
  await page.getByRole("searchbox").fill("中央");
  await page.locator('.transit-picker-result[title$="· Y"]').click();
  await related.click();
  await expect(results.first()).toContainText("地点A");
  await expect(results.first()).toHaveAttribute("title",/· Y$/);
});

for (const [width,height] of [[1280,800],[1024,500],[390,844],[320,568]]) {
  test.describe("panel layout at "+width, () => {
    test.use({viewport:{width,height},hasTouch:width<640,reducedMotion:"reduce"});
    test("home, temporary controls and stable path heading through comparison and narrowing",async ({page}) => {
      await page.route("**/ToeiBus-GTFS.zip",r => r.fulfill({body:comparisonZip()}));
      await setup(page);
      const tabs = page.getByRole("tablist");
      await expect(tabs.locator("button")).toHaveCount(2);
      await expect(page.getByRole("button",{name:"データタブを開く"})).toBeVisible();
      const routes = page.getByRole("tab",{name:"路線"});
      await routes.press("ArrowRight");
      await expect(page.getByRole("tab",{name:"データ"})).toBeFocused();
      await add(page);
      await routes.click();
      const home = page.locator(".transit-home");
      await expect(home.getByRole("checkbox")).not.toBeChecked();
      await expect(home.locator(".transit-guide svg")).toHaveCount(2);
      const browse = home.getByText("系統から探す");
      await browse.press("Enter");
      await expect(page.locator(".transit-route-select")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(browse).toBeFocused();
      await home.getByText("バス停検索").click();
      await page.getByRole("searchbox").fill("月島");
      await page.locator(".transit-picker-result").click();
      await expect(page.locator(".transit-related svg")).toBeVisible();
      await page.getByRole("button",{name:"ここからの経路"}).click();
      await expect(page.locator(".transit-place .transit-plate")).toHaveText("地点A");
      await expect(page.locator(".transit-inspection")).not.toContainText(/月島|地点A|ここからの経路/);
      await expect(page.locator(".transit-inspection")).toContainText("周辺の乗り場を含む");
      const row = page.locator(".transit-compare-row").first();
      const measure = () => row.evaluate(el => [el.offsetWidth,el.offsetHeight,
        el.querySelector(".transit-route-sign").offsetWidth]);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const before = await measure();
      const heading = await row.locator(".transit-route-sign").innerText();
      const toggle = row.locator(".transit-compare-stops");
      await expect(toggle).toHaveAccessibleName(/地点A.*停留所を見る/);
      await expect(toggle).toHaveAttribute("title",await toggle.getAttribute("aria-label"));
      await row.locator(".transit-route-focus").press("Enter");
      await expect(page.locator(".transit-stop-rail")).toHaveCount(0);
      await toggle.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded","true");
      expect(await measure()).toEqual(before);
      await row.locator(".transit-route-focus").press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded","true");
      const rail = page.locator(".transit-stop-rail");
      await expect(rail).toHaveId(await toggle.getAttribute("aria-controls"));
      const color = await row.locator(".transit-route-number").evaluate(el=>getComputedStyle(el).backgroundColor);
      for (const side of ["top","left","bottom","right"]) {
        await expect(rail).toHaveCSS("border-"+side+"-color",color);
        await expect(rail).toHaveCSS("border-"+side+"-width","1px");
      }
      const normal = rail.locator(".transit-ordinal").last();
      await expect(normal).toHaveCSS("border-color",color);
      await expect(normal).toHaveCSS("background-color","rgb(255, 255, 255)");
      await expect(rail.locator('[aria-pressed=true] .transit-ordinal')).not.toHaveCSS("background-color","rgb(255, 255, 255)");
      const last = rail.locator("li").last();
      await expect(last).not.toContainText("終点");
      await expect(last.locator("button").first()).toHaveAccessibleDescription(/終点/);
      await toggle.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded","false");
      expect(await measure()).toEqual(before);
      await toggle.click();
      await row.getByRole("button",{name:/この経路だけ/}).click();
      await expect(row).toHaveClass(/transit-single-heading/);
      expect(await measure()).toEqual(before);
      expect(await row.locator(".transit-route-sign").innerText()).toEqual(heading);
      const place = page.locator(".transit-place");
      await expect(place).toHaveAccessibleName(/地点A.*月島.*中心に移動/);
      await place.click();
      const marker = await page.locator('.transit-compared-stop[fill="#ffd36a"],.static-transit-stop[fill="#ffd36a"]').first().boundingBox();
      const visibleHeight = width <= 640 ? (await page.locator(".tilia-side-panel").boundingBox()).y : height;
      const visibleWidth = width <= 640 ? width : (await page.locator(".tilia-side-panel").boundingBox()).x;
      expect(Math.abs(marker.x+marker.width/2-visibleWidth/2)).toBeLessThan(2);
      expect(Math.abs(marker.y+marker.height/2-visibleHeight/2)).toBeLessThan(2);
      await last.locator("button").first().click();
      const checking = page.locator(".transit-inspection");
      await expect(checking).toContainText(/東京|晴海/);
      await expect(checking.getByText("ここからの経路")).toBeVisible();
      await expect(place).toContainText("地点A");
      const details = row.getByRole("button",{name:/経路の詳細/});
      await details.click();
      await expect(page.locator(".transit-path-info")).toContainText("運行日は未確認");
      await expect(rail).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(details).toBeFocused();
      await page.getByRole("button",{name:"比較に戻る"}).click();
      await expect(page.locator(".transit-route-focus")).toHaveCount(2);
      expect(await page.locator(".transit-panel").evaluate(el =>
        [...el.querySelectorAll(".transit-bar,.transit-compare-row,.transit-inspection,.transit-stop-rail")]
          .every(item => item.scrollWidth <= item.clientWidth+1))).toBe(true);
    });
  });
}

for (const [width,height] of [[1024,500],[390,844],[320,568],[320,720]]) {
  test.describe("group boundaries at "+width+"x"+height, () => {
    test.use({viewport:{width,height},hasTouch:width<640,reducedMotion:"reduce"});
    test("the pinned path gives way to the next path and stop before any focus change",async ({page})=>{
      const ids = ["ＣＨ０１","都０１（Ｔ０１）","業10","東16","門33","橋63","海０１（ＫＭ０１）"];
      const tables = {
        routes:"route_id,route_short_name\n"+ids.map((id,i)=>i+","+id).join("\n"),
        trips:"route_id,trip_id,trip_headsign,shape_id\n"+ids.map((_,i)=>[i,"T"+i,"東口","S"].join(",")).join("\n"),
        stops:"stop_id,stop_name,stop_lat,stop_lon,platform_code\nX,中央,35.68,139.76,2\nY,中央,35.68,139.7602,3\nZ,虎ノ門,35.69,139.77,12",
        stop_times:"trip_id,stop_id,stop_sequence\n"+ids.flatMap((_,i)=>
          [i<2?"X":"Y",...Array(i?1:20).fill("Z")].map((stop,j)=>["T"+i,stop,j+1].join(","))).join("\n"),
        shapes:"shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,35.68,139.76,1\nS,35.69,139.77,2",
      };
      const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
      await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
      await setup(page);
      await add(page);
      await page.getByRole("tab",{name:"路線"}).click();
      await page.locator(".transit-find").click();
      await page.getByRole("searchbox").fill("中央");
      await expect(page.locator(".transit-picker")).toContainText("選んだ地点と周辺の乗り場が対象です");
      await page.locator(".transit-picker-result").filter({hasText:"乗り場 2"}).click();
      await page.getByText("ここからの経路").click();
      const frame = page.locator(".transit-comparison");
      const choices = frame.locator(".transit-route-focus");
      const first = choices.first();
      const place = frame.locator(".transit-place").nth(1);
      await expect(place).not.toHaveAccessibleName(/共通の親|同名|m.* m/);
      await page.locator(".transit-origin-detail").click();
      await expect(page.locator(".transit-picker")).not.toContainText(/共通の親|同名/);
      await page.keyboard.press("Escape");
      await first.click();
      await page.locator(".is-focused .transit-compare-stops").click();
      const rail = frame.locator("ol");
      const lines = el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map(r=>r.top)).size;
      };
      expect(await first.locator(".transit-route-number").evaluate(lines)).toBe(1);
      expect(await choices.nth(1).getByText("（Ｔ０１）",{exact:true}).evaluate(lines)).toBe(1);
      const alternate = frame.getByText("（ＫＭ０１）",{exact:true});
      expect(await alternate.evaluate(lines)).toBe(1);
      expect(await alternate.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await rail.locator(".transit-plate").first().evaluate(lines)).toBe(1);
      const reveal = el => el.evaluate(node=>{
        node.scrollIntoView({block:"start"});
        return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      });
      const hit = async (el,press=false) => {
        const point = await el.evaluate(button=>{
          const rect = button.getBoundingClientRect();
          const x = rect.left+rect.width/2, y = rect.top+12;
          return button.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
        });
        expect(point).not.toBeNull();
        if (press) {
          if (width<640) await page.touchscreen.tap(point.x,point.y);
          else await page.mouse.click(point.x,point.y);
        }
      };
      const short = height===568;
      const middle = rail.locator("li").nth(10);
      await reveal(middle);
      if (short) {
        // With the live strip there is no room for a pinned heading and one full visit.
        await expect(first).not.toBeInViewport();
        await expect(middle).toBeInViewport({ratio:.99});
        await hit(middle.locator("button").first());
      } else await hit(first);
      await reveal(choices.nth(1));
      await hit(choices.nth(1));
      await reveal(place);
      await hit(place);
      await hit(choices.nth(2));
      expect((await first.boundingBox()).y+(await first.boundingBox()).height).toBeLessThanOrEqual((await rail.boundingBox()).y+(await rail.boundingBox()).height+1);
      await rail.locator("li:last-child button").first().focus();
      if (short) await expect(first).not.toBeInViewport();
      else await hit(first);
      await hit(rail.locator("li:last-child button").first());
      await reveal(place);
      await hit(place,true);
      await expect(page.locator(".transit-inspection")).toContainText("乗り場 3");
      await reveal(choices.nth(2));
      await hit(choices.nth(2),true);
      await expect(choices.nth(2)).toHaveAttribute("aria-pressed","true");
      await expect(choices.nth(2)).toBeFocused();
    });
  });
}

test("long English platform codes keep their complete value at 320px",async ({page})=>{
  await page.setViewportSize({width:320,height:568});
  const code = "EAST-CONCOURSE-12345678";
  const tables = {
    routes:"route_id,route_short_name\nR,01",
    trips:"route_id,trip_id,trip_headsign\nR,T,North",
    stops:"stop_id,stop_name,stop_lat,stop_lon,platform_code\nX,Central,35.68,139.76,"+code+"\nY,North,35.69,139.77,02",
    stop_times:"trip_id,stop_id,stop_sequence\nT,X,1\nT,Y,2",
  };
  const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
  await page.route("https://tile.openstreetmap.org/**",r=>r.fulfill({status:204}));
  await page.route("**/samples/live-transit/index.html",async r=>{
    const response = await r.fetch();
    await r.fulfill({response,body:(await response.text()).replace('lang="ja"','lang="en"')});
  });
  await page.goto(location);
  await page.getByRole("button",{name:"Live transit"}).click();
  await page.getByRole("tab",{name:"Data"}).click();
  await page.getByRole("button",{name:"Add route data"}).click();
  await expect(page.getByText("Route data updated.")).toBeVisible();
  await page.getByRole("tab",{name:"Routes"}).click();
  await page.getByText("Search stops").click();
  await page.getByRole("searchbox").fill("Central");
  await page.getByText("Platform "+code).click();
  await page.getByText("Paths from here").click();
  await page.locator(".transit-route-focus").click();
  await page.locator(".is-focused .transit-compare-stops").click();
  await expect(page.locator(".transit-location-tag .transit-plate")).toHaveText(["Platform "+code]);
  const plates = page.locator(".transit-panel .transit-plate");
  await expect(plates).toHaveText(Array(3).fill("Platform "+code));
  expect(await plates.evaluateAll(nodes=>nodes.every(node=>{
    const rect = node.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    const owner = node.closest("button").getBoundingClientRect();
    return rect.left >= owner.left && rect.right <= owner.right &&
      [...range.getClientRects()].every(line=>line.left>=rect.left-1 && line.right<=rect.right+1 &&
        line.top>=rect.top-1 && line.bottom<=rect.bottom+1);
  }))).toBe(true);
  const modes = page.getByRole("group",{name:"Paths at this stop"});
  await modes.getByRole("button",{name:"To",exact:true}).press("Enter");
  await expect(page.getByText("No paths end here")).toBeVisible();
  await page.getByRole("button",{name:"Departures",exact:true}).click();
  await expect(modes.getByRole("button",{name:"From",exact:true})).toBeFocused();
  await expect(page.locator(".transit-origin-detail")).toContainText(code);
});

for (const [width,height] of [[1280,800],[320,568]]) {
  test("loop visit selector keeps keyboard focus through changes, narrowing and return at "+width, async ({page})=>{
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:"reduce"});
    const zip = zipSync(Object.fromEntries(Object.entries(loopTables()).map(([k,v])=>[k+".txt",strToU8(v)])));
    await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
    await setup(page);
    await add(page);
    await page.getByRole("tab",{name:"路線"}).click();
    await page.locator(".transit-find").click();
    await page.getByRole("searchbox").fill("中央");
    await page.locator('.transit-picker-result[title$="· X"]').click();
    await page.getByText("ここからの経路").click();
    await page.locator(".transit-route-focus").filter({hasText:"循環01"}).click();
    await page.locator(".is-focused .transit-compare-stops").click();
    const visits = page.getByRole("combobox",{name:"訪問を選択"});
    const rows = page.locator(".transit-stop-rail li");
    const last = rows.last().getByRole("button",{name:"中央",exact:true});
    await last.press("Enter");
    await expect(last).toBeFocused();
    await expect(visits).toHaveValue("2");

    const check = async index => {
      // Do not refocus via locator.press: the next key must reach the current control.
      expect(await visits.evaluate(el=>document.activeElement===el)).toBe(true);
      await expect(visits).toHaveValue(String(index));
      await expect(visits.locator("option:checked")).toHaveText(index ? "2回目 · 終点" : "1回目 · 次は東");
      await expect(page.locator(".transit-inspection")).toContainText((index+1)+"番目");
      await expect(rows.first()).toContainText("乗車");
      const visit = rows.nth(index).getByRole("button",{name:"中央",exact:true});
      await expect(visit).toHaveAttribute("aria-pressed","true");
      await expect(visit).toBeInViewport({ratio:0.99});
      expect(await visit.evaluate(el=>{
        const b = el.getBoundingClientRect();
        return [b.top+2,b.bottom-2].every(y=>el.contains(document.elementFromPoint(b.left+b.width/2,y)));
      })).toBe(true);
    };
    await visits.focus();
    await visits.selectOption("0");
    await check(0);
    await page.keyboard.press("2");
    await check(2);
    await page.keyboard.press("Tab");
    await expect(page.locator(".transit-place").first()).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(visits).toBeFocused();
    await page.locator(".is-focused").getByRole("button",{name:/この経路だけ/}).click();
    await expect(visits).toHaveValue("2");
    await visits.focus();
    await page.keyboard.press("1");
    await check(0);
    await page.locator(".transit-back").click();
    await expect(visits).toHaveValue("2");
    await visits.focus();
    await page.keyboard.press("1");
    await check(0);
    await page.keyboard.press("2");
    await check(2);
  });
}

function readingTables() {
  const tables = loopTables();
  tables.stops += Array.from({length:25},(_,i)=>`S${i},途中${i},35.7${i},139.79,\n`).join("");
  tables.stop_times = tables.stop_times.replace("A,X,30,0","A,X,100,0") +
    Array.from({length:25},(_,i)=>`A,S${i},${30+i},0\n`).join("");
  return tables;
}

for (const [width,height] of [[1280,800],[640,720]]) {
  test("reading anchor survives folding, narrowing, returns and remount at "+width, async ({page}) => {
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:"reduce"});
    const tables = readingTables();
    const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
    await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
    await setup(page);
    await add(page);
    const routes = page.getByRole("tab",{name:"路線"});
    await routes.click();
    await page.locator(".transit-find").click();
    await page.getByRole("searchbox").fill("中央");
    await page.locator('.transit-picker-result[title$="· X"]').click();
    await page.getByText("ここからの経路").click();
    await page.locator(".transit-route-focus").filter({hasText:"循環01"}).click();
    await page.locator(".is-focused .transit-compare-stops").click();
    const frame = page.locator(".transit-comparison");
    const row = frame.locator("li[data-stop-index]").nth(14);
    const toggle = frame.locator(".is-focused .transit-compare-stops");
    const narrow = frame.getByRole("button",{name:/循環01.*この経路だけ/});
    const offset = () => row.evaluate(el=>{
      const box = el.closest("ul");
      return el.getBoundingClientRect().top - box.querySelector(".is-expanded").getBoundingClientRect().bottom;
    });
    // Pin the heading first, then place the reading row relative to its lower edge.
    await row.evaluate(el=>el.scrollIntoView({block:"start"}));
    await frame.evaluate((el,dy)=>el.scrollTop+=dy+7,await offset());
    const saved = await offset();
    expect(Math.abs(saved+7)).toBeLessThan(2);
    const check = async () => {
      await expect.poll(async()=>Math.abs(await offset()-saved)).toBeLessThan(2);
      await expect(frame.locator("ol [aria-pressed=true]")).toContainText("乗車");
    };
    const toggleTop = () => toggle.evaluate(el=>el.getBoundingClientRect().top);
    const pinnedTop = await toggleTop();
    const readingScroll = await frame.evaluate(el=>el.scrollTop);
    await toggle.click();
    const closedTop = await toggleTop();
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded","true");
    expect(Math.abs(await toggleTop()-closedTop)).toBeLessThanOrEqual(1);
    if (Math.abs(closedTop-pinnedTop)>1) {
      // Restoring the visit would pull the heading back to the sticky edge.
      expect(await offset()).toBeGreaterThan(saved+1);
      await frame.evaluate((el,y)=>{el.scrollTop=y;},readingScroll);
    }
    await check();
    await narrow.press("Enter");
    await check();
    await page.locator(".transit-back").click();
    await check();
    await expect(narrow).toBeFocused();
    await page.locator(".transit-find").click();
    await page.keyboard.press("Escape");
    await check();
    await page.getByRole("button",{name:"探索と表示"}).click();
    await page.keyboard.press("Escape");
    await check();
    await page.getByRole("tab",{name:"データ"}).click();
    await routes.click();
    await check();
    await page.getByRole("button",{name:"Close",exact:true}).click();
    await page.getByRole("button",{name:"ライブ交通"}).click();
    await check();
    if (width===640) {
      for (const w of [641,640]) {
        await toggle.focus();
        await page.setViewportSize({width:w,height});
        await expect(page.locator(".tilia-side-panel")).toHaveAttribute("data-tilia-panel-layout",w===640?"bottom":"side");
        await check();
        await expect(toggle).toBeFocused();
      }
    }
    // A vanished visit falls back to the path, and a vanished path to the saved scroll.
    const fallback = await frame.evaluate(async box=>{
      const {applyPosition,readPosition} = await import("/plugins/x-live-transit/panel-position.js");
      const section = box.parentElement;
      const position = readPosition(section);
      const heading = box.querySelector(".is-expanded");
      box.scrollTop = 0;
      applyPosition(section,{...position,path:"removed"});
      const pixels = box.scrollTop;
      applyPosition(section,{...position,visit:"removed"});
      const first = box.querySelector("ol li").getBoundingClientRect();
      return {pixels,saved:position.scroll,visible:first.top >= heading.getBoundingClientRect().bottom-1 &&
        first.bottom <= box.getBoundingClientRect().bottom};
    });
    expect(fallback.pixels).toBe(fallback.saved);
    expect(fallback.visible).toBe(true);
  });
}

test("a focused visit below variable-height candidates survives three layout round trips", async ({page})=>{
  await page.setViewportSize({width:640,height:720});
  const tables = readingTables();
  tables.trips = tables.trips.replace("北方面（都庁経由）","新宿駅西口・都議会議事堂経由東京駅丸の内北口行き");
  const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
  await setup(page);
  await add(page);
  const routes = page.getByRole("tab",{name:"路線"});
  await routes.click();
  await page.locator(".transit-find").click();
  await page.getByRole("searchbox").fill("中央");
  await page.locator('.transit-picker-result[title$="· Y"]').click();
  await page.getByText("ここからの経路").click();
  await page.locator(".transit-route-focus").filter({hasText:"循環01"}).click();
  await page.locator(".is-focused .transit-compare-stops").click();
  const frame = page.locator(".transit-comparison");
  const row = frame.locator("li[data-stop-index]").nth(14);
  const button = row.locator("button").first();
  const settle = () => frame.evaluate(async box=>{
    await Promise.allSettled(box.getAnimations({subtree:true}).map(a=>a.finished));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const offset = () => row.evaluate(el=>el.getBoundingClientRect().top -
    el.closest("ul").querySelector(".is-expanded").getBoundingClientRect().bottom);
  await settle();
  await button.press("Enter");
  await row.evaluate(el=>el.scrollIntoView({block:"start"}));
  await frame.evaluate((box,dy)=>box.scrollTop+=dy,await offset());
  await settle();
  const start = await offset();
  expect(Math.abs(start)).toBeLessThan(1);
  await expect(button).toBeFocused();
  const resize = async width => {
    await page.setViewportSize({width,height:720});
    await expect(page.locator(".tilia-side-panel")).toHaveAttribute("data-tilia-panel-layout",width===640?"bottom":"side");
    await settle();
  };
  for (const width of [641,640,641,640,641,640]) {
    await resize(width);
    expect(Math.abs(await offset()-start)).toBeLessThan(1);
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-pressed","true");
  }
  await page.keyboard.press("Tab");
  await expect(row.locator(".transit-stop-search")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button).toBeFocused();

  const find = page.locator(".transit-find");
  await find.click();
  await page.keyboard.press("Escape");
  await expect(find).toBeFocused();
  await resize(641);
  await expect(find).toBeFocused();
  // A focused row that fits in the side panel can straddle the bottom strip.
  await button.focus();
  await frame.evaluate((box,dy)=>box.scrollTop+=dy-34,await offset());
  await settle();
  const original = await offset();
  for (let i=0;i<2;i++) {
    await resize(640);
    await expect(button).toBeFocused();
    const rect = await button.boundingBox();
    expect(rect.y+rect.height).toBeLessThanOrEqual((await page.locator(".transit-live-row").boundingBox()).y+1);
    await resize(641);
    await expect(button).toBeFocused();
    expect(Math.abs(await offset()-original)).toBeLessThan(1);
  }
  const strip = page.locator(".transit-live-indicator");
  await strip.focus();
  await resize(640);
  await expect(strip).toBeFocused();
  await strip.press("Enter");
  await expect(page.getByRole("dialog",{name:"配信状況"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(strip).toBeFocused();
  await resize(641);
  const zoom = page.locator(".leaflet-control-zoom-in");
  await zoom.focus();
  await resize(640);
  await expect(zoom).toBeFocused();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await expect(page.getByRole("button",{name:"ライブ交通"})).toBeFocused();
});

test("live strip reports partial failure, per-feed clocks and recovery without displacing focus",async ({page})=>{
  await page.clock.install();
  const t = Math.floor(Date.now()/1000);
  const body = stamp => Buffer.from(snapshot([["one",35.685,139.75,{trip:"A",observed:stamp}]],stamp));
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:gtfs()}));
  await page.route("**/secondary.zip",r=>r.fulfill({body:gtfs(true)}));
  await page.route("**/realtime/ToeiBus",r=>r.fulfill({body:body(t+60)}));
  let polls = 0;
  await page.route("**/secondary-live",r=>++polls===1?r.fulfill({status:503}):r.fulfill({body:body(t+119)}));
  await setup(page,true,true);
  await add(page,"都営バス");
  await add(page,"試験バス");
  await page.getByRole("tab",{name:"路線"}).click();
  await toolsMenu(page);
  await page.getByText(/このエリアに追加できる路線データ/).click();
  await page.getByLabel("試験バス",{exact:true}).check();
  await page.getByLabel("このエリアの路線・停留所を表示").check();
  await page.getByLabel("ライブ車両",{exact:true}).check();
  const indicator = page.locator(".transit-live-indicator");
  await expect(indicator).toContainText("一部失敗");
  await expect(indicator).toContainText("1/1台");
  await indicator.click();
  const details = page.locator(".transit-feed-details");
  await expect(details).toContainText("試験バス · 取得失敗");
  await expect(details).toContainText("都営バス · 受信中");
  const close = details.getByRole("button");
  await close.focus();
  await page.clock.fastForward(121000);
  await expect(details).toContainText("試験バス · 受信中");
  await expect(details).toContainText("表示車両の最新測位");
  await expect(close).toBeFocused();
  await close.press("Enter");
  await expect(indicator).toBeFocused();
  await expect(indicator).toContainText("2/2台");
});

async function fitSample(page) {
  const tables = {
    routes:"route_id,route_short_name\nR,短01\nQ,長02\nN,欠03\nP,点04",
    trips:"route_id,trip_id,trip_headsign,shape_id\nR,A,東,S\nQ,B,南,\nN,C,不明,\nP,D,単一,",
    stops:"stop_id,stop_name,stop_lat,stop_lon\nX,中央,35.68,139.76\nY,東,35.69,139.78\nZ,南,35.28,139.49\nU,不明,,",
    stop_times:"trip_id,stop_id,stop_sequence\nA,X,1\nA,Y,2\nB,X,1\nB,Z,2\nC,U,1\nD,Y,1",
    shapes:"shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,35.68,139.76,1\nS,35.72,139.73,2",
  };
  const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
  await page.emulateMedia({reducedMotion:"reduce"});
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  return page.getByRole("button",{name:"経路全体を表示"});
}

test("explicit Fit uses current paths, shape and stop extrema after narrowing, return and remount",async ({page})=>{
  await page.setViewportSize({width:1280,height:800});
  const fit = await fitSample(page);
  await page.locator(".transit-find").click();
  await page.getByRole("searchbox").fill("中央");
  await page.locator('.transit-picker-result[title$="· X"]').click();
  await page.getByText("ここからの経路").click();
  const view = () => page.evaluate(()=>[window.testApp.map.getZoom(),window.testApp.map.getCenter()]);
  const check = async (multiple) => {
    await fit.click();
    const margins = await page.evaluate(() => {
      const panel = document.querySelector(".tilia-side-panel").getBoundingClientRect();
      const w = innerWidth>640 ? panel.left : innerWidth;
      const h = innerWidth>640 ? innerHeight : panel.top;
      return [[35.68,139.76],[35.69,139.78],[35.72,139.73],[35.28,139.49]].map(point=>{
        const {x,y} = window.testApp.map.latLngToContainerPoint(point);
        return Math.min(x,y,w-x,h-y);
      });
    });
    expect(Math.min(...margins.slice(0,3))).toBeGreaterThanOrEqual(31);
    if (multiple) {
      expect(margins[3]).toBeGreaterThanOrEqual(31);
      await expect(page.locator(".transit-fit-note")).toContainText("停留所の位置");
    } else expect(margins[3]).toBeLessThan(0);
  };
  await check(true);
  await page.evaluate(()=>{ window.testApp.map.setView([35.68,139.76],17,{animate:false}); });
  const manual = await view();
  await page.locator(".transit-route-focus").filter({hasText:"短01"}).click();
  await page.getByRole("button",{name:/短01.*この経路だけ/}).click();
  expect(await view()).toEqual(manual);
  await check(false);
  const single = await view();
  await page.locator(".transit-back").click();
  expect(await view()).toEqual(single);
  await expect(page.locator(".transit-route-focus")).toHaveCount(2);
  await check(true);
  for (const width of [390,640,641,320]) {
    await page.setViewportSize({width,height:width===320?568:800});
    await expect(page.locator(".tilia-side-panel")).toHaveAttribute("data-tilia-panel-layout",width<=640?"bottom":"side");
    await expect(fit).toBeFocused();
    await check(true);
  }
});

test("Fit disables unavailable geometry and centers a single stop without overzoom",async ({page})=>{
  const fit = await fitSample(page);
  await toolsMenu(page);
  const select = page.locator(".transit-route-select").first();
  await select.selectOption("欠03");
  await expect(fit).toBeDisabled();
  await expect(page.locator(".transit-fit-note")).toContainText("位置情報がありません");
  await toolsMenu(page);
  await select.selectOption("点04");
  await fit.press("Enter");
  const [dx,dy,z] = await page.evaluate(()=>{
    const map = window.testApp.map;
    const {x,y} = map.latLngToContainerPoint([35.69,139.78]);
    return [x-document.querySelector(".tilia-side-panel").getBoundingClientRect().left/2,y-innerHeight/2,map.getZoom()];
  });
  expect(Math.max(Math.abs(dx),Math.abs(dy))).toBeLessThan(2);
  expect(z).toBeLessThanOrEqual(18);
});

function terminalTables() {
  const tables = readingTables();
  tables.routes += "north,系統X\nsouth,系統X\n";
  tables.trips += "north,E,中央\nsouth,F,中央\n";
  tables.stops += "A,駅前,35.65,139.76,\nN,北,35.85,139.75,\nS,南,35.45,139.76,\n";
  tables.stop_times += "E,A,1,0\nE,N,2,1\nE,X,3,0\nF,A,1,0\nF,S,2,0\nF,X,3,0\n";
  return tables;
}

async function openStop(page,tables,name,id) {
  const zip = zipSync(Object.fromEntries(Object.entries(tables).map(([k,v])=>[k+".txt",strToU8(v)])));
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({body:Buffer.from(zip)}));
  await page.emulateMedia({reducedMotion:"reduce"});
  await setup(page);
  await add(page);
  await page.getByRole("tab",{name:"路線"}).click();
  await page.locator(".transit-find").click();
  await page.getByRole("searchbox").fill(name);
  await page.locator('.transit-picker-result[title$="· '+id+'"]').click();
  await expect(page.locator(".transit-path-modes")).toHaveCount(0);
  await page.getByText("ここからの経路").click();
}

test("terminal branches share the visible sign, keep their via after narrowing and fit only the active side",async ({page})=>{
  await page.setViewportSize({width:1280,height:800});
  await openStop(page,terminalTables(),"中央","X");
  const mode = page.getByRole("group",{name:"バス停と経路の関係"});
  const end = mode.getByRole("button",{name:"終点"});
  const start = mode.getByRole("button",{name:"出発"});
  const paths = page.locator(".transit-route-focus");
  const view = () => page.evaluate(()=>[window.testApp.map.getZoom(),window.testApp.map.getCenter()]);
  const fit = async (north,south) => {
    await page.locator(".transit-fit").click();
    const visible = await page.evaluate(()=>{
      const panel = document.querySelector(".tilia-side-panel").getBoundingClientRect();
      return [[35.68,139.76],[35.85,139.75],[35.45,139.76]].map(point=>{
        const {x,y} = window.testApp.map.latLngToContainerPoint(point);
        return Math.min(x,y,(innerWidth>640?panel.left:innerWidth)-x,(innerWidth>640?innerHeight:panel.top)-y)>=31;
      });
    });
    expect(visible).toEqual([true,north,south]);
  };
  await expect(paths).toHaveCount(2);
  await fit(false,false);
  const before = await view();
  await end.press("Enter");
  await expect(end).toBeFocused();
  await expect(end).toHaveAttribute("aria-pressed","true");
  expect(await view()).toEqual(before);
  await expect(paths).toHaveCount(3);
  await expect(paths.filter({hasText:"系統X"})).toHaveText([/駅前 発.*経由 北/,/駅前 発.*経由 南/]);
  await expect(page.locator(".transit-terminals")).not.toContainText(/次は|乗車|降車|north|south/);
  await end.press("Space");
  await expect(page.locator(".transit-back")).toHaveAccessibleName("出発に戻る");
  await fit(true,true);
  const all = await view();
  await paths.filter({hasText:"循環01"}).click();
  await page.locator(".is-focused .transit-compare-stops").click();
  // Inspect the common starting stop on the map while a different path is open.
  const station = await page.evaluate(()=>window.testApp.map.latLngToContainerPoint([35.65,139.76]));
  await page.mouse.click(station.x,station.y);
  const through = page.getByRole("combobox",{name:"この地点を通る比較中の経路"});
  await expect(through.locator("option")).toHaveText([/比較中/,/駅前 発.*経由 北/,/駅前 発.*経由 南/]);
  await through.selectOption({index:1});
  const rows = page.locator(".transit-stop-rail li");
  await expect(rows).toHaveText([/1駅前/,/2北/,/3中央/]);
  await expect(rows.last().locator("button").first()).toHaveAccessibleDescription(/3番目.*終点/);
  await expect(page.locator(".transit-ordinal-active")).toHaveText("3");
  await expect(page.locator(".transit-board-label,.transit-board-point")).toHaveCount(0);
  const plate = await page.locator(".transit-place .transit-plate").first().textContent();
  await expect(page.locator(".transit-location-active .transit-plate")).toHaveText(plate);
  await page.getByRole("button",{name:/経由 北.*この経路だけ/}).click();
  await expect(page.locator(".transit-single-heading")).toContainText("経由 北");
  expect(await view()).toEqual(all);
  await fit(true,false);
  await start.click();
  await expect(paths).toHaveCount(2);
  const back = page.locator(".transit-back");
  await expect(back).toHaveAccessibleName("終点に戻る");
  await back.click();
  await expect(end).toBeFocused();
  await expect(page.locator(".transit-single-heading")).toContainText("経由 北");
  await expect(back).toHaveAccessibleName("比較に戻る");
  const solo = await view();
  await back.click();
  expect(await view()).toEqual(solo);
  await expect(paths).toHaveCount(3);
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator(".tilia-side-panel")).toHaveAttribute("data-tilia-panel-layout","bottom");
  await fit(true,true);
  await back.click();
  await expect(start).toBeFocused();
  await fit(false,false);
});

test("empty sides link only to real alternatives and a sole terminal can expand without narrowing",async ({page})=>{
  await page.setViewportSize({width:320,height:568});
  const tables = terminalTables();
  tables.stops += "T,終着,35.62,139.73,\n";
  tables.stop_times += "B,T,4,0\n";
  await openStop(page,tables,"終着","T");
  const empty = page.locator(".transit-empty-paths");
  const fit = page.locator(".transit-fit");
  const back = page.locator(".transit-back");
  await expect(empty).toContainText("ここから乗れる経路はありません");
  await expect(fit).toBeDisabled();
  await empty.getByRole("button",{name:"ここが終点の経路"}).click();
  await expect(page.locator(".transit-route-focus")).toHaveAttribute("aria-pressed","false");
  await expect(page.getByRole("button",{name:/この経路だけ/})).toHaveCount(0);
  await fit.click();
  await expect(page.locator(".transit-fit-note")).toContainText("停留所の位置");
  await page.locator(".transit-compare-stops").click();
  await expect(page.locator(".transit-ordinal-active")).toHaveText("3");
  await page.locator(".transit-compare-stops").press("Enter");
  await expect(page.locator(".transit-stop-rail")).toHaveCount(0);
  await back.click();
  await expect(empty).toBeVisible();
  for (const [name,id,available] of [["駅前","A",true],["北","N",false]]) {
    await page.locator(".transit-find").click();
    await page.getByRole("searchbox").fill(name);
    await page.locator('.transit-picker-result[title$="· '+id+'"]').click();
    await page.locator(".transit-restart").click();
    await page.getByRole("button",{name:"終点",exact:true}).click();
    await expect(empty).toContainText("ここが終点の経路はありません");
    await expect(fit).toBeDisabled();
    await expect(empty.getByRole("button")).toHaveCount(available?1:0);
    if (available) await empty.getByRole("button").click();
    else await page.getByRole("button",{name:"出発",exact:true}).click();
    await expect(page.locator(".transit-route-focus")).toHaveCount(available?2:0);
  }
});

test("terminal loop separates visits from boarding and preserves reading across roles, history and panel replacements",async ({page})=>{
  await page.setViewportSize({width:640,height:720});
  await openStop(page,terminalTables(),"中央","X");
  const end = page.getByRole("button",{name:"終点",exact:true});
  const back = page.locator(".transit-back");
  const path = page.locator(".transit-route-focus").filter({hasText:"循環01"});
  const visits = page.getByRole("combobox",{name:"訪問を選択"});
  await path.click();
  await page.locator(".is-focused .transit-compare-stops").click();
  await expect(visits).toHaveValue("0");
  await expect(page.locator(".transit-board-point")).toHaveCount(1);
  await end.click();
  await path.click();
  await expect(page.locator(".transit-stop-rail")).toHaveCount(0);
  const terminalToggle = page.locator(".is-focused .transit-compare-stops");
  const toggleTop = () => terminalToggle.evaluate(el => el.getBoundingClientRect().top);
  const closedTop = await toggleTop();
  for (const expanded of [true,false,true]) {
    await terminalToggle.click();
    await expect(terminalToggle).toHaveAttribute("aria-expanded",String(expanded));
    expect(Math.abs(await toggleTop()-closedTop)).toBeLessThan(1);
  }
  await expect(page.locator(".transit-board-label,.transit-board-point")).toHaveCount(0);
  await expect(visits).toHaveValue("27");
  await visits.focus();
  for (const index of ["0","27","0"]) {
    await visits.selectOption(index);
    await expect(visits).toBeFocused();
    await expect(page.locator(".transit-ordinal-active")).toHaveText(String(Number(index)+1));
    await expect(page.locator("ol [aria-pressed=true]")).toBeInViewport({ratio:.99});
  }
  // Find from the very same stop creates a fresh departure, not a side switch.
  await page.locator("ol .transit-stop-search").first().press("Enter");
  await expect(path).toHaveAttribute("aria-pressed","false");
  await back.click();
  await expect(visits).toHaveValue("0");
  const row = page.locator("ol li").nth(14);
  const button = row.locator("button").first();
  const offset = () => row.evaluate(el=>el.getBoundingClientRect().top -
    el.closest("ul").querySelector(".is-expanded").getBoundingClientRect().bottom);
  await button.press("Enter");
  // Align once with the sticky edge. Let the browser deliver the scroll event
  // before resizing, so no intermediate scrollIntoView position is captured.
  await row.evaluate(async el=>{
    const box = el.closest("ul");
    box.scrollTop += el.getBoundingClientRect().top - box.querySelector(".is-expanded").getBoundingClientRect().bottom;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  await expect(button).toBeFocused();
  await expect(button).toBeInViewport({ratio:.99});
  const anchor = await offset();
  expect(Math.abs(anchor)).toBeLessThan(1);
  const check = async () => {
    await expect(end).toHaveAttribute("aria-pressed","true");
    await expect(button).toHaveAttribute("aria-pressed","true");
    await expect.poll(async()=>Math.abs(await offset()-anchor)).toBeLessThan(1);
  };
  for (const width of [641,640,641,640,641,640]) {
    await page.setViewportSize({width,height:720});
    await expect(page.locator(".tilia-side-panel")).toHaveAttribute("data-tilia-panel-layout",width===640?"bottom":"side");
    await expect(button).toBeFocused();
    await check();
  }
  await page.keyboard.press("Tab");
  await expect(row.locator(".transit-stop-search")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button).toBeFocused();
  await page.locator(".transit-find").click();
  await page.keyboard.press("Escape");
  await toolsMenu(page);
  await page.keyboard.press("Escape");
  await page.getByRole("tab",{name:"データ"}).click();
  await page.getByRole("tab",{name:"路線"}).click();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await page.getByRole("button",{name:"ライブ交通"}).click();
  await check();
  await page.getByRole("button",{name:/循環01.*この経路だけ/}).press("Enter");
  await check();
  await row.locator(".transit-stop-search").press("Enter");
  await expect(page.locator(".transit-search-title")).toContainText("途中12");
  await back.click();
  await check();
  await expect(row.locator(".transit-stop-search")).toBeFocused();
  await back.click();
  await check();
  await page.mouse.click(60,55);
  await expect(end).toHaveCount(0);
  await back.click();
  await check();
  await back.click();
  await expect(visits).toHaveValue("0");
  await expect(page.locator(".transit-board-label")).toHaveCount(1);
});

test("live filtering and poll recovery leave the terminal comparison, map and keyboard intact",async ({page})=>{
  await page.clock.install();
  let poll = 0;
  await page.route("**/realtime/ToeiBus",async r=>{
    poll++;
    if (poll===3) return r.fulfill({status:503});
    const stamp = await page.evaluate(()=>Math.floor(Date.now()/1000));
    return r.fulfill({body:Buffer.from(snapshot(poll===2?[]:[
      ["loop",35.681,139.761,{trip:"A",sequence:20,status:2,stop:"W",observed:stamp}],
      ["branch",35.682,139.762,{trip:"E",route:"north",observed:stamp}],
    ],stamp))});
  });
  await openStop(page,terminalTables(),"中央","X");
  const live = page.getByLabel("ライブ車両",{exact:true});
  const status = page.locator(".transit-live-status");
  const vehicles = page.locator(".live-transit-vehicle");
  await toolsMenu(page);
  await page.getByLabel("このエリアの路線・停留所を表示").check();
  await page.keyboard.press("Escape");
  await live.check();
  await page.getByRole("button",{name:"終点",exact:true}).click();
  await expect(status).toHaveText("注目待ち");
  expect(poll).toBe(0);
  const paths = page.locator(".transit-route-focus");
  await paths.filter({hasText:"循環01"}).click();
  await page.locator(".is-focused .transit-compare-stops").click();
  await expect(vehicles).toHaveAttribute("title",/車両 loop/);
  await page.evaluate(()=>{ window.testApp.map.setView([35.681,139.761],16,{animate:false}); });
  await vehicles.click();
  await expect(page.locator(".transit-vehicle-info")).toContainText("次の停留所：東");
  await page.locator(".leaflet-popup-close-button").click();
  const button = page.locator("ol li").nth(14).locator("button").first();
  await button.press("Enter");
  const measure = ()=>button.evaluate(b=>[b.closest("ul").scrollTop,b.title,window.testApp.map.getZoom(),window.testApp.map.getCenter()]);
  const before = await measure();
  for (const [ms,message] of [[61000,"車両なし"],[61000,"取得失敗 再試行"],[121000,"受信中"]]) {
    await page.clock.fastForward(ms);
    await expect(status).toHaveText(message);
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-pressed","true");
    expect(await measure()).toEqual(before);
  }
  await page.getByLabel("選択経路のみ").uncheck();
  await expect(vehicles).toHaveCount(2);
  await page.getByLabel("選択経路のみ").check();
  await paths.filter({hasText:"経由 北"}).click();
  await expect(vehicles).toHaveAttribute("title",/車両 branch/);
  await expect(paths).toHaveCount(3);
  await page.locator(".transit-back").click();
  await expect(status).toHaveText("注目待ち");
  await expect(vehicles).toHaveCount(0);
  await live.uncheck();
});

test("terminal Fit reports partial and absent geometry and a successful data replacement retires both sides",async ({page})=>{
  const tables = {
    routes:"route_id,route_short_name\nR,有01\nQ,無02",
    trips:"route_id,trip_id,trip_headsign\nR,A,終着\nQ,B,終着",
    stops:"stop_id,stop_name,stop_lat,stop_lon\nX,西口,35.68,139.76\nU,終着,,\nV,東口,,",
    stop_times:"trip_id,stop_id,stop_sequence\nA,X,1\nA,U,2\nB,V,1\nB,U,2",
  };
  await openStop(page,tables,"終着","U");
  await page.getByRole("button",{name:"終点",exact:true}).click();
  const fit = page.locator(".transit-fit");
  const note = page.locator(".transit-fit-note");
  await fit.click();
  await expect(note).toContainText("位置を取得できる経路のみ表示");
  await page.getByRole("button",{name:/無02.*この経路だけ/}).click();
  await expect(fit).toBeDisabled();
  await expect(note).toContainText("表示できる経路の位置情報がありません");
  const data = page.getByRole("tab",{name:"データ"});
  const routes = page.getByRole("tab",{name:"路線"});
  await page.route("**/ToeiBus-GTFS.zip",r=>r.fulfill({status:503}),{times:1});
  await data.click();
  await page.getByRole("checkbox",{name:/都営バス/}).check();
  const update = page.getByRole("button",{name:"選択したデータを更新"});
  await update.click();
  await expect(page.getByText(/読み込めませんでした/)).toBeVisible();
  await routes.click();
  await expect(page.locator(".transit-terminals .transit-single-heading")).toContainText("無02");
  await data.click();
  await update.click();
  await expect(page.getByText("路線データを更新しました。")).toBeVisible();
  await routes.click();
  await expect(page.getByText(/探索をリセット/)).toBeVisible();
  await expect(page.locator(".transit-path-modes,.transit-back,.transit-comparison")).toHaveCount(0);
});
