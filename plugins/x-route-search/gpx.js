import { formatGpxDecimal } from "../../src/gpx/serialize.js";

function formatRouteNameDistance(distanceMeters) {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) {
    return null;
  }
  if (distanceMeters >= 1000) {
    return `${(distanceMeters / 1000).toFixed(1)}km`;
  }
  return `${Math.round(distanceMeters)}m`;
}

function formatRouteNameDuration(durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }
  const roundedMinutes = Math.max(1, Math.round(durationSeconds / 60));
  if (roundedMinutes < 60) {
    return `${roundedMinutes}min`;
  }
  const hours = Math.floor(roundedMinutes / 60);
  const minutes = roundedMinutes % 60;
  return minutes > 0 ? `${hours}h${minutes}m` : `${hours}h`;
}

function createRouteSourceName({ profile, routeIndex, routeCount, distanceMeters, durationSeconds }) {
  const suffix = routeCount > 1 ? ` ${routeIndex + 1}` : "";
  const details = [profile, formatRouteNameDistance(distanceMeters), formatRouteNameDuration(durationSeconds)]
    .filter(Boolean)
    .join("-");
  const detailSuffix = details ? ` (${details})` : "";
  return `Route${suffix}${detailSuffix}.gpx`;
}

function buildWaypoint(point, index, points, snapped) {
  const name = index === 0 ? "Start" : index === points.length - 1 ? "Goal" : `Via ${index}`;
  const waypoint = { ...point, name };
  if (snapped) {
    const lon = snapped.lon === 180 ? -180 : snapped.lon;
    waypoint.description = `Routing point (lat, lon): ${formatGpxDecimal(snapped.lat)}, ${formatGpxDecimal(lon)}`;
  }
  return waypoint;
}

// Returns input for gpx.create(). Only the caller can register the document.
export function createRouteGpx(result, candidateIndex, selection) {
  const candidate = Number.isInteger(candidateIndex) && result.candidates[candidateIndex];
  if (!candidate) throw new RangeError("Unknown route candidate");

  const waypoints = [];
  const routes = [];
  const tracks = [];
  const unavailable = {};

  if (selection.waypoints === true) {
    const snapped = candidate.snappedWaypoints.items;
    for (const [index, point] of result.points.entries()) {
      waypoints.push(buildWaypoint(point, index, result.points, snapped?.[index]));
    }
    if (waypoints.length === 0) unavailable.waypoints = "missing";
  }
  if (selection.routes === true) {
    const { status, items } = candidate.instructions;
    if (status === "available") {
      routes.push({ points: items.map(({ coordinate, text, streetName }) => ({
        ...coordinate,
        ...(text ? { description: text } : {}),
        ...(streetName ? { name: streetName } : {}),
      })) });
    } else {
      unavailable.routes = status;
    }
  }
  if (selection.tracks === true) {
    tracks.push({ segments: [{ points: candidate.geometry.coordinates.map(point => ({ ...point, timestamp: null })) }] });
  }

  const document = waypoints.length || routes.length || tracks.length
    ? {
        name: createRouteSourceName({
          profile: result.profile,
          routeIndex: candidateIndex,
          routeCount: result.candidates.length,
          distanceMeters: candidate.distanceMeters,
          durationSeconds: candidate.durationSeconds,
        }),
        waypoints,
        routes,
        tracks,
      }
    : null;
  return { document, unavailable };
}

