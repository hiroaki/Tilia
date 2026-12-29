import { test, expect } from "@playwright/test";
import { snapshot } from "../helpers/live-transit.js";
import { setup, toolsMenu, add, gtfs } from "./live-transit-helpers.js";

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
