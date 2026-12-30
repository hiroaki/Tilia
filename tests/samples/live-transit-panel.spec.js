import { test, expect } from "@playwright/test";
import { zipSync, strToU8 } from "../../plugins/x-live-transit/vendor/fflate/browser.js";
import { location, setup, add, comparisonZip } from "./live-transit-helpers.js";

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
