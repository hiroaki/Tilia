import { describe, expect, it, vi } from "vitest";

vi.mock("leaflet", () => ({
  LatLng: class LatLng {},
  Marker: class Marker {},
  Polyline: class Polyline {},
  DivIcon: class DivIcon {},
  FeatureGroup: class FeatureGroup {},
  Control: class Control {},
  DomEvent: {},
  DomUtil: {},
}));

import { gpxExportPlugin } from "../plugins/x-gpx-export/loader.js";
import { routeSearchPlugin } from "../plugins/x-route-search/loader.js";
import {
  recoverSelectionConsistencyFailure,
  gpxEditorPlugin,
} from "../plugins/x-gpx-editor/loader.js";

describe("x-gpx-editor plugin definition", () => {
  it("declares its UI dependencies", () => {
    expect(gpxEditorPlugin.id).toBe("x-gpx-editor");
    expect(gpxEditorPlugin.requires).toEqual(["tilia-gpx-domain", "tilia-panel", "tilia-toolbar"]);
    expect(gpxEditorPlugin.stylesheets).toBeUndefined();
    expect(typeof gpxEditorPlugin.setup).toBe("function");
  });

  it("keeps status optional for repository plugins while preserving panel dependencies", () => {
    expect(gpxExportPlugin.requires).toEqual(["tilia-gpx-domain", "tilia-panel", "tilia-toolbar"]);
    expect(routeSearchPlugin.requires).toEqual(["tilia-gpx-domain", "tilia-panel", "tilia-toolbar"]);
  });

  it("resets editing and reports details after a selection consistency failure", () => {
    const callbacks = {
      reportError: vi.fn(),
      cancelRectangleSelection: vi.fn(),
      detachLocalEditing: vi.fn(),
      clearSelection: vi.fn(),
      syncSelectionPresentation: vi.fn(),
      setStatus: vi.fn(),
    };
    const details = { expectedCount: 2, resolvedCount: 1 };

    recoverSelectionConsistencyFailure({ details, ...callbacks });

    expect(callbacks.reportError).toHaveBeenCalledWith(
      "GPX Editor selection consistency failure",
      details,
    );
    expect(callbacks.cancelRectangleSelection).toHaveBeenCalledOnce();
    expect(callbacks.detachLocalEditing).toHaveBeenCalledOnce();
    expect(callbacks.clearSelection).toHaveBeenCalledOnce();
    expect(callbacks.syncSelectionPresentation).toHaveBeenCalledOnce();
    expect(callbacks.setStatus).toHaveBeenCalledWith(expect.stringContaining("editing was reset"));
  });
});
