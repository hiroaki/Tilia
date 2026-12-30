<a id="route-search-development-notes"></a>

# Route Search

[日本語](README.ja.md)

`x-route-search` searches routes between user-specified locations through a [Phloem](https://github.com/hiroaki/Phloem)-compatible routing service. Preview candidates on the map and import selected GPX data types for viewing, editing, or export. This is independent of public transit exploration.

## Installation

The plugin requires `tilia-gpx-domain`, `tilia-panel`, and `tilia-toolbar`; Tilia installs them automatically. A separately running Phloem-compatible `POST /route` endpoint is required. To display imported GPX, add `tilia-gpx-renderer`, and for feature popups add `tilia-gpx-ui` and `tilia-map-selection-presenter`.

Set up the map as shown in the [root README](../../README.md#basic-usage), then configure the application:

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter",
    "tilia-layers", "x-route-search",
  ],
  pluginOptions: {
    "x-route-search": { endpoint: "http://127.0.0.1:3000/route" },
  },
});
await app.ready;
```

The routing service is not bundled with Tilia. See the [sample's Phloem setup guide](../../samples/editor/guide.html) if you need to run your own service.

## Configuration

| Option | Default | Meaning |
| --- | --- | --- |
| `endpoint` | `"http://127.0.0.1:3000/route"` | Full routing request URL |
| `apiKey` | `""` | Optional API key sent in the request |
| `timeoutMs` | `5000` | Request timeout in milliseconds (must be positive) |
| `locale` | Omitted | Default instruction locale when Auto is selected |
| `instructionLanguages` | `[]` | Extra language choices as `{ locale, label }` objects |
| `defaultProfile` | `"car"` | Initial profile: `car`, `bike`, or `foot` |
| `profileOptions` | All three profiles | Profile IDs shown in the menu; unknown IDs are ignored |
| `position`, `priority`, `edgePolicy`, `rank` | Shared defaults | Toolbar placement and order; see [control placement](../../docs/PLUGINS.md#control-placement) |

Configure `endpoint` for your service rather than relying on the localhost default in a deployed page. Cross-origin access needs server CORS support; an HTTPS page also needs a browser-accessible endpoint compatible with its security policy.

The default choices are Car, Bike, and Foot. Use `profileOptions` to limit the menu to recognized profile IDs. If no valid IDs remain, all three are offered. If the preferred default is unavailable, the first offered profile is used. The language menu includes Auto, 日本語, and English; further entries can be added with `instructionLanguages`.

The plugin runs in the browser; do not embed credentials that must remain secret in a public application.

## Usage

Open **Route search** in the shared side panel, choose a profile, set Start/Goal and optional Via points, and click **Search Routes**. **Instruction language** controls the language requested from the service. Auto uses the configured `locale`, then the browser's first preference, then the routing service default.

You can also right-click the map to set points and drag their input markers to adjust them.

The selected route appears on the map, and the panel shows its distance, duration, provider, and any warnings. Choose a candidate if multiple are available, then select **Waypoints**, **Routes** and/or **Tracks** and click **Import** to register one GPX entry. Tracks is the only type selected initially. Older Phloem still provides geometry and supports importing Tracks and input Waypoints. Importing Routes requires instructions, and the panel explains when they are unavailable.

Waypoints use the Start, Via and Goal coordinates entered for the search. When the service supplies matching routing points, their coordinates appear in the waypoint descriptions. Routes use the instruction locations, and Tracks use the route geometry.

Closing the panel hides the temporary preview and retains the result and settings. Reopening restores it without another search. Changing a search condition discards the result. **Cancel** stops the search or discards its result and keeps the inputs. **Clear Form** also clears Start/Via/Goal. The language and GPX type preferences last until the plugin is removed.

## Implementation reference

The following sections describe the plugin's existing internal client, conversion, and preview modules for contributors and service integrators. They are not additional public Tilia APIs.

### Search result

Call `requestPhloemRoutes({ endpoint, apiKey, profile, points, options, timeoutMs, signal, scope })` from [client.js](client.js). It sends one `POST /route` with `options.include_details: true` plus any options supplied by the caller. Use `options.locale` to pass a string such as `ja-JP`. The caller chooses the locale. The same request works with older Phloem, which returns its base route without details.

The result contains `profile`, the request-time `points` snapshot, the requested `locale` or `null`, `candidates`, and `diagnostics`. Keep this result as temporary search data. The original response and GPX documents are unnecessary for preview.

- `candidates` contains the valid results in upstream order from either `route` or `routes[]`. Use the array index to select a candidate and `sourceIndex` to identify its original position. Use `candidate.geometry.coordinates` for preview, reading `lat` and `lon`.
- Coordinates require finite numeric XY within `[-90, 90]` latitude and `[-180, 180]` longitude. Phloem sends `[lon, lat]` or `[lon, lat, elevation]`; base geometry also accepts numeric `{lat, lon, elevation?}` from compatible services. Invalid XY rejects the whole candidate. Missing or invalid elevation becomes `null`; finite elevation includes zero and negative values. The GPX serializer writes `+180` as `-180`.
- `snappedWaypoints` has `status` and, when available, `items`. Use the input index to match a snap. Invalid coordinates or a count mismatch make the entire snap list unavailable.
- `instructions` has `status` and `items` for `available` and `empty`. Both `snappedWaypoints` and `instructions` use `missing` when the field is absent and `invalid` when its data is unusable. An invalid instruction coordinate makes the whole instruction list unusable. Invalid optional attributes become `null` with a diagnostic. An available instruction list can still be partial when an upstream warning is present.
- Candidate `warnings` contain upstream messages verbatim. Candidate `diagnostics` describe local validation of optional data. Result-level `diagnostics` identify rejected candidates and retain their warnings. If every candidate is invalid, the client throws `invalid_response` with `error.details.diagnostics`. HTTP errors, timeouts, and cancellations retain their existing handling.

Each instruction holds `coordinate`, `text`, `streetName`, `distanceMeters`, `durationSeconds`, and `providerCode`. Distances are in meters, durations in seconds, and elevations in meters. Numeric zero is retained and missing values are `null`. Interpret `providerCode` in the context of the candidate's `provider`.

### Convert a selected candidate

Call `createRouteGpx(result, candidateIndex, { waypoints, routes, tracks })` from [gpx.js](gpx.js). Pass a Boolean for each selected type. It returns `{ document, unavailable }`. Pass a non-null `document` to the public GPX domain's `create()` method when the user confirms import. The conversion is pure and can be repeated with another selection using the same result.

- Waypoints use the input snapshot, with Start, Via, and Goal names. When a matching snap exists, its latitude and longitude are recorded in the waypoint description using the GPX decimal formatter. The waypoint's location stays at the input.
- Routes use the upstream instruction order, resolved coordinates, optional street names and descriptions, and available elevations. Route availability follows `candidate.instructions.status`; only `available` can generate a route. The conversion keeps repeated coordinates.
- Tracks use the entire candidate geometry in order, with the available elevations and no inferred time.
- If no types are selected, or none of the selected types is available, the conversion returns `document: null`. For a selected unavailable type, `unavailable` maps the type to its reason. Other selected types can still produce a document. A valid candidate always has track geometry, and a valid search has input points for waypoints.

### Search panel and preview

Search stores a local result and renders the selected candidate with a Route Search-owned Leaflet group. The group contains a Polyline in the geometry band and non-interactive numbered instruction markers in the markers band. The panel mount determines whether the group contains visible layers. Input markers remain in the modal band. Edit `PREVIEW_LINE_STYLE` in [preview.js](preview.js) to adjust the line's color, weight, opacity and `dashArray`. The preview owns its numbered markers. `createInstructionIcon` in [preview.js](preview.js) sets their dimensions and anchor. `.tilia-route-preview-point` in [styles.css](styles.css) defines the shape and colors. Import creates GPX data, which the GPX renderer then displays.

The chosen candidate is independent of the GPX type preferences. The panel starts with Tracks selected. Explicit language selection takes precedence over the configured `locale`, browser preference and upstream default. Add optional language choices with `instructionLanguages: [{ locale: "fr-FR", label: "Français" }]`. Preferences last for one plugin installation.

A changed search condition or a new search discards the prior result, and Cancel stops a search or discards its result. Clear Form also clears the input points. Closing the panel removes the temporary layers without interrupting requests or imports. Reopening restores the current preview without moving the map.

Import converts and registers one selected candidate. A confirmed pre-commit error retains the result for retry; when the outcome is uncertain, the search result is discarded so you can check Layers for the registered entry before searching again. After successful registration, the search result is also discarded before the UI is updated. The old `importLimit` option has been removed. The GPX domain validates canonical documents at registration; XML input and GPX Editor addition limits do not constrain this search conversion.

### Test data

The [Phloem fixtures](../../tests/fixtures/route-search/phloem) cover legacy, details, elevation, partial details, and Via.
