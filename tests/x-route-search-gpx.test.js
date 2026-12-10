import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { normalizeGpxDocument } from "../src/gpx/document.js";
import { parseGpxText } from "../src/gpx/parse.js";
import { serializeGpxSource } from "../src/gpx/serialize.js";
import { createRouteGpx } from "../plugins/x-route-search/gpx.js";
import { normalizeRouteSearchResult } from "../plugins/x-route-search/result.js";
import legacy from "./fixtures/route-search/phloem/legacy.json";
import details from "./fixtures/route-search/phloem/details.json";
import elevation from "./fixtures/route-search/phloem/elevation.json";
import partial from "./fixtures/route-search/phloem/partial.json";
import via from "./fixtures/route-search/phloem/via.json";

const all = { waypoints: true, routes: true, tracks: true };
const model = ({ response, request }) => normalizeRouteSearchResult(response, request);
const parse = (xml, fileName) => parseGpxText(xml, {
  fileName,
  createDomParser: ({ onError }) => new DOMParser({ onError: (_level, message) => onError(message) }),
});

describe("route search GPX conversion", () => {
  it.each([
    [false, false, false],
    [false, false, true],
    [false, true, false],
    [false, true, true],
    [true, false, false],
    [true, false, true],
    [true, true, false],
    [true, true, true],
  ])("honors selection waypoints=%s routes=%s tracks=%s", (waypoints, routes, tracks) => {
    const output = createRouteGpx(model(details), 0, { waypoints, routes, tracks });
    expect(output.unavailable).toEqual({});
    if (!waypoints && !routes && !tracks) {
      expect(output.document).toBeNull();
    } else {
      expect(output.document.waypoints).toHaveLength(waypoints ? 2 : 0);
      expect(output.document.routes).toHaveLength(routes ? 1 : 0);
      expect(output.document.tracks).toHaveLength(tracks ? 1 : 0);
    }
  });

  it("creates input waypoints with ordered snap descriptions and no additional points", () => {
    const { document } = createRouteGpx(model(via), 0, all);
    expect(document.waypoints).toEqual([
      { ...via.request.points[0], name: "Start", description: "Routing point (lat, lon): 35.681, 139.761" },
      { ...via.request.points[1], name: "Via 1", description: "Routing point (lat, lon): 35.685, 139.765" },
      { ...via.request.points[2], name: "Goal", description: "Routing point (lat, lon): 35.691, 139.771" },
    ]);
    expect(document.routes[0].points.map(point => point.description)).toEqual(["直進", "経由地に到着", "右折", "到着"]);
    expect(document.routes[0].points[0].name).toBe("テスト通り");
    expect(document.routes[0].points[1]).toMatchObject({ lon: 139.765, lat: 35.685 });
    expect(document.routes[0].points[2]).toMatchObject({ lon: 139.765, lat: 35.685 });
    expect(document.tracks[0].segments[0].points.map(point => [point.lon, point.lat])).toEqual(via.response.route.geometry.coordinates);
  });

  it("reports unavailable routes while converting usable legacy and partial data", () => {
    const old = model(legacy);
    expect(createRouteGpx(old, 0, { routes: true })).toEqual({ document: null, unavailable: { routes: "missing" } });
    const { document, unavailable } = createRouteGpx(old, 0, all);
    expect(unavailable).toEqual({ routes: "missing" });
    expect(document.routes).toEqual([]);
    expect(document.waypoints).toEqual([
      { ...legacy.request.points[0], name: "Start" }, { ...legacy.request.points[1], name: "Goal" },
    ]);
    expect(document.tracks[0].segments[0].points).toHaveLength(3);

    const partialDocument = createRouteGpx(model(partial), 0, all).document;
    expect(partialDocument.routes[0].points).toEqual([{ lon: 139.771, lat: 35.691, elevation: null }]);
    expect(partialDocument.waypoints).toEqual(document.waypoints);
  });

  it.each([
    [[], "empty"],
    [[{ coordinate: [1, null] }], "invalid"],
  ])("reports unusable instructions without making fallback route points", (instructions, status) => {
    const fixture = structuredClone(legacy);
    fixture.response.route.instructions = instructions;
    const search = model(fixture);
    expect(createRouteGpx(search, 0, { routes: true })).toEqual({ document: null, unavailable: { routes: status } });
    const combined = createRouteGpx(search, 0, all);
    expect(combined.document.routes).toEqual([]);
    expect(combined.document.tracks).toHaveLength(1);
    expect(combined.document.waypoints).toHaveLength(2);
  });

  it("round-trips standard GPX fields, Japanese XML text, and mixed elevation", () => {
    const fixture = structuredClone(elevation);
    const text = '右折 <入口> & "橋"';
    fixture.response.route.instructions[1].text = text;
    fixture.response.route.geometry.coordinates.push([180, 90]);
    const result = model(fixture);
    const input = structuredClone(result);
    const { document } = createRouteGpx(result, 0, all);
    const xml = serializeGpxSource(document);
    const canonical = normalizeGpxDocument(document);
    const roundTrip = parse(xml, document.name);
    expect(xml).toContain("右折 &lt;入口&gt; &amp; &quot;橋&quot;");
    expect(xml).not.toMatch(/<(?:extensions|time)>/);
    expect(roundTrip.routes).toEqual(canonical.routes);
    expect(roundTrip.waypoints).toEqual(canonical.waypoints);
    expect(roundTrip.tracks[0].segments[0].points.map(point => [point.lon, point.lat, point.elevation])).toEqual([
      [139.761, 35.681, 0], [139.765, 35.685, null], [139.771, 35.691, -3.5], [-180, 90, null],
    ]);
    expect(roundTrip.routes[0].points.map(point => point.elevation)).toEqual([0, 0, -3.5]);
    expect(roundTrip.waypoints.every(point => point.elevation === null)).toBe(true);
    expect(result).toEqual(input);
    document.tracks[0].segments[0].points[0].lat = 0;
    expect(result).toEqual(input);
    expect(fixture.response.route.geometry.coordinates[0]).toEqual([139.761, 35.681, 0]);
  });

  it("converts only the selected candidate and rejects an invalid selection", () => {
    const result = normalizeRouteSearchResult({ routes: [legacy.response.route, elevation.response.route] }, legacy.request);
    const { document } = createRouteGpx(result, 1, all);
    expect(document.name).toBe("Route 2 (car-1.2km-8min).gpx");
    expect(document.tracks).toHaveLength(1);
    expect(document.tracks[0].segments[0].points[0].elevation).toBe(0);
    expect(document.routes).toHaveLength(1);
    expect(() => createRouteGpx(result, 2, all)).toThrow(RangeError);
  });

  it.each(["bike", "foot"])("includes %s and existing distance/time formatting in the name", profile => {
    const request = { ...legacy.request, profile };
    const result = normalizeRouteSearchResult(legacy.response, request);
    expect(createRouteGpx(result, 0, all).document.name).toBe(`Route (${profile}-1.2km-8min).gpx`);
  });
});
