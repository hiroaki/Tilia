# OpenTopoMap base map

[日本語](README.ja.md)

`x-opentopomap-base-maps` adds [OpenTopoMap](https://opentopomap.org/about) to Tilia's base-map registry. It does not require any other plugins.

## Installation and use

Add the plugin and the base-map selector to a map configured according to the [root README](../../README.md#basic-usage):

```js
const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-base-maps-control", "x-opentopomap-base-maps"],
});
await app.ready;
```

To add it to an existing app, use `await app.use("x-opentopomap-base-maps")`. Registration alone does not change the selected map. Use the base-map selector to switch to OpenTopoMap.

## Registered map

| ID | Selector label | Description |
| --- | --- | --- |
| `opentopomap` | OpenTopoMap | Topographic map |

The definition is visible in the selector by default. The plugin has no plugin-specific options. Use the common `baseLayerOverrides` application option with the ID `opentopomap`; see [base maps](../../docs/PLUGINS.md#base-maps) for configuration and initial-selection constraints.

Loading tiles requires access to the OpenTopoMap tile service. The map displays the provider's attribution (map data: OpenStreetMap contributors and SRTM; map style: OpenTopoMap, CC BY-SA). Check the provider's coverage and use conditions.

Try the plugin in the [viewer sample](../../samples/viewer/index.html).
