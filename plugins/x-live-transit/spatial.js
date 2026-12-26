const spatial = new WeakMap();
function extent(points) {
  const bounds = [90, 180, -90, -180];
  for (const [lat, lon] of points) {
    bounds[0] = Math.min(bounds[0], lat); bounds[1] = Math.min(bounds[1], lon);
    bounds[2] = Math.max(bounds[2], lat); bounds[3] = Math.max(bounds[3], lon);
  }
  return points.length ? bounds : null;
}
export function coverage(dataset) {
  if (!spatial.has(dataset)) {
    const stops = dataset.coverage ?? dataset.routes.flatMap(route =>
      route.variants.flatMap(trip => trip.stops.map(stop => stop.point).filter(Boolean)));
    const ownersByShape = new Map();
    dataset.routes.forEach((route, routeIndex) => route.variants.forEach((variant, variantIndex) => {
      const id = variant.shapeId;
      if (!id || !(dataset.shapes.get(id)?.length >= 2)) return;
      if (!ownersByShape.has(id)) ownersByShape.set(id, []);
      ownersByShape.get(id).push({routeIndex, variantIndex});
    }));
    spatial.set(dataset, { stops, ownersByShape, bounds: extent(stops),
      shapes: new Map([...dataset.shapes].map(([id, points]) => [id, extent(points)])) });
  }
  return spatial.get(dataset);
}
export function intersects(a, b) {
  return a && b && a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export const pathKey = ({feed, routeIndex, variantIndex}) =>
  JSON.stringify([feed.staticUrl, routeIndex, variantIndex]);

const radians = Math.PI / 180;
const meters = 6371000 * radians;
const wrap = degrees => degrees > 180 ? degrees - 360 : degrees < -180 ? degrees + 360 : degrees;
const epsilon = 1e-8; // meters, for roundoff on inclusive boundaries

export function distance(a, b) {
  if (!a || !b) return Infinity;
  return meters * Math.hypot(b[0] - a[0],
    wrap(b[1] - a[1]) * Math.cos((a[0] + b[0]) * radians / 2));
}

// Use the smallest cosine across the latitude band for mean-latitude
// point distances. Split at the dateline and avoid polar prefiltering.
export function searchBoxes([lat, lon], radius) {
  const dy = (radius + epsilon) / meters;
  if (Math.abs(lat) + dy >= 89.9) return null;
  const dx = dy / Math.cos((Math.abs(lat) + dy) * radians);
  const box = (west, east) => [lat - dy, west, lat + dy, east];
  if (lon - dx < -180) return [box(-180, lon + dx), box(lon - dx + 360, 180)];
  if (lon + dx > 180) return [box(lon - dx, 180), box(-180, lon + dx - 360)];
  return [box(lon - dx, lon + dx)];
}

export function insideBoxes(point, boxes) {
  return point && (!boxes || boxes.some(b => point[0] >= b[0] && point[0] <= b[2] &&
    point[1] >= b[1] && point[1] <= b[3]));
}

// Only the directly hit shape needs the closest point. For a radius query
// stop at the first qualifying segment, even when both endpoints are outside.
export function nearestPoint([lat, lon], points, radius = Infinity) {
  if (!points || points.length < 2) return null;
  const scale = meters * Math.cos(lat * radians);
  let best = Infinity, result = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const delta = wrap(b[1] - a[1]);
    // Keep the segment continuous in the world copy nearest the center.
    const start = wrap(a[1] - lon + delta / 2) - delta / 2;
    const x = start * scale, y = (a[0] - lat) * meters;
    const dx = delta * scale, dy = (b[0] - a[0]) * meters;
    const length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, -(x * dx + y * dy) / length2)) : 0;
    const d2 = (x + t * dx) ** 2 + (y + t * dy) ** 2;
    if (d2 >= best || d2 > (radius + epsilon) ** 2) continue;
    best = d2;
    result = [a[0] + t * (b[0] - a[0]), wrap(a[1] + t * delta)];
    if (Number.isFinite(radius)) break;
  }
  return result;
}

const collator = new Intl.Collator("ja", {numeric: true});
function ordered(choices, datasets) {
  const route = c => datasets.get(c.feed).routes[c.routeIndex];
  return [...choices.values()].sort((a, b) =>
    collator.compare(route(a).label, route(b).label) ||
    collator.compare(route(a).variants[a.variantIndex].headsign, route(b).variants[b.variantIndex].headsign) ||
    pathKey(a).localeCompare(pathKey(b)));
}

// datasets is the visible feed -> dataset map. Screen-only hits remain
// selectable separately and never expand the geographic search.
export function nearbyPaths(click, points, direct, datasets, screen = [], radius = 20, catalog = datasets) {
  const center = nearestPoint(click, points);
  const hits = new Map(direct.map(c => [pathKey(c), c]));
  const nearby = new Map(), overlap = new Map();
  if (center) {
    const boxes = searchBoxes(center, radius);
    for (const [feed, data] of datasets) {
      const {shapes, ownersByShape} = coverage(data);
      for (const [id, owners] of ownersByShape) {
        const bounds = shapes.get(id);
        // A wide extent may include a segment crossing the dateline.
        if (boxes && bounds[3] - bounds[1] < 180 && !boxes.some(b => intersects(bounds, b))) continue;
        if (!nearestPoint(center, data.shapes.get(id), radius)) continue;
        for (const owner of owners) {
          const choice = {feed, ...owner};
          const key = pathKey(choice);
          if (!hits.has(key)) nearby.set(key, choice);
        }
      }
    }
  }
  for (const choice of screen) {
    const key = pathKey(choice);
    if (!hits.has(key) && !nearby.has(key)) overlap.set(key, choice);
  }
  return {click, center, direct: ordered(hits, catalog), nearby: ordered(nearby, datasets),
    overlap: ordered(overlap, catalog)};
}

function validPoint(point) {
  return Number.isFinite(point?.[0]) && Math.abs(point[0]) <= 90 &&
    Number.isFinite(point[1]) && Math.abs(point[1]) <= 180;
}

export function hasCoordinates({shape, stops}) {
  return shape?.some(validPoint) || stops.some(stop => validPoint(stop.point));
}

// Include the full line and the actual stops, which can lie beyond the line.
export function candidateExtent(paths) {
  let south = 90, west = 180, north = -90, east = -180;
  let points = 0, missing = 0, stopsOnly = 0;
  function include(point) {
    if (!validPoint(point)) return;
    south = Math.min(south,point[0]);
    north = Math.max(north,point[0]);
    west = Math.min(west,point[1]);
    east = Math.max(east,point[1]);
    points++;
  }
  for (const {shape, stops} of paths) {
    const before = points;
    if (shape) for (const point of shape) include(point);
    const hasLine = points-before >= 2;
    for (const stop of stops) include(stop.point);
    if (points === before) missing++;
    else if (!hasLine) stopsOnly++;
  }
  return {bounds:points ? [[south,west],[north,east]] : null, missing, stopsOnly};
}
