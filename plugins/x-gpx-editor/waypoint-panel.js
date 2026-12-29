import { openSymbolPicker } from "./symbol-picker.js";
import { paintSymbolArtwork } from "../../src/gpx/symbols/mask.js";
import { createButton } from "../../src/map/controls.js";
import { listen } from "../../src/ui/scoped-dom.js";
import { getDraftDisplayName } from "./display-name.js";
import { formatPointProperty, formatPointPropertyForEdit, parsePointProperty } from "./form.js";
import { createCellTable, describeInvalidInput } from "./cell-table.js";
import { createPointSelectionFooter } from "./panel.js";

const fields = [
  { property: "name", label: "Name" },
  { property: "lat", label: "Latitude", heading: "Lat", numeric: true },
  { property: "lon", label: "Longitude", heading: "Lon", numeric: true },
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
  root.className = "tilia-editor-mode";
  const add = createButton("Add Waypoint", "tilia-gpx-editor-action tilia-editor-add");
  const edit = createButton("Edit", "tilia-gpx-editor-action");
  const remove = createButton("Delete", "tilia-gpx-editor-action tilia-editor-danger");
  const footer = createPointSelectionFooter(document, edit, remove);
  const list = createPointRows({ container, scope }, callbacks, report);
  root.append(list.list, list.errorMessage, add, footer.root);

  listen(scope, add, "click", callbacks.add, report);
  listen(scope, edit, "click", callbacks.edit, report);
  listen(scope, remove, "click", callbacks.remove, report);
  return {
    root,
    showError: list.showError,
    closeSymbolPicker: list.closeSymbolPicker,
    focusAdd: () => add.focus(),
    focusEdit: () => edit.focus(),
    update(state) {
      add.disabled = !state.enabled;
      const selected = state.points.find(point => point.id === state.selected);
      edit.disabled = remove.disabled = !state.enabled || !selected;
      footer.summary.textContent = `Selected: ${selected ? getDraftDisplayName(selected) : "none"}`;
      list.update({ ...state, emptyMessage: "This GPX has no waypoints." });
    },
  };
}

export function createPointRows(mount, callbacks, report, { routePoints = false } = {}) {
  const valueFor = (point, property) => property === "name"
    ? (routePoints ? point.name || "—" : getDraftDisplayName(point))
    : formatPointProperty(point, property);
  let resolve;

  function mountSymbol(cell, owner, id) {
    const button = createButton("", "tilia-gpx-editor-cell tilia-symbol-cell");
    const icon = cell.ownerDocument.createElement("span");
    icon.className = "tilia-editor-symbol";
    button.append(icon);
    cell.append(button);
    button.setAttribute("aria-keyshortcuts", "F2");
    button.setAttribute("aria-expanded", "false");
    let value, selected, close, painted;
    const open = () => {
      if (button.disabled || !callbacks.select(id) || !owner.alive || !selected) return;
      const session = callbacks.getSession();
      close?.();
      close = openSymbolPicker({
        trigger: button, owner, bindPreview: callbacks.bindPreview, value, report,
        onClose() { close = undefined; },
        accept(next) {
          if (selected && session && callbacks.getSession() === session) {
            callbacks.applySymbol(id, readField("symbol", next).value);
          }
        },
      });
    };
    listen(owner, button, "click", event => {
      if (selected && (event.pointerType === "touch" || event.detail === 0)) open();
      else callbacks.select(id);
    }, report);
    listen(owner, button, "dblclick", () => {
      if (button.getAttribute("aria-expanded") !== "true") open();
    }, report);
    listen(owner, button, "keydown", event => {
      if (event.key !== "F2" || event.repeat) return;
      event.preventDefault();
      open();
    }, report);
    const paint = resolver => {
      const symbol = resolver(value);
      if (painted !== symbol) paintSymbolArtwork(icon, symbol);
      painted = symbol;
    };
    return {
      paint,
      close: () => close?.(),
      update(point, index, enabled, active) {
        const next = point.symbol ?? "";
        if (!active || !enabled || value !== next) close?.();
        value = next;
        selected = active;
        button.disabled = !enabled;
        button.setAttribute("aria-pressed", String(active));
        button.setAttribute("aria-label", `Symbol for ${routePoints ? "route point" : "waypoint"} ${index + 1}: ${value || "Not set"}`);
        button.title = `${value || "Not set"} · Double-click or press F2 to edit`;
        paint(resolve);
      },
    };
  }

  const list = createCellTable(mount, {
    label: routePoints ? "Route points" : "Waypoints",
    className: "tilia-waypoint-list",
    rowClass: routePoints ? "tilia-route-point-row" : "tilia-waypoint-row",
    rowIdAttribute: routePoints ? "routePointRowId" : "waypointId",
    fields: inlineFields,
    valueFor,
    createInput: (document, field, cell) => fieldInput(document, field, cell.value),
    rowSelector: {
      mountSymbol,
      select: callbacks.select,
      edit: routePoints ? callbacks.edit : callbacks.selectAndEdit,
      label: (point, index) => routePoints
        ? `Select route point ${index + 1}${point.name ? ": " + point.name : ""}`
        : `Select waypoint ${index + 1}: ${getDraftDisplayName(point)}`,
    },
    callbacks: {
      ...callbacks,
      changeCell(cell, input) {
        cell.value = input.value;
        cell.error = readWaypointCell(cell).error;
        callbacks.updateInputState();
      },
    },
    report,
  });
  const refresh = callbacks.bindPreview(mount.scope, resolver => {
    resolve = resolver;
    list.refreshSymbols(resolve);
  });
  refresh();
  return list;
}

export function makeWaypointCell(point, property, keyboard) {
  const initial = fieldValue(point, property);
  return { id: point.id, property, initial, value: initial, keyboard };
}

let nextDialogId = 0;

export function openWaypointDialog({ container, scope, bindPreview, point, onClose, onCommit, report, recordType = "Waypoint" }) {
  const document = container.ownerDocument;
  const dialog = document.createElement("dialog");
  dialog.className = "tilia-waypoint-dialog";
  const title = document.createElement("h2");
  title.id = `tilia-waypoint-dialog-${++nextDialogId}`;
  title.textContent = `Edit ${recordType}`;
  dialog.setAttribute("aria-labelledby", title.id);
  const form = document.createElement("form");
  form.noValidate = true;
  const entry = recordType === "GPX name";
  const attributesOnly = recordType === "Route" || recordType === "Track";
  // The single-line control can display an imported "Bri\ndge" as "Bridge".
  // Only typing or choosing a symbol changes the value used for preview and OK.
  let symbolValue = point.symbol ?? "";
  const inputs = fields.filter(({ property }) => property === "name" ||
    (!entry && (!attributesOnly || property === "description"))).map(field => {
    const label = document.createElement("label");
    label.textContent = field.label;
    const input = fieldInput(document, field, fieldValue(point, field.property));
    if (field.property === "symbol") {
      const row = document.createElement("div");
      row.className = "tilia-symbol-field";
      input.id = `${title.id}-symbol`;
      label.htmlFor = input.id;
      const trigger = createButton("", "tilia-symbol-trigger");
      trigger.setAttribute("aria-label", "Choose symbol");
      trigger.setAttribute("aria-expanded", "false");
      const preview = document.createElement("span");
      preview.className = "tilia-symbol-preview";
      preview.setAttribute("aria-hidden", "true");
      trigger.append(preview);
      row.append(label, trigger, input);
      form.append(row);
      const refresh = bindPreview(scope, resolve => {
        const symbol = resolve(symbolValue);
        paintSymbolArtwork(preview, symbol);
        input.setAttribute("aria-description", symbol.name ?? "Default flag");
      });
      const updateSymbol = () => {
        symbolValue = input.value;
        refresh();
      };
      listen(scope, trigger, "click", () => {
        if (trigger.getAttribute("aria-expanded") === "true") return;
        openSymbolPicker({
          trigger, dialog, owner: scope, bindPreview, value: symbolValue, report,
          accept(next) { input.value = next; updateSymbol(); },
        });
      }, report);
      listen(scope, input, "input", updateSymbol, report);
      refresh();
    } else {
      label.append(input);
      form.append(label);
    }
    if (field.property === "name") input.autofocus = true;
    return { field, input, initial: field.property === "symbol" ? symbolValue : input.value };
  });
  const message = document.createElement("div");
  message.className = "tilia-waypoint-error";
  message.id = `${title.id}-error`;
  message.setAttribute("role", "alert");
  const actions = document.createElement("div");
  actions.className = "tilia-gpx-editor-actions";
  const cancel = createButton("Cancel", "tilia-gpx-editor-action");
  const ok = createButton("OK", "tilia-gpx-editor-action tilia-editor-primary");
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
      const value = field.property === "symbol" ? symbolValue : input.value;
      const changed = value !== initial;
      const result = entry
        ? (!changed ? {} : input.value.trim() ? { value: input.value } : { error: "Enter a GPX name." })
        : input.validity.badInput || (changed && input.validity.stepMismatch) ?
        { error: "Enter a valid value." } : changed ? readField(field.property, value) : {};
      describeInvalidInput(input, result.error, message.id);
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
