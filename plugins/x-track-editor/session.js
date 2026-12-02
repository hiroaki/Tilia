import { createDraftDocument, toGpxSource } from "./draft.js";
import { createHistory } from "./history.js";
import { applyRouteOperation, getRouteAdditionError, getRoutePointAdditionError, prepareRouteOperation } from "./route-operations.js";
import { applyOperation as applyTrackOperation } from "./track-operations.js";
import { applyWaypointOperation } from "./waypoint-operations.js";

function editedName(name) {
  const suffix = " (edited)";
  return name.toLowerCase().endsWith(".gpx")
    ? `${name.slice(0, -4)}${suffix}.gpx`
    : `${name}${suffix}`;
}

export function createEntryRenameOperation(draft, name) {
  return typeof name === "string" && name.trim() && name !== draft.name
    ? { type: "entry-rename", before: draft.name, after: name }
    : null;
}

export function createEditorSession({ scope, source, newDocument = false, advisoryLimits, createEntry, onRouteEdit, report }) {
  const draft = createDraftDocument(source);
  if (!newDocument) draft.name = editedName(draft.name);
  function apply(operation, direction) {
    if (operation.type === "entry-rename") {
      draft.name = direction === "forward" ? operation.after : operation.before;
      return true;
    }
    if (operation.routeId) return applyRouteOperation(draft, operation, direction);
    if (operation.waypointId) return applyWaypointOperation(draft, operation, direction);
    return applyTrackOperation(draft, operation, direction);
  }
  const history = createHistory(apply);
  let saving = null;

  function recordEdit(operation) {
    if (!operation || saving || !scope.alive || apply(operation, "forward") === false) return false;
    return history.record(operation);
  }

  return {
    scope,
    draft,
    history,
    get saving() { return saving; },
    edit(operation) {
      return !operation?.routeId && recordEdit(operation);
    },
    routeAdditionError: () => getRouteAdditionError(draft, advisoryLimits),
    routePointAdditionError: route => getRoutePointAdditionError(route, advisoryLimits),
    editRoute(command) {
      if (saving || !scope.alive) return { applied: false, error: null };
      const { operation, error } = prepareRouteOperation(draft, command, advisoryLimits);
      if (!recordEdit(operation)) return { applied: false, error };
      onRouteEdit?.(operation);
      return { applied: true, routeId: operation.routeId, pointId: operation.pointId };
    },
    saveCopy({ onSaved, onError }) {
      if (saving) return saving;
      const output = toGpxSource(draft);
      const operation = scope.child({ label: "editor-save" });
      saving = Promise.resolve().then(async () => {
        try {
          const entry = await createEntry(output, { visible: true, signal: operation.signal });
          if (scope.alive) onSaved();
          return entry;
        } catch (error) {
          if (scope.alive) {
            saving = null;
            onError(error);
          }
        } finally {
          void operation.dispose().catch(report);
        }
      });
      operation.track(saving, { label: "save-outcome", await: false });
      return saving;
    },
  };
}
