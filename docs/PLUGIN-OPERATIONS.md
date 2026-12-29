[日本語](PLUGIN-OPERATIONS.ja.md)

# Developing Tilia plugins

Tilia plugins add data formats, map displays, input handlers, UI, and tools to an application. A plugin declares its dependencies and implements `setup(context, options)`. The runtime installs dependencies, supplies a guarded PluginContext, and manages the plugin's resource lifetime.

This guide explains how to write and integrate a plugin with the current system. For the available plugins and their application settings, see the [Tilia plugin guide](PLUGINS.md).

For owned input surfaces, arbitration, consume/decline decisions, renderer interactions, and the distinction from Leaflet subscriptions, see [Public interaction contracts](INTERACTIONS.md).

## 1. Write a small plugin

The following example displays the coordinates of a map click through the built-in status service. Save it as `plugins/x-click-status/loader.js` in your own checkout:

```js
import { statusServiceKey } from "../../src/index.js";

export default {
  id: "x-click-status",
  requires: ["tilia-status"],
  setup(context, options = {}) {
    const status = context.services.require(statusServiceKey);
    const prefix = options.prefix ?? "Clicked";

    context.map.listen("click", ({ latlng }) => {
      if (!latlng) return;
      status.set(`${prefix}: ${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}`);
    });
  },
};
```

The module above is an example to create, not a shipped plugin. Its `requires` declaration ensures `tilia-status` is installed before setup. `context.map.listen` owns the listener and guards its callback; the listener is removed automatically when this plugin is removed. Setup needs no additional cleanup return value here.

This subscribes only to clicks delivered to the Map; consumed object clicks may not arrive. It neither consumes Host interactions nor prevents standard background selection clearing. Subscription is immediately effective during setup; use `lifecycle.afterCommit` when it must start only after successful installation. Callback errors and async work need plugin-side handling; see the [interaction reference](INTERACTIONS.md#host-versus-leaflet).

Plugin IDs use lower kebab case. The `tilia-` namespace is reserved for catalogued built-ins; custom plugins need a vendor or experimental prefix, such as `acme-overlay` or `x-click-status`.

## 2. Install the plugin

### Install by ID using the fixed directory convention

Place a third-party plugin at `plugins/<id>/loader.js`, with a default definition whose `id` matches the directory name. No entry in `src/builtins.js` is required or allowed for third-party plugins:

Install during application startup:

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [["x-click-status", { prefix: "Position" }]],
});
await app.ready;
```

Alternatively, install after startup on a separate application:

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [],
});
await app.ready;
await app.use("x-click-status", { prefix: "Position" });
```

All non-`tilia-*` IDs are third-party IDs. `x-` means experimental; vendor prefixes such as `company-` work identically. Existing lower-kebab-case and prefix validation still applies.

The distribution layout is fixed: `src/` and `plugins/` are siblings. Discovery uses Tilia's own module URL, not the page, its base URL, or the caller's module. Moving the whole Tilia directory under a URL prefix works without configuration. The plugin directory is not configurable, and there are no fallback directories. For other locations, use a directly imported definition or an explicit application catalog. Plugin imports follow normal ES module URL rules; Tilia does not rewrite them.

Requested external loaders and unknown external dependencies are imported to obtain metadata. Import evaluates JavaScript but does not invoke setup. The complete required metadata closure is validated and cycles are checked before any newly required setup begins. Setup, Scope ownership, commit, rollback and cleanup then follow the normal runtime. Arbitrary module-evaluation side effects cannot be rolled back. Unused plugin directories are not scanned or imported at startup.

Malformed IDs and unknown `tilia-*` IDs are rejected before directory import. Loader failures report `PLUGIN_RESOLUTION_FAILED` with the URL and cause; invalid default exports or mismatched IDs report `PLUGIN_IMPLEMENTATION_INVALID`. Dependency discovery failures include the dependency path. Failed discovery can be requested again, but native module caching does not guarantee a fresh fetch. Shutdown does not wait for a pending import and prevents late metadata registration or setup.

### Import a definition directly

From a page in the repository root, after creating the example module:

```js
import { createDefaultTiliaApp } from "./src/index.js";
import clickStatus from "./plugins/x-click-status/loader.js";

const app = createDefaultTiliaApp("map", {
  plugins: [[clickStatus, { prefix: "Position" }]],
});
await app.ready;
```

Use the Leaflet CSS/import-map setup and a sized container from the [README](../README.md#basic-usage). The built-in status dependency is available in the default catalog.

You can also install a definition after startup with `await app.use(clickStatus, options)`. Configured plugins accept string IDs, `[definitionOrId, options]`, or `{ plugin: definitionOrId, options }`. String entries read `pluginOptions[id]`; tuple/object entries use their own options without merging that map.

### Register a lazy catalog entry

For nonstandard module locations or explicit lazy metadata, supply an application catalog. This is optional integration, not registration in the official catalog:

```js
import { createDefaultTiliaApp, builtins } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  builtins: [
    ...builtins,
    {
      id: "x-click-status",
      requires: ["tilia-status"],
      load: () => import("./plugins/x-click-status/loader.js"),
    },
  ],
  plugins: [["x-click-status", { prefix: "Position" }]],
});
await app.ready;
```

The `builtins` option supplies the complete catalog, so include `...builtins` to retain the repository entries. `load()` returns an implementation or a module with a default implementation; its `id` must match the metadata and it must have a `setup` function. The official `src/builtins.js` catalog contains only Tilia `tilia-*` plugins. Application catalogs may also contain third-party IDs and take precedence over directory discovery.

Catalog `requires` is authoritative for lazy installation. Direct definitions carry their own dependency metadata. Keep both declarations consistent when publishing a plugin in both forms. Directory-discovered definitions carry their own `requires`, like direct definitions. The fixed convention does not restore the old `pluginUrls`/`pluginLoader` options or migration allowlist.

### Dependencies, options, and removal

Dependencies install before dependents; missing dependencies and cycles reject installation. Automatically installed dependencies receive `{}` options. If a prerequisite needs configuration, list/install it explicitly before the dependent:

```js
await app.use("tilia-status", { position: "bottomright" });
await app.use(clickStatus, { prefix: "Position" });
```

Calling `use` for an already active plugin returns its existing handle; it does not rerun setup or apply new options. Host code owns installation and removal:

```js
const handle = await app.use(clickStatus);
await app.unuse(handle); // A plugin ID also works.
```

The handle is an opaque `{id}`, not a service API. Use `app.hasPlugin(id)` and `app.listPlugins()` to discover active plugins. Installation/removal operations are serialized. Remove dependents before prerequisites; removing a dependent does not automatically remove its dependencies. Domain provider removal can also be blocked by entries or in-progress creation leases.

## 3. Understand setup and PluginContext

Setup may be synchronous or asynchronous. It receives `context`, not the application or runtime. Its result must be one of:

- `undefined`, when context-owned resources cover cleanup;
- a cleanup function;
- an object containing only a `dispose` method.

Cleanup may return a Promise. Do not return a service API from setup; register it through `context.services.provide`. Descriptor-level `destroy`, `dispose`, `stylesheets`, and `optionalRequires` are not supported.

The context exposes these capabilities:

| Capability | Purpose |
| --- | --- |
| `plugin` | Immutable plugin identity (`id`) |
| `scope` | Resource ownership, child lifetimes, cancellation, and guards |
| `lifecycle` | Register setup-only `afterCommit` callbacks |
| `map` | Owned listeners/layers/controls/panes and map operations |
| `services` | Provide, require, optionally obtain, and subscribe to typed services |
| `inputs` | Register input handlers, dispatch input, and observe handler discovery |
| `domains`, `entries`, `selection` | Semantic providers, data operations, and current selection |
| `renderers`, `rendering`, `presentation`, `interactions` | Rendering contributions, display state, presentation handles, and interaction resources |
| `contributions` | Toolbar, layer row, and popup contributions |
| `ui` | Assigned UI surfaces and drop targets |
| `styles` | Shared stylesheet leases |
| `baseMaps` | Register and select base-map definitions |
| `diagnostics` | Report plugin errors through `report(error)` |

These are guarded facades. Do not cache raw internal stores or reach into another renderer's private layers. Semantic queries return snapshots; commands use their required revision checks. See the [semantic API reference](API.md#semantic-and-display-apis).

### Commit and setup failure

Registry contributions are staged during setup. Once setup finishes successfully, the runtime validates and commits them before publishing the plugin as active. If setup or commit fails, its owned effects are rolled back. Physical effects such as listeners or DOM mounts can be acquired during setup, so they still need ownership even before commit.

This is a per-plugin installation boundary. Dependencies that already installed successfully are not automatically removed when a dependent fails. Unowned network requests or page effects cannot be rolled back by the runtime.

For work that must start after successful installation, register `context.lifecycle.afterCommit(callback)` during setup. Its callback must return `void`, and its returned handle has `cancel()` to cancel a pending callback. Callback errors are reported; they do not undo an already committed installation. Returning a Promise or thenable reports a contract violation; its rejection is also observed and reported. Start asynchronous work separately and track it through the owning Scope.

## 4. Register features through typed capabilities

### Services

Use a shared key exported from one contract module. A service key is an identity-bearing object, not a string lookup: independently creating keys with the same `id` does not make them interchangeable.

For example, a custom contract module can export:

```js
import { defineServiceKey } from "../../src/index.js";

export const counterServiceKey = defineServiceKey({
  id: "acme-counter",
  validate: (value) => !!value && typeof value.getCount === "function",
  createFacade({ implementation, assertAvailable }) {
    return {
      getCount() {
        assertAvailable();
        return implementation.getCount();
      },
    };
  },
});
```

Both provider and consumer import that same key. The provider registers `context.services.provide(counterServiceKey, implementation)`; a consumer obtains it with `context.services.require(counterServiceKey)`. Declare the provider's plugin ID in the consumer's `requires` when it is essential. Guard each exposed operation with `assertAvailable()` so cached service facades stop working after either lifetime ends.

For a genuinely optional integration, use `context.services.optional(key)`, which returns `null` when absent, and `context.services.subscribe(key, listener)` to react to availability changes. Reacquire the facade after provider changes; a cached facade belongs to the original provider. Subscribe through the owning context so the subscription is cleaned up with it.

### Input and data

Input handlers register with `context.inputs.register({ id, priority, discovery, recognize, handle })`. `discovery` describes extensions/MIME types for input controls; `recognize(input)` decides whether to claim an input. The single highest-priority claimant handles it; an equal-priority tie rejects with `INPUT_HANDLER_CONFLICT`.

Recognition must be synchronous and side-effect-free: claim an input without parsing the whole file, creating entries, or acquiring presentation resources. Parse in the selected handler. Discovery metadata is for input controls, not proof that a particular file is valid. Unsupported input does not trigger plugin installation; application composition chooses the available handlers.

`handle({input, signal, scope})` receives an invocation lifetime. Check cancellation and plugin authority after asynchronous steps before creating entries. Handler results and errors are preserved by dispatch; cancellation does not imply that previously created semantic entries were rolled back. See the actual [GPX handler](../src/plugins/input/gpx.js) and [JPEG handler](../src/plugins/input/jpeg.js).

Use typed domain keys and commands to create or update data. Input, domain, renderer, and UI are separate roles: installing a domain does not install its file parser or renderer. Register renderers through `context.renderers`, and UI through `context.contributions`; use [the plugin guide](PLUGINS.md#choosing-plugins) to understand the host/contributor combinations.

### Map, UI, and styles

Prefer these owned map operations:

| Method | Ownership / result |
| --- | --- |
| `map.listen(type, callback)` | Guarded listener; returns a `dispose()` handle |
| `map.attachLayer(layer, options)` | Owned layer attachment; returns a `dispose()` handle |
| `map.mountControl(control)` | Owned control attachment; returns a `dispose()` handle |
| `map.createPane({name, band})` | Owned private pane lease for plugin presentation |
| `map.getViewport()`, `fitBounds`, `panTo`, `setView`, `project`, `unproject` | Guarded map reads/operations |

Map listener events are frozen projections (`type`, `latlng`, `layerPoint`, `containerPoint`), not raw Leaflet events. Coordinates use `{lat, lng}`. An attachment can specify a rendering band, or a pane lease owned by its Scope; foreign pane leases reject.

Tilia-managed private panes and shared band panes within the same band stack in the order in which they were first created: later panes appear above earlier panes. Acquiring another lease for an existing pane does not change its stacking order. When the last lease is released, a private pane is detached from the DOM, but reacquiring it reconnects it at its original position relative to other managed panes in that band.

If a managed pane is replaced rather than reconnected, the replacement receives a new creation position. For example, acquiring a private pane while it is being removed on final lease release creates a replacement, even when the plugin requests the same name. Band z-index values remain unchanged, and there is no public numeric `order` option. Tilia does not move or take ownership of standard Leaflet panes or externally owned panes; stacking order relative to those panes at the same z-index is not guaranteed.

`context.ui.mountSurface` supplies an assigned container and a child Scope to its mount callback. Own listeners and temporary resources through that supplied Scope; do not modify unrelated DOM. For layer rows, popup content, and toolbar items, use their contribution hosts rather than assuming another plugin's container exists. The former `context.contributions.settings` entry-section API was removed when Settings became an application-wide panel. Use domain layer rows for entry controls. A plugin can also provide its own panel or toolbar action when the operation needs a separate workflow. The [Photo UI contribution](../src/plugins/ui/photo.js) shows how contributor and host lifetimes are paired.

Load your plugin's stylesheet with `context.styles.use({id, href})`, using an absolute URL such as `new URL("./styles.css", import.meta.url).href` when your plugin supplies that asset. The lease exposes `ready` and `release()`. Matching leases share a stylesheet until the last release; conflicting definitions with the same ID reject. Await `ready` only when your work depends on successful CSS loading.

Use `context.baseMaps.register` for base-map contributions; there is no `app.baseMaps` API. Advanced access through `context.map.advancedLeafletMap()` is borrowed access, not ownership of the Map or another renderer's layers. Prefer owned handles for plugin effects.

### Layers row adapters

Register a row adapter with `context.contributions.layers.register(domainKey, { mount })`. Layers owns the entry card, its visibility and removal controls, and the mount lifetime. The adapter renders domain-specific content into the supplied slots. The existing mount inputs are `container` for the body, `scope` for the current mount, `entry` for the entry at mount time, and `withdraw()` to withdraw the current row without deleting the entry.

| Optional mount input | Use |
| --- | --- |
| `header` | DOM element for the entry heading, including its name and any adapter-provided actions. Use `container` for details. |
| `leading` | DOM element before the host’s visibility checkbox. Use it for an entry disclosure button when needed. |
| `getViewStateScope()` | Returns the host-owned Scope for UI state associated with the current entry and adapter registration. Call it from a live mount. It throws if the mount, entry, or registration is no longer current. |
| `setExpansionHandler(handler)` | Registers or replaces the current mount’s synchronous `(expanded: boolean) => void` callback for **Expand all** and **Collapse all**. Update all supported branches in the row, including those currently hidden by an ancestor. Pass `null` when the row has no expandable content. The setter returns `undefined`. |

The mount Scope ends when the current row is withdrawn, the panel closes, or the adapter registration ends. Use that lifetime for DOM, event listeners, and previews. Layers creates the View State Scope on demand and returns the same Scope across panel remounts for the same entry and adapter registration. Use it for UI state that must survive a remount and for its cleanup. Layers closes it when the entry is removed or cleared, when the adapter registration ends, or when Layers is uninstalled. The bulk handler belongs to the current mount and is released with it.

Adapters can continue using only the existing mount inputs. Rows that do not register a bulk handler and fallback rows do not participate in bulk disclosure. The shared disclosure renderer is an internal helper.

## 5. Own resources with Scope

Every plugin has a root Scope owned by the runtime. Create a child Scope for a shorter operation, panel session, or entry-bound presentation. Child scopes expose `dispose()`; the plugin root is closed by the runtime rather than by plugin code.

| Scope API | Use |
| --- | --- |
| `signal` | Cancellation notification when the Scope closes |
| `alive` | Local ownership state; not a complete application-authority check |
| `assertAlive()` | Reject work after ownership or application authority ends |
| `guard(callback)` | Turn callbacks into no-ops after their authority ends |
| `child({label})` | Create a nested lifetime |
| `defer(disposer, {label, retry})` | Register cleanup before acquiring a resource |
| `track(promise, {label, await, cancel})` | Observe asynchronous work; optionally wait/cancel during close |

For resources outside context-managed APIs, capture cleanup directly:

```js
const job = context.scope.child({ label: "delayed-status" });
let timer;
job.defer(() => clearTimeout(timer), {
  label: "status-timer", retry: "safe",
});
timer = setTimeout(job.guard(() => status.set("Ready")), 1000);
```

This setup fragment assumes `status` was obtained as in the first example. The child is closed with its parent; dispose it earlier when its operation ends. Reserving cleanup before acquisition covers exceptions and reentrant shutdown during acquisition.

Disposers should use captured `dispose`, `unsubscribe`, `release`, timer IDs, or DOM references. During cleanup, operational reads through the context may already reject. Do not look up a new resource or obtain a replacement to clean up an old one.

The default retry policy is `"never"`. Mark a disposer `retry: "safe"` only if repeating a failed, partially completed attempt is safe. A successful disposal record is never rerun. Internally, Scope diagnostics count retained children and cleanup records. Successfully closed children and successful disposals leave those counts, while failed records remain available for diagnostics and eligible retries. Cleanup continues through independent records and reports failures rather than stopping at the first exception.

## 6. Handle asynchronous work

Use a child Scope's signal for cancellation, and check authority again after each `await`. An async callback guarded at entry still needs checks when it resumes. `scope.alive` alone is insufficient: application shutdown can fence operations while a provider Scope remains physically retained for cleanup.

For example, this setup fragment starts a host-supplied HTTP/HTTPS request only after commit and reports its response through the previously obtained status service:

```js
context.lifecycle.afterCommit(() => {
  const job = context.scope.child({ label: "status-request" });
  const work = (async () => {
    try {
      const response = await fetch(options.url, { signal: job.signal });
      job.assertAlive();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      job.assertAlive();
      status.set(text);
    } catch (error) {
      if (!job.signal.aborted) context.diagnostics.report(error);
    } finally {
      await job.dispose();
    }
  })();
  context.scope.track(work, { label: "status-request", await: false });
});
```

Supply and validate `options.url` in your plugin's setup. The `afterCommit` callback returns void; the Promise is tracked separately. Tracking observes settlement but does not make arbitrary work cancellable.

`track` defaults to `await: false`. Use `await: true` only for work whose settlement is required before owned resources can be safely released. An optional `cancel` callback must complete synchronously. Never make cleanup wait for a task that itself waits for that same cleanup to finish.

Abort means permission has ended and cancellation was requested; it does not prove physical release. Required resource preparation/disposer handoffs are awaited, while plain parsing and approved detached acquisitions do not introduce a universal wait barrier. Late success must not recreate effects; late failures remain accounted for even when shutdown has already proceeded.

## 7. Removal, failure, and application destruction

### Cleanup order

Closing a Scope first revokes the whole tree and aborts its signals. It then performs task cancellation, waits for explicitly awaitable work, closes children in reverse creation order, invokes setup-return cleanup, and disposes local records in reverse registration order.

The in-flight close completion is reserved before abort notifications. A child close triggered by the same parent shutdown is joined rather than started again. An earlier failed child cleanup can receive the existing safe retry attempt during parent cleanup. Ordinary repeated close preserves its outcome; explicit safe retry is a separate operation. A disposer must never await its own Scope's close completion.

Do not call application/runtime `use`, `unuse`, or `destroy` from setup or cleanup, including after an asynchronous continuation. Identifiable synchronous calls reject with `PLUGIN_LIFECYCLE_REENTRANT`; asynchronous self-await cannot generally be detected and must be avoided by design.

### Failed installation or removal

Inspect errors' `code`, `cause`, and relevant details rather than treating every error as cancellation. Common installation/removal codes include:

| Code | Meaning |
| --- | --- |
| `PLUGIN_UNKNOWN` | The requested ID has no registered metadata |
| `PLUGIN_DEPENDENCY_MISSING`, `PLUGIN_DEPENDENCY_CYCLE` | Dependency planning failed |
| `PLUGIN_RESOLUTION_FAILED`, `PLUGIN_IMPLEMENTATION_INVALID` | Loading failed or the loaded implementation is invalid |
| `PLUGIN_SETUP_FAILED`, `PLUGIN_COMMIT_FAILED` | Setup or staged commit failed |
| `PLUGIN_HAS_DEPENDENTS` | Active dependents block removal |
| `PLUGIN_TEARDOWN_FAILED`, `PLUGIN_QUARANTINED` | Cleanup is incomplete or the ID cannot be installed |

Guarded extensions and semantic operations have their own errors. A domain removal preflight can reject before teardown starts when provider leases remain. Failed cleanup can quarantine a plugin ID: `use` cannot silently replace it. While the app is live, another `unuse(id)` can attempt existing retry-safe residual cleanup; it does not rerun successful records or guarantee recovery. Do not invent an application retry/reset/diagnostics API from internal runtime helpers.

### Whole-application destruction

Host code calls `await app.destroy()`. The app becomes unusable immediately, pending work is aborted, and entries are removed while their exact providers and required dependencies are retained. Independent cleanup continues after failures; providers blocked by outstanding ownership are not forced free. The owned Leaflet Map is removed last.

Destruction is terminal. Repeated `destroy()` calls from the host share the same completion Promise, including rejection; they do not automatically retry failed cleanup. `APP_CLEANUP_FAILED` retains original failures. After successful cleanup, a fresh app can be constructed on the surviving container. Cleanup failure does not promise immediate container reuse. See [the application API](API.md#construction-and-ownership).

Do not remove the borrowed Map yourself. Map-attached effects end with it, while unrelated page timers/listeners remain their owner's responsibility. Existing Leaflet page-wide infrastructure is distinct from plugin-owned handlers. No new public recovery or privileged cleanup API is provided.

## 8. Choose the right product lifetime

Entry visibility, temporary display suppression, semantic data, and editing sessions have different lifetimes. Match your Scope to the effect rather than treating every effect as part of the renderer.

- **Entry-bound overlays:** The distance markers plugin uses `context.entries.bindPresentationLifetime(entryId, {scope})`. It withdraws synchronously when the entry is logically deleted, and joins cleanup before the final removal notification.
- **Independent editor sessions:** GPX Editor creates a detached draft of the supported GPX document. Source changes/deletion or renderer removal do not end editing or prevent Save Copy. Cancel discards the draft and releases temporary suppression; it never restores a source. App/editor disposal does end the session.
- **Temporary suppression:** editor suppression is separate from persistent entry/track visibility preferences. Release it without rewriting the user's visibility settings.
- **Vendor interaction helpers:** the current editor retains its narrowly approved placement exception. It does not grant other plugins ownership of vendor internals or permission to bypass the ordinary guarded resource model. See the [architecture](ARCHITECTURE.md#ui-overlays-and-session-state).

As an example, the bundled third-party x-gpx-editor plugin treats its vendored polyline as an owned composite and uses the library's public termination and removal methods. Because partial cleanup failures cannot necessarily be retried safely, the integration treats these operations as non-retryable, continues independent cleanup, and reports residual failures. It does not inspect private vendor internals or modify global Leaflet state to recover.

## 9. Verify your plugin

Exercise installation, removal, and installation again; check that listeners, DOM, styles, timers, and requests do not accumulate. Trigger setup failure after a resource is acquired and confirm its cleanup. Test closing a panel, deleting an entry, or destroying the app while asynchronous work is pending, then allow that work to settle and confirm it does not add new effects.

For essential providers, verify dependency removal is blocked while your plugin is active. For optional providers, verify absence and replacement do not leave stale facades in use. If cleanup can fail, verify independent cleanup continues and that retries are safe only where explicitly declared.

See [development workflows](DEVELOPMENT.md) for test/server commands. The [runtime tests](../tests/plugin-runtime.test.js), [Scope tests](../tests/ownership-scope.test.js), and [context tests](../tests/plugin-context.test.js) contain focused examples of the current contracts. Their internal test factories are not alternative public application constructors.

<a id="gpx-symbol-set"></a>

## GPX symbol sets v1

This optional service lets you replace artwork for any of the 310 symbols in the built-in GPX catalog. Waypoint pins and route point signs on the map use the same artwork as the corresponding Layers rows, popups, editor lists, symbol choices, and previews beside the `Symbol` field in the edit dialogs. Track point popups continue to display symbols as text.

Missing or invalid artwork in an external set falls back to the built-in artwork for that symbol. Removing the provider restores the built-in artwork. Missing or unrecognized GPX `sym` values use a display-only default flag. Artwork changes affect presentation only and leave GPX values, normalization, saved data, selection, and edit history unchanged.

Import the key from the same public entry as the application. This example provides a single-color campsite and a two-color bridge to an existing app.

```js
import { gpxSymbolSetKey } from "/src/index.js";

const json = JSON.stringify({
  version: 1, id: "outdoors", name: "Outdoors", author: "Example", license: "MIT",
  icons: [{
    id: "campground", color: "#137458",
    paths: [
      { d: "M2 20L12 4L22 20Z", strokeWidth: 2 },
      { d: "M9 19L12 13L15 19Z", fill: true },
    ],
  }, {
    id: "bridge", color: "#425268",
    paths: [
      { d: "M2 10H22M3 18Q12 4 21 18", strokeWidth: 2.2 },
      { d: "M3 21H21", strokeWidth: 2, color: "#0088AC" },
    ],
  }],
});

await app.use({
  id: "x-outdoors",
  setup(context) {
    context.services.provide(gpxSymbolSetKey, { getSet: () => json });
  },
});
// await app.unuse("x-outdoors");
```

- One optional provider per app. Built-in artwork occupies no registration. Return the same JSON string synchronously from getSet() throughout registration. Remove and register again to replace it. Subscriptions signal availability only.
- A Promise is invalid even if it resolves successfully. Display consumers fall back immediately and handle rejections. They report at most one symbol set diagnostic per registration per app across all subscribers. Registering again starts a new reporting period.
- UTF-8 JSON up to 256 KiB. All envelope fields shown above are required. Set and symbol IDs use 1–64 ASCII letters, digits, hyphens or underscores. Each of name, author and license must be nonblank and at most 256 UTF-16 units. Supply 0–310 icons. Exceptions, oversized payloads, malformed envelopes and unsupported versions revert to the standard set.
- Each icon accepts only id, paths (1–4), and optional color. All entries count toward 310, including duplicates and unknown IDs. Unknown IDs are ignored. Duplicates invalidate all entries for that ID. A missing or invalid icon, even one invalid path, restores the complete built-in artwork for that ID. Other valid overrides still apply.
- Each path accepts d, optional fill (boolean, default false), strokeWidth (default 0 for no stroke, or 0.5–4), and color. Supply a fill, a stroke or both. Paths replace the original array in full and paint in array order on a transparent 24×24 canvas with round caps and joins. Extra attributes, SVG documents, HTML, URLs and CSS are disallowed.
- Colors must match `#RRGGBB` with case-insensitive hexadecimal digits. A path uses its own color, then the icon color if omitted, then the built-in base color for that ID if both are omitted. Built-in path colors are never inherited. Explicit invalid values such as null are errors. A path shares one color for its stroke and fill. Use another path for a contrasting outline.
- Existing monochrome JSON remains valid. Providers may change shapes and colors for every known ID. A blue `flag-red` still has the same canonical name, search terms and GPX value. Providers are responsible for visual clarity and consistency with the names. Forced colors use system-colored silhouettes. Providers cannot add vocabulary or replace the display-only default flag.
- d accepts up to 1024 printable ASCII characters and 128 explicit commands. Start with M/m. Use M L H V C S Q T A Z or lowercase relative forms, with at least one drawing command. Separate decimal numbers with spaces (optional before a sign). No commas, exponents or implicit repeats. Endpoints and controls must remain within 0–24 after relative offsets and reflections. Arc radii are 0–24, rotation within ±360 degrees and flags 0 or 1.
- Validation covers artwork data. Install only trusted executable plugins.

The picker and this table follow the [GPSBabel Garmin Icons](https://www.gpsbabel.org/htmldoc-development/GarminIcons.html) order captured on 2026-12-28 UTC. Read each column from top to bottom, keeping the first occurrence of each name. Category and search filters preserve that order. The initial 24 symbols have no special priority.

For built-in Navaid pairs, the first color is on top and the second is below. White is opaque and the dark outline marks the boundary. This Tilia convention is unsuitable for navigation or interpreting regional IALA marks. Providers may override these colors.

| GPX name | Symbol ID | Built-in base color |
|---|---|---|
| ATV | `atv` | #33475B |
| Airport | `airport` | #245786 |
| Amusement Park | `amusement-park` | #7051A4 |
| Anchor | `anchor` | #007EA6 |
| Anchor Prohibited | `anchor-prohibited` | #C33629 |
| Animal Tracks | `animal-tracks` | #8C5637 |
| Asian Food | `asian-food` | #B45016 |
| Bait and Tackle | `bait-and-tackle` | #197452 |
| Ball Park | `ball-park` | #197452 |
| Bank | `bank` | #33475B |
| Bank, Euro | `bank-euro` | #33475B |
| Bank, Pound | `bank-pound` | #33475B |
| Bank, Yen | `bank-yen` | #33475B |
| Bar | `bar` | #B45016 |
| Beach | `beach` | #007EA6 |
| Beacon | `beacon` | #007EA6 |
| Bell | `bell` | #007EA6 |
| Big Game | `big-game` | #8C5637 |
| Bike Trail | `bike-trail` | #1864BD |
| Blind | `blind` | #197452 |
| Block, Blue | `block-blue` | #1864BD |
| Block, Green | `block-green` | #008564 |
| Block, Red | `block-red` | #CC3942 |
| Blood Trail | `blood-trail` | #C33629 |
| Boat Ramp | `boat-ramp` | #007EA6 |
| Border Crossing (Port Of Entry) | `border-crossing-port-of-entry` | #1864BD |
| Bottom Conditions | `bottom-conditions` | #007EA6 |
| Bowling | `bowling` | #197452 |
| Bridge | `bridge` | #33475B |
| Building | `building` | #33475B |
| Buoy, White | `buoy-white` | #FFFFFF |
| Campground | `campground` | #197452 |
| Car | `car` | #1864BD |
| Car Rental | `car-rental` | #1864BD |
| Car Repair | `car-repair` | #33475B |
| Cemetery | `cemetery` | #33475B |
| Church | `church` | #33475B |
| Circle with X | `circle-with-x` | #33475B |
| Circle, Blue | `circle-blue` | #1864BD |
| Circle, Green | `circle-green` | #008564 |
| Circle, Red | `circle-red` | #CC3942 |
| City (Capitol) | `city-capitol` | #7051A4 |
| City (Large) | `city-large` | #33475B |
| City (Medium) | `city-medium` | #33475B |
| City (Small) | `city-small` | #33475B |
| City Hall | `city-hall` | #7051A4 |
| Civil | `civil` | #7051A4 |
| Coast Guard | `coast-guard` | #007EA6 |
| Contact, Afro | `contact-afro` | #7051A4 |
| Contact, Alien | `contact-alien` | #7051A4 |
| Contact, Ball Cap | `contact-ball-cap` | #7051A4 |
| Contact, Big Ears | `contact-big-ears` | #7051A4 |
| Contact, Biker | `contact-biker` | #7051A4 |
| Contact, Blonde | `contact-blonde` | #A66900 |
| Contact, Bug | `contact-bug` | #7051A4 |
| Contact, Cat | `contact-cat` | #7051A4 |
| Contact, Clown | `contact-clown` | #7051A4 |
| Contact, Dog | `contact-dog` | #7051A4 |
| Contact, Dreadlocks | `contact-dreadlocks` | #7051A4 |
| Contact, Female1 | `contact-female1` | #7051A4 |
| Contact, Female2 | `contact-female2` | #7051A4 |
| Contact, Female3 | `contact-female3` | #7051A4 |
| Contact, Glasses | `contact-glasses` | #7051A4 |
| Contact, Goatee | `contact-goatee` | #7051A4 |
| Contact, Kung-Fu | `contact-kung-fu` | #7051A4 |
| Contact, Panda | `contact-panda` | #7051A4 |
| Contact, Pig | `contact-pig` | #7051A4 |
| Contact, Pirate | `contact-pirate` | #7051A4 |
| Contact, Ranger | `contact-ranger` | #7051A4 |
| Contact, Smiley | `contact-smiley` | #7051A4 |
| Contact, Spike | `contact-spike` | #7051A4 |
| Contact, Sumo | `contact-sumo` | #7051A4 |
| Controlled Area | `controlled-area` | #A66900 |
| Convenience Store | `convenience-store` | #B45016 |
| Cover | `cover` | #197452 |
| Covey | `covey` | #8C5637 |
| Crossing | `crossing` | #33475B |
| Dam | `dam` | #007EA6 |
| Danger Area | `danger-area` | #C33629 |
| Deli | `deli` | #B45016 |
| Department Store | `department-store` | #B45016 |
| Diamond, Blue | `diamond-blue` | #1864BD |
| Diamond, Green | `diamond-green` | #008564 |
| Diamond, Red | `diamond-red` | #CC3942 |
| Diver Down Flag 1 | `diver-down-flag-1` | #C33629 |
| Diver Down Flag 2 | `diver-down-flag-2` | #245786 |
| Dock | `dock` | #007EA6 |
| Dog Pointing | `dog-pointing` | #8C5637 |
| Dog Running | `dog-running` | #8C5637 |
| Dog Sitting | `dog-sitting` | #8C5637 |
| Dog Treed | `dog-treed` | #8C5637 |
| Dog Unknown | `dog-unknown` | #8C5637 |
| Dot, White | `dot-white` | #FFFFFF |
| Drinking Water | `drinking-water` | #007EA6 |
| Dropoff | `dropoff` | #007EA6 |
| Elevation point | `elevation-point` | #8C5637 |
| Event Cache | `event-cache` | #8C5637 |
| Exit | `exit` | #1864BD |
| Exit without services | `exit-without-services` | #33475B |
| Fast Food | `fast-food` | #B45016 |
| Favorite | `favorite` | #CC3942 |
| Ferry | `ferry` | #007EA6 |
| First approach fix | `first-approach-fix` | #245786 |
| Fishing Area | `fishing-area` | #007EA6 |
| Fishing Hot Spot Facility | `fishing-hot-spot-facility` | #007EA6 |
| Fitness Center | `fitness-center` | #197452 |
| Flag | `flag` | #33475B |
| Flag, Blue | `flag-blue` | #1864BD |
| Flag, Green | `flag-green` | #008564 |
| Flag, Red | `flag-red` | #CC3942 |
| Food Source | `food-source` | #B45016 |
| Forest | `forest` | #197452 |
| Funicular | `funicular` | #1864BD |
| Furbearer | `furbearer` | #8C5637 |
| Gambling/casino | `gambling-casino` | #7051A4 |
| Gas Station | `gas-station` | #33475B |
| Geocache | `geocache` | #8C5637 |
| Geocache Found | `geocache-found` | #197452 |
| Geographic place name, Man-made | `geographic-place-name-man-made` | #33475B |
| Geographic place name, land | `geographic-place-name-land` | #8C5637 |
| Geographic place name, water | `geographic-place-name-water` | #007EA6 |
| Ghost Town | `ghost-town` | #8C5637 |
| Glider Area | `glider-area` | #245786 |
| Golf Course | `golf-course` | #197452 |
| Ground Transportation | `ground-transportation` | #1864BD |
| Heliport | `heliport` | #245786 |
| Horn | `horn` | #A66900 |
| Hospital, Euro | `hospital-euro` | #C33629 |
| Hotel | `hotel` | #7051A4 |
| House | `house` | #8C5637 |
| Hunting Area | `hunting-area` | #8C5637 |
| Ice Skating | `ice-skating` | #007EA6 |
| Information | `information` | #1864BD |
| Intersection | `intersection` | #33475B |
| Intl freeway hwy | `intl-freeway-hwy` | #1864BD |
| Intl national hwy | `intl-national-hwy` | #197452 |
| Italian food | `italian-food` | #B45016 |
| Large Ramp intersection | `large-ramp-intersection` | #1864BD |
| Large exit without services | `large-exit-without-services` | #33475B |
| Letter A, Blue | `letter-a-blue` | #1864BD |
| Letter A, Green | `letter-a-green` | #008564 |
| Letter A, Red | `letter-a-red` | #CC3942 |
| Letter B, Blue | `letter-b-blue` | #1864BD |
| Letter B, Green | `letter-b-green` | #008564 |
| Letter B, Red | `letter-b-red` | #CC3942 |
| Letter C, Blue | `letter-c-blue` | #1864BD |
| Letter C, Green | `letter-c-green` | #008564 |
| Letter C, Red | `letter-c-red` | #CC3942 |
| Letter D, Blue | `letter-d-blue` | #1864BD |
| Letter D, Green | `letter-d-green` | #008564 |
| Letter D, Red | `letter-d-red` | #CC3942 |
| Letterbox Cache | `letterbox-cache` | #8C5637 |
| Levee | `levee` | #007EA6 |
| Library | `library` | #7051A4 |
| Light | `light` | #A66900 |
| Live Theater | `live-theater` | #7051A4 |
| Localizer Outer Marker | `localizer-outer-marker` | #245786 |
| Locationless (Reverse) Cache | `locationless-reverse-cache` | #8C5637 |
| Lodge | `lodge` | #8C5637 |
| Lodging | `lodging` | #7051A4 |
| Man Overboard | `man-overboard` | #C33629 |
| Marina | `marina` | #007EA6 |
| Medical Facility | `medical-facility` | #C33629 |
| Micro-Cache | `micro-cache` | #8C5637 |
| Mile Marker | `mile-marker` | #33475B |
| Military | `military` | #33475B |
| Mine | `mine` | #8C5637 |
| Missed approach point | `missed-approach-point` | #245786 |
| Movie Theater | `movie-theater` | #7051A4 |
| Multi-Cache | `multi-cache` | #8C5637 |
| Museum | `museum` | #7051A4 |
| Navaid, Amber | `navaid-amber` | #A66900 |
| Navaid, Black | `navaid-black` | #182435 |
| Navaid, Blue | `navaid-blue` | #1864BD |
| Navaid, Green | `navaid-green` | #008564 |
| Navaid, Green/Red | `navaid-green-red` | #008564 |
| Navaid, Green/White | `navaid-green-white` | #008564 |
| Navaid, Orange | `navaid-orange` | #BE4C09 |
| Navaid, Red | `navaid-red` | #CC2941 |
| Navaid, Red/Green | `navaid-red-green` | #CC2941 |
| Navaid, Red/White | `navaid-red-white` | #CC2941 |
| Navaid, Violet | `navaid-violet` | #7051A4 |
| Navaid, White | `navaid-white` | #FFFFFF |
| Navaid, White/Green | `navaid-white-green` | #FFFFFF |
| Navaid, White/Red | `navaid-white-red` | #FFFFFF |
| Non-directional beacon | `non-directional-beacon` | #245786 |
| Null | `null` | #576B80 |
| Number 0, Blue | `number-0-blue` | #1864BD |
| Number 0, Green | `number-0-green` | #008564 |
| Number 0, Red | `number-0-red` | #CC3942 |
| Number 1, Blue | `number-1-blue` | #1864BD |
| Number 1, Green | `number-1-green` | #008564 |
| Number 1, Red | `number-1-red` | #CC3942 |
| Number 2, Blue | `number-2-blue` | #1864BD |
| Number 2, Green | `number-2-green` | #008564 |
| Number 2, Red | `number-2-red` | #CC3942 |
| Number 3, Blue | `number-3-blue` | #1864BD |
| Number 3, Green | `number-3-green` | #008564 |
| Number 3, Red | `number-3-red` | #CC3942 |
| Number 4, Blue | `number-4-blue` | #1864BD |
| Number 4, Green | `number-4-green` | #008564 |
| Number 4, Red | `number-4-red` | #CC3942 |
| Number 5, Blue | `number-5-blue` | #1864BD |
| Number 5, Green | `number-5-green` | #008564 |
| Number 5, Red | `number-5-red` | #CC3942 |
| Number 6, Blue | `number-6-blue` | #1864BD |
| Number 6, Green | `number-6-green` | #008564 |
| Number 6, Red | `number-6-red` | #CC3942 |
| Number 7, Blue | `number-7-blue` | #1864BD |
| Number 7, Green | `number-7-green` | #008564 |
| Number 7, Red | `number-7-red` | #CC3942 |
| Number 8, Blue | `number-8-blue` | #1864BD |
| Number 8, Green | `number-8-green` | #008564 |
| Number 8, Red | `number-8-red` | #CC3942 |
| Number 9, Blue | `number-9-blue` | #1864BD |
| Number 9, Green | `number-9-green` | #008564 |
| Number 9, Red | `number-9-red` | #CC3942 |
| Oil Field | `oil-field` | #33475B |
| Open 24 Hours | `open-24-hours` | #1864BD |
| Oval, Blue | `oval-blue` | #1864BD |
| Oval, Green | `oval-green` | #008564 |
| Oval, Red | `oval-red` | #CC3942 |
| Parachute Area | `parachute-area` | #245786 |
| Park | `park` | #197452 |
| Parking Area | `parking-area` | #1864BD |
| Parking, Euro | `parking-euro` | #1864BD |
| Parking, Euro Pay | `parking-euro-pay` | #245786 |
| Parking, Pay | `parking-pay` | #1864BD |
| Pharmacy | `pharmacy` | #008564 |
| Picnic Area | `picnic-area` | #197452 |
| Pin, Blue | `pin-blue` | #1864BD |
| Pin, Green | `pin-green` | #008564 |
| Pin, Red | `pin-red` | #CC3942 |
| Pizza | `pizza` | #B45016 |
| Police Station | `police-station` | #1864BD |
| Post Office | `post-office` | #B45016 |
| Private Field | `private-field` | #245786 |
| Puzzle Cache | `puzzle-cache` | #8C5637 |
| RV Park | `rv-park` | #197452 |
| Radio Beacon | `radio-beacon` | #245786 |
| Railway | `railway` | #245786 |
| Ramp intersection | `ramp-intersection` | #1864BD |
| Rectangle, Blue | `rectangle-blue` | #1864BD |
| Rectangle, Green | `rectangle-green` | #008564 |
| Rectangle, Red | `rectangle-red` | #CC3942 |
| Reef | `reef` | #007EA6 |
| Residence | `residence` | #7051A4 |
| Restaurant | `restaurant` | #B45016 |
| Restricted Area | `restricted-area` | #C33629 |
| Restroom | `restroom` | #7051A4 |
| Sad Face | `sad-face` | #33475B |
| Scales | `scales` | #33475B |
| Scenic Area | `scenic-area` | #197452 |
| School | `school` | #7051A4 |
| Seafood | `seafood` | #007EA6 |
| Seaplane Base | `seaplane-base` | #007EA6 |
| Shipwreck | `shipwreck` | #33475B |
| Shopping Center | `shopping-center` | #B45016 |
| Short Tower | `short-tower` | #33475B |
| Shower | `shower` | #007EA6 |
| Ski Resort | `ski-resort` | #1864BD |
| Skiing Area | `skiing-area` | #1864BD |
| Skull and Crossbones | `skull-and-crossbones` | #33475B |
| Small City | `small-city` | #8C5637 |
| Small Game | `small-game` | #8C5637 |
| Soft Field | `soft-field` | #197452 |
| Square, Blue | `square-blue` | #1864BD |
| Square, Green | `square-green` | #008564 |
| Square, Red | `square-red` | #CC3942 |
| Stadium | `stadium` | #197452 |
| State Hwy | `state-hwy` | #1864BD |
| Steak | `steak` | #B45016 |
| Street Intersection | `street-intersection` | #33475B |
| Stump | `stump` | #8C5637 |
| Summit | `summit` | #8C5637 |
| Swimming Area | `swimming-area` | #007EA6 |
| TACAN | `tacan` | #245786 |
| Tall Tower | `tall-tower` | #33475B |
| Telephone | `telephone` | #33475B |
| Tide/Current Prediction Station | `tide-current-prediction-station` | #007EA6 |
| Toll Booth | `toll-booth` | #1864BD |
| TracBack Point | `tracback-point` | #007EA6 |
| Trail Head | `trail-head` | #197452 |
| Tree Stand | `tree-stand` | #197452 |
| Treed Quarry | `treed-quarry` | #197452 |
| Triangle, Blue | `triangle-blue` | #1864BD |
| Triangle, Green | `triangle-green` | #008564 |
| Triangle, Red | `triangle-red` | #CC3942 |
| Truck | `truck` | #33475B |
| Truck Stop | `truck-stop` | #1864BD |
| Tunnel | `tunnel` | #33475B |
| U Marina | `u-marina` | #007EA6 |
| U stump | `u-stump` | #007EA6 |
| US hwy | `us-hwy` | #1864BD |
| Ultralight Area | `ultralight-area` | #245786 |
| Unknown Cache | `unknown-cache` | #8C5637 |
| Upland Game | `upland-game` | #8C5637 |
| VHF Omni-range | `vhf-omni-range` | #245786 |
| VOR-DME | `vor-dme` | #245786 |
| VOR/TACAN | `vor-tacan` | #245786 |
| Virtual cache | `virtual-cache` | #8C5637 |
| Water Hydrant | `water-hydrant` | #C33629 |
| Water Source | `water-source` | #007EA6 |
| Waterfowl | `waterfowl` | #007EA6 |
| Waypoint | `waypoint` | #7051A4 |
| Webcam Cache | `webcam-cache` | #8C5637 |
| Weed Bed | `weed-bed` | #197452 |
| Winery | `winery` | #7051A4 |
| Wrecker | `wrecker` | #33475B |
| Zoo | `zoo` | #8C5637 |
