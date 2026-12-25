import { distance, insideBoxes, searchBoxes } from "./spatial.js";

export const NEARBY_STOP_METERS = 40;
const normalize = name => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const views = new WeakMap();

// Pre-extension v2 stores only prohibited sequences. Never infer that the
// remaining visits had unrestricted pickup or a known local headsign.
function legacyPatterns(data, variants, byTrip) {
  if (!data.tripVisits || !data.stopDirectory || !data.trips) {
    return [...variants.values()].map(({variant}) => ({
      signature: variant.signature, stops: variant.stops,
    }));
  }
  const patterns = new Map(), visitKeys = new WeakMap();
  for (const [id, visits] of data.tripVisits) {
    const signature = data.trips.get(id);
    const restricted = data.noPickup?.get(id);
    if (!visitKeys.has(visits)) visitKeys.set(visits, visits.join(","));
    const key = JSON.stringify([signature, visitKeys.get(visits), [...(restricted ?? [])].sort()]);
    if (patterns.has(key)) {
      byTrip.set(id, patterns.get(key));
      continue;
    }
    const stops = [];
    for (let i = 0; i < visits.length; i += 2) {
      const sequence = visits[i];
      stops.push({...data.stopDirectory[visits[i + 1]], sequence,
        pickupType: restricted?.has(sequence) ? "1" : undefined});
    }
    patterns.set(key, {signature, stops: stops.sort((a, b) => a.sequence - b.sequence)});
    byTrip.set(id, patterns.get(key));
  }
  return patterns.values();
}

function view(data) {
  if (views.has(data)) return views.get(data);
  const variants = new Map();
  data.routes.forEach((route, routeIndex) => route.variants.forEach((variant, variantIndex) => {
    variants.set(variant.signature, {route, routeIndex, variant, variantIndex});
  }));
  const directory = new Map(data.stopDirectory?.map(stop => [stop.stopId, stop]));
  const patterns = [], locations = new Map();
  const limited = !data.patterns;
  const byTrip = limited ? new Map() : data.tripPatterns;
  const byPattern = new WeakMap();
  for (const pattern of data.patterns ?? legacyPatterns(data, variants, byTrip)) {
    const choice = variants.get(pattern.signature);
    if (!choice) continue;
    const stops = pattern.stops ?? pattern.pickup.map((pickupType, i) => ({
      ...data.stopDirectory[pattern.visits[2*i + 1]], sequence: pattern.visits[2*i],
      pickupType, stopHeadsign: data.signs[pattern.headsign[i]],
    }));
    const path = {...choice, stops, limited, patternIndex: patterns.length};
    patterns.push(path);
    byPattern.set(pattern, path);
    for (const stop of stops) {
      if (!stop.stopId || locations.has(stop.stopId) || (stop.locationType && stop.locationType !== "0")) continue;
      const parent = directory.get(stop.parent);
      const {sequence, pickupType, stopHeadsign, ...location} = stop;
      locations.set(stop.stopId, {stop: location,
        name: normalize(stop.name), parentName: parent && normalize(parent.name)});
    }
  }
  const result = {patterns, locations, limited, byTrip, byPattern, representativeOnly: !data.tripVisits || !data.stopDirectory || !data.trips};
  views.set(data, result);
  return result;
}

// Resolve a live trip to its static pattern without retaining the vehicle.
export function tripPath(data, tripId) {
  const {byTrip, byPattern} = view(data);
  return byPattern.get(byTrip.get(tripId));
}

export function searchCapabilities(data) {
  const {limited, representativeOnly} = view(data);
  return {limited, representativeOnly};
}

export function visitedStops(data) {
  return Array.from(view(data).locations.values(), item => item.stop);
}

function byDistance(a, b) {
  return a.distance - b.distance || a.feed.label?.localeCompare(b.feed.label, "ja") ||
    a.feed.staticUrl?.localeCompare(b.feed.staticUrl) || a.stop.stopId.localeCompare(b.stop.stopId);
}

export function searchStops(query, datasets, center) {
  const term = normalize(query);
  const results = [];
  if (!term) return results;
  const rank = name => name === term ? 0 : name?.startsWith(term) ? 1 : name?.includes(term) ? 2 : 3;
  for (const [feed, data] of datasets) {
    if (!data) continue;
    for (const {stop, name, parentName} of view(data).locations.values()) {
      const match = Math.min(rank(name), rank(parentName));
      if (match < 3) results.push({feed, stop, match, distance: distance(center, stop.point)});
    }
  }
  return results.sort((a, b) => a.match - b.match || byDistance(a, b));
}

export function relatedStops(origin, sourceFeed, datasets) {
  const results = [];
  const boxes = origin.point && searchBoxes(origin.point, 80);
  const originName = normalize(origin.name);
  for (const [feed, data] of datasets) {
    if (!data) continue;
    for (const {stop, name} of view(data).locations.values()) {
      const same = sourceFeed === feed && origin.stopId === stop.stopId;
      const sibling = sourceFeed === feed && origin.parent && origin.parent === stop.parent;
      if (!same && !sibling && (!origin.point || !insideBoxes(stop.point, boxes))) continue;
      const meters = distance(origin.point, stop.point);
      const reason = same ? "origin" : sibling ? "parent" : name && name === originName ? "name" : "nearby";
      if (!same && !sibling && meters > 1e-8 + (reason === "name" ? 80 : NEARBY_STOP_METERS)) continue;
      const group = same ? 1 : sibling ? (meters <= 120 + 1e-8 ? 2 : 4) :
        reason === "name" ? (meters <= NEARBY_STOP_METERS + 1e-8 ? 3 : 4) : 5;
      results.push({feed, stop, reason, group, distance: meters});
    }
  }
  return results.sort((a, b) => a.group - b.group || byDistance(a, b));
}

export function boardingChoices(locations, datasets) {
  const targets = new Map();
  for (const {feed, stop} of locations) {
    if (!targets.has(feed)) targets.set(feed, new Set());
    targets.get(feed).add(stop.stopId);
  }
  const departures = [], arrivals = [];
  for (const [feed, data] of datasets) {
    const ids = targets.get(feed);
    if (!data || !ids) continue;
    const {patterns, locations: visited} = view(data);
    for (const pattern of patterns) {
      const {stops, variant, patternIndex} = pattern;
      stops.forEach((stop, visitIndex) => {
        if (!ids.has(stop.stopId) || !visited.has(stop.stopId)) return;
        const terminal = visitIndex === stops.length - 1;
        if (!terminal && stop.pickupType === "1") return;
        const key = JSON.stringify([feed.staticUrl, variant.signature, patternIndex, visitIndex]);
        const choice = {feed, ...pattern, key, visitIndex, stop};
        if (terminal) {
          // The final visit says nothing about pickup or drop-off permission.
          arrivals.push(choice);
          return;
        }
        departures.push({...choice, next:stops[visitIndex + 1],
          headsign: stop.stopHeadsign || variant.headsign || null,
          checkPickup: pattern.limited || !!stop.pickupType && stop.pickupType !== "0"});
      });
    }
  }
  return {departures, arrivals};
}

export const locationKey = (feed, stop) => JSON.stringify([feed.staticUrl, stop.stopId]);

// Keep both lists in the same physical order, including stops without a platform code.
export function registerStopPaths(related, datasets, registerPath) {
  const {departures, arrivals} = boardingChoices(related,datasets);
  const rank = new Map(related.map(({feed,stop},i) => [locationKey(feed,stop),i]));
  const order = (a,b) => rank.get(locationKey(a.feed,a.stop)) - rank.get(locationKey(b.feed,b.stop)) ||
    a.routeIndex - b.routeIndex || a.variantIndex - b.variantIndex || a.visitIndex - b.visitIndex;
  return {departures:departures.sort(order).map(registerPath), arrivals:arrivals.sort(order).map(registerPath)};
}

// Compatibility only: collapse variants sharing the same physical visit.
export function findBoardingPaths(origin, sourceFeed, datasets) {
  const locations = relatedStops(origin, sourceFeed, datasets).filter(item => item.group <= 3);
  const {departures, arrivals} = boardingChoices(locations, datasets);
  const seen = new Set();
  return departures.concat(arrivals).filter(({feed, variant, stops, stop, visitIndex}) => {
    if (stop.pickupType === "1") return false;
    // Some v2 directories contain the same ID at conflicting coordinates.
    if (!(sourceFeed === feed && origin.stopId === stop.stopId) &&
        distance(origin.point, stop.point) > 1e-8 + (sourceFeed === feed && origin.parent &&
          origin.parent === stop.parent ? 120 : NEARBY_STOP_METERS)) return false;
    const key = JSON.stringify([feed.staticUrl, variant.signature, stops.map(s => [s.stopId, s.sequence]), visitIndex]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a,b) => (a.feed === sourceFeed ? -1 : 0) - (b.feed === sourceFeed ? -1 : 0) ||
    a.routeIndex - b.routeIndex || a.variantIndex - b.variantIndex || a.visitIndex - b.visitIndex);
}
