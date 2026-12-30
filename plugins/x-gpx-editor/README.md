# GPX Editor

[日本語](README.ja.md)

GPX Editor (`x-gpx-editor`) edits tracks, routes, their points, and waypoints in an independent GPX draft. Save Copy registers the edited document as a new GPX entry.

Use it for focused corrections and cleanup. By default, only a limited number of points around the location you click, within one segment, are available for editing at a time. Try the [editor sample](../../samples/editor/localhost.html) through a web server.

## Enable the editor

The plugin requires `tilia-gpx-domain`, `tilia-panel`, and `tilia-toolbar`; Tilia installs those dependencies automatically. File loading, track display, status messages, and export are separate features.

Set up the map and browser dependencies as shown in the [README](../../README.md#basic-usage), then use the following configuration to enable file input, track display, editing, and GPX download:

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: [
    "tilia-gpx-input", "tilia-gpx-renderer", "tilia-file-import",
    "tilia-status", "x-gpx-editor", "x-gpx-export",
  ],
  pluginOptions: {
    "x-gpx-editor": { editablePointRadius: 100 },
  },
});
await app.ready;
```

The import assumes a host page in the repository root. Deploy both `src/` and `plugins/`, preserving their relative paths. The editor loads its own styles and editing tools; no additional editor import-map entry is needed.

`tilia-status` is optional but displays session and save messages. `x-gpx-export` is optional: **Save Copy** adds an entry to the app; it does not download a file. See [GPX Export](../x-gpx-export/README.md) for the file workflow. Add `tilia-layers`, `tilia-gpx-ui`, and `tilia-map-selection-presenter` if you also want viewer layer controls and visual feedback for selected map features. See the [plugin guide](../../docs/PLUGINS.md) for combinations.

### Configuration

| Option | Meaning |
| --- | --- |
| `editablePointRadius` | Default `100`; number of neighboring points on each side of the nearest point, within the current segment |
| `position`, `priority`, `edgePolicy`, `rank` | Shared toolbar placement/order settings; see [control placement](../../docs/PLUGINS.md#control-placement) |

Set `editablePointRadius` to a nonnegative integer or `Infinity`. The default value of `100` makes up to 201 existing points available for editing: the point nearest to the location you click and up to 100 points on either side, limited to the current segment. This setting counts neighboring points, not distance in meters or pixels. Setting it to `Infinity` makes all points in the segment available for editing, but may reduce performance on large tracks.

## Basic workflow

1. Load a GPX file.
2. Open **GPX Editor**, choose the GPX source, and select **Start Edit**.
3. In **Tracks**, click a draft track line (or the circle for a single-point segment) near the correction to show point markers for editing.
4. Change track point positions or values. Open **Waypoints** to make waypoint changes in the same session. Use **Undo** and **Redo** as needed.
5. Select **Save Copy** to add the edited entry, or **Cancel** to discard the draft.
6. To download a saved entry, open **GPX export**, choose that entry, and select **Export GPX**.

## Starting an editing session

Before a session starts, selecting a GPX document or one of its features on the map or in Layers selects that document as the editor source. The source picker is visible before editing. During a session, the session card shows the draft name and editing controls, and selecting another feature does not switch to a different draft.

**Start Edit** copies the entire supported GPX document into an independent draft. The editor temporarily suppresses the source document’s map drawing, including its selection presentation and distance markers. It displays all track segments that contain points, along with all waypoints and routes in the draft, including features hidden in the source. Segments stay separate. Waypoints appear as markers, and routes use numbered points and dashed lines where they have multiple points. The tabs are **Waypoints**, **Routes**, and **Tracks**, with **Waypoints** selected when the editor first opens.

Layers continues to manage the registered GPX entries. If you change the source data or its visibility during editing, those changes are reflected on the map when the session ends. The draft keeps its own data and map layers through source changes, renderer changes, and panel closure.

**Create new GPX** opens an empty draft, even when no GPX entries are loaded. The draft initially has the name `Untitled.gpx`. **Cancel** discards the draft before any entry is created.

Once editing starts, changes to or deletion of the source entry do not change the draft or prevent **Save Copy**. Editing and Undo/Redo remain available even if the GPX renderer plugin is removed. Removing the editor plugin or shutting down the application ends the session. **Close** keeps the session, selected tab, and any pending cell edit so you can continue when you reopen the panel.

Click a draft line to edit points near that location. This is called local point editing: the editor shows markers for nearby points, selects the point nearest to where you clicked, and displays its values in the editor panel's selected-point inspector. Clicking another location on a draft line changes which points have editing markers and selects the nearest point. Clicking a different draft track or segment switches editing to that segment. Clicking the map background ends local point editing for a map selection. If you selected a range using Start and Count, that range and its editing handles remain active.

A segment containing only one point is displayed as a filled circle. Clicking the circle selects that point for local point editing and replaces the circle with an editing marker. When local point editing ends, the circle reappears at the point's current position.

## Switching editor tabs

**Waypoints** is the initial tab. The map shows the full draft in all three tabs. Return to Tracks and click a draft segment to select points and resume editing.

Switching tabs applies a valid pending cell edit. An invalid value keeps the current tab open and the field focused until you correct it or press **Escape**. Switching clears the local track-point selection and ends unfinished map gestures.

The GPX source menu, **Start Edit**, **Create new GPX**, **Save Copy**, **Cancel**, **Undo**, and **Redo** are shared. The tabs use one draft and one history. Undo and Redo update the shape on the map from any tab and keep the active tab. Closing and reopening the panel during a session keeps the active tab and Track, Segment, and Route selection.

## Editing tracks and segments

In **Tracks**, **Add Track** creates a short diagonal near the map center with one segment and two points. The usual span is 64 pixels horizontally and 36 vertically. It shrinks or shifts inward when the visible part of the base world is small or near its edge. The map moves to the equivalent view in the base world only when the current view cannot fit the track there. The new track and segment are selected. Click the line to show point editing handles.

The new track name is `Track #n`, where `n` is the current track count plus one. Point elevation and time start unset. Undo and Redo reuse the original name and coordinates.

**Edit Track** changes the selected track's name and description together. Blank attributes are omitted and unnamed tracks appear as `(Untitled)` in the selector. **Delete Track** removes the selected track and its segments.

Choose **Draft track** and **Draft segment** to select a segment, including an empty one. The editor displays the total number of points in that segment. Selecting a different track or segment ends local point editing and clears the point selection. Clicking a segment on the map selects it in both menus and opens local point editing.

**Add Segment** appends and selects a segment with the same two-point placement used by **Add Track**. **Delete Segment** removes the segment and its points and selects the next segment, or the previous one if the deleted segment was last. The track remains available when it has no segments. Undo and Redo preserve IDs, attributes, and order.

## Editing waypoints

In **Waypoints**, click a row number, a **Sym** cell, or a map marker to select a waypoint. Click the Name, Lat, or Lon cell to edit it. Press **Enter** or move focus away to apply the value. Press **Escape** to cancel. Correct or cancel an invalid cell before using other editing or history controls.

- **Add Waypoint** places and selects a new marker at the map center. The new waypoint is named `Waypoint #n`, where `n` is the current waypoint count plus one. Other optional fields start empty. Near the antimeridian the marker is placed on the visible edge of the base world if needed. If that edge is out of view, the editor moves to the equivalent base-world view.
- Drag the selected marker to move it. Releasing it records one history operation. Switching tabs or closing the panel cancels an unfinished drag.
- Choose **Edit** or double-click the row number or map marker to open the details dialog. Edit the name, latitude, longitude, elevation, local date and time, multiline description, and symbol. **OK** records all changes as one operation. **Cancel**, **Escape**, and closing the panel discard the dialog's pending changes.
- **Delete** removes the selected waypoint. Undo restores its position in the list and all its attributes. The session stays open after the last waypoint is deleted.

Waypoint coordinate edits accept finite values, with latitude from −90 to 90 and longitude from −180 up to, but excluding, 180. The date/time input uses the browser’s local timezone at one-second resolution. Existing timestamps keep their millisecond precision when the time field is left unchanged.

## Editing routes

Choose a route in **Draft route**, then click a row number, a **Sym** cell, or a numbered marker on the map to select a point. The list and map share the same point selection. Empty routes remain available in the selector.

- **Add Route** creates and selects a route with one point near the map center. **Add Point** appends and selects a point in the current route. New names use the current count plus one. Elevation, time and other optional fields start unset.
- **Edit Route** opens a dialog for editing the route's name and description. Choose **Edit Point** or double-click a row number or a map marker on the active route to open the same fields as the waypoint details dialog. **OK** records the changes as one operation. **Cancel**, **Escape**, and closing the editor panel discard pending dialog values.
- Click a Name, Lat, or Lon cell to edit it. **Enter** or moving focus applies a valid value. **Escape** cancels the cell edit. Correct or cancel invalid input before switching routes or performing another edit. Closing the panel preserves the pending cell.
- Drag the selected point marker to move it. The dashed line follows during the gesture. Releasing the marker records one coordinate change. Changing routes or tabs, closing the panel, or starting a pinch cancels the preview.
- **Move Up** and **Move Down** change the point order, keeping the point selected. **Delete Point** leaves its route available even when the last point is removed. **Delete Route** removes the selected route and all its points. Use the shared **Undo** and **Redo** controls to replay these edits.

The GPX domain's Advisory Limits determine when **Add Route** and **Add Point** are disabled. Existing data can still be edited, reordered, deleted, restored with Undo/Redo, and saved.

## Editing waypoint and route point symbols

Tilia includes artwork for 310 standard GPX symbol names; see the [built-in display guide](../../docs/PLUGINS.md#gpx-symbols) for presentation and the external artwork service. In **Waypoints** and **Routes**, filter symbols by category and search within it by English name. Both filters preserve the [fixed GPSBabel order](../../docs/PLUGIN-OPERATIONS.md#gpx-symbol-set). Enter in the search field chooses the first match. Use the arrow keys to move between results and Tab to leave the list. Choose a symbol to use its official English name, type a custom value, or choose **Clear** to remove the symbol.

- **In the details dialog**, click the preview button beside **Symbol** to open the picker, or type directly in the field. Choosing a symbol or clearing it updates the field and preview. Choose **OK** to apply all changes together or **Cancel** to discard them.
- **In the list**, double-click the **Sym** cell or focus it and press **F2**. On a touchscreen, tap the symbol to select the point, then tap it again. Choose **Apply** or press **Enter** in the value field to apply just the symbol change. Press **Escape** to discard the pending change.

After applying a symbol edit, save the draft with **Save Copy**; use GPX Export to download the saved entry. Missing and unrecognized symbols use a display-only default flag. Editing other fields leaves the original symbol value intact, including its capitalization and any embedded line breaks.

## Editing individual points

| Action | Result |
| --- | --- |
| Drag an existing point marker | Move the point |
| Drag a smaller midpoint marker | Insert a point at the drop location |
| Right-click a point marker (or use your device’s context-menu gesture) | Delete the point |
| Click a point marker | Select it and show its inspector values |

**Add Point** below the Tracks table appends one point at the map center to the selected segment, including an empty segment. The editor selects the new point and shows only its row. At a duplicate coordinate, the new point remains editable and deletable in the table even if the map handles represent other points.

Clicking a midpoint alone does not insert or select a point. New points start without elevation or timestamps; enter those values in the inspector if needed. They are not interpolated automatically.

`editablePointRadius` determines which points receive editing markers. Click another location on the draft to edit points beyond that range.

Dragging an unselected point preserves the existing selection. Dragging a selected point updates its inspector values and selection ring after the drag finishes; rings do not follow continuously during the drag.

## Selecting multiple points

Choose a segment and enter a 1-based point number in **Start** and a number of points in **Count**. Press **Select** to select that range in segment order. For an entire segment, enter 1 and the segment's total point count. Selecting a range shows a ring for each selected point and opens map editing around the middle of the range. An even count can expose one additional handle at the end of the range. The rings and inspector show which points **Delete points** will remove. You can use **Select area** with the current handles, or click a draft line to start editing around that location again. Closing and reopening keeps the range inputs, the current page, and map editing. Choosing a different segment resets both inputs to 1.

Inserting or deleting a vertex on the map clears the form selection for that segment, so the previous range can no longer be deleted as a group. Map editing continues and **Start** and **Count** keep their values for reselection. Undo and Redo also clear the form selection when they change the segment's point count or remove the segment. Editing coordinates or other point attributes keeps the selection.

**Select area** requires active local point editing:

1. Click **Select area** to enter selection mode. Map dragging is temporarily disabled.
2. Drag with the primary mouse button to draw a rectangle.
3. Release to select eligible points inside it.

Selection is limited to points with editing markers in the current segment. Other points inside the rectangle are ignored. A successful selection replaces the previous selection and exits selection mode; selected points appear as rings and inspector rows.

An empty rectangle leaves the previous selection unchanged and keeps selection mode active for another attempt. Press **Escape** or select **Select area** again to cancel the mode without changing the selection. Ending the mode restores the map's previous dragging state.

Individual point clicks replace the selection; you cannot add individual points to or remove them from the current selection. Multiple points can be inspected or deleted together, but their values cannot be assigned in bulk.

## Selected-point inspector

The inspector lists selected points in their order along the segment. It displays up to 100 at a time. **Previous** and **Next** change the displayed page while keeping the entire selection. A valid pending cell is applied before paging or selecting a new range. Correct an invalid cell or press **Escape** to discard it before continuing. **Tab** and **Shift+Tab** move through the cells on the current page. At the page boundary they move focus outside the table.

Select a cell to edit one value. The focused row is highlighted, along with its point ring for selections made on the map.

| Field | Meaning |
| --- | --- |
| **Lat** | Latitude in degrees |
| **Lon** | Longitude in degrees |
| **Ele** | Elevation in meters; may be cleared |
| **Time** | Date/time edited in the browser's local timezone; may be cleared |

Press **Enter** to apply a valid value and return to the cell button, or **Escape** to discard the pending edit and return to the button. In all three tables, **Tab** and **Shift+Tab** apply a valid value and immediately open the next or previous editable cell, across rows. At either end of a table, focus moves to the next available control outside it. Clicking another cell also applies a valid edit before opening that cell. Invalid input remains highlighted and is not applied or added to the undo history. Latitude/longitude require finite numeric values; saved data must also satisfy GPX geographic coordinate ranges. An invalid open cell prevents **Save Copy** from proceeding.

When a cell is not being edited, the inspector displays rounded coordinates and elevation values, and the date and time in the browser’s local timezone. Editing a cell shows the stored numeric precision or full local date/time; leaving an input unchanged preserves the stored precision and timestamp. Timestamps are stored as Unix milliseconds, and local time interpretation follows the browser's timezone.

## Deleting selected points

**Delete 1 point** or **Delete N points** deletes the entire selection across all pages as one undoable action, then clears the point selection. Right-clicking an editing handle deletes that point. Both operations keep the segment and track, even after their final point is deleted. **Undo** restores the deleted points in their original order. Click a restored line or single-point circle to restart local editing.

## Undo and Redo

Undo and Redo cover GPX entry names and Track, Segment, Point, Waypoint, and Route edits in one chronological history. Changing the selection or focus is not undoable. Undo/Redo can retain selected points that are still available for editing, but do not restore a cleared selection. Making a new edit after Undo clears the Redo history.

The Undo button is enabled when an edit can be undone, and Redo when an undone edit can be reapplied. Shortcuts work while keyboard focus is in the map and outside a form input:

| Shortcut | Action |
| --- | --- |
| Ctrl+Z / Command+Z | Undo |
| Ctrl+Shift+Z / Command+Shift+Z | Redo |
| Ctrl+Y | Redo |

## Saving or cancelling

**Save Copy** applies any valid unfinished inspector edit, hides the editing markers, and creates a new visible GPX entry in the app. Successful creation ends the session and removes the draft display. You can save an empty draft or a draft without edits. Starting an edit initializes the draft name with ` (edited)` before a final `.gpx` extension, for example `walk (edited).gpx`. An empty draft starts as `Untitled.gpx`. Use the edit icon next to the name to rename the copy. **Save Copy** uses the current draft name exactly. GPX metadata has its own name and remains independent of the entry name.

**Save Copy** includes the entire draft, including hidden features and empty tracks, segments, or routes supported by the GPX model. It preserves document metadata (name, description, and time), track and route names and descriptions, and point coordinates, elevation, time, name, description, and symbol. The new entry uses the GPX provider's default display settings.

The draft preserves the fields supported by Tilia's GPX model. Arbitrary XML extensions and unsupported fields are outside that model. Export requires text valid in XML and timestamps that can be represented in ISO format. A saved or exported copy is subject to the [configured GPX input limits](../../docs/API.md#gpx-input-limits) if imported again.

Saving does not modify or recreate the source. If saving fails, the draft remains available. Check the status message or browser console for details. You can resume editing or retry Save Copy. During a pending save, editing, Undo/Redo, and another save are disabled; **Cancel** remains available.

**Cancel** ends the session and discards the draft. It never restores an earlier version of the source or recreates a deleted source. If a save is pending, cancelling before the new entry is added prevents its creation; cancelling after it has been added does not remove it.

When the session ends, the original entry, if it still exists, is displayed according to its current visibility settings. Those settings may have changed while the draft was open. In Layers, the route connecting-line toggle controls the original entry, not the draft; the draft keeps its lines. New entries, including saved copies, start with connecting lines enabled. Temporary renderer colors are not copied to the draft or output. Selecting draft points does not change which source feature is selected elsewhere in the app.

## Vendored editing library

The editor ships the official `leaflet-partially-editable-polyline` v0.4.0
JavaScript, CSS, and 0BSD license. The host resolves the library's Leaflet import
to its single Leaflet module (currently 2.0.0-beta.6). Static deployment requires
only the included files. See the [dependency provenance](../../docs/DEPENDENCIES.md)
and [v0.4.0 API reference](https://github.com/hiroaki/leaflet-partially-editable-polyline/blob/v0.4.0/docs/API.md).

## Scope and limitations

- Designed for local corrections and cleanup, not comprehensive long-track authoring.
- Editing markers and rectangle selection are limited to one segment at a time; `editablePointRadius` determines how many neighboring points are available.
- No bulk value assignment, automatic elevation recovery, or timestamp interpolation.
- Save creates an application entry; download requires the separate export plugin.
- Drafts/history are held in memory. Save the copy and export it before leaving the page if you need a file.
