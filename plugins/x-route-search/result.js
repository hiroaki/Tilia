import { isValidLatitude, isValidLongitude } from "./coordinates.js";

function normalizePosition(value, diagnostics, field, index, { allowObject = false } = {}) {
  const tuple = Array.isArray(value) && (value.length === 2 || value.length === 3);
  const object = allowObject && value && typeof value === "object" && !Array.isArray(value);
  if (!tuple && !object) return null;

  const [lon, lat, elevation] = tuple ? value : [value.lon, value.lat, value.elevation];
  if (!isValidLatitude(lat) || !isValidLongitude(lon)) return null;
  if (elevation != null && !Number.isFinite(elevation)) {
    diagnostics.push({ code: "invalid_elevation", field, index });
  }
  return { lat, lon, elevation: Number.isFinite(elevation) ? elevation : null };
}

function isNonNegativeNumber(value) {
  return Number.isFinite(value) && value >= 0;
}

function isGpxText(value) {
  // XML 1.0 text as accepted by the GPX serializer.
  return typeof value === "string" && !/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(value);
}

function optionalValue(value, key, isValid, onInvalid) {
  if (!Object.hasOwn(value, key)) return null;
  if (isValid(value[key])) return value[key];
  onInvalid(key);
  return null;
}

function normalizeInstructions(route, diagnostics) {
  if (!Object.hasOwn(route, "instructions")) return { status: "missing" };
  const items = route.instructions;
  if (!Array.isArray(items)) {
    diagnostics.push({ code: "invalid_instructions" });
    return { status: "invalid" };
  }
  if (items.length === 0) return { status: "empty", items: [] };

  const instructions = [];
  for (const [index, item] of items.entries()) {
    const coordinate = normalizePosition(item?.coordinate, diagnostics, "instructions", index);
    if (!coordinate) {
      diagnostics.push({ code: "invalid_instruction_coordinate", index });
      return { status: "invalid" };
    }
    const onInvalid = field => diagnostics.push({ code: "invalid_instruction_attribute", field, index });
    instructions.push({
      coordinate,
      text: optionalValue(item, "text", isGpxText, onInvalid),
      streetName: optionalValue(item, "street_name", isGpxText, onInvalid),
      distanceMeters: optionalValue(item, "distance_meters", isNonNegativeNumber, onInvalid),
      durationSeconds: optionalValue(item, "duration_seconds", isNonNegativeNumber, onInvalid),
      providerCode: optionalValue(item, "provider_code", Number.isInteger, onInvalid),
    });
  }
  return { status: "available", items: instructions };
}

function normalizeSnaps(route, pointCount, diagnostics) {
  if (!Object.hasOwn(route, "snapped_waypoints")) return { status: "missing" };
  const snaps = route.snapped_waypoints;
  if (!Array.isArray(snaps) || snaps.length !== pointCount) {
    diagnostics.push({ code: "invalid_snapped_waypoints", expectedCount: pointCount });
    return { status: "invalid" };
  }
  const positions = [];
  for (const [index, snap] of snaps.entries()) {
    const position = normalizePosition(snap, diagnostics, "snapped_waypoints", index);
    if (!position) {
      diagnostics.push({ code: "invalid_snapped_waypoint_coordinate", index });
      return { status: "invalid" };
    }
    positions.push(position);
  }
  return { status: "available", items: positions };
}

function normalizeCandidate(route, sourceIndex, pointCount, rejected) {
  const warnings = Array.isArray(route?.warnings) ? route.warnings.filter(warning => typeof warning === "string") : [];
  const diagnostics = [];
  const geometry = route?.geometry;
  if (geometry?.type !== "LineString" || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) {
    rejected.push({ code: "invalid_geometry", sourceIndex, warnings });
    return null;
  }

  const coordinates = [];
  for (const [index, raw] of geometry.coordinates.entries()) {
    // Older compatible backends may use named coordinates for the base geometry.
    const coordinate = normalizePosition(raw, diagnostics, "geometry", index, { allowObject: true });
    if (!coordinate) {
      rejected.push({ code: "invalid_geometry_coordinate", sourceIndex, index, warnings });
      return null;
    }
    coordinates.push(coordinate);
  }

  const onInvalid = field => diagnostics.push({ code: "invalid_route_attribute", field });
  return {
    sourceIndex,
    geometry: { type: "LineString", coordinates },
    distanceMeters: optionalValue(route, "distance_meters", isNonNegativeNumber, onInvalid),
    durationSeconds: optionalValue(route, "duration_seconds", isNonNegativeNumber, onInvalid),
    provider: typeof route.provider === "string" && route.provider ? route.provider : "unknown",
    warnings,
    diagnostics,
    snappedWaypoints: normalizeSnaps(route, pointCount, diagnostics),
    instructions: normalizeInstructions(route, diagnostics),
  };
}

// The request has already been normalized for transport. Its points are the
// original input positions, even when the provider returns snapped positions.
export function normalizeRouteSearchResult(payload, request) {
  const points = request.points.map(({ lat, lon }) => Object.freeze({ lat, lon }));
  const locale = request.options?.locale;
  const routes = Array.isArray(payload?.routes)
    ? payload.routes
    : Object.hasOwn(payload ?? {}, "route") ? [payload.route] : [];
  const diagnostics = [];
  const candidates = routes
    .map((route, sourceIndex) => normalizeCandidate(route, sourceIndex, points.length, diagnostics))
    .filter(Boolean);
  if (routes.length === 0) diagnostics.push({ code: "no_routes" });
  return {
    profile: request.profile,
    points: Object.freeze(points),
    locale: typeof locale === "string" ? locale : null,
    candidates,
    diagnostics,
  };
}
