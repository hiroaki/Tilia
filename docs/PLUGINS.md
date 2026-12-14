[日本語](PLUGINS.ja.md)

# Tilia plugin guide

This guide covers the repository's 21 built-in and six third-party plugins and the application-level options used to combine them. Built-in IDs and dependencies are in [the official catalog](../src/builtins.js); third-party definitions are in their own `plugins/<id>/loader.js`. The runtime installs required dependencies before their dependents; listing a plugin does not automatically install every plugin in its feature group.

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
await app.use("x-distance-markers", { spacing: "small", maxMarkers: 300 });
await app.unuse("x-distance-markers");
```

`app.use` returns an opaque `{id}` handle, not a plugin API. Inspect active plugins with `app.hasPlugin(id)` or `app.listPlugins()`. Remove dependents before their prerequisites; active dependents and provider leases can block removal. Uninstalling a renderer does not delete its domain's entries. Call `await app.destroy()` when disposing of the whole application.

## Catalog

“Requires” lists exact hard dependencies. An em dash means no hard plugin dependency, not that external libraries, input handlers, or UI contributions are unnecessary.

### Data and presentation

| ID | Requires | Behavior |
| --- | --- | --- |
| `tilia-gpx-domain` | — | GPX tracks, routes, and waypoints; commands, queries, and selection candidates |
| `tilia-gpx-renderer` | `tilia-gpx-domain` | Map rendering of tracks, routes, and waypoints |
| `tilia-gpx-input` | `tilia-gpx-domain` | Parses GPX files, creates entries, and fits the map to imported bounds |
| `tilia-gpx-ui` | `tilia-gpx-domain` | GPX layer rows and popup content |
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

### Optional tools and base maps

These repository plugins use the `x-` namespace and reside under `plugins/`. They are discovered through the fixed directory convention and can be enabled by ID without official registration.

| ID | Requires | Behavior |
| --- | --- | --- |
| `x-gpx-editor` | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | Edits tracks, routes, and waypoints in a detached GPX draft, then saves a new entry |
| `x-gpx-export` | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | Downloads a `.gpx` file with the selected data types from a GPX entry |
| `x-route-search` | `tilia-gpx-domain`, `tilia-panel`, `tilia-toolbar` | Previews a Phloem route and imports selected GPX data types |
| `x-milestone` | `tilia-gpx-domain` | Deprecated. Use `x-distance-markers` |
| [`x-distance-markers`](../plugins/x-distance-markers/README.md) | `tilia-gpx-domain` | Adaptive cumulative distance labels for the selected GPX track |
| `x-gsi-base-maps` | — | Registers GSI Standard (`gsi-std`) and Pale (`gsi-pale`) maps |
| `x-opentopomap-base-maps` | — | Registers OpenTopoMap (`opentopomap`) |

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

By default, the built-in renderer cycles through the preset palette once per GPX entry. All tracks and routes in that entry start with the same color. In **Layers**, use the color swatch beside a visible track or route to give just that object a temporary color. The swatch is display-only when the object cannot be recolored. Temporary colors survive panel and visibility changes. Replacing or removing the GPX, changing its preset with `setStylePreset()`, or removing the renderer clears them. They are not serialized to GPX or copied by GPX Editor.

### Layers panel


- **Select** a photo or GPX item by clicking its name. Click the same name again to clear the selection. With the name focused, Enter or Space does the same. Selecting an item may open a popup and pan the map to bring it into view.
- **Fit** adjusts the map to a location or extent without changing the selection. It is disabled when no coordinates are available.
- **Expand or collapse** a branch or a photo’s details with the disclosure button. Checkboxes control visibility on the map independently. When a hidden parent dims a child checkbox, you can still change the child’s visibility setting.
- **Remove** a single entry with the remove button on its card. **Delete all** asks “Remove all layers from the map?” and removes the entries only if you confirm.

**GPX** — A new entry with content starts expanded. Its **Waypoints**, **Routes**, and **Tracks** groups start collapsed, as do routes and tracks with children. Selecting a feature on the map can open its ancestors. **Fit** shows the extent of an entry, route, track, or segment. Each waypoint and route point also has a **Fit** button at the right end of its row to center the map on that point.

**Route connecting lines** — Use the three-dot button at the right of **Routes** to toggle connecting lines for all routes in that GPX entry. Connected dots mean on (the default). Separate dots mean off. You can use the button even when the group is collapsed or the entry or its routes are hidden on the map. The entry, group and route checkboxes still determine which numbered markers appear.

With lines on, selecting a route with two or more points highlights its line. With lines off, the line no longer intercepts clicks. Selecting the route shows a ring behind each visible route marker. Selecting an individual marker still shows a crosshair. Selecting the entry uses the same rings for its routes and keeps track highlights intact. Toggling lines preserves the selection, popup state and map view. **Fit** uses the same coordinates in either mode.

The setting survives reopening **Layers** and replacing the document in the same entry. Reloading the page resets it. During editing, the button controls the original entry while the draft keeps its lines. After **Cancel**, the original uses its latest settings. All new entries, including copies made with **Save Copy**, start with lines on. The setting leaves GPX data and exports unchanged.

**Photos** — **Fit** centers the map on the photo’s location. Details start expanded when a preview or capture time first becomes available. Photos with neither have no disclosure button. Selecting a photo leaves its details as they are. If you add, replace, or remove an image later, the panel and any open popup for that photo update automatically.

**Collapse all** and **Expand all** apply to existing rows that support bulk disclosure, including branches inside collapsed groups. You can still open or close individual rows afterward. Reopening the panel restores each entry’s expansion state during the current page session. New entries use their default state.

The [viewer sample](../samples/viewer/index.html) combines GPX and photos. Expand **Tracks** and select a track name to show its distance markers. Select the same name again to clear the selection. The [embed gallery](../samples/embed/index.html) demonstrates separate map instances.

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

`tilia-gpx-input` recognizes `.gpx` names or `application/gpx+xml`; `tilia-jpeg-input` recognizes `.jpg`/`.jpeg` names or `image/jpeg`. `app.load` dispatches a file to installed handlers. A filename extension is useful when a fetched resource has a generic MIME type. These plugins do not accept a URL string as a file: fetch and wrap it as shown in the README, or use a remote input transport.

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

The layer, settings, elevation, file input, and URL input launchers, and the three toolbar-based `x-*` tools, support `position`, `priority`, `edgePolicy`, and `rank`. Status and base-map selector controls support placement options directly, but do not use toolbar `rank`.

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

`baseMapOptions` also supports `mapOptions`, `tileUrl`, `tileOptions`, `baseLayers`, and `selectedBaseLayerId`. Initial selection must reference a definition available during map construction; provider plugins register later. `baseLayerOverrides` merges by definition ID and can override metadata/options, including `visibleInSelector`. Plugins register and select definitions through guarded `context.baseMaps`; the application does not expose an `app.baseMaps` API.

## GPX Editor and GPX Export

Add `x-gpx-editor` and/or `x-gpx-export` to a GPX viewer. Both install their panel, toolbar, and GPX domain dependencies; input and rendering remain separate choices.

**GPX Editor** opens an independent draft from any GPX entry with **Start Edit**. Select a GPX document or feature to choose the source before starting. **Create new GPX** starts an empty draft even when no entries exist. **Save Copy** registers a new entry named `Untitled.gpx` for an empty draft started with **Create new GPX**, or adds ` (edited)` to the existing source name. **Cancel** discards the draft and releases any temporary source display suppression. Edits to or deletion of the source leave the draft available, as does removal of the GPX renderer. App or editor disposal ends the session.

Editing temporarily suppresses the source GPX’s map presentation and draws all draft geometry, including features hidden in the source. Layers continues to manage registered entries. The source is drawn with its latest data and visibility settings after the session.

**Waypoints** is the initial tab. Select a list row or marker, change Name, Latitude, or Longitude inline, and drag the selected marker to move it. **Edit** opens the details dialog to change all seven supported waypoint fields. **Add Waypoint** creates a marker near the map center. **Delete** removes the selected waypoint. In **Tracks**, click a draft track segment to edit nearby points.

The full draft remains visible in all three tabs. In **Routes**, choose a draft route, add or delete routes and points, and edit the selected route or point. Select points in the list or on the map. Drag the selected marker to move it, or use **Move Up** and **Move Down** to change the point order. The GPX domain's Advisory Limits govern new additions. Save Copy and Cancel apply to the whole document. Undo and Redo share one chronological history and keep the current tab.

In **Tracks**, **Add Track** creates a two-point segment near the map center. **Delete Track** removes the track selected on the map or in **Draft track**, including all its segments and points. Both actions share the point-editing Undo/Redo history. **Save Copy** includes all supported metadata, waypoints, routes, and tracks, including hidden features and model-supported empty structures. The GPX model's field coverage and the XML export rules apply. A saved or exported copy is subject to the configured GPX input limits if imported again.

The `editablePointRadius` option defaults to `100` and counts the points on either side of the clicked point. It accepts nonnegative integers and `Infinity`. See the full workflow and limitations in the plugin guide. [GPX Editor guide](../plugins/x-gpx-editor/README.md)

Open **GPX export**, choose a GPX entry under **Layer**, and use **Include** to select **Waypoints**, **Routes**, and **Tracks**. You can select entries hidden on the map. **Export GPX** downloads the selected data from the latest registered version of the entry when you click it. To export an edited draft, use **Save Copy** first, then choose the new entry. The `creator` option sets the GPX `creator` attribute and defaults to `"Tilia"`.

All three types are selected by default. Closing and reopening the panel retains the chosen entry and the type selections. The type selections also carry across entries. A type with a count of zero appears checked and disabled. When that type becomes available again, its previous selection applies. Reinstalling the plugin restores the default selections.

You can download a file even if the GPX entry is empty or you clear all available types. **Export GPX** is disabled only when no GPX entry is available for export. The file retains supported metadata and the structure of the included data, including empty routes, tracks, and segments.

The downloaded GPX writes a longitude of `+180` as `-180`. When the file contains at least one point, its metadata includes `bounds` calculated from the minimum and maximum latitude and longitude of all points in the file, using the output longitudes. The same calculation applies across the antimeridian. Files with no points omit `bounds`.

## Route search

`x-route-search` requires a separately running Phloem-compatible `POST /route` service. The search form opens in the shared right-side panel. Tilia installs `tilia-panel` automatically. Include `tilia-gpx-renderer` to display imported GPX data, and `tilia-gpx-ui` plus selection presentation for their feature popups.

| Option | Default | Meaning |
| --- | --- | --- |
| `endpoint` | `"http://127.0.0.1:3000/route"` | Full routing request URL |
| `apiKey` | `""` | Optional API key sent in the request |
| `timeoutMs` | `5000` | Positive request timeout in milliseconds |
| `locale` | Omitted | Default instruction locale when Auto is selected |
| `instructionLanguages` | `[]` | Extra language choices as `{ locale, label }` objects |
| `defaultProfile` | `"car"` | Initial profile: `car`, `bike`, or `foot` |
| `profileOptions` | All three profiles | Offered profile IDs; unknown IDs are filtered out |

Configure `endpoint` for your service rather than relying on the localhost default in a deployed page. Cross-origin access needs server CORS support; an HTTPS page also needs a browser-accessible endpoint compatible with its security policy.

Open **Route search**, choose a profile, set Start/Goal and optional Via points, and click **Search Routes**. **Instruction language** controls the language requested from the service. Auto uses the configured `locale`, then the browser's first preference, then the routing service default.

Search displays the selected candidate on the map, with its distance, duration, provider and any warnings in the panel. Choose a candidate if multiple are available, then select **Waypoints**, **Routes** and/or **Tracks** and click **Import** to register one GPX entry. Tracks is the only type selected initially. Older Phloem still provides geometry and supports importing Tracks and input Waypoints. Importing Routes requires instructions, and the panel explains when they are unavailable. The former `importLimit` option has been removed.

Waypoints use the Start, Via and Goal coordinates entered for the search. When the service supplies matching routing points, their coordinates appear in the waypoint descriptions. Routes use the instruction locations, and Tracks use the route geometry.

Closing the panel hides the temporary preview and retains the result and settings. Reopening restores it without another search. Changing a search condition discards the result. **Cancel** stops the search or discards its result and keeps the inputs. **Clear Form** also clears Start/Via/Goal. The language and GPX type preferences last until the plugin is removed. [Route Search development notes](../plugins/x-route-search/README.md)

## Distance milestones

`x-distance-markers` shows cumulative distance from the start of the selected GPX track. Select a track, segment, or track point to show its labels. Clear the selection to hide them. The public options are `spacing` for label density and `maxMarkers` for the candidate limit. See the [distance markers README](../plugins/x-distance-markers/README.md) for details.

**`x-milestone` is deprecated.** The old implementation has no hard candidate limit and can generate enough markers on long tracks to make the viewer unresponsive. Use its successor, `x-distance-markers`, for new development. The old implementation remains in the repository for now.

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
