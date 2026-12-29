import { test, expect } from "@playwright/test";
import { snapshot } from "../helpers/live-transit.js";
import { setup, toolsMenu, add, gtfs } from "./live-transit-helpers.js";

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
