import { createButton } from "../../src/map/controls.js";
import { listen } from "../../src/ui/scoped-dom.js";
import { getDraftDisplayName } from "./display-name.js";
import { formatPointProperty, formatPointPropertyForEdit, parsePointProperty, showInspectorInputError } from "./form.js";

const fields = [
  { property: "name", label: "Name" },
  { property: "lat", label: "Latitude", numeric: true },
  { property: "lon", label: "Longitude", numeric: true },
  { property: "elevation", label: "Elevation", numeric: true },
  { property: "timestamp", label: "Date / Time" },
  { property: "description", label: "Description" },
  { property: "symbol", label: "Symbol" },
];
const inlineFields = fields.slice(0, 3);
const coordinateErrors = {
  lat: "Enter a latitude from −90 to 90.",
  lon: "Enter a longitude from −180 up to, but excluding, 180.",
};

function fieldValue(point, property) {
  if (property === "name" || property === "description" || property === "symbol") return point[property] ?? "";
  return formatPointPropertyForEdit(point, property);
}

function readField(property, raw) {
  if (property === "name") return { value: raw.trim() };
  if (property === "description" || property === "symbol") return { value: raw.trim() || undefined };
  const parsed = parsePointProperty(property, raw);
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  if (!parsed.valid ||
    (property !== "timestamp" && raw !== "" && !decimal.test(raw.trim())) ||
    (property === "lat" && (parsed.value < -90 || parsed.value > 90)) ||
    (property === "lon" && (parsed.value < -180 || parsed.value >= 180))) {
    return { error: coordinateErrors[property] ?? "Enter a valid value." };
  }
  return { value: parsed.value };
}

function fieldInput(document, field, value) {
  const { property, numeric } = field;
  const input = document.createElement(property === "description" ? "textarea" : "input");
  if (property === "timestamp") {
    input.type = "datetime-local";
    input.step = "1";
  } else if (numeric) {
    input.inputMode = "decimal";
  }
  input.value = value;
  return input;
}

export function readWaypointCell(cell) {
  return cell.value === cell.initial ? {} : readField(cell.property, cell.value);
}

export function createWaypointPanel({ container, scope }, callbacks, report) {
  const document = container.ownerDocument;
  const root = document.createElement("div");
  root.className = "tilia-waypoint-panel";
  const actions = document.createElement("div");
  actions.className = "tilia-track-editor-actions";
  const add = createButton("Add Waypoint", "tilia-track-editor-action");
  const edit = createButton("Edit", "tilia-track-editor-action");
  const remove = createButton("Delete", "tilia-track-editor-action");
  actions.append(add, edit, remove);
  const list = createPointRows({ container, scope }, callbacks, report);
  root.append(actions, list.root);

  listen(scope, add, "click", callbacks.add, report);
  listen(scope, edit, "click", callbacks.edit, report);
  listen(scope, remove, "click", callbacks.remove, report);
  listen(scope, actions, "mousedown", event => {
    if (event.button === 0 && list.hasPendingInput()) event.preventDefault();
  }, report);
  return {
    root,
    showError: list.showError,
    focusAdd: () => add.focus(),
    focusEdit: () => edit.focus(),
    update(state) {
      add.disabled = !state.enabled;
      edit.disabled = remove.disabled = !state.enabled || state.selected == null;
      list.update(state);
    },
  };
}

export function createPointRows({ container, scope }, callbacks, report, { routePoints = false } = {}) {
  const document = container.ownerDocument;
  const root = document.createElement("div");
  root.className = routePoints ? "tilia-route-point-list" : "tilia-waypoint-panel";
  const grid = document.createElement("div");
  grid.className = "tilia-waypoint-list";
  const message = document.createElement("div");
  message.className = "tilia-waypoint-error";
  message.setAttribute("role", "alert");
  root.append(grid, message);
  listen(scope, root, "mousedown", event => {
    if (event.button === 0 && lastCell && event.target.closest("button")) event.preventDefault();
  }, report);
  const rowClass = routePoints ? "tilia-route-point-row" : "tilia-waypoint-row";
  const samePoint = (point, previous) => routePoints
    ? point.id === previous.id && point.name === previous.name && point.lat === previous.lat && point.lon === previous.lon
    : point === previous;
  // Route operations patch scalar fields in place. Cache the visible values so
  // Undo/Redo and modal patches refresh the row even when identity is stable.
  const snapshot = points => routePoints ? points.map(({ id, name, lat, lon }) => ({ id, name, lat, lon })) : points.slice();

  let listScope;
  let lastPoints = [];
  let lastSelected;
  let lastCell;
  let lastEnabled;
  let activeInput, inputScope;
  let focusable = new Map();

  function showError(error, focus = false) {
    message.textContent = error ?? "";
    if (!activeInput) return;
    showInspectorInputError(activeInput, error);
    if (focus) {
      const input = activeInput;
      queueMicrotask(listScope.guard(() => input.focus()));
    }
  }

  function selectLabel(point, index) {
    return routePoints
      ? `Select route point ${index + 1}${point.name ? ": " + point.name : ""}`
      : `Select waypoint ${index + 1}: ${getDraftDisplayName(point)}`;
  }

  function createCellButton(point, { property, label }, enabled) {
    const value = property === "name"
      ? (routePoints ? point.name || "—" : getDraftDisplayName(point))
      : formatPointProperty(point, property);
    const button = createButton(value, "tilia-track-editor-cell");
    button.setAttribute("aria-label", `Edit ${label}: ${value}`);
    button.title = `Edit ${label}`;
    button.disabled = !enabled;
    focusable.set(`${point.id}:${property}`, button);
    listen(listScope, button, "click", () => {
      const initial = fieldValue(point, property);
      callbacks.beginCell({ id: point.id, property, initial, value: initial, error: null });
    }, report);
    return button;
  }

  return {
    root,
    showError,
    hasPendingInput: () => Boolean(lastCell),
    update({ points, selected, cell, enabled }) {
      if (selected === lastSelected && cell === lastCell && enabled === lastEnabled &&
          points.length === lastPoints.length && points.every((point, index) => samePoint(point, lastPoints[index]))) return;
      // When a cell finishes, keep the browser's next/previous focus target
      // connected throughout blur. Replace only the editor input.
      if (activeInput && !cell && enabled === lastEnabled && selected === lastSelected &&
          points.length === lastPoints.length &&
          points.every((point, index) =>
            samePoint(point, lastPoints[index]) || (point.id === lastCell.id && point.id === lastPoints[index].id))) {
        const index = points.findIndex(point => point.id === lastCell.id);
        const point = points[index];
        const input = activeInput;
        const restoreFocus = input === document.activeElement;
        const field = inlineFields.find(({ property }) => property === lastCell.property);
        lastCell = null;
        lastPoints = snapshot(points);
        activeInput = null;
        void inputScope.dispose().catch(report);
        inputScope = null;
        const button = createCellButton(point, field, enabled);
        focusable.get(point.id).setAttribute("aria-label", selectLabel(point, index));
        input.replaceWith(button);
        showError(null);
        if (restoreFocus) button.focus({ preventScroll: true });
        return;
      }
      const old = listScope;
      const focusedKey = [...focusable].find(([, element]) => element === document.activeElement)?.[0];
      void old?.dispose().catch(report);
      listScope = scope.child({ label: "editor-waypoint-rows" });
      lastPoints = snapshot(points);
      lastSelected = selected;
      lastCell = cell;
      lastEnabled = enabled;
      activeInput = inputScope = null;
      focusable = new Map();
      const scrollTop = grid.scrollTop;
      const rows = points.map((point, index) => {
        const row = document.createElement("div");
        row.className = rowClass;
        row.dataset[routePoints ? "routePointRowId" : "waypointId"] = point.id;
        row.classList.toggle(`${rowClass}-selected`, point.id === selected);
        const select = createButton(String(index + 1), "tilia-track-editor-cell");
        select.setAttribute("aria-label", selectLabel(point, index));
        select.setAttribute("aria-pressed", String(point.id === selected));
        select.disabled = !enabled;
        focusable.set(point.id, select);
        listen(listScope, select, "click", () => callbacks.select(point.id), report);
        listen(listScope, select, "dblclick", () => callbacks.edit(point.id), report);
        row.append(select);
        for (const field of inlineFields) {
          const { property, label } = field;
          const key = `${point.id}:${property}`;
          if (cell?.id === point.id && cell.property === property) {
            const input = fieldInput(document, field, cell.value);
            input.className = "tilia-track-editor-cell-input";
            input.setAttribute("aria-label", `${label} value`);
            activeInput = input;
            inputScope = listScope.child({ label: "waypoint-inline-input" });
            focusable.set(key, input);
            listen(inputScope, input, "input", () => {
              cell.value = input.value;
              cell.error = null;
              showError(null);
            }, report);
            listen(inputScope, input, "blur", callbacks.commit, report);
            listen(inputScope, input, "keydown", event => {
              if (event.key === "Tab") {
                const { error } = readWaypointCell(cell);
                if (error) {
                  event.preventDefault();
                  cell.error = error;
                  showError(error);
                }
                return;
              }
              if (event.key !== "Enter" && event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              if (event.key === "Enter") callbacks.commit();
              else callbacks.cancelCell();
            }, report);
            row.append(input);
          } else {
            row.append(createCellButton(point, field, enabled));
          }
        }
        return row;
      });
      if (points.length > 0) {
        const header = document.createElement("div");
        header.className = `${rowClass} tilia-track-editor-inspector-header`;
        for (const label of ["#", "Name", "Lat", "Lon"]) {
          const heading = document.createElement("span");
          heading.textContent = label;
          header.append(heading);
        }
        rows.unshift(header);
      }
      grid.replaceChildren(...rows);
      grid.scrollTop = scrollTop;
      showError(cell?.error);
      const focus = activeInput ?? focusable.get(focusedKey);
      if (focus) {
        focus.focus({ preventScroll: true });
        if (focus === activeInput) focus.select();
      }
    },
  };
}

let nextDialogId = 0;

export function openWaypointDialog({ container, scope, point, onClose, onCommit, report, recordType = "Waypoint" }) {
  const document = container.ownerDocument;
  const dialog = document.createElement("dialog");
  dialog.className = "tilia-waypoint-dialog";
  const title = document.createElement("h2");
  title.id = `tilia-waypoint-dialog-${++nextDialogId}`;
  title.textContent = `Edit ${recordType}`;
  dialog.setAttribute("aria-labelledby", title.id);
  const form = document.createElement("form");
  form.noValidate = true;
  const inputs = fields.filter(field => recordType !== "Route" || ["name", "description"].includes(field.property)).map(field => {
    const label = document.createElement("label");
    label.textContent = field.label;
    const input = fieldInput(document, field, fieldValue(point, field.property));
    label.append(input);
    form.append(label);
    if (field.property === "name") input.autofocus = true;
    return { field, input, initial: input.value };
  });
  const message = document.createElement("div");
  message.className = "tilia-waypoint-error";
  message.setAttribute("role", "alert");
  const actions = document.createElement("div");
  actions.className = "tilia-track-editor-actions";
  const cancel = createButton("Cancel", "tilia-track-editor-action");
  const ok = createButton("OK", "tilia-track-editor-action");
  ok.type = "submit";
  actions.append(cancel, ok);
  form.append(message, actions);
  dialog.append(title, form);
  scope.defer(() => dialog.remove(), { retry: "safe" });
  scope.signal.addEventListener("abort", () => dialog.close(), { once: true });
  listen(scope, cancel, "click", onClose, report);
  listen(scope, dialog, "cancel", event => {
    event.preventDefault();
    onClose();
  }, report);
  listen(scope, dialog, "close", onClose, report);
  listen(scope, form, "submit", event => {
    event.preventDefault();
    const patch = {};
    let invalid;
    for (const { field, input, initial } of inputs) {
      const changed = input.value !== initial;
      const result = input.validity.badInput || (changed && input.validity.stepMismatch) ?
        { error: "Enter a valid value." } : changed ? readField(field.property, input.value) : {};
      showInspectorInputError(input, result.error);
      if (result.error) invalid ??= { input, error: result.error };
      else if (Object.hasOwn(result, "value")) patch[field.property] = result.value;
    }
    message.textContent = invalid?.error ?? "";
    if (invalid) invalid.input.focus();
    else onCommit(patch);
  }, report);
  // The panel handles Escape for its own descendants; the native dialog owns
  // Escape while modal and is still withdrawn by the editor scope.
  document.body.append(dialog);
  dialog.showModal();
}
