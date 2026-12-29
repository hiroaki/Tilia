import Pbf from "./vendor/pbf/index.js";

// GTFS Realtime 2.0: decode only the fields needed for a VehiclePositions snapshot.
// Unknown fields (including trip updates and alerts) are skipped by pbf.
function message(pbf, read, target) {
  const end = pbf.readVarint() + pbf.pos;
  if (end > pbf.length) throw new Error("Truncated GTFS-RT message");
  pbf.readFields(read, target, end);
  if (pbf.pos !== end) throw new Error("Invalid GTFS-RT message length");
}

function header(tag, data, pbf) {
  if (tag === 1) data.version = pbf.readString();
  if (tag === 2) data.incrementality = pbf.readVarint();
  if (tag === 3) data.timestamp = pbf.readVarint();
}

function position(tag, record, pbf) {
  if (tag === 1) record.lat = pbf.readFloat();
  if (tag === 2) record.lon = pbf.readFloat();
}

function descriptor(tag, record, pbf) {
  if (tag === 1) record.id = pbf.readString().trim();
}

function trip(tag, record, pbf) {
  if (tag === 1) record.tripId = pbf.readString();
  if (tag === 2) record.tripStart = pbf.readString();
  if (tag === 3) record.tripDate = pbf.readString();
  if (tag === 4) record.relationship = pbf.readVarint();
  if (tag === 5) record.routeId = pbf.readString();
}

function vehicle(tag, record, pbf) {
  if (tag === 1) message(pbf, trip, record);
  if (tag === 2) message(pbf, position, record);
  if (tag === 3) record.sequence = pbf.readVarint();
  if (tag === 4) record.status = pbf.readVarint();
  if (tag === 5) record.observed = pbf.readVarint();
  if (tag === 7) record.stopId = pbf.readString();
  if (tag === 8) message(pbf, descriptor, record);
}

function entity(tag, record, pbf) {
  if (tag === 4) message(pbf, vehicle, record);
}

function feed(tag, data, pbf) {
  if (tag === 1) message(pbf, header, data);
  if (tag !== 2) return;
  const record = {};
  message(pbf, entity, record);
  const { id, lat, lon } = record;
  if (id && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
    data.positions.set(id, [lat, lon]);
    data.vehicles.set(id, record);
  }
}

export function decodeSnapshot(buffer) {
  // pbf 4 reads floats relative to the underlying buffer, not a view offset.
  const pbf = new Pbf(buffer.byteOffset ? new Uint8Array(buffer) : buffer);
  const data = pbf.readFields(feed, { incrementality: 0, positions: new Map(), vehicles: new Map() });
  if (pbf.pos !== pbf.length || data.version !== "2.0" || data.incrementality !== 0
      || !Number.isFinite(new Date(data.timestamp * 1000).getTime())) {
    throw new Error("Expected a timestamped GTFS-RT 2.0 FULL_DATASET");
  }
  return data;
}
