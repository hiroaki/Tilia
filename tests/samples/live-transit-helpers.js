import { expect } from "@playwright/test";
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

function loopTables() {
  return {
    routes:"route_id,route_short_name\nR,循環01\nO,反対02\nF,遠方03\nN,降車04\n",
    trips:"route_id,trip_id,trip_headsign\nR,A,循環\nO,B,北方面（都庁経由）\nF,C,遠方\nN,D,枝線\n",
    stops:"stop_id,stop_name,stop_lat,stop_lon,parent_station\nX,中央,35.6800,139.7600,P\nY,中央,35.6802,139.7600,P\nZ,中央,35.7100,139.7600,\nW,東,35.685,139.765,\n",
    stop_times:"trip_id,stop_id,stop_sequence,pickup_type\nA,X,10,0\nA,W,20,0\nA,X,30,0\nB,Y,1,0\nB,W,2,0\nC,Z,1,0\nD,X,1,1\nD,W,2,0\n",
  };
}

function comparisonZip() {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries({
    routes:"route_id,route_short_name\nR,東16\nQ,門33",
    trips:"route_id,trip_id,trip_headsign,shape_id\nR,A,東,S\nQ,B,南,S",
    stops:"stop_id,stop_name,stop_lat,stop_lon\nX,月島,35.68,139.76\nY,東京,35.69,139.78\nZ,勝どき,35.685,139.77\nW,晴海,35.67,139.78",
    stop_times:"trip_id,stop_id,stop_sequence\nA,X,10\nA,Y,20\nB,X,1\nB,Z,2\nB,W,3",
    shapes:"shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,35.68,139.76,1\nS,35.69,139.78,2",
  }).map(([key,value]) => [key+".txt",strToU8(value)]))));
}

function readingTables() {
  const tables = loopTables();
  tables.stops += Array.from({length:25},(_,i)=>`S${i},途中${i},35.7${i},139.79,\n`).join("");
  tables.stop_times = tables.stop_times.replace("A,X,30,0","A,X,100,0") +
    Array.from({length:25},(_,i)=>`A,S${i},${30+i},0\n`).join("");
  return tables;
}

export { location, setup, toolsMenu, add, gtfs, loopTables, comparisonZip, readingTables };
