import { test, expect } from "@playwright/test";
import { snapshot } from "../helpers/live-transit.js";
import { zipSync, strToU8 } from "../../plugins/x-live-transit/vendor/fflate/browser.js";
import { setup, toolsMenu, add, comparisonZip } from "./live-transit-helpers.js";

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
      // Leaflet's simulateDblclick groups touch clicks within 200 ms, even on
      // different targets. These are independent selections, not a zoom gesture.
      const input = await page.evaluateHandle(() => {
        const map = window.testApp.map;
        const state = { moving:false, lastClick:-Infinity };
        map.on("movestart",()=>{state.moving=true;});
        map.on("moveend",()=>{state.moving=false;});
        document.addEventListener("click",()=>{state.lastClick=performance.now();},true);
        return state;
      });
      const ready = () => page.waitForFunction(({state,touch}) =>
        !state.moving && (!touch || performance.now()-state.lastClick > 200), {state:input,touch});
      const hit = async (x,y) => {
        await ready();
        if (touch) await page.touchscreen.tap(x,y);
        else await page.mouse.click(x,y);
      };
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
      // comparisonZip stops Z and W. Highlighting a point can reorder the SVG.
      const kachidoki = [35.685,139.77], harumi = [35.67,139.78];
      const selectStop = async (point,dy=0) => {
        await ready();
        const {x,y} = await white.evaluateAll((els,point) => {
          const map = window.testApp.map;
          const p = map.latLngToContainerPoint(point);
          const bounds = map.getContainer().getBoundingClientRect();
          // Projected coordinates can be fractional while SVG centers are rounded.
          const x = bounds.left+p.x, y = bounds.top+p.y;
          const matches = els.map(el=>el.getBoundingClientRect()).filter(r=>
            r.left<=x && x<=r.right && r.top<=y && y<=r.bottom);
          if (matches.length!==1) throw new Error("Expected one white stop at "+point);
          const r = matches[0];
          return {x:r.x+r.width/2,y:r.y+r.height/2};
        },point);
        if (touch) await page.touchscreen.tap(x,y+dy);
        else await page.mouse.click(x,y);
      };
      for (const [point,name,dy] of [[kachidoki,"勝どき",0],[harumi,"晴海",touch ? 12 : 0]]) {
        await selectStop(point,dy);
        await expect(check).toContainText(name);
        await expect(rows).toHaveCount(2);
        await expect(active).toHaveAttribute("aria-pressed","true");
      }
      await selectStop(kachidoki);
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
      const manual = await page.evaluate(() => [window.testApp.map.getZoom(),window.testApp.map.getCenter()]);
      // Use a distinct blank point to avoid a native double tap at the same pixel.
      await hit(155,55);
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
