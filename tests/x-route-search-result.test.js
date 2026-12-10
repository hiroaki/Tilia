import { describe, expect, it } from "vitest";
import { normalizeRouteSearchResult } from "../plugins/x-route-search/result.js";
import legacy from "./fixtures/route-search/phloem/legacy.json";
import details from "./fixtures/route-search/phloem/details.json";
import elevation from "./fixtures/route-search/phloem/elevation.json";
import partial from "./fixtures/route-search/phloem/partial.json";
import via from "./fixtures/route-search/phloem/via.json";

const invalidNumbers = [null, "", "35.68", false, true, NaN, Infinity, -Infinity];

describe("route search result", () => {
  it.each([legacy, details, elevation, partial, via])("normalizes a Phloem fixture", ({ request, response }) => {
    const result = normalizeRouteSearchResult(response, request);
    const [candidate] = result.candidates;
    expect(result.points).toEqual(request.points);
    expect(candidate.distanceMeters).toBe(response.route.distance_meters);
    expect(candidate.durationSeconds).toBe(response.route.duration_seconds);
    expect(candidate).toMatchObject({ warnings: response.route.warnings, diagnostics: [], provider: "graphhopper" });
    expect(candidate.geometry.coordinates).toEqual(response.route.geometry.coordinates.map(([lon, lat, elevation]) => ({
      lat, lon, elevation: elevation ?? null,
    })));
    expect(candidate.instructions.status).toBe(response.route.instructions ? "available" : "missing");
    expect(candidate.snappedWaypoints.status).toBe(response.route.snapped_waypoints ? "available" : "missing");
  });

  it("retains Via snaps in input order and upstream partial instructions and warnings", () => {
    const result = normalizeRouteSearchResult(via.response, via.request);
    expect(result.candidates[0].snappedWaypoints.items).toEqual([
      { lat: 35.681, lon: 139.761, elevation: null },
      { lat: 35.685, lon: 139.765, elevation: null },
      { lat: 35.691, lon: 139.771, elevation: null },
    ]);
    expect(result.points[1]).toEqual({ lat: 35.685, lon: 139.766 });

    const [candidate] = normalizeRouteSearchResult(partial.response, partial.request).candidates;
    expect(candidate.instructions.items).toEqual([{
      coordinate: { lat: 35.691, lon: 139.771, elevation: null },
      text: null, streetName: null, distanceMeters: null, durationSeconds: null, providerCode: null,
    }]);
    expect(candidate.warnings).toEqual(partial.response.route.warnings);
  });

  it("retains zero, repeated instruction coordinates, and provider-specific codes", () => {
    const [candidate] = normalizeRouteSearchResult(details.response, details.request).candidates;
    const [start, straight] = candidate.instructions.items;
    expect(start).toMatchObject({ distanceMeters: 0, durationSeconds: 0, providerCode: 0 });
    expect(straight.coordinate).toEqual(start.coordinate);
    expect(straight).toMatchObject({ streetName: "テスト通り", distanceMeters: 1234.5, durationSeconds: 456.7 });
  });

  it("keeps candidates independent and does not cap the model at the legacy import limit", () => {
    const rejected = { geometry: null, warnings: ["broken candidate"] };
    const routes = [details.response.route, rejected, elevation.response.route, partial.response.route, legacy.response.route];
    const result = normalizeRouteSearchResult({ routes }, details.request);
    expect(result.candidates.map(candidate => candidate.sourceIndex)).toEqual([0, 2, 3, 4]);
    expect(result.diagnostics).toEqual([{ code: "invalid_geometry", sourceIndex: 1, warnings: ["broken candidate"] }]);
    expect(result.candidates[1].snappedWaypoints.items[0].elevation).toBe(0);
    expect(result.candidates[0].snappedWaypoints.items[0].elevation).toBeNull();
    expect(result.candidates[2].warnings).toEqual(partial.response.route.warnings);
    expect(result.candidates[3].warnings).toEqual([]);
    expect(result.candidates[0].geometry.coordinates[0]).not.toBe(routes[0].geometry.coordinates[0]);
  });

  it.each(invalidNumbers)("rejects invalid XY %s without bridging shape vertices or rematching snaps", invalid => {
    const { request, response } = structuredClone(details);
    const route = response.route;
    const invalidGeometry = { ...route, geometry: { type: "LineString", coordinates: [[1, 2], [invalid, 3], [4, 5]] } };
    route.snapped_waypoints[1][1] = invalid;
    route.instructions[1].coordinate[0] = invalid;
    const result = normalizeRouteSearchResult({ routes: [invalidGeometry, route] }, request);
    expect(result.candidates).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ code: "invalid_geometry_coordinate", sourceIndex: 0, index: 1 });
    expect(result.candidates[0]).toMatchObject({
      snappedWaypoints: { status: "invalid" },
      instructions: { status: "invalid" },
      diagnostics: [
        { code: "invalid_snapped_waypoint_coordinate", index: 1 },
        { code: "invalid_instruction_coordinate", index: 1 },
      ],
    });
  });

  it("accepts boundary coordinates and legacy named numeric geometry, and rejects out-of-range geometry", () => {
    const route = coordinates => ({ geometry: { type: "LineString", coordinates } });
    const routes = [
      route([[-180, -90], [180, 90], { lat: 0, lon: 0 }]),
      route([[181, 0], [0, 0]]), route([[0, -91], [0, 0]]), route([[1, 2]]),
      route([{ lat: "0", lon: 0 }, { lat: 1, lon: 1 }]),
    ];
    const result = normalizeRouteSearchResult({ routes }, legacy.request);
    expect(result.candidates.map(candidate => candidate.sourceIndex)).toEqual([0]);
    expect(result.candidates[0].geometry.coordinates).toEqual([
      { lat: -90, lon: -180, elevation: null },
      { lat: 90, lon: 180, elevation: null },
      { lat: 0, lon: 0, elevation: null },
    ]);
    expect(result.diagnostics).toHaveLength(4);
  });

  it.each([undefined, null, "", "0", false, NaN, Infinity])("keeps XY with unavailable elevation %s", invalid => {
    const { request, response } = structuredClone(elevation);
    const route = response.route;
    route.geometry.coordinates[0][2] = invalid;
    route.snapped_waypoints[0][2] = invalid;
    route.instructions[0].coordinate[2] = invalid;
    const [candidate] = normalizeRouteSearchResult(response, request).candidates;
    const position = { lat: 35.681, lon: 139.761, elevation: null };
    expect(candidate.geometry.coordinates[0]).toEqual(position);
    expect(candidate.snappedWaypoints.items[0]).toEqual(position);
    expect(candidate.instructions.items[0].coordinate).toEqual(position);
    expect(candidate.geometry.coordinates.at(-1).elevation).toBe(-3.5);
    expect(candidate.diagnostics).toHaveLength(invalid == null ? 0 : 3);
  });

  it("distinguishes missing details, an explicit empty instruction array, and malformed details", () => {
    const route = legacy.response.route;
    const routes = [route, { ...route, instructions: [] }, { ...route, instructions: null, snapped_waypoints: [[0, 0]] }];
    const result = normalizeRouteSearchResult({ routes }, legacy.request);
    expect(result.candidates.map(candidate => candidate.instructions.status)).toEqual(["missing", "empty", "invalid"]);
    expect(result.candidates[2]).toMatchObject({
      snappedWaypoints: { status: "invalid" },
      diagnostics: [{ code: "invalid_snapped_waypoints", expectedCount: 2 }, { code: "invalid_instructions" }],
    });
  });

  it("diagnoses malformed optional values while retaining valid coordinates", () => {
    const { request, response } = structuredClone(details);
    response.route.distance_meters = 0;
    delete response.route.duration_seconds;
    Object.assign(response.route.instructions[0], { text: "\u0000", street_name: true, time: -1, provider_code: "0" });
    const [candidate] = normalizeRouteSearchResult(response, request).candidates;
    expect(candidate).toMatchObject({ distanceMeters: 0, durationSeconds: null });
    expect(candidate.instructions.items[0]).toMatchObject({
      text: null, streetName: null, providerCode: null, distanceMeters: 0, durationSeconds: 0,
    });
    expect(candidate.diagnostics.map(diagnostic => diagnostic.field)).toEqual(["text", "street_name", "provider_code"]);
  });
});
