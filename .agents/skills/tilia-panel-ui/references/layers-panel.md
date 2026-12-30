# Layers panel

This reference builds on the layout and interaction baselines in [SKILL.md](../SKILL.md) and includes the approved row selection highlight. Paths are relative to the Tilia repository root. Treat measured relationships as the baseline for review and consult the current source for exact values.

## Structure and alignment

- The shared side panel owns the title and Close. The Layers body owns a fixed action bar and a scrolling list. Collapse all and Expand all sit together at the leading edge. Delete all sits at the trailing edge. Their DOM and Tab order follow that sequence. Empty Layers shows "No layers" and disables all three actions.
- Built-in entry headings and GPX tree rows use two fixed slots, a shrinkable name track, and trailing tools. Each nested GPX list starts one slot further in. A parent checkbox center aligns with its child's disclosure center. An absent disclosure leaves its slot available without a dummy target.
- A Waypoint or Route Point flag and a Segment polyline occupy the checkbox column for their depth. The icon is part of the name button's hit area, selection surface, and single Tab stop. Names at the same depth start at the same axis. GPX summary text and the Photo detail grid start at the entry name's text inset.
- Align buttons and inputs to the first line of wrapped names. Use the trailing column for card Remove, tree Fit, or the Route connecting lines toggle on the Routes group row. End the Routes checkbox label before the button so the two targets stay separate. Keep Fit visible on every Waypoint and Route Point row, even without hover or selection. Use the same target size and right edge as other tree Fit buttons. The entry Fit precedes Remove. A Route or Track color control or static swatch precedes its Fit. Let the name track and Photo text shrink and wrap. Keep the GPX hierarchy free of vertical guides.

## Local sizing and visual states

`.tilia-layers-panel-content` in `src/plugins/ui/layers.css` defines these local CSS pixel sizes. The coarse overrides use `(any-pointer: coarse)`, independently of viewport width.

| Metric | Regular | Coarse |
| --- | ---: | ---: |
| `--layer-slot` for indentation and leading columns | 18 | 24 |
| `--layer-row-size` for the row minimum | 24 | 40 |
| `--layer-tool-size` for trailing width and square bulk controls | 28 | 40 |
| `--layer-check-size` for the native checkbox box | 14 | 20 |
| Disclosure or ordinary checkbox label target | 18 x 24 | 24 x 40 |
| Fit, Remove, color slot, and route line toggle | 28 x 24 | 40 x 40 |
| Single disclosure mask / other symbol box | 10 / 16 | 10 / 16 |
| Toolbar height, derived from tool size, padding, and border | 37 | 49 |

The category checkbox label also spans the title. The Routes toggle uses a 16px icon in both pointer modes. Keep the three dots fixed and draw the connecting strokes only when on. A card uses an 8px radius, 4px block and 8px inline padding, and an 8px list gap. Layers body text uses 13px on a 20px line. Entry names are 14px bold. Category titles and counts use 12px with different weights. Metadata uses 12px on a 16px line. Derive first-line padding from the row minimum and line height. Native inputs and fonts can render differently from CSS box dimensions.

- **Selection.** The owning card keeps a `#b4c6e4` border even when a GPX descendant is selected. Give only the selected item's own heading or row a `#dce8fa` fill with a 6px radius. Include its leading controls, icon, name and trailing tools through Fit or Remove. The pressed name normally uses `#1f4f99` ink. Keep the leaf icon in the name's color.
- **Highlight boundaries.** A Photo or GPX entry highlight spans the full height of its wrapped heading. Leave Photo details, the GPX summary and child lists outside it. A selected GPX tree row starts at its existing grid edge, including the vacant disclosure slot on leaf rows. Keep the list indentation clear. Selecting a child leaves ancestor headings and rows unfilled.
- **Interaction.** The fill groups controls visually. Only the name button toggles selection within the row. Preserve each control's hit area, Tab order, hover and disabled states. Keep keyboard focus visible independently of selection, with no changes to font metrics or control positions.
- **Visibility.** A native checkbox records its own visibility preference. A closed ancestor gate changes effective map visibility. The regular checkbox accent is `#718092`. Inherited dimming uses `#767676` at `.42` input opacity. The child remains checked or unchecked according to its own preference, is focusable, and can be toggled. A real disabled control has a separate meaning.
- **Focus, hover, and destructive actions.** Keep keyboard focus visible, including for dimmed checkboxes. Their outline is drawn separately through the label. Check the local focus, hover, disabled, and destructive tokens in the stylesheet. Painted SVG masks and native checkmarks can occupy less space than their interactive targets.
- **Route connecting lines.** Use a native `button` with `type="button"`, fixed accessible name `Route connecting lines` and `aria-pressed` reflecting the requested setting. The tooltip names the next action (`Hide route connecting lines` when on, `Show route connecting lines` when off). Keep it operable with Routes collapsed, any visibility checkbox unchecked, the renderer absent, or the original suppressed during editing. Omit the whole group when there are no routes.

## Interactions and ownership

- **GPX.** Nonempty Waypoints, Routes, and Tracks groups appear in that order. A populated entry starts open. Groups and Route or Track branches start closed. A closed or empty entry shows a summary. A manual parent collapse preserves child choices. A new, current GPX selection while mounted can open the necessary ancestors. Clearing or reprojecting a selection, or reopening the panel, preserves manual disclosure choices.
- **Photo.** Details start open when a preview or a formatted capture time is available. The optional 64px square preview and wrapping metadata or time form share the detail grid. Hiding it preserves the preview and form for the current mount. Heading-only photos have no available disclosure. Selecting a Photo leaves its disclosure unchanged.
- **Preview changes.** Update the mounted row and any open Photo popup in place. Preserve disclosure state, drafts, and focus when the controls still apply. If a preview replaces the capture time in one update, keep focus on the disclosure if it was focused. When the last detail disappears, hide the details and disclosure, moving focus from the disappearing disclosure to the name. Restore the previous expansion choice if details return.
- **Bulk actions.** Both actions update every supported branch, including descendants hidden by an ancestor. After Collapse all, opening just an entry leaves the groups closed. New entries use their own defaults. Disclosure has no effect on visibility preferences, map presentation, selection, or viewport. A visibility checkbox can clear a selection it successfully hides, according to the existing Layers policy.
- **Selection and Fit.** Clicking a selectable GPX or Photo name, or pressing Enter or Space on it, toggles selection. Selection may open a popup and pan the map to keep it visible. Use Fit for explicit navigation without changing selection or requesting a popup change. Use current GPX extents or point coordinates even when drawing is suppressed. For Photos use the recorded or inferred location. Disable Fit when coordinates are unavailable.
- **Route highlights.** Toggling lines leaves disclosure, selection, popup state, map view and Fit unchanged. With lines off, keep visible numbered markers clickable. Route and entry selections show rings behind them and no route highlight lines. Preserve track highlights. The presenter owns aggregate rings in `geometry` and keeps highlight lines, individual crosshairs and photo rings in `selection`.
- **Keyboard and focus.** Within an entry the DOM order is disclosure, checkbox, name, Fit, Remove, then details, with unavailable controls skipped. In Routes, Tab moves from disclosure to checkbox to the line toggle, then into expanded children or to the next available control. Shift+Tab reverses this order. Enter and Space activate the toggle. On Waypoint and Route Point rows, Tab moves from the name to Fit and then to the next focusable control. `src/ui/layer-disclosure.js` projects `aria-expanded` and `hidden` and restores focus to the disclosure when it hides the active control. The GPX tree uses nested lists and native controls.
- **Deletion.** Delete all asks "Remove all layers from the map?" with browser confirmation. Cancel retains state. Approval runs the existing clear operation. Individual Remove and programmatic clear bypass the prompt.
- **Adapter lifetimes.** The Layers host owns the card, visibility, and Remove. Adapters supply domain content and may use `leading` and `header`. An optional `setExpansionHandler` applies state to all branches for the current live mount. Adapters without a handler and fallback rows stay outside bulk actions. Keep DOM, listeners, previews, and the callback on the mount Scope. Use the lazy `getViewStateScope()` for data-only state that survives panel closure. Its lifetime ends with entry removal or clear, adapter unregistration, or Layers teardown. GPX document replacement clears indexed Route and Track expansion even when counts match, drops removed categories, and preserves the entry choice.
- **Route line ownership.** The GPX domain owns one setting per entry (default on, including Save Copy). Keep it across panel closure, document replacement, periods with no routes and UI or renderer reinstallation. Entry removal, clear or domain teardown discards it. Bind the button, click listener and subscription to the GPX tree structure Scope. Read `get(entryId)` on mount, on matching notifications and before toggling. Reentrant changes can supersede a notification’s value. Leave rebuilds to the renderer plugin. The editor draft is independent.

## Verify the actual panel

- In `tests/smoke/layers-card-layout.spec.js`, check selection changes across Photo, GPX entry, Waypoint, Route, Route Point, Track and Segment. Verify the card border, a single highlighted heading or row, stable geometry and usable tools with both regular and coarse pointers.
- Use the existing local fixture at `tests/fixtures/gpx-photo-layers/index.html` and relate checks to `tests/smoke/layers-card-layout.spec.js`. Its regular and touch-emulated panel widths are 296, 360, and 600px. These are measured fixture targets, not viewport breakpoints. The shared side shell switches to available width at viewport widths of 640px and below.
- Compare parent and child centers, leaf and checkbox columns, text starts, first-line tool positions, and trailing edges. Use mixed GPX and Photo, long unbroken names, empty and collapsed states, absent tools, and a selected child under a visibility restriction. Inspect for overflow and overlapping targets. Verify Tab order, focus on collapse, and an operable dimmed child checkbox.
- Choose the tests closest to the change. Use `tests/smoke/layers-interaction.spec.js` for GPX disclosure and visibility interactions, `tests/smoke/photo-fixed-offset.spec.js` for Photo controls and mount lifetime, and `tests/layers-panel-lifecycle.test.js`, `tests/photo-preview-lifecycle.test.js`, `tests/gpx-layers-hierarchy.test.js` or `tests/layers-settings-reconciliation.test.js` for state and adapter regressions.
- Use `tests/smoke/gpx-route-lines.spec.js` for keyboard and pointer targets, reentrant updates, detached buttons, visibility changes and editor suppression. Check SVG and Canvas after zoom and rebuild. With lines off, clicks on a former line should reach an underlying track.
- Check name toggles and popup behavior in `tests/smoke/map-selection.spec.js`, point Fit in `tests/smoke/semantic-navigation.spec.js`, and late image updates in `tests/smoke/photo-preview.spec.js`. Use `tests/semantic-navigation.test.js` for rendering suppression.
- Phase 4-C1 screenshots are historical Playwright fixture outputs whose exact commit was unverified. Use fresh captures when exact visual comparison matters. Identify coarse emulation separately from physical touch testing and record untested engines, native control appearance, forced colors, or assistive technology when relevant.

## Source map

| Concern | Source |
| --- | --- |
| Card, toolbar, and state variables | `src/plugins/ui/layers-control.js`, `src/plugins/ui/layers.css` |
| GPX rows, leaf graphics, and expansion | `src/gpx/ui.js`, `src/gpx/styles.css`, `src/plugins/ui/gpx.js` |
| Route line setting and highlight order | `src/gpx/route-line-visibility.js`, `src/plugins/renderers/gpx.js`, `src/gpx/renderer.js`, `src/plugins/ui/map-selection-presenter.js` |
| Photo detail grid, time controls, and expansion | `src/photo/ui.js`, `src/photo/styles.css`, `src/plugins/ui/photo.js` |
| User behavior and adapter contract | `docs/PLUGINS.md` (Layers panel), `docs/PLUGIN-OPERATIONS.md` (Layers row adapters) |
