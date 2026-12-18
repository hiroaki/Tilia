// Provisional local discovery rule, not a physical platform identity.
export const NEARBY_STOP_METERS = 40;
const normalize = name => name.normalize("NFKC").trim().replace(/\s+/g, " ");
function distance(a, b) {
  const radians = Math.PI / 180;
  const x = (b[1] - a[1]) * radians * Math.cos((a[0] + b[0]) * radians / 2);
  const y = (b[0] - a[0]) * radians;
  return 6371000 * Math.hypot(x, y);
}
function related(origin, sourceFeed, stop, feed) {
  if (sourceFeed === feed && !!origin.stopId && stop.stopId === origin.stopId) return true;
  if (!origin.point || !stop.point) return false;
  // parent_station IDs have meaning only within the source that declared them.
  if (sourceFeed === feed && origin.parent && origin.parent === stop.parent) {
    return distance(origin.point, stop.point) <= 120;
  }
  return normalize(origin.name) === normalize(stop.name) &&
    distance(origin.point, stop.point) <= NEARBY_STOP_METERS;
}

export function findBoardingPaths(origin, sourceFeed, datasets) {
  const candid = [];
  for (const [feed, data] of datasets) {
    if (!data) continue;
    const signatures = new Map();
    data.routes.forEach((route, routeIndex) => route.variants.forEach((variant, variantIndex) => {
      signatures.set(variant.signature, {routeIndex, variantIndex, variant});
    }));
    const found = new Set();
    const add = (choice, stops, restricted = new Set()) => {
      stops.forEach((stop, visitIndex) => {
        if (stop.pickupType === "1" || restricted.has(stop.sequence) || !related(origin, sourceFeed, stop, feed)) return;
        const key = JSON.stringify([choice.routeIndex, choice.variantIndex,
          stops.map(visit => [visit.stopId, visit.sequence]), visitIndex]);
        if (found.has(key)) return;
        found.add(key);
        candid.push({feed, ...choice, stops, stop, visitIndex});
      });
    };
    if (!data.tripVisits || !data.stopDirectory) {
      for (const choice of signatures.values()) add(choice, choice.variant.stops);
      continue;
    }
    const eligible = new Set();
    data.stopDirectory.forEach((stop, index) => { if (related(origin, sourceFeed, stop, feed)) eligible.add(index); });
    if (!eligible.size) continue;
    const decompressed = new WeakMap();
    for (const [tripId, visits] of data.tripVisits) {
      const choice = signatures.get(data.trips.get(tripId));
      if (!choice) continue;
      if (!decompressed.has(visits)) {
        let any = false;
        for (let i=1; i<visits.length; i+=2) if (eligible.has(visits[i])) { any = true; break; }
        const stops = [];
        if (any) for (let i=0; i<visits.length; i+=2) {
          stops.push({...data.stopDirectory[visits[i+1]], sequence:visits[i]});
        }
        decompressed.set(visits, any ? {stops:stops.sort((a,b) => a.sequence-b.sequence), used:new Set()} : null);
      }
      const pattern = decompressed.get(visits);
      if (!pattern) continue;
      const restricted = data.noPickup?.get(tripId);
      const key = [choice.variant.signature, ...(restricted ?? [])].join(";");
      if (!pattern.used.has(key)) {
        pattern.used.add(key);
        add(choice, pattern.stops, restricted);
      }
    }
  }
  return candid.sort((a,b) => (a.feed === sourceFeed ? -1 : 0) - (b.feed === sourceFeed ? -1 : 0) ||
    a.routeIndex - b.routeIndex || a.variantIndex - b.variantIndex || a.visitIndex - b.visitIndex);
}
