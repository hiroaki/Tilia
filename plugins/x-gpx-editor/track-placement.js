const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export function initialTrackCoordinates(map) {
  const size = map.getSize();
  if (size.x < 2 || size.y < 2) return null;

  const world = map.getPixelWorldBounds();
  const north = world ? clamp(map.unproject(world.min).lat, -90, 90) : 90;
  const south = world ? clamp(map.unproject(world.max).lat, -90, 90) : -90;
  const points = placeTrack(map, size, north, south);
  if (points) return points;

  const center = map.getCenter();
  const lat = clamp(center.lat, south, north);
  const lng = map.wrapLatLng(center).lng;
  // Move to the equivalent view only if the visible base world cannot fit the track.
  if (lng === center.lng && lat === center.lat) return null;
  map.setView([lat, lng], map.getZoom(), { animate: false });
  return placeTrack(map, size, north, south);
}

function placeTrack(map, size, north, south) {
  const northwest = map.latLngToContainerPoint([north, -180]);
  const southeast = map.latLngToContainerPoint([south, 180]);
  const left = Math.max(0, northwest.x), right = Math.min(size.x, southeast.x);
  const top = Math.max(0, northwest.y), bottom = Math.min(size.y, southeast.y);
  if (right - left < 2 || bottom - top < 2) return null;
  const dx = Math.min(32, (right - left) / 4);
  const dy = Math.min(18, (bottom - top) / 4);
  const x = clamp(size.x / 2, left + dx, right - dx);
  const y = clamp(size.y / 2, top + dy, bottom - dy);
  const points = [[x - dx, y + dy], [x + dx, y - dy]].map(pixel => {
    const point = map.containerPointToLatLng(pixel);
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
    // Add Track only. GPX 1.1 excludes +180, so cap rounding at the east
    // edge until longitude handling is unified across GPX input and output.
    return { lat: clamp(point.lat, -90, 90), lng: clamp(point.lng, -180, 180 - 1e-9) };
  });
  const [first, last] = points;
  if (!first || !last || (first.lat === last.lat && first.lng === last.lng)) return null;
  return points;
}
