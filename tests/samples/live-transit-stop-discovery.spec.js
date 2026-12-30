import { test, expect } from "@playwright/test";
import { snapshot } from "../helpers/live-transit.js";
import { zipSync, strToU8 } from "../../plugins/x-live-transit/vendor/fflate/browser.js";
import { setup, toolsMenu, add, gtfs, loopTables } from "./live-transit-helpers.js";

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
