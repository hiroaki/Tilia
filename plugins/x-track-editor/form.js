import { DomEvent } from "leaflet";
import { createCellTable } from "./cell-table.js";

function pad(value) {
  return String(value).padStart(2, "0");
}

const FIELD_DEFINITIONS = [
  { property: "lat", label: "Lat", type: "number", step: "0.000001" },
  { property: "lon", label: "Lon", type: "number", step: "0.000001" },
  { property: "elevation", label: "Ele", type: "number", step: "0.1" },
  { property: "timestamp", label: "Time", type: "datetime-local", step: "1" },
];

export function describePointSelection(selectedPoints) {
  const count = selectedPoints.length;
  if (count === 0) return { kind: "empty", count, label: "No editable point selected" };
  return { kind: count === 1 ? "single" : "multiple", count, label: `${count} ${count === 1 ? "point" : "points"} selected` };
}

export function formatTimestampForDateTimeLocal(timestamp) {
  if (!Number.isFinite(timestamp)) return "";
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatTimestampForInspector(timestamp) {
  return formatTimestampForDateTimeLocal(timestamp).replace("T", " ") || "—";
}

export function parseDateTimeLocal(value) {
  if (!value) return { valid: true, value: null };
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? { valid: true, value: timestamp } : { valid: false, value: null };
}

export function formatPointProperty(point, property) {
  const value = point[property];
  if (property === "timestamp") return formatTimestampForInspector(value);
  if (!Number.isFinite(value)) return "—";
  return property === "lat" || property === "lon" ? value.toFixed(5) : value.toFixed(1);
}

export function formatPointPropertyForEdit(point, property) {
  const value = point[property];
  if (property === "timestamp") return formatTimestampForDateTimeLocal(value);
  return value == null ? "" : String(value);
}

export function parsePointProperty(property, value) {
  if (property === "timestamp") return parseDateTimeLocal(value);
  if (property === "elevation" && value === "") return { valid: true, value: null };
  const parsed = Number(value);
  return value !== "" && Number.isFinite(parsed)
    ? { valid: true, value: parsed }
    : { valid: false, value: null };
}

export function isFormTarget(target) {
  return target instanceof HTMLElement
    && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
}

export function readInspectorCell(cell) {
  if (cell.badInput) return { valid: false };
  if (cell.value === cell.initial) return { valid: true };
  return parsePointProperty(cell.property, cell.value);
}

export function makeInspectorCell(pointId, point, property, keyboard) {
  return { id: pointId, property, value: formatPointPropertyForEdit(point, property), keyboard };
}

export function createPointInspector(mount, callbacks, report) {
  return createCellTable(mount, {
    label: "Selected track points",
    className: "tilia-track-editor-inspector-rows",
    rowClass: "tilia-track-editor-inspector-row",
    rowIdAttribute: "pointId",
    fields: FIELD_DEFINITIONS,
    valueFor: formatPointProperty,
    createInput(document, field, cell, scope) {
      const input = document.createElement("input");
      input.type = field.type;
      input.step = field.step;
      if (input.type === "datetime-local") {
        // Leaflet's map-level pointer capture retargets calendar clicks to the
        // input host instead of the native indicator in its shadow tree.
        DomEvent.disableClickPropagation(input);
        scope.defer(() => DomEvent.off(input), { retry: "safe" });
      }
      input.value = cell.value;
      if (cell.initial === undefined) cell.initial = cell.value = input.value;
      return input;
    },
    callbacks: {
      ...callbacks,
      changeCell(cell, input) {
        cell.value = input.value;
        cell.badInput = input.validity.badInput;
        cell.error = readInspectorCell(cell).valid ? null : "Enter a valid value.";
        callbacks.updateInputState();
      },
    },
    report,
  });
}
