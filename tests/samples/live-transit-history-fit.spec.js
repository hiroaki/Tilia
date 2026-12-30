import { test, expect } from "@playwright/test";
import { zipSync, strToU8 } from "../../plugins/x-live-transit/vendor/fflate/browser.js";
import { setup, toolsMenu, add, loopTables, readingTables } from "./live-transit-helpers.js";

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
    const snapshot = () => toggle.evaluate(el=>{
      const box = el.closest(".transit-comparison");
      const heading = el.closest(".transit-compare-row");
      const rect = box.getBoundingClientRect(), h = heading.getBoundingClientRect();
      return {toggleTop:el.getBoundingClientRect().top, heading:[h.top,h.bottom],
        position:getComputedStyle(heading).position, viewport:[rect.top,rect.bottom],
        scrollTop:box.scrollTop, maxScroll:box.scrollHeight-box.clientHeight};
    });
    const pinned = await snapshot();
    const readingScroll = await frame.evaluate(el=>el.scrollTop);
    await toggle.click();
    const closed = await snapshot();
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded","true");
    const reopened = await snapshot();
    const diagnostics = {pinned,closed,reopened,saved};
    expect(Math.abs(reopened.toggleTop-closed.toggleTop),JSON.stringify(diagnostics)).toBeLessThanOrEqual(1);
    if (Math.abs(closed.toggleTop-pinned.toggleTop)>1) {
      // Restoring the visit would pull the heading back to the sticky edge.
      const restored = await offset();
      expect(restored,JSON.stringify({...diagnostics,restored})).toBeGreaterThan(saved+1);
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
