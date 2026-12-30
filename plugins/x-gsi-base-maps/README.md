# GSI base maps

[日本語](README.ja.md)

`x-gsi-base-maps` adds tiled maps from the Geospatial Information Authority of Japan (GSI) to Tilia's base-map registry. It does not require any other plugins.

## Installation and use

Add the plugin and the base-map selector to a map configured according to the [root README](../../README.md#basic-usage):

```js
const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-base-maps-control", "x-gsi-base-maps"],
});
await app.ready;
```

To add it to an existing app, use `await app.use("x-gsi-base-maps")`. Registration alone does not change the selected map. Use the base-map selector to switch maps.

## Registered maps

| ID | Selector label | Description |
| --- | --- | --- |
| `gsi-std` | GSI Standard | Standard map |
| `gsi-pale` | GSI Pale | Pale map |

Both definitions are visible in the selector by default. The plugin does not expose plugin-specific options. Adjust definitions by ID using the common `baseLayerOverrides` application option; see [base maps](../../docs/PLUGINS.md#base-maps) for configuration and initial-selection constraints.

Tile images come directly from GSI's tile service. Loading the tiles requires network access to GSI's service. The map displays GSI attribution. See [GSI tile information](https://maps.gsi.go.jp/development/ichiran.html) for coverage and use conditions.

Try the plugin in the [viewer sample](../../samples/viewer/index.html).
