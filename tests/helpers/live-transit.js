import Pbf from "../../plugins/x-live-transit/vendor/pbf/index.js";

export function snapshot(rows, timestamp = 1700000000, mode = 0) {
  const feed = new Pbf();
  feed.writeMessage(1, (_, header) => {
    header.writeStringField(1, "2.0");
    header.writeVarintField(2, mode);
    header.writeVarintField(3, timestamp);
  });
  rows.forEach(([id, lat, lon, detail], index) => {
    feed.writeMessage(2, (_, entity) => {
      entity.writeStringField(1, String(index));
      entity.writeMessage(4, (_, vehicle) => {
        if (detail) {
          vehicle.writeMessage(1, (_, trip) => {
            trip.writeStringField(1, detail.trip);
            if (detail.tripDate) trip.writeStringField(3, detail.tripDate);
            trip.writeVarintField(4, detail.relationship ?? 0);
            trip.writeStringField(5, detail.route ?? "R");
          });
          if (detail.sequence !== undefined) vehicle.writeVarintField(3, detail.sequence);
          if (detail.status !== undefined) vehicle.writeVarintField(4, detail.status);
          if (detail.observed !== null) vehicle.writeVarintField(5, detail.observed ?? timestamp);
          if (detail.stop !== undefined) vehicle.writeStringField(7, detail.stop);
        }
        vehicle.writeMessage(2, (_, pos) => {
          pos.writeFloatField(1, lat);
          pos.writeFloatField(2, lon);
        });
        vehicle.writeMessage(8, (_, desc) => desc.writeStringField(1, id));
      });
    });
  });
  return feed.finish();
}
