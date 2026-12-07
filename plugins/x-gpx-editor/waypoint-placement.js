export function waypointPosition({ lat, lng }) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  // GPX 1.1 includes the west edge and excludes +180.
  return { lat: Math.max(-90, Math.min(90, lat)), lon: Math.max(-180, Math.min(180 - 1e-9, lng)) };
}

export function initialWaypointPosition(map) {
  const center = map.getCenter();
  const point = waypointPosition(center);
  if (!point || point.lon === center.lng) return point;
  const pixel = map.latLngToContainerPoint([point.lat, point.lon]);
  const size = map.getSize();
  if (pixel.x >= 0 && pixel.x < size.x && pixel.y >= 0 && pixel.y < size.y) return point;
  const wrapped = waypointPosition(map.wrapLatLng(center));
  if (wrapped) map.setView([wrapped.lat, wrapped.lon], map.getZoom(), { animate: false });
  return wrapped;
}
