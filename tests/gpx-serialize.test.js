import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { parseGpxText } from "../src/gpx/parse.js";
import { normalizeGpxDocument } from "../src/gpx/document.js";
import { serializeGpxSource } from "../src/gpx/serialize.js";

const createDomParser = ({ onError } = {}) => new DOMParser({ onError: (_level, message) => onError(message) });

describe("serializeGpxSource", () => {
  it("serializes routes between waypoints and tracks while preserving order", () => {
    const source = {
      name: "mixed.gpx",
      waypoints: [{ lat: 34.9, lon: 134.9, name: "Standalone" }],
      routes: [
        {
          name: "First & Planned",
          points: [
            { lat: 35, lon: 135, name: "Start <A>" },
            { lat: 35.1, lon: 135.1, name: "Goal" },
          ],
        },
        {
          name: "Second",
          points: [{ lat: 36, lon: 136, name: "" }],
        },
      ],
      tracks: [{
        name: "Recorded",
        segments: [{ points: [{ lat: 37, lon: 137, elevation: null, timestamp: null }] }],
      }],
    };

    const xml = serializeGpxSource(source);
    const waypointPosition = xml.indexOf("<wpt ");
    const routePosition = xml.indexOf("<rte>");
    const trackPosition = xml.indexOf("<trk>");

    expect(waypointPosition).toBeGreaterThan(-1);
    expect(routePosition).toBeGreaterThan(waypointPosition);
    expect(trackPosition).toBeGreaterThan(routePosition);
    expect((xml.match(/<rte>/g) || [])).toHaveLength(2);
    expect((xml.match(/<rtept /g) || [])).toHaveLength(3);
    expect(xml.indexOf('rtept lat="35"')).toBeLessThan(xml.indexOf('rtept lat="35.1"'));
    expect(xml.indexOf('rtept lat="35.1"')).toBeLessThan(xml.indexOf('rtept lat="36"'));
    expect(xml).toContain("<name>First &amp; Planned</name>");
    expect(xml).toContain("<name>Start &lt;A&gt;</name>");
  });

  it("round-trips routes as routes without converting route points to track points", () => {
    const routes = [
      {
        name: "Planned",
        points: [
          { lat: 35, lon: 135, name: "Start" },
          { lat: 35.1, lon: 135.1, name: "Goal" },
        ],
      },
      { name: undefined, points: [{ lat: 36, lon: 136, name: "" }] },
    ];
    const xml = serializeGpxSource({ routes, tracks: [], waypoints: [] });
    const parsed = parseGpxText(xml, { fileName: "routes.gpx", createDomParser });

    expect(parsed.routes).toEqual(normalizeGpxDocument({ routes }).routes);
    expect(parsed.tracks).toEqual([]);
    expect((xml.match(/<rte>/g) || [])).toHaveLength(2);
    expect((xml.match(/<rtept /g) || [])).toHaveLength(3);
    expect(xml).not.toContain("<trk>");
    expect(xml).not.toContain("<trkpt ");
  });

  it("preserves carriage returns in canonical text through XML parsing", () => {
    const source = normalizeGpxDocument({
      metadata: { description: "First\r\nSecond\rThird & &#xD;" },
      routes: [{ description: "A\rB", points: [{ lat: 35, lon: 135, description: "C\r\nD" }] }],
    });

    expect(parseGpxText(serializeGpxSource(source), { createDomParser })).toEqual(source);
  });

  it("preserves empty named and unnamed routes", () => {
    const routes = [
      { name: "Empty", points: [] },
      { name: undefined, points: [] },
    ];
    const xml = serializeGpxSource({ routes });

    expect(xml).toContain("  <rte>\n    <name>Empty</name>\n  </rte>");
    expect(xml).toContain("  <rte>\n  </rte>");
    expect(parseGpxText(xml, { createDomParser }).routes).toEqual(normalizeGpxDocument({ routes }).routes);
  });

  it("leaves output unchanged when the routes collection is omitted or empty", () => {
    const source = {
      name: "existing.gpx",
      waypoints: [{ lat: 35, lon: 135, name: "Start" }],
      tracks: [{
        name: "Recorded",
        segments: [{ points: [{ lat: 35, lon: 135, elevation: 10, timestamp: null }] }],
      }],
    };

    expect(serializeGpxSource(source)).toBe(serializeGpxSource({ ...source, routes: [] }));
  });

  it("round-trips track and segment hierarchy without naming unnamed tracks", () => {
    const source = { name: "exported.gpx", tracks: [{ name: "Named", segments: [{ points: [{ lat: 35, lon: 135, elevation: 10, timestamp: Date.parse("2024-01-01T00:00:00Z") }] }, { points: [{ lat: 35.1, lon: 135.1, elevation: null, timestamp: null }] }] }, { segments: [{ points: [{ lat: 36, lon: 136, elevation: null, timestamp: null }] }] }], waypoints: [{ lat: 35, lon: 135, name: "Start" }] };
    const xml = serializeGpxSource(source);
    expect((xml.match(/<trk>/g) || [])).toHaveLength(2);
    expect((xml.match(/<trkseg>/g) || [])).toHaveLength(3);
    expect(xml).toContain("<name>Named</name>");
    expect(xml).not.toContain("Track #2");
    expect(parseGpxText(xml, { fileName: "exported.gpx", createDomParser }).tracks).toEqual(source.tracks);
  });

  it("normalizes only +180 for every point type with and without bounds", () => {
    const nearLimit = 179.99999999999997;
    const longitudes = [180, -180, nearLimit, 12.25, -34.5, 0, 1e-7];
    const points = longitudes.map((lon, index) => ({ lat: index, lon }));
    const source = { waypoints: points, routes: [{ points }], tracks: [{ segments: [{ points }] }] };
    const original = structuredClone(source);
    const canonical = normalizeGpxDocument(source);
    const withoutBounds = serializeGpxSource(source);
    const withBounds = serializeGpxSource(canonical, { includeBounds: true });

    expect(withoutBounds).not.toContain("<metadata>");
    expect(withBounds).toContain(`<bounds minlat="0" minlon="-180" maxlat="6" maxlon="${nearLimit}"/>`);
    const expected = [-180, -180, nearLimit, 12.25, -34.5, 0, 1e-7];
    for (const xml of [withoutBounds, withBounds]) {
      expect(xml).toContain('lon="0.0000001"');
      const parsed = parseGpxText(xml, { createDomParser });
      expect(parsed.waypoints.map(point => point.lon)).toEqual(expected);
      expect(parsed.routes[0].points.map(point => point.lon)).toEqual(expected);
      expect(parsed.tracks[0].segments[0].points.map(point => point.lon)).toEqual(expected);
    }
    expect(source).toEqual(original);
    expect(canonical.waypoints[0].lon).toBe(180);
    expect(canonical.routes[0].points[0].lon).toBe(180);
    expect(canonical.tracks[0].segments[0].points[0].lon).toBe(180);
  });

  it.each([-180.0001, 180.0001, 360])("keeps rejecting longitude %s outside the input contract", lon => {
    const source = { waypoints: [{ lat: 0, lon }] };
    expect(() => serializeGpxSource(source)).toThrow(/waypoints\[0\]\.lon/);
    expect(() => serializeGpxSource(source, { includeBounds: true })).toThrow(/waypoints\[0\]\.lon/);
  });

  const point = { lat: -90, lon: 180 };
  it.each([
    ["waypoint", { waypoints: [point] }, "wpt"],
    ["route point", { routes: [{ points: [point] }] }, "rte"],
    ["track point", { tracks: [{ segments: [{ points: [point] }] }] }, "trk"],
  ])("creates bounds-only metadata for one %s", (_name, source, tag) => {
    const xml = serializeGpxSource(source, { includeBounds: true });
    expect(xml).toContain(`  <metadata>\n    <bounds minlat="-90" minlon="-180" maxlat="-90" maxlon="-180"/>\n  </metadata>\n  <${tag}`);
  });

  it("appends bounds after existing metadata and uses numeric min/max across the antimeridian", () => {
    const source = {
      metadata: { name: "Survey", description: "Notes & details", timestamp: 0, bounds: { minlat: -1 } },
      waypoints: [{ lat: 90, lon: 179.8 }, { lat: -90, lon: -179.7 }],
    };
    const xml = serializeGpxSource(source, { includeBounds: true });
    expect(xml).toContain([
      "  <metadata>",
      "    <name>Survey</name>",
      "    <desc>Notes &amp; details</desc>",
      "    <time>1970-01-01T00:00:00.000Z</time>",
      '    <bounds minlat="-90" minlon="-179.7" maxlat="90" maxlon="179.8"/>',
      "  </metadata>",
    ].join("\n"));
    expect(serializeGpxSource(source)).not.toContain("<bounds");
  });

  it("omits bounds for zero points and preserves metadata and empty structures", () => {
    const empty = { routes: [{ points: [] }], tracks: [{ segments: [] }, { segments: [{ points: [] }] }] };
    const xml = serializeGpxSource(empty, { includeBounds: true });
    expect(xml).toBe(serializeGpxSource(empty));
    expect(xml).not.toContain("<metadata>");
    const source = { ...empty, metadata: { name: "Empty survey" } };
    const withMetadata = serializeGpxSource(source, { includeBounds: true });
    expect(withMetadata).toBe(serializeGpxSource(source));
    expect(withMetadata).toContain("<name>Empty survey</name>");
    expect(withMetadata).not.toContain("<bounds");
    const parsed = parseGpxText(withMetadata, { createDomParser });
    expect(parsed).toEqual(normalizeGpxDocument(source));
  });

  it("computes identical bounds for repeated coordinates across a large document", () => {
    const repeated = { lat: 1e-7, lon: -1e-7 };
    const points = Array.from({ length: 25_000 }, () => repeated);
    const source = { waypoints: [repeated], routes: [{ points: [repeated] }], tracks: [{ segments: [{ points }] }] };
    const xml = serializeGpxSource(source, { includeBounds: true });
    expect(xml).toContain('<bounds minlat="0.0000001" minlon="-0.0000001" maxlat="0.0000001" maxlon="-0.0000001"/>');
    expect((xml.match(/<trkpt /g) ?? [])).toHaveLength(points.length);
  });
});
