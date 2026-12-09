[日本語](DEPENDENCIES.ja.md)

# Vendored browser dependencies

Tilia serves component-owned Leaflet JS/CSS and exifr using browser-native
ES modules. No build, bundler, package server or npm installation is required
for browser deployment. npm's pinned Leaflet dependency is used by Node tests;
browser samples and fixtures load this checked-in distribution instead.

| Library | Version | Upstream distribution | Included files | License |
| --- | --- | --- | --- | --- |
| Leaflet | 2.0.0-beta.6 | [Official release ZIP](https://github.com/Leaflet/Leaflet/releases/download/v2.0.0-beta.6/leaflet.zip) | `leaflet.js` (ESM), `leaflet.js.map`, `leaflet.css`, `LICENSE` | BSD-2-Clause |
| leaflet-partially-editable-polyline | 0.4.0 | [Official tagged source archive](https://api.github.com/repos/hiroaki/leaflet-partially-editable-polyline/tarball/v0.4.0) | JS, CSS, `LICENSE` in `plugins/x-gpx-editor/vendor/` | 0BSD |
| exifr | 7.1.3 | [Official npm tarball](https://registry.npmjs.org/exifr/-/exifr-7.1.3.tgz) | `dist/lite.esm.js` stored as `lite.esm.js`, `LICENSE` | MIT |

All included files are byte-for-byte upstream copies. The Leaflet ZIP SHA-256
matches the digest published by GitHub. exifr's bundle also matches the previous
pinned real-parser test fixture. Archive and file SHA-256 values are recorded in
the [Leaflet manifest](../src/map/vendor/leaflet/2.0.0-beta.6/manifest.json) and [exifr manifest](../src/photo/vendor/exifr/7.1.3/manifest.json). `npm test` verifies file integrity, the Node
Leaflet version and distribution parity, and local sample/fixture paths.

The global Leaflet build is unnecessary for Tilia and is omitted. beta.6 ships
minified ESM and global builds, rather than `-src` builds. Its default marker uses
inline SVG, so there is no `images/` directory to deploy. The included source map
stays beside the unchanged ESM file.

The editor plugin retains its plugin-owned, unversioned vendor paths. Its
[manifest](../plugins/x-gpx-editor/vendor/manifest.json) records the v0.4.0 source archive,
tag object, release commit, and SHA-256 values for the archive and the included
files. The `version` file records the upstream release. The upstream JavaScript
includes zero-based `startEditing()` indices and synchronous editing teardown.
`tests/editor-vendor-integrity.test.js` audits the inventory and file hashes.
See the [v0.4.0 API reference](https://github.com/hiroaki/leaflet-partially-editable-polyline/blob/v0.4.0/docs/API.md).

## Ownership

Core map infrastructure owns `src/map/vendor/leaflet/2.0.0-beta.6/`.
The JPEG input plugin (`tilia-jpeg-input`) logically owns
`src/photo/vendor/exifr/7.1.3/`, beside the existing EXIF adapter.
Photo domain, renderer and UI do not depend on exifr. JPEG input installation
does not load the parser: the first JPEG operation imports the adapter and bundle.
Plugin removal releases owned effects, not the browser ES module cache.

All Tilia and plugin imports retain the bare `leaflet` specifier. The host must
resolve it to the same module URL across import-map scopes; no plugin carries a
second Leaflet copy. The host continues to load Leaflet CSS explicitly.

## Static deployment

- Deploy `src/` (including component-owned dependencies) and `plugins/` together, preserving their relative
  layout. Include the chosen sample directory and its assets when using samples.
- Map the bare `leaflet` specifier to `src/map/vendor/leaflet/2.0.0-beta.6/leaflet.js`
  and load `src/map/vendor/leaflet/2.0.0-beta.6/leaflet.css`, relative to the HTML page.
  Use the same module URL for Tilia and plugins to preserve class identity.
- exifr loads lazily relative to `src/photo/exif.js`; no `exifr` import-map entry
  is needed. Installation and GPX-only use do not fetch its bundle.
- Serve over HTTP(S), with JavaScript and CSS MIME types and same-origin script
  access in the host page's CSP. Host pages still need their existing inline
  script/import-map policy; local vendoring does not create a complete CSP.
- Existing map tile, routing, remote GPX and navigation services retain their
  network requirements. This change only removes library CDN requests.
- Versioned paths allow long-lived caching. When updating a dependency, deploy
  the new vendor directory before switching HTML references and keep old files
  available while old HTML may be cached.

## Leaflet beta compatibility

See the [official release notes](https://github.com/Leaflet/Leaflet/releases/tag/v2.0.0-beta.6)
and the [tagged migration guide](https://github.com/Leaflet/Leaflet/blob/v2.0.0-beta.6/MIGRATION.md).
beta.6 is a prerelease targeting Baseline 2022 browsers (Safari 15.4+).

- Use named or namespace imports; the default export and nested class names
  were removed. Tilia and its included plugins already use named imports and ES
  subclasses with constructors.
- `preferCanvas` was removed. Pass a real renderer in the browser. Create a new
  Renderer instance for each Map; do not share one instance between Maps:

  ```js
  import { Canvas } from "leaflet";
  const app = createDefaultTiliaApp("map", {
    baseMapOptions: { mapOptions: { renderer: new Canvas() } },
  });
  ```

- Default markers use SVG with a 25×46 footprint. Fractional vector coordinates,
  pan/zoom defaults and tile referrer policy also changed upstream.
- Event stopping now uses private WeakSet storage. Tilia calls the public
  `DomEvent.stopPropagation()` API rather than writing `_stopped`.
- Dragging uses pointer capture and element listeners instead of document drag
  listeners. Regression tests audit native listeners across EventTargets.
- Map CSS creates an isolated stacking context and disables text selection
  outside controls/popups. Custom host panes may need `user-select: text`.

## Changes from Leaflet beta.1 to beta.4

Canvas input now uses
Map hit testing; do not attach input listeners to the canvas element. Coordinates
are validated more strictly, and animated view calls compose with pending views.
Tilia uses layer/Map events, finite coordinates and public listener APIs. No runtime
compatibility changes were needed for that update.

## Changes from Leaflet beta.4 to beta.6

beta.5 tightens Canvas click hit testing, protects overlays and custom-pane
renderers from host CSS resets, and includes the original input event in marker
`dragstart` and `movestart`. beta.6 changes tile retention and loading during zoom
and redraw, and emits `dragend` when a marker is removed or dragging is disabled
mid-gesture.
[beta.5 release notes](https://github.com/Leaflet/Leaflet/releases/tag/v2.0.0-beta.5) ·
[beta.6 release notes](https://github.com/Leaflet/Leaflet/releases/tag/v2.0.0-beta.6)

The editor's v0.4.0 peer range is `^2.0.0-beta.3`. Tilia tests the beta.6
combination with SVG and Canvas, including drag interruption and editor teardown.

## Updates

Download the exact tagged upstream distribution, verify its published integrity
metadata where available, and copy the required files without editing them.
Update the owning component’s versioned directory and manifest, npm pin/lockfile
(for Leaflet), import maps, CSS links
and documentation together. Run `npm test` and `npm run test:smoke`, including
SVG/Canvas editor, plugin, EXIF lifecycle and nested static-deployment tests.
Architecture audits traverse Tilia-owned modules, treating only exact manifest-listed
upstream files as dependency boundaries. Separate integrity checks verify every
upstream file, inventory, package parity and browser asset resolution. Unlisted
files are never exempted by a directory-wide vendor exclusion.

Independent libraries under plugin `vendor/` directories must be updated from
their own upstream projects rather than patched inside Tilia.
