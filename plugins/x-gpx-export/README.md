# GPX Export

[日本語](README.ja.md)

`x-gpx-export` downloads selected data types from a registered Tilia GPX entry as a local GPX file. It works independently of GPX Editor.

## Installation

The plugin requires `tilia-gpx-domain`, `tilia-panel`, and `tilia-toolbar`. Tilia installs these dependencies automatically. File input, map rendering, status display, and editing are separate choices. Set up the map as in the [root README](../../README.md#basic-usage), then configure the app:

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-gpx-input", "tilia-gpx-renderer", "tilia-file-import", "x-gpx-export"],
  pluginOptions: {
    "x-gpx-export": { creator: "Tilia" },
  },
});
await app.ready;
```

Add it to an existing app with `await app.use("x-gpx-export")`. To export edited data, also enable [GPX Editor](../x-gpx-editor/README.md).

## Configuration

| Option | Meaning |
| --- | --- |
| `creator` | GPX `creator` attribute in the output. Default: `"Tilia"` |
| `position`, `priority`, `edgePolicy`, `rank` | Shared toolbar placement and ordering options; see [control placement](../../docs/PLUGINS.md#control-placement) |

## Usage

Open **GPX export**, choose a GPX entry under **Layer**, and use **Include** to select **Waypoints**, **Routes**, and **Tracks**. You can select entries hidden on the map. **Export GPX** downloads the selected data from the latest registered version of the entry when you click it. To export an edited draft, use **Save Copy** first, then choose the new entry.

All three types are selected by default. Closing and reopening the panel retains the chosen entry and the type selections. Your choice of data types is also retained when switching entries. A type with a count of zero appears checked and disabled. When that type becomes available again, its previous selection applies. Reinstalling the plugin restores the default selections.

## Output

You can download a file even if the GPX entry is empty or you clear all available types. **Export GPX** is disabled only when no GPX entry is available for export. The file retains supported metadata and the structure of the included data, including empty routes, tracks, and segments.

The downloaded GPX writes a longitude of `+180` as `-180`. When the file contains at least one point, its metadata includes `bounds` calculated from the minimum and maximum latitude and longitude of all points in the file, using the output longitudes. The same calculation applies across the antimeridian. Files with no points omit `bounds`.

The file includes only fields supported by Tilia's GPX model. Arbitrary XML extensions and unsupported attributes are not preserved. Supported `sym` values, such as waypoint and route point symbols, are exported, but artwork and display settings are not added to GPX. The source entry is not changed.

Export requires text valid in XML and timestamps that can be represented in ISO format. See the [GPX data and commands API](../../docs/API.md#gpx-data-and-commands) for the supported data model. Reimporting a downloaded file is subject to the app's [configured input limits](../../docs/API.md#gpx-input-limits).
