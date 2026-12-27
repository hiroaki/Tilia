# Route Search development notes

## Search result

Call `requestPhloemRoutes({ endpoint, apiKey, profile, points, options, timeoutMs, signal, scope })` from [client.js](client.js). It sends one `POST /route` with `options.include_details: true` plus any options supplied by the caller. Use `options.locale` to pass a string such as `ja-JP`. The caller owns locale selection. The same request works with older Phloem, which returns its base route without details.

The result contains `profile`, the request-time `points` snapshot, the requested `locale` or `null`, `candidates`, and `diagnostics`. Keep this result as temporary search data. The original response and GPX documents are unnecessary for preview.

- `candidates` contains the valid results in upstream order from either `route` or `routes[]`. Use the array index to select a candidate and `sourceIndex` to identify its original position. Use `candidate.geometry.coordinates` for preview, reading `lat` and `lon`.
- Coordinates require finite numeric XY within `[-90, 90]` latitude and `[-180, 180]` longitude. Phloem sends `[lon, lat]` or `[lon, lat, elevation]`; base geometry also accepts numeric `{lat, lon, elevation?}` from compatible services. Invalid XY rejects the whole candidate. Missing or invalid elevation becomes `null`; finite elevation includes zero and negative values. The GPX serializer writes `+180` as `-180`.
- `snappedWaypoints` has `status` and, when available, `items`. Use the input index to match a snap. Invalid coordinates or a count mismatch make the entire snap list unavailable.
- `instructions` has `status` and `items` for `available` and `empty`. Both details use `missing` for an absent field and `invalid` for unusable data. An invalid instruction coordinate makes the whole instruction list unusable. Invalid optional attributes become `null` with a diagnostic. An available instruction list can still be partial when an upstream warning is present.
- Candidate `warnings` contain upstream messages verbatim. Candidate `diagnostics` describe local validation of optional data. Result-level `diagnostics` identify rejected candidates and retain their warnings. If every candidate is invalid, the client throws `invalid_response` with `error.details.diagnostics`. HTTP errors, timeouts, and cancellations retain their existing handling.

Each instruction holds `coordinate`, `text`, `streetName`, `distanceMeters`, `durationSeconds`, and `providerCode`. Distances are in meters, durations in seconds, and elevations in meters. Numeric zero is retained and missing values are `null`. Interpret `providerCode` in the context of the candidate's `provider`.

## Convert a selected candidate

Call `createRouteGpx(result, candidateIndex, { waypoints, routes, tracks })` from [gpx.js](gpx.js). Pass a Boolean for each selected type. It returns `{ document, unavailable }`. Pass a non-null `document` to the public GPX domain's `create()` method when the user confirms import. The conversion is pure and can be repeated with another selection using the same result.

- Waypoints use the input snapshot, with Start, Via, and Goal names. When a matching snap exists, its latitude and longitude are recorded in the waypoint description using the GPX decimal formatter. The waypoint's location stays at the input.
- Routes use the upstream instruction order, resolved coordinates, optional street names and descriptions, and available elevations. Route availability follows `candidate.instructions.status`; only `available` can generate a route. The conversion keeps repeated coordinates.
- Tracks use the entire candidate geometry in order, with the available elevations and no inferred time.
- An all-off or wholly unavailable selection yields `document: null`. For a selected unavailable type, `unavailable` maps the type to its reason. Other selected types can still produce a document. A valid candidate always has track geometry, and a valid search has input points for waypoints.

## Search panel and preview

Search stores a local result and renders the selected candidate with a Route Search-owned Leaflet group. The group contains a Polyline in the geometry band and non-interactive numbered instruction markers in the markers band. The panel mount determines whether the group contains visible layers. Input markers remain in the modal band. Edit `PREVIEW_LINE_STYLE` in [preview.js](preview.js) to adjust the line's color, weight, opacity and `dashArray`. The preview owns its numbered markers. `createInstructionIcon` in [preview.js](preview.js) sets their dimensions and anchor. `.tilia-route-preview-point` in [styles.css](styles.css) defines the shape and colors. Import creates GPX data whose display is owned by the GPX renderer.

The chosen candidate is independent of the GPX type preferences. The panel starts with Tracks selected. Explicit language selection takes precedence over the configured `locale`, browser preference and upstream default. Add optional language choices with `instructionLanguages: [{ locale: "fr-FR", label: "Français" }]`. Preferences last for one plugin installation.

A changed search condition or a new search discards the prior result, and Cancel stops a search or discards its result. Clear Form also clears the input points. Closing the panel removes the temporary layers without interrupting requests or imports. Reopening restores the current preview without moving the map.

Import converts and registers one selected candidate. A confirmed pre-commit error retains the result for retry; when the outcome is uncertain, the result is consumed and Layers can be checked before starting another search. After a successful registration, the result is consumed before updating the UI. The old `importLimit` option has been removed. The GPX domain validates canonical documents at registration; XML input and GPX Editor addition limits do not constrain this search conversion.

## Test data

The [Phloem fixtures](../../tests/fixtures/route-search/phloem) cover legacy, details, elevation, partial details, and Via.
