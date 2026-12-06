const routeFields = ["name", "description"];
const pointFields = ["lat", "lon", "elevation", "timestamp", "name", "description", "symbol"];

function validCoordinate(field, value) {
  return Number.isFinite(value) && (field === "lat" ? value >= -90 && value <= 90 : value >= -180 && value < 180);
}

function validIndex(index, length) {
  return Number.isInteger(index) && index >= 0 && index < length;
}

function findIndex(items, id) {
  return items.findIndex(item => item.id === id);
}

function newRoutePoint(draft, position, index) {
  return {
    id: draft.createId("route-point"),
    lat: position.lat === 0 ? 0 : position.lat,
    lon: position.lon === 0 ? 0 : position.lon,
    name: `Route Point #${index + 1}`,
    elevation: null,
    timestamp: null,
  };
}

function prepared(operation) {
  return { operation, error: null };
}

function rejected(code, details) {
  return { operation: null, error: { code, ...details } };
}

function checkAddition(limits, field, attemptedCount, details) {
  const limit = limits[field];
  return limit !== null && attemptedCount > limit
    ? { code: "advisory-limit", ...details, field, limit, attemptedCount }
    : null;
}

export function getRouteAdditionError(draft, limits) {
  return checkAddition(limits, "maxRoutes", draft.routes.length + 1)
    ?? checkAddition(limits, "maxRoutePointsPerRoute", 1);
}

export function getRoutePointAdditionError(route, limits) {
  return checkAddition(limits, "maxRoutePointsPerRoute", route.points.length + 1, { routeId: route.id });
}

function createPatch(node, patch, fields, target) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return rejected("invalid-patch");
  const before = {};
  const after = {};
  for (const [field, input] of Object.entries(patch)) {
    if (!fields.includes(field)) return rejected("invalid-patch", { field });
    if (Object.is(node[field], input)) continue;

    let value;
    if (field === "lat" || field === "lon") {
      if (!validCoordinate(field, input)) return rejected("invalid-coordinate", { field });
      value = input === 0 ? 0 : input;
    } else if (field === "elevation" || field === "timestamp") {
      if (input != null && !Number.isFinite(input)) return rejected("invalid-patch", { field });
      value = input == null ? null : input === 0 ? 0 : input;
    } else {
      if (input != null && typeof input !== "string") return rejected("invalid-patch", { field });
      const text = input?.trim() ?? "";
      // The canonical model retains a point's empty name and omits other empty text.
      value = field === "name" && target.pointId ? text : text || undefined;
    }

    if (!Object.is(node[field], value)) {
      before[field] = node[field];
      after[field] = value;
    }
  }
  return prepared(Object.keys(after).length ? { ...target, before, after } : null);
}

export function prepareRouteOperation(draft, command, limits) {
  if (typeof command?.type !== "string") return rejected("invalid-operation");
  const { type, routeId, pointId, position, patch, toIndex } = command;
  if (type === "route-insert" || type === "route-point-insert") {
    if (!validCoordinate("lat", position?.lat)) return rejected("invalid-coordinate", { field: "lat" });
    if (!validCoordinate("lon", position?.lon)) return rejected("invalid-coordinate", { field: "lon" });
  }

  if (type === "route-insert") {
    const index = draft.routes.length;
    const blocked = getRouteAdditionError(draft, limits);
    if (blocked) return { operation: null, error: blocked };
    const id = draft.createId("route");
    const point = newRoutePoint(draft, position, 0);
    const route = { id, name: `Route #${index + 1}`, points: [point] };
    return prepared({ type, routeId: id, pointId: point.id, index, route });
  }

  const routeIndex = findIndex(draft.routes, routeId);
  if (routeIndex < 0) return rejected("route-not-found", { routeId });
  const route = draft.routes[routeIndex];
  if (type === "route-delete") {
    return prepared({ type, routeId, index: routeIndex, route: structuredClone(route) });
  }
  if (type === "route-patch") return createPatch(route, patch, routeFields, { type, routeId });
  if (type === "route-point-insert") {
    const index = route.points.length;
    const blocked = getRoutePointAdditionError(route, limits);
    if (blocked) return { operation: null, error: blocked };
    const point = newRoutePoint(draft, position, index);
    return prepared({ type, routeId, pointId: point.id, index, point });
  }

  const fromIndex = findIndex(route.points, pointId);
  if (fromIndex < 0) return rejected("route-point-not-found", { routeId, pointId });
  const point = route.points[fromIndex];
  if (type === "route-point-delete") {
    return prepared({ type, routeId, pointId, index: fromIndex, point: { ...point } });
  }
  if (type === "route-point-patch") return createPatch(point, patch, pointFields, { type, routeId, pointId });
  if (type === "route-point-move") {
    if (!validIndex(toIndex, route.points.length)) return rejected("invalid-index", { routeId, pointId, toIndex });
    return prepared(fromIndex === toIndex ? null : { type, routeId, pointId, fromIndex, toIndex });
  }
  return rejected("invalid-operation");
}

function applySplice(items, currentIndex, savedIndex, insert, copy) {
  if (insert) {
    if (currentIndex >= 0 || !validIndex(savedIndex, items.length + 1)) return false;
    items.splice(savedIndex, 0, copy());
  } else {
    if (currentIndex < 0) return false;
    items.splice(currentIndex, 1);
  }
  return true;
}

function applyPatch(node, values) {
  for (const [field, value] of Object.entries(values)) {
    if (value === undefined) delete node[field];
    else node[field] = value;
  }
  return true;
}

export function applyRouteOperation(draft, operation, direction) {
  const { type, routeId, pointId } = operation;
  const forward = direction === "forward";
  const routeIndex = findIndex(draft.routes, routeId);
  if (type === "route-insert" || type === "route-delete") {
    return applySplice(draft.routes, routeIndex, operation.index, forward === (type === "route-insert"),
      () => structuredClone(operation.route));
  }

  if (routeIndex < 0) return false;
  const route = draft.routes[routeIndex];
  const values = forward ? operation.after : operation.before;
  if (type === "route-patch") return applyPatch(route, values);

  const points = route.points;
  const pointIndex = findIndex(points, pointId);
  if (type === "route-point-insert" || type === "route-point-delete") {
    return applySplice(points, pointIndex, operation.index, forward === (type === "route-point-insert"),
      () => ({ ...operation.point }));
  }
  if (pointIndex < 0) return false;
  if (type === "route-point-patch") return applyPatch(points[pointIndex], values);

  if (type === "route-point-move") {
    const toIndex = forward ? operation.toIndex : operation.fromIndex;
    if (!validIndex(toIndex, points.length) || pointIndex === toIndex) return false;
    const [point] = points.splice(pointIndex, 1);
    points.splice(toIndex, 0, point);
    return true;
  }
  return false;
}
