[日本語](PLUGINS.ja.md)

# Tilia plugin guide

This guide helps you choose and combine plugins for your map application. Tilia ships with 21 built-in plugins and nine optional plugins under `plugins/` (including one deprecated plugin). All are opt-in. This guide covers setup and use of the built-in plugins and shared configuration; each optional plugin has its own README.

Start with the [GPX viewer](#gpx-viewer) or [photo viewer](#photos) configuration if you work with files. See the [catalog](#catalog) for all plugin IDs and dependencies, and the [optional plugins](#optional-plugins) list for links to their individual guides.

Built-in IDs and dependencies are defined in [the official catalog](../src/builtins.js); optional plugin definitions are in their own `plugins/<id>/loader.js`. The runtime installs required dependencies before their dependents; listing a plugin does not automatically install every plugin in its feature group.

## Choosing plugins

For each data format, choose the parts your application needs:

| Part | GPX | Photos | Purpose |
| --- | --- | --- | --- |
| Domain | `tilia-gpx-domain` | `tilia-photo-domain` | Owns data entries and exposes commands and queries |
| Renderer | `tilia-gpx-renderer` | `tilia-photo-renderer` | Displays entries on the map |
| Input | `tilia-gpx-input` | `tilia-jpeg-input` | Reads files and creates entries |
| UI contribution | `tilia-gpx-ui` | `tilia-photo-ui` | Adds format-specific layer rows and popup content, including Photo time in photo rows |

Input, renderer, and UI plugins require their respective domain, which installs automatically. A domain alone does not parse files or draw anything. Install `tilia-layers` for layer rows and `tilia-map-selection-presenter` for selection popups and highlights. These hosts do not install the format-specific contributions.

File picker, URL, query, and drop plugins are input transports. They dispatch to installed handlers rather than providing a GPX or JPEG parser themselves. Include the appropriate input plugin even when its domain and renderer are already installed.

## Installation and configuration

Import from `src/index.js`, following the dependency setup in the [README](../README.md#basic-usage). Examples below assume a sized `map` container and that setup. Adjust import paths for your page's location.

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-gpx-input", "tilia-gpx-renderer", "tilia-url-import"],
  pluginOptions: {
    "tilia-url-import": { timeoutMs: 15000, maxBytes: 10 * 1024 * 1024 },
  },
});
await app.ready;
```

No plugins are enabled when `plugins` is omitted. The catalog makes implementations available for lazy loading; it does not activate all of them. `plugins` also accepts `[idOrDefinition, options]` and `{ plugin: idOrDefinition, options }` entries. String entries use `pluginOptions[id]`; tuple and object entries use their own options instead, without merging `pluginOptions`.

For dynamic installation:

```js
await app.use("tilia-status", { position: "bottomleft" });
await app.unuse("tilia-status");
```

`app.use` returns an opaque `{id}` handle, not a plugin API. Inspect active plugins with `app.hasPlugin(id)` or `app.listPlugins()`. Remove dependents before their prerequisites; active dependents and provider leases can block removal. Uninstalling a renderer does not delete its domain's entries. Call `await app.destroy()` when disposing of the whole application.

## Catalog

“Requires” lists exact hard dependencies. An em dash means no hard plugin dependency, not that external libraries, input handlers, or UI contributions are unnecessary.

### Data and presentation

| ID | Requires | Behavior |
| --- | --- | --- |
| `tilia-gpx-domain` | — | GPX tracks, routes, and waypoints; commands, queries, and selection candidates |
| `tilia-gpx-renderer` | `tilia-gpx-domain` | Map rendering of tracks, routes, and waypoints, including [point symbols](#gpx-symbols) |
| `tilia-gpx-input` | `tilia-gpx-domain` | Parses GPX files, creates entries, and fits the map to imported bounds |
| `tilia-gpx-ui` | `tilia-gpx-domain` | GPX layer rows and popup content, including waypoint and route point symbols |
| `tilia-photo-domain` | — | Photo metadata, saved inferred locations, preview resources, and commands |
| `tilia-photo-renderer` | `tilia-photo-domain` | Markers at EXIF GPS coordinates or saved inferred locations |
| `tilia-jpeg-input` | `tilia-photo-domain` | JPEG file handler with lazy EXIF parsing through exifr |
| `tilia-photo-ui` | `tilia-photo-domain` | Photo layer rows with time interpretation controls, plus popup content |
| `tilia-map-selection-presenter` | — | Presents current semantic selection with popups and highlights |

### Viewer controls and input

| ID | Requires | Behavior |
| --- | --- | --- |
| `tilia-panel` | — | Side/bottom panel host for controls and tools |
| `tilia-toolbar` | — | Hosts contributed map buttons and controls |
| `tilia-status` | — | Independent status display with a dismiss button |
| `tilia-base-maps-control` | — | Selector for registered base-map definitions |
| `tilia-layers` | `tilia-panel`, `tilia-toolbar` | Entry visibility, removal, Delete all, and format-specific rows when contributed |
| `tilia-elevation` | `tilia-panel`, `tilia-toolbar`, `tilia-gpx-domain` | Interactive GPX track elevation chart |
| `tilia-file-import` | `tilia-toolbar` | Multi-file picker using installed handlers |
| `tilia-url-import` | `tilia-toolbar` | URL input control with timeout and size limits |
| `tilia-query-import` | — | Imports a URL from a page query parameter without a control |
| `tilia-initial-view` | — | Experimental initial view and one-shot geolocation from `tilia.c` |
| `tilia-settings` | `tilia-panel`, `tilia-toolbar` | Displays application settings available from installed domains |
| `tilia-dropzone` | — | File drop target across the map area |

<a id="optional-tools-and-base-maps"></a>

### Optional plugins

Plugins under `plugins/` use the `x-` prefix and can be enabled by ID. Select a plugin name below to open its installation, configuration, and usage guide.

| ID | Requires | Behavior |
| --- | --- | --- |
| [`x-gpx-editor`](../plugins/x-gpx-editor/README.md) | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | <a id="gpx-editor-and-gpx-export"></a>Edit GPX tracks, routes, and waypoints in a separate draft, then save as a new entry |
| [`x-gpx-export`](../plugins/x-gpx-export/README.md) | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | Download selected data types from a GPX entry, including a saved copy of an edited draft |
| [`x-route-search`](../plugins/x-route-search/README.md) | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | <a id="route-search"></a>Preview routes from a Phloem-compatible service and import selected GPX data types |
| [`x-distance-markers`](../plugins/x-distance-markers/README.md) | `tilia-gpx-domain` | <a id="distance-milestones"></a>Adaptive cumulative distance labels for the selected GPX track |
| [`x-street-view`](../plugins/x-street-view/README.md) | — | <a id="street-view"></a>Open a selected location in Google Street View |
| [`x-live-transit`](../plugins/x-live-transit/README.en.md) | `tilia-panel`, `tilia-toolbar` | <a id="live-transit"></a>Explore bus routes and stops from GTFS and optionally display live vehicles. No GPX plugin required |
| [`x-milestone`](../plugins/x-milestone/README.md) | `tilia-gpx-domain` | Deprecated. Use [`x-distance-markers`](../plugins/x-distance-markers/README.md) instead |
| [`x-gsi-base-maps`](../plugins/x-gsi-base-maps/README.md) | — | Registers GSI Standard (`gsi-std`) and Pale (`gsi-pale`) maps |
| [`x-opentopomap-base-maps`](../plugins/x-opentopomap-base-maps/README.md) | — | Registers OpenTopoMap (`opentopomap`) |

## GPX viewer

This combination supports GPX file, URL, query, and drop input, with layers, selection presentation, and elevation. The panel, toolbar, and GPX domain install as dependencies.

```js
const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-gpx-input", "tilia-gpx-renderer", "tilia-gpx-ui",
    "tilia-map-selection-presenter", "tilia-layers",
    "tilia-elevation", "tilia-status", "tilia-base-maps-control",
    "tilia-file-import", "tilia-url-import", "tilia-query-import",
    "tilia-dropzone", "x-gsi-base-maps", "x-opentopomap-base-maps",
  ],
});
await app.ready;
```

Use **Open files**, **Load URL**, or drop files onto the map. Click a rendered feature to select it and display its contributed popup. Closing the popup does not clear the semantic selection.

Open **Elevation** for a track containing elevation data. Hover to locate chart samples on the map, or click to select a track point. Arrow keys move through samples; Enter or Space selects one. Map-linked presentation also needs the GPX renderer. Routes and standalone waypoints are not track elevation profiles.

In both modes the elevation chart reserves horizontal space for the estimated distance between segments of the same track. Track mode draws a dashed line there. Segment mode leaves that space blank and counts only recorded distance in the panel total. Hovering or clicking in a gap targets the nearest recorded sample with elevation along the horizontal axis. Separate tracks add no geographic distance between them.

By default, the built-in renderer cycles through the preset palette once per GPX entry. All tracks and routes in that entry start with the same color. In **Layers**, use the color swatch beside a visible track or route to give just that object a temporary color. The swatch is display-only when the object cannot be recolored. Temporary colors survive panel and visibility changes. Replacing or removing the GPX, changing its preset with `setStylePreset()`, or removing the renderer clears them. They are not serialized to GPX.

### Layers panel

- **Select** a photo or GPX item by clicking its name. Click the same name again to clear the selection. With the name focused, Enter or Space does the same. Selecting an item may open a popup and pan the map to bring it into view.
- **Fit** adjusts the map to a location or extent without changing the selection. It is disabled when no coordinates are available.
- **Expand or collapse** a branch or a photo’s details with the disclosure button. Checkboxes control visibility on the map independently. When a hidden parent dims a child checkbox, you can still change the child’s visibility setting.
- **Remove** a single entry with the remove button on its card. **Delete all** asks “Remove all layers from the map?” and removes the entries only if you confirm.

**GPX** — A new entry with content starts expanded. Its **Waypoints**, **Routes**, and **Tracks** groups start collapsed, as do routes and tracks with children. Selecting a feature on the map can open its ancestors. **Fit** shows the extent of an entry, route, track, or segment. Each waypoint and route point also has a **Fit** button at the right end of its row to center the map on that point.

**Route connecting lines** — Use the three-dot button at the right of **Routes** to toggle connecting lines for all routes in that GPX entry. Connected dots mean on (the default). Separate dots mean off. You can use the button even when the group is collapsed or the entry or its routes are hidden on the map. The entry, group and route checkboxes still determine which numbered markers appear.

With lines on, selecting a route with two or more points highlights its line. With lines off, the line no longer intercepts clicks. Selecting the route shows a ring behind each visible route marker. Selecting an individual marker still shows a crosshair. Selecting the entry uses the same rings for its routes and keeps track highlights intact. Toggling lines preserves the selection, popup state and map view. **Fit** uses the same coordinates in either mode.

The setting survives reopening **Layers** and replacing the document in the same entry. Reloading the page resets it. All new entries start with lines on. For interaction with an editing draft, see the [GPX Editor guide](../plugins/x-gpx-editor/README.md#saving-or-cancelling). The setting leaves GPX data and exports unchanged.

**Photos** — **Fit** centers the map on the photo’s location. Details start expanded when a preview or capture time first becomes available. Photos with neither have no disclosure button. Selecting a photo leaves its details as they are. If you add, replace, or remove an image later, the panel and any open popup for that photo update automatically.

**Collapse all** and **Expand all** apply to existing rows that support bulk disclosure, including branches inside collapsed groups. You can still open or close individual rows afterward. Reopening the panel restores each entry’s expansion state during the current page session. New entries use their default state.

The [viewer sample](../samples/viewer/index.html) combines GPX and photos with optional [distance markers](../plugins/x-distance-markers/README.md) and [Street View](../plugins/x-street-view/README.md). The [embed gallery](../samples/embed/index.html) demonstrates separate map instances.

### GPX symbols

Tilia includes its own artwork for 310 GPX symbol names based on the GPSBabel Garmin Icons vocabulary. No extra plugin or icon download is required. The standard set covers everyday points of interest, outdoor activities, transport, and more specialized categories. Name compatibility does not imply identical artwork or verified behavior on Garmin devices.

- With `tilia-gpx-renderer`, waypoint pins and numbered route point signs display the symbol specified by the GPX `<sym>` element. With `tilia-gpx-ui` and the corresponding UI hosts, the same artwork appears in **Layers** and the point popups. Track point popups continue to show symbols as text.
- A missing or unrecognized symbol uses a default flag for display only; the original GPX value is not replaced.

Enable GPX Editor to change waypoint or route point symbols; see [editing waypoint and route point symbols](../plugins/x-gpx-editor/README.md#editing-waypoint-and-route-point-symbols) for the workflow.

For applications that need their own visual style, a custom plugin can supply artwork for the existing names by registering a service using the public `gpxSymbolSetKey` key. It changes presentation, not GPX values, and missing or invalid artwork falls back to the standard set. It cannot add new names to the picker. See [GPX symbol sets v1](PLUGIN-OPERATIONS.md#gpx-symbol-set) for the complete vocabulary, provider contract, and example. The [Japanese name and usage appendix](GPX-SYMBOLS.ja.md) is also available.

## Photos

The JPEG input plugin lazily imports the unmodified exifr 7.1.3 lite ESM bundle from `src/photo/vendor/exifr/7.1.3/lite.esm.js`, relative to `src/photo/exif.js`, when processing a JPEG. No exifr import-map entry or external CDN permission is needed. Deploy the complete `src/` with Tilia and allow same-origin scripts in your CSP. Leaflet JS/CSS are also served locally; see [dependency provenance and deployment](DEPENDENCIES.md).

Include Leaflet CSS and place its import map before the module script:

```html
<link rel="stylesheet" href="./src/map/vendor/leaflet/2.0.0-beta.6/leaflet.css" />
<script type="importmap">
{
  "imports": {
    "leaflet": "./src/map/vendor/leaflet/2.0.0-beta.6/leaflet.js"
  }
}
</script>
```

For a Photo viewer with a file picker, layers, and popups:

```js
const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-jpeg-input", "tilia-photo-renderer", "tilia-photo-ui",
    "tilia-file-import", "tilia-layers",
    "tilia-map-selection-presenter",
  ],
});
await app.ready;
// Pass a JPEG File from your picker to app.load(file).
```

EXIF GPS coordinates take precedence. A photo without GPS can receive an inferred location from a matching GPX timeline supplied by an installed GPX domain. For this, add `tilia-gpx-input` and load the timestamped GPX before the photo; a GPX renderer is optional for inference. Inference may fail to find a location, in which case no photo marker is shown.

The inferred result is saved on the Photo entry. Later GPX changes or deletion do not automatically relocate it. **Fit** in **Layers** uses this saved location.

For photos with a capture time and no EXIF GPS, the time zone menu in the **Layers** photo details adjusts how the capture time is matched against the GPX timeline for location inference. It is available before and after a match is found. Choose `auto`, `local`, **UTC**, or **Custom offset** (sign plus hours/minutes). Commit custom fields with Enter or by moving focus outside the offset controls. The capture date shows the interpreted UTC offset when available. `local` uses the browser's time zone on the capture date, including daylight saving time. Unresolved `auto` shows the capture date without an offset. Photos with EXIF GPS show the original capture date without an offset. When a preview is available without a capture time, the details show `-` for the date. Photos with EXIF GPS or no capture time have no time zone menu.

Changing the Photo's relevant data or time mode, or explicitly recomputing, can attempt new inference. Failed changes preserve the committed setting and position. Editing Photo time leaves the map viewport in place.

Set the initial JPEG interpretation through the JPEG plugin, before publication and auto-pan:

```js
pluginOptions: {
  "tilia-jpeg-input": { defaultPhotoTimeMode: "+09:00" },
}
```

The default is `auto`; invalid defaults fail plugin setup. Fixed offsets also accept compact strings such as `+0900` and `Z`, normalized by the Photo domain. This option affects future imports, not existing entries. There is no application-global default setter. See [Photo domain](API.md#photo-data-commands-and-previews) for time semantics. Embed's second photo uses the original `biwakososui.gpx` timeline and `+09:00`.

To request recomputation after loading new GPX data:

```js
const result = await app.load(jpegFile); // A JPEG File supplied by your app.
const view = app.domains.photo.get(result.entry.id);
await app.domains.photo.recomputeDerived(result.entry.id, undefined, {
  expectedRevision: view.revision,
});
```

Recomputation can reject if there is no matching timeline. For a simple embedded marker, only `tilia-jpeg-input` and `tilia-photo-renderer` are needed; add the UI contribution and selection presenter for photo popups.

## Application settings

The Viewer includes `tilia-settings`. To add the panel to another application, include `"tilia-settings"` in its `plugins` array or call `await app.use("tilia-settings")`. With the GPX domain installed, open **Settings → GPX track display** and select **Track mode** to include estimated connections between segments of the same track, or **Segment mode** to show only recorded sections. The setting applies to all GPX entries in that application, including future imports. The panel also reflects changes made through the GPX API. Embeds can use the same [domain API](API.md) without installing the panel.

## Input settings

`tilia-gpx-input` recognizes `.gpx` names or `application/gpx+xml`; `tilia-jpeg-input` recognizes `.jpg`/`.jpeg` names or `image/jpeg`. `app.load` dispatches a file to installed handlers. A filename extension is useful when a fetched resource has a generic MIME type. These plugins do not accept a URL string as a file: fetch the resource and wrap it in a `File` as in the [embed sample](../samples/embed/index.html), or use a remote input transport.

Configure `advisoryLimits` and `hardLimits` on `tilia-gpx-domain` before listing `tilia-gpx-input` or another dependent plugin. The standard handler reads both settings for every file, including local selections, drops, and remote files dispatched by `app.load` or a transport. Advisory Limits supply the Route count policy. Hard Limits protect file reading and XML parsing. See the [GPX input limits API](API.md#gpx-input-limits) for defaults, units, getters, and direct parser usage.

| Plugin | Option | Default | Use |
| --- | --- | --- | --- |
| `tilia-url-import`, `tilia-query-import` | `timeoutMs` | `15000` | Positive safe integer, at most `2147483647`, in milliseconds |
| `tilia-url-import`, `tilia-query-import` | `maxBytes` | `10485760` (10 MiB) | Positive safe integer; maximum remote response body size |
| `tilia-query-import` | `parameterName` | `tilia.gpx` → `gpx` | Nonempty string naming the page query parameter |

For query import, open a viewer page with a URL such as `?tilia.gpx=https%3A%2F%2Fexample.com%2Ftrack.gpx`, replacing the illustrative remote URL with a real resource. By default (including a null or undefined `parameterName`), the plugin selects `tilia.gpx` whenever present, otherwise the deprecated `gpx` key for compatibility, regardless of URL order. An explicit nonempty name selects only that exact key. The first value of the selected key wins. An empty value skips import, and an invalid URL is reported without trying another value or key. Import starts once input handlers are available; `app.ready` does not wait for this background import to finish.

Remote transports accept only HTTP/HTTPS. Cross-origin resources require CORS permission. URL and query imports share a 15-second default timeout and a 10 MiB default response-body limit. Those network limits are independent of the GPX handler's read and parse limits. The transport checks a declared Content-Length and counts delivered bytes from Fetch's decoded response stream. It cancels the reader on overflow. When a stream is unavailable, the transport checks the Blob size after receiving the full body. Your own `fetch` calls need their own network limits. Cancelling a batch or timing out does not remove already committed entries.

The file picker's accepted formats follow installed input handlers. File and drop batches process files sequentially, so importing a matching GPX before a JPEG matters for inference.

## Control placement

The layer, settings, elevation, file input, and URL input launchers, as well as `x-gpx-editor`, `x-gpx-export`, and `x-route-search`, support `position`, `priority`, `edgePolicy`, and `rank`. Status and base-map selector controls support placement options directly, but do not use toolbar `rank`. See the individual READMEs for other optional plugins' settings.

| Option | Values / meaning |
| --- | --- |
| `position` | Leaflet control corner: `topleft`, `topright`, `bottomleft`, or `bottomright` |
| `priority` | `low`, `normal`, or `high` |
| `edgePolicy` | `yield` or `keep`; unset derives from priority (high keeps, others yield) |
| `rank` | Toolbar contribution ordering value; default `0` |

Built-in launchers default to `topleft`; the base-map selector defaults to `topright` and status to `bottomleft`. File import defaults to high priority; the other built-in launchers default to normal. The status implementation's priority defaults to normal. Configure each contributing plugin rather than the toolbar host:

```js
pluginOptions: {
  "tilia-file-import": { position: "topright", rank: 0 },
  "tilia-layers": { position: "topright", rank: 10 },
  "tilia-status": { position: "bottomleft", priority: "low" },
}
```

This fragment belongs inside the factory's options object. Data, renderer, UI contribution, panel, toolbar, and drop plugins do not use these launcher settings.

## Base maps

The factory provides OpenStreetMap by default. Add `tilia-base-maps-control` for a selector and the GSI/OpenTopoMap plugins to offer more providers. Registration alone does not switch away from the current map. Tile requests need access to the provider.

Set the initial map through the factory's `baseMapOptions`. For a custom map, provide a complete definition with a URL and appropriate attribution:

```js
const app = createDefaultTiliaApp("map", {
  baseMapOptions: {
    center: [35.681236, 139.767125],
    zoom: 10,
    // Default OpenStreetMap definition is retained here.
  },
  plugins: ["tilia-base-maps-control", "x-gsi-base-maps"],
  baseLayerOverrides: {
    "gsi-pale": { visibleInSelector: false },
  },
});
await app.ready;
```

`baseMapOptions` also supports `mapOptions`, `tileUrl`, `tileOptions`, `baseLayers`, and `selectedBaseLayerId`. Initial selection must reference a definition available during map construction; provider plugins register later. `baseLayerOverrides` merges by definition ID and can override metadata/options, including `visibleInSelector`. Plugins register and select definitions through guarded `context.baseMaps`.

## Initial view

`tilia-initial-view` is experimental independently of Tilia’s overall alpha status.

Enable `"tilia-initial-view"` in `plugins` to read `tilia.c=lat,lng,zoom`, `tilia.c=lat,lng`, `tilia.c=locate`, or `tilia.c=locate,zoom` from the page URL's query string. Omitted zoom preserves the zoom at application time. The first duplicate parameter is used; invalid values are ignored. Validation covers geographical coordinates, the CRS projection latitude limit, `maxBounds`, and current map min/max zoom. Fractional zoom follows Leaflet's `zoomSnap`.

Only `locate` requests browser geolocation, once, with a 15-second timeout. A secure context (normally HTTPS or localhost) and permission are required. Failure preserves the view. Map input or any map movement while pending discards the result; callbacks after destruction are ignored. There is no tracking, marker, button, or URL synchronization.

Enable `"tilia-status"` separately for the existing status display. Its public API only supports `set(text)`, so starting, completing, or canceling location may overwrite another operation's message; this is an accepted experimental limitation. Uninstalling initial-view while pending can leave its message visible because its service access is revoked during disposal.

GPX automatic `fitBounds` is unchanged. A fit that starts while location is pending discards the location result. GPX loaded after explicit coordinates or a successful location can still replace that view. This plugin does not guarantee a final view over later imports. When `tilia.c` (explicit coordinates or `locate`) is used together with `tilia.gpx` or other parameters that automatically adjust the map view, the final view may vary depending on the order of asynchronous operations and is not guaranteed. This combination is allowed and does not cause GPX loading to be rejected.

## Custom plugins and lifecycle

Built-in IDs reserve the `tilia-` namespace. Custom IDs use lower kebab case with a vendor or experimental prefix, such as `acme-overlay` or `x-overlay`.

For the standard layout, install by ID with `await app.use("x-my-plugin")`. Direct-definition installation remains available:

```js
const { default: plugin } = await import("./plugins/x-my-plugin/loader.js");
await app.use(plugin);
```

The path above illustrates your own plugin file. In the standard layout, `plugins/<id>/loader.js` is discoverable by ID: use `await app.use("x-my-plugin")` or a startup ID entry. Do not add third-party plugins to `src/builtins.js`. The sibling `src/` and `plugins/` layout is fixed and the directory is not configurable. Use direct definitions or explicit application catalogs for nonstandard locations. The application `builtins` option replaces the complete catalog and may include third-party IDs.

Setup receives a guarded PluginContext rather than the app. Register services, domains, renderers, UI contributions, and base maps through its typed capabilities. Own listeners, layers, controls, previews, styles, and asynchronous effects through the context's Scope and resource handles. Setup returns only `undefined`, a cleanup function, or `{dispose}`; it does not return a service API. Do not call application installation/removal/destruction from setup or cleanup.

For atomic installation, failure rollback, removal constraints, and cleanup behavior, read [Plugin operations](PLUGIN-OPERATIONS.md). Application destruction is terminal: repeated calls retain the same completion, including failure, and successful cleanup permits a new app on the surviving container. Plugins execute as normal page code and are not sandboxed.
