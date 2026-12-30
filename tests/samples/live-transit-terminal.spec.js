import { test, expect } from "@playwright/test";
import { snapshot } from "../helpers/live-transit.js";
import { zipSync, strToU8 } from "../../plugins/x-live-transit/vendor/fflate/browser.js";
import { setup, toolsMenu, add, readingTables } from "./live-transit-helpers.js";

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
