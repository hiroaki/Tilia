# Live Transit

[日本語](README.md)

`x-live-transit` is a Tilia plugin for exploring bus routes and stops on a map. Discover where you can travel from a nearby stop, or compare the destinations and stop sequences of different paths on the same route. Overlay vehicle locations where a live vehicle-position feed is available.

This is not a journey planner: it does not search for a trip between two locations or provide transfer directions.

## Try the Toei Bus sample

Open the [Toei Bus sample](../../samples/live-transit/index.html). The supplied sample uses a Japanese interface; English labels are followed here by the corresponding Japanese labels.

1. Open 🚍 **Live transit** (ライブ交通) from the toolbar.
2. On first use, open **Data** (データ), choose 都営バス under **Dataset to add** (追加する路線データ), and press **Add route data** (路線データを追加).
3. When the download finishes, return to **Routes** (路線) and turn on **Show routes and stops in this area** (このエリアの路線・停留所を表示).
4. Select a route line on the map and compare destinations. Use **Show stops** (停留所を見る) at the right end of a path row to see its stops in order.

For the English UI in your own application, set the `language` option as described below.

## Explore routes and stops

### Choose where to start

You can start on the map, from a stop search, or from a route list.

- **On the map:** turn on **Show routes and stops in this area**. Zoom in to see stops. Click a route line or stop. Selecting a line lets you compare paths running through or near it; choose from **Options here** when stops overlap.
- **By stop name:** choose **Search stops** or the search button, enter a name, and select a result to locate it on the map.
- **By route:** open **Browse routes**, choose a route, and select **Destination / path**.

For a stop selected on the map or by search, use **Paths from here** to explore routes associated with that stop or nearby boarding points.

Open **Explore and display** to change the area overlay or browse routes while exploring. If you have added multiple datasets, you can also change **Main route data** there.

### Departure and terminating paths

Starting from a stop includes the selected location and nearby boarding points. Stops with the same name may have separate boarding locations for different directions, such as on opposite sides of a road.

- **From** finds paths you can board at the stop. Check the destination and next stop for direction, and look for **Board** in the stop list and the corresponding sign on the map.
- **To** finds paths for which this location is the final stop. Compare their starting points and intermediate stops. Paths that merely pass through are excluded. This does not determine whether you can alight at the terminal.

Rectangular labels identify routes, signs with posts identify locations such as boarding points, and numbered circles show stop order. Temporary location labels such as Point A distinguish locations without a boarding-platform code during the current exploration.

For a circular path or another path visiting a stop more than once, **Choose visit** selects the visit to inspect. Changing the inspected visit does not change the boarding location.

### Compare paths and inspect stops

- **Compare:** selecting a path row brings its geometry to the front, making it the focused path. Open its stop list with **Show stops** at the right of the row. Select another row to move the focus.
- **Locate:** select a stop name in the list or a stop on the map without losing the comparison. The target button centers a stop without changing zoom.
- **Fit:** **Show all paths** fits the current comparison. To fit only the focused path, first use **Keep only this path**. **Back to comparison** restores the alternatives.
- **Explore another stop:** use **Find** alongside a stop in the list to search departures from that location. From a stop being inspected, use **Paths from here** or **Search again**. **Back** returns to the previous exploration.

Closing the panel does not end exploration. If you click the map background to clear the selection, use **Back** immediately afterward to restore it.

## Display live vehicles

Turn on **Live** at the bottom of the **Routes** tab. Updates and display continue while the panel is closed. Turn **Live** off to stop them.

- **Focused path:** with the default **Focused only** setting, vehicles matched to the focused path are shown. If the status says **Pick a path**, select a path row.
- **Nearby vehicles:** enable **Show routes and stops in this area** and turn off **Focused only**.

Counts show displayed vehicles / received vehicles. For example, 3/156 means three of 156 received vehicles are shown. Click the status to open **Live feed status** and see feed times, last reception, and position delays by source. If no vehicles are displayed, it does not necessarily mean that service has been suspended.

### Read vehicle popups

Select a vehicle to see its destination and, when available, the stop it is approaching or stopped at. **Show this path**, if present, opens the path of that trip. If the marker overlaps a stop, the dot at the end of the thin solid line marks the reported position. A dashed line points toward the next stop.

**Last measured** and **Current time (JST)** use Japan Standard Time. **The elapsed time shown with a plus sign is the time since the position was measured**, not an arrival estimate or schedule delay.

A clock icon appears on the vehicle marker when the measurement or feed is at least 90 seconds old. If there is no position timestamp, the position is stale, or the feed is unavailable, the approaching stop cannot be confirmed. Historical feed information describes a previous observation. **Retrying** means the plugin is waiting to fetch again, and **Stopped** means automatic retries have stopped.

## Manage data and understand its limitations

GTFS (General Transit Feed Specification) is a common format for route, stop, and timetable information, with GTFS Realtime for live updates.

- **Static GTFS** supplies routes, stops, and stop sequences for exploration.
- **GTFS Realtime (GTFS-RT)** supplies operational updates such as vehicle positions. The plugin periodically requests vehicle positions from sources marked **Live available**; **Static only** sources provide path and stop exploration without live vehicles.

**Data** lists the feeds configured by the host site. Adding a dataset downloads a static GTFS ZIP and stores the processed data in the browser's IndexedDB. If storage succeeds, the data can be reused when opening the same site in the same browser.

Select downloaded datasets using their checkboxes. Use **Update** to refresh them or **Remove** when you no longer need them. Failed updates retain the previous data. When the exploration dataset changes because of addition, update, removal, or a main-dataset switch, the candidates and exploration history reset.

Open **Source and license** to check sources and use conditions. Attribution for displayed data also appears on the map.

The plugin does not check whether static paths are operating on the current day or predict arrivals from timetables. Live vehicle positions can be delayed or missing. **Check actual service and arrival information with the transit operator.**

## Embed in Tilia

Following the [sample HTML](../../samples/live-transit/index.html), include the Leaflet CSS and import map, and give the map element (`#map`) a size. Enable the plugin through `createDefaultTiliaApp` using the example below. Tilia automatically installs the required `tilia-panel` and `tilia-toolbar` plugins. GPX plugins are not required.

```js
import { createDefaultTiliaApp } from "../../src/index.js";

const app = createDefaultTiliaApp("map", {
  baseMapOptions: { center: [35.683, 139.766], zoom: 12 },
  plugins: [["x-live-transit", {
    feeds: [{
      label: "都営バス",
      staticUrl: "https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip",
      url: "https://api-public.odpt.org/api/v4/gtfs/realtime/ToeiBus",
      source: {
        label: "公共交通オープンデータセンター（東京都交通局）",
        href: "https://ckan.odpt.org/dataset/b_bus_gtfs_jp-toei",
        liveHref: "https://ckan.odpt.org/dataset/b_bus_gtfs_rt-toei",
        license: "CC BY 4.0",
        licenseHref: "https://creativecommons.org/licenses/by/4.0/",
        credit: "東京都交通局・公共交通オープンデータ協議会（CC BY 4.0、加工して表示）",
      },
    }],
    intervalMs: 60000,
    language: "en",
  }]],
});
await app.ready;
```

The example retains the source labels and attribution from the supplied dataset.

| Option | Meaning |
| --- | --- |
| `feeds` | Array of sources available in Data. Each requires a display `label` and the static GTFS ZIP `staticUrl`. Duplicate static URLs are not allowed. |
| `feeds[].url` | Optional; URL of the matching vehicle-position feed, using a GTFS-RT 2.0 `FULL_DATASET` feed with feed timestamps. |
| `feeds[].source` | Source `label`, attribution links `href` and `liveHref` for static and live data, and `credit`. Set `license` for the license name in the credit and `licenseHref` for its link. |
| `intervalMs` | Delay from the completion of one live request to the next; default 30,000 ms, minimum 1,000 ms. Override per feed with `feeds[].intervalMs`. |
| `language` | Defaults to the HTML `lang` attribute. `ja`, `ja-JP`, etc. select Japanese; other values select English. |

For static-only data, omit `url`, `source.liveHref`, and `intervalMs`. The ZIP limit is 20 MB and the loaded tables may total at most 110 MB after extraction.

Check source terms, attribution requirements, and polling restrictions. Use URLs accessible from the browser without sending credentials. Cross-origin feeds require the provider to allow access from the site (CORS).

The toolbar button is fixed at the top left, with rank 10 and normal priority. Its placement and order cannot be changed with the shared `position`, `priority`, `edgePolicy`, and `rank` options.
