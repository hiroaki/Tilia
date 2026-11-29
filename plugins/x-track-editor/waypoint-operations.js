export function findDraftWaypoint(draft, id) {
  return draft.waypoints.find(point => point.id === id);
}

export function createWaypointInsertOperation(draft, position) {
  const waypointId = draft.createId("waypoint");
  const index = draft.waypoints.length;
  return {
    type: "waypoint-insert", waypointId, index,
    point: { id: waypointId, ...position, name: `Waypoint #${index + 1}`, elevation: null, timestamp: null },
  };
}

export function createWaypointDeleteOperation(draft, waypointId) {
  const index = draft.waypoints.findIndex(point => point.id === waypointId);
  if (index < 0) return null;
  return { type: "waypoint-delete", waypointId, index, point: { ...draft.waypoints[index] } };
}

export function createWaypointPatchOperation(draft, waypointId, patch) {
  const point = findDraftWaypoint(draft, waypointId);
  if (!point) return null;
  const after = { ...point };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete after[key];
    else after[key] = value;
  }
  if (Object.keys(point).length === Object.keys(after).length &&
    Object.keys(point).every(key => Object.hasOwn(after, key) && Object.is(point[key], after[key]))) return null;
  return { type: "waypoint-patch", waypointId, before: { ...point }, after };
}

export function applyWaypointOperation(draft, operation, direction) {
  const index = draft.waypoints.findIndex(point => point.id === operation.waypointId);
  const forward = direction === "forward";
  if (operation.type === "waypoint-patch") {
    if (index >= 0) draft.waypoints[index] = { ...(forward ? operation.after : operation.before) };
  } else if (forward === (operation.type === "waypoint-insert")) {
    if (index < 0) draft.waypoints.splice(operation.index, 0, { ...operation.point });
  } else if (index >= 0) {
    draft.waypoints.splice(index, 1);
  }
}
