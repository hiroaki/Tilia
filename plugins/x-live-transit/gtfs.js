import { unzipSync } from "./vendor/fflate/browser.js";

const filenames = ["agency", "routes", "trips", "stops", "stop_times", "shapes"];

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
    if (match[2] === "," && token.lastIndex < text.length) continue;
    if (!columns) {
      columns = fields.map(field => row.indexOf(field));
      if (columns.some((index, i) => index < 0 && ![
        "route_short_name", "route_long_name", "direction_id", "trip_headsign", "shape_id", "parent_station", "pickup_type",
        "agency_id", "location_type", "platform_code", "stop_headsign",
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
  const agencies = new Map();
  if (entries["agency.txt"]) {
    for (const [id, name] of table("agency", "agency_id", "agency_name")) agencies.set(id, name);
  }
  const routes = new Map();
  for (const [id, short, long, agencyId] of table("routes", "route_id", "route_short_name", "route_long_name", "agency_id")) {
    const agency = agencyId || (agencies.size === 1 ? agencies.keys().next().value : null);
    if (id) routes.set(id, { id, agencyId, resolvedAgencyId: agency, agencyName: agencies.get(agency), label: short || long || id, variants: new Map() });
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
  for (const [id, name, lat, lon, parent, locationType, platformCode] of table("stops",
    "stop_id", "stop_name", "stop_lat", "stop_lon", "parent_station", "location_type", "platform_code")) {
    stops.set(id, { name: name || id, point: point(lat, lon), parent, locationType, platformCode });
  }
  const stopDirectory = [...stops].map(([stopId, stop]) => ({ ...stop, stopId }));
  const stopIndex = new Map(stopDirectory.map((stop, index) => [stop.stopId, index]));
  const tripVisits = new Map(), noPickup = new Map();
  const overrides = new Map();
  const signs = [""], signIds = new Map([["", 0]]);
  for (const [tripId, stopId, sequence, pickupType, stopHeadsign] of table("stop_times",
    "trip_id", "stop_id", "stop_sequence", "pickup_type", "stop_headsign")) {
    const trip = representative.get(tripId);
    const stop = stops.get(stopId);
    if (!stop || !trips.has(tripId) || !/^\d+$/.test(sequence)) continue;
    if (trip) trip.stops.push({ ...stop, stopId, sequence: +sequence, pickupType, stopHeadsign });
    if (pickupType === "1") {
      if (!noPickup.has(tripId)) noPickup.set(tripId, new Set());
      noPickup.get(tripId).add(+sequence);
    }
    let visits = tripVisits.get(tripId);
    if (!visits) tripVisits.set(tripId, visits = []);
    if (!signIds.has(stopHeadsign)) signIds.set(stopHeadsign, signs.push(stopHeadsign) - 1);
    if (pickupType || stopHeadsign) {
      if (!overrides.has(tripId)) overrides.set(tripId, new Map());
      overrides.get(tripId).set(visits.length, [pickupType, signIds.get(stopHeadsign)]);
    }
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
  // Live matching uses the compact sequence/index pairs. Search also needs
  // conditions and headsigns aligned with each visit, including return visits.
  const visitPatterns = new Map(), patterns = new Map(), tripPatterns = new Map();
  for (const [tripId, pairs] of tripVisits) {
    const details = overrides.get(tripId);
    const order = [];
    for (let i = 0; i < pairs.length; i += 2) order.push(i);
    order.sort((a, b) => pairs[a] - pairs[b]);
    const sorted = [], pickup = [], headsign = [];
    for (const i of order) {
      const entry = details?.get(i);
      sorted.push(pairs[i], pairs[i + 1]);
      pickup.push(entry?.[0] ?? "");
      headsign.push(entry?.[1] ?? 0);
    }
    const key = sorted.join(",");
    if (!visitPatterns.has(key)) visitPatterns.set(key, Uint32Array.from(sorted));
    const visits = visitPatterns.get(key);
    tripVisits.set(tripId, visits);
    const signature = trips.get(tripId);
    const patternKey = JSON.stringify([signature, key, pickup, headsign]);
    if (!patterns.has(patternKey)) {
      patterns.set(patternKey, { signature, visits, pickup, headsign });
    }
    tripPatterns.set(tripId, patterns.get(patternKey));
  }
  return {
    routes: [...routes.values()].filter(route => route.variants.size).map(route => ({
      ...route, variants: [...route.variants.values()].map(trip => ({
        ...trip, stops: trip.stops.sort((a, b) => a.sequence - b.sequence),
      })),
    })).sort((a, b) => a.label.localeCompare(b.label, "ja", { numeric: true })),
    signs, tripPatterns, patterns: [...patterns.values()],
    shapes, trips, tripVisits, stopDirectory, noPickup, coverage: [...stops.values()].map(stop => stop.point).filter(Boolean),
  };
}
