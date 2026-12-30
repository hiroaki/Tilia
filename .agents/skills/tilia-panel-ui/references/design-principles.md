# Shared panel design

Paths in this reference are relative to the Tilia repository root.

## Design decisions

- **Preserve the map's visual priority.** Use spacing, type weight, and repeated axes to express hierarchy. Keep borders and color quiet. Reserve stronger emphasis for selection, focus, and consequential actions.
- **Set relationships before dimensions.** Identify which centers, text starts, and edges should align across rows. Use grid tracks, flex layout, and local custom properties to derive those relationships. Check them with a short label, a wrapped label, and an absent control.
- **Separate symbol, hit area, slot, and row minimum.** Size each for its purpose. A coarse-pointer target can grow around a glyph of the same size. Keep labels and controls legible as density increases.
- **Place actions by scope.** Keep object actions near their object. In list and tree panels, leading disclosure and trailing destructive actions are useful defaults. Use a persistent toolbar when its scope and the scrolling behavior warrant it. Keep DOM order, reading order, and keyboard order consistent.
- **Separate selection from explicit navigation.** Prefer a consistent, visible control for moving the map to an item. Keep primary actions discoverable without requiring a hidden gesture.
- **Keep state legible and layout stable.** Use a stable name column or first-line axis where the layout calls for one. Let long labels wrap where their full text matters. Keep selection from changing font metrics or surrounding geometry. Distinguish selection, editing, inherited visibility, and unavailable actions by their actual meanings.
- **Prefer native controls.** Give icon-only buttons a name, keep focus visible, exclude hidden content from sequential navigation, and move focus to a usable control when hiding the active element. Confirm destructive operations where appropriate to their scope and existing behavior.

Apply these decisions to the panel's job and its existing design. A dense tree, an editing table, and a search form can use different rows, control treatments, and state semantics.

## Shared Tilia conventions

| Area | Where to consult the code |
| --- | --- |
| Panel shell | `src/plugins/ui/panel.js` and `src/plugins/ui/panel.css` own the title, Close, Escape, focus restoration, and side or bottom layout. The host gives the panel a dialog role and an accessible title and handles map event separation. Preserve the host's close and focus behavior. |
| Map overlap | `src/ui/layout.js` measures the host and Leaflet controls. `src/ui/styles.css` applies reserved space, offsets, and surface ordering. Check this contract before changing panel dimensions or positioning. |
| Common controls | `src/ui/styles.css` defines `.tilia-control-button`, `.tilia-control-select`, `.tilia-control-button-icon`, and `.tilia-control-close`. Start from existing controls and scope local variations to the mounted panel. |
| Mount and teardown | `src/ui/panel-mount.js` ties content lifetime to the owning plugin. `src/ui/scoped-dom.js` binds DOM actions to a Scope. See `docs/ARCHITECTURE.md` and `docs/PLUGIN-OPERATIONS.md` before changing ownership or teardown. |

Use the panel's own source for internal conventions. For GPX Editor, start with `plugins/x-gpx-editor/panel.js` and `plugins/x-gpx-editor/styles.css`. Its editing surfaces and local density variables are distinct from Layers. For Route Search, check `plugins/x-route-search/loader.js`, `plugins/x-route-search/result-panel.js`, and `plugins/x-route-search/styles.css`. For GPX Export, check `plugins/x-gpx-export/loader.js` and `plugins/x-gpx-export/styles.css`.

For a Route Search layout check, `tests/fixtures/gpx-editor-export-route-search/index.html` and `tests/smoke/route-search-integration.spec.js` provide the local panel and intercepted route responses. For an offline run, also block remote tile requests.

## Review the affected surface

- **Before editing**, find the panel's native controls, focus path, scroll owner, stylesheet boundaries, and nearest fixture. Capture the starting point when visual comparison would help.
- **While editing**, compare alignment of sibling and nested rows, first-line control positions, and target boundaries. Try a long unbroken name, a wide script or locale-dependent value if relevant, and a row with a missing tool. Keep shared styles and neighboring panels in view if the cascade changes.
- **After editing**, check the requested geometry and real hit areas across representative widths and pointer modes. Use computed styles to resolve cascade questions and bounding boxes to measure relationships. Inspect the rendered control when native painting matters.
- **Exercise behavior**, including keyboard activation and focus after closing or hiding content, plus the changed interaction's side effects. Use `tests/smoke/panel-lifecycle.spec.js` when changing shared panel lifetimes and prefer the owning feature's test for local changes. Compare before and after captures when the design merits it. Report the tested input, viewport, and browser alongside any unverified behavior.
