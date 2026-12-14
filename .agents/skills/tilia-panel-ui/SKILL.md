---
name: tilia-panel-ui
description: Design, implement, or review Tilia panel UI, including layout, control placement, responsive behavior, and keyboard accessibility. Use for new plugin panels and changes to Layers, GPX Editor, Route Search, or GPX Export. Skip work with no panel UI impact.
---

# Tilia Panel UI

Design map-facing panels that stay readable at useful densities, keep controls predictable, and preserve Tilia's plugin and resource ownership.

## Start from the current panel

1. Identify the requested outcome and the panel's owner. Inspect its DOM, stylesheet, shared host, and affected interactions. For a visual change, inspect the current rendered panel when a local fixture is available.
2. Use the user's explicit decisions and current accepted source, tests, and documentation as authority. Prefer checked findings from the Phase 4-C1 design extraction to early mockups. The original layout baseline is `3869316` (implementation `099e32b`). The Layers interaction reference includes Photo preview updates and selection and navigation changes through `cd61990`, plus the Route connecting lines toggle and highlight ordering through `94f8a98`. Recheck the current checkout and flag substantive differences. Update this skill only when that work is in scope.
3. Use the existing Vanilla JavaScript, CSS, Leaflet, and plugin model. Keep panel-specific layout and styles with their owner. Reuse the host and proven helpers where they fit. Keep proposed changes within the requested panel and behavior.

## Choose the reference

- Read [Shared panel design](references/design-principles.md) for panel layouts, control placement, visual and behavior reviews, or comparisons with a mockup.
- Also read [Layers panel](references/layers-panel.md) for Layers card geometry, the GPX tree, Photo controls, visibility states, or Layers row adapters. Keep its sizes, colors, and adapter lifecycle local to Layers.

## Implement and verify

Define the alignment relationships, action hierarchy, and state meanings before choosing dimensions. Preserve existing interaction semantics unless the request changes them. During review, distinguish visual differences from changes to behavior or ownership.

Exercise the affected states in a browser. Inspect focused controls, Tab order, long labels, and both regular and coarse input when relevant. Use bounding boxes and computed styles for geometry or cascade questions. Run the closest existing tests and report confirmed behavior, visible differences, and gaps in coverage. Scale the checks to the change.
