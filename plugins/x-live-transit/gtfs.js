import { unzipSync } from "./vendor/fflate/browser.js";

const filenames = ["routes", "trips", "stops", "stop_times", "shapes"];

function* rows(bytes, fields) {
  if (!bytes) throw new Error("Missing GTFS table");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const token = /("(?:[^"]|"")*"|[^,\r\n"]*)(,|\r?\n|$)/gy;
  let columns, row = [];
  while (token.lastIndex < text.length) {
    const match = token.exec(text);
    if (!match || !match[0]) throw new Error("Invalid GTFS CSV");
    const val = match[1];
    row.push(val.startsWith('"') ? val.slice(1, -1).replaceAll('""', '"') : val);
    if (match[2] === ",") continue;
    if (!columns) {
      columns = fields.map(field => row.indexOf(field));
      if (columns.some((index, i) => index < 0 && ![
        "route_short_name", "route_long_name", "direction_id", "trip_headsign", "shape_id", "parent_station", "pickup_type",
      ].includes(fields[i]))) throw new Error("Invalid GTFS columns");
    } else if (row.length > 1 || row[0]) {
      yield columns.map(col => row[col] ?? "");
    }
    row = [];
  }
  if (!columns) throw new Error("Empty GTFS table");
}

function point(lat, lon) {
  return lat.trim() && lon.trim() && Math.abs(+lat) <= 90 && Math.abs(+lon) <= 180
    ? [+lat, +lon] : null;
}

export function parseGtfs(zip) {
  let total = 0;
  const entries = unzipSync(zip, { filter: ({ name, originalSize }) => {
    if (!filenames.some(key => name === key + ".txt")) return false;
    total += originalSize;
    if (total > 110_000_000) throw new Error("GTFS tables exceed demo size limit");
    return true;
  } });
  const table = (name, ...fields) => rows(entries[name + ".txt"], fields);
  const routes = new Map();
  for (const [id, short, long] of table("routes", "route_id", "route_short_name", "route_long_name")) {
    if (id) routes.set(id, { id, label: short || long || id, variants: new Map() });
  }
  const representative = new Map();
  const trips = new Map();
  for (const [routeId, tripId, direction, headsign, shapeId] of table("trips", "route_id", "trip_id",
    "direction_id", "trip_headsign", "shape_id")) {
    const route = routes.get(routeId);
    if (!route || !tripId) continue;
    const key = JSON.stringify([direction, headsign, shapeId]);
    const signature = JSON.stringify([routeId, key]);
    trips.set(tripId, signature);
    if (route.variants.has(key)) continue;
    const trip = { tripId, direction, headsign, shapeId, signature, stops: [] };
    route.variants.set(key, trip);
    representative.set(tripId, trip);
  }
  const stops = new Map();
  for (const [id, name, lat, lon, parent] of table("stops", "stop_id", "stop_name", "stop_lat", "stop_lon", "parent_station")) {
    stops.set(id, { name: name || id, point: point(lat, lon), parent });
  }
  const stopDirectory = [...stops].map(([stopId, stop]) => ({ ...stop, stopId }));
  const stopIndex = new Map(stopDirectory.map((stop, index) => [stop.stopId, index]));
  const tripVisits = new Map(), noPickup = new Map();
  for (const [tripId, stopId, sequence, pickupType] of table("stop_times", "trip_id", "stop_id", "stop_sequence", "pickup_type")) {
    const trip = representative.get(tripId);
    const stop = stops.get(stopId);
    if (!stop || !trips.has(tripId) || !/^\d+$/.test(sequence)) continue;
    if (trip) trip.stops.push({ ...stop, stopId, sequence: +sequence, pickupType });
    if (pickupType === "1") {
      if (!noPickup.has(tripId)) noPickup.set(tripId, new Set());
      noPickup.get(tripId).add(+sequence);
    }
    let visits = tripVisits.get(tripId);
    if (!visits) tripVisits.set(tripId, visits = []);
    visits.push(+sequence, stopIndex.get(stopId));
  }
  const shapes = new Map();
  if (entries["shapes.txt"]) {
    for (const [id, lat, lon, seq] of table("shapes", "shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence")) {
      if (!id || !/^\d+$/.test(seq)) continue;
      const coords = point(lat, lon);
      if (!coords) continue;
      if (!shapes.has(id)) shapes.set(id, []);
      shapes.get(id).push({ seq: +seq, coords });
    }
  }
  for (const [id, points] of shapes) shapes.set(id, points.sort((a, b) => a.seq - b.seq).map(p => p.coords));
  if (![...representative.values()].some(trip => trip.stops.length)) throw new Error("No usable stop times");
  const visitPatterns = new Map();
  for (const [tripId, visits] of tripVisits) {
    const key = visits.join(",");
    if (!visitPatterns.has(key)) visitPatterns.set(key, Uint32Array.from(visits));
    tripVisits.set(tripId, visitPatterns.get(key));
  }
  return {
    routes: [...routes.values()].filter(route => route.variants.size).map(route => ({
      ...route, variants: [...route.variants.values()].map(trip => ({
        ...trip, stops: trip.stops.sort((a, b) => a.sequence - b.sequence),
      })),
    })).sort((a, b) => a.label.localeCompare(b.label, "ja", { numeric: true })),
    shapes, trips, tripVisits, stopDirectory, noPickup, coverage: [...stops.values()].map(stop => stop.point).filter(Boolean),
  };
}
