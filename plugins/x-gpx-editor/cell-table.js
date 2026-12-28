import { createButton } from "../../src/map/controls.js";
import { scopeIsOperational } from "../../src/ownership/scope.js";
import { listen } from "../../src/ui/scoped-dom.js";

const focusTargets = "button, select, input, textarea, a[href], [tabindex]";
let nextErrorId = 0;

function canTabTo(element) {
  return element instanceof HTMLElement && element.tabIndex >= 0 &&
    !element.matches(":disabled, [aria-disabled=true]") &&
    !element.closest("[hidden], [inert]") && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === "visible";
}

function reveal(element, scroller, header) {
  if (!element?.getClientRects().length) return;
  const row = element.getBoundingClientRect();
  const bounds = scroller.getBoundingClientRect();
  const top = Math.max(bounds.top + scroller.clientTop, header?.getBoundingClientRect().bottom ?? 0);
  const bottom = bounds.top + scroller.clientTop + scroller.clientHeight;
  if (row.top < top) scroller.scrollTop += row.top - top;
  else if (row.bottom > bottom) scroller.scrollTop += row.bottom - bottom;
}

export function describeInvalidInput(input, error, messageId) {
  input.classList.toggle("tilia-gpx-editor-cell-input-invalid", Boolean(error));
  if (error) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", messageId);
  } else {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
}

export function createCellTable({ container, scope }, {
  label, className, rowClass, rowIdAttribute, fields, valueFor, createInput,
  rowSelector, callbacks, report,
}) {
  const document = container.ownerDocument;
  const list = document.createElement("div");
  list.className = `tilia-editor-table-scroll ${className}`;
  const table = document.createElement("table");
  table.setAttribute("aria-label", label);
  const header = document.createElement("thead");
  const headings = document.createElement("tr");
  header.append(headings);
  for (const label of [...(rowSelector ? ["#", "Sym"] : []), ...fields.map(field => field.heading ?? field.label)]) {
    const heading = document.createElement("th");
    heading.scope = "col";
    heading.textContent = label;
    headings.append(heading);
  }
  const body = document.createElement("tbody");
  table.append(header, body);
  const emptyRow = document.createElement("tr");
  const emptyCell = document.createElement("td");
  emptyCell.colSpan = headings.children.length;
  emptyCell.className = "tilia-editor-table-empty";
  emptyRow.append(emptyCell);
  list.append(table);
  const errorMessage = document.createElement("p");
  errorMessage.id = `tilia-editor-cell-error-${++nextErrorId}`;
  errorMessage.className = "tilia-waypoint-error";
  errorMessage.setAttribute("aria-live", "polite");

  let rows = new Map();
  let active;
  let enabled;
  let selected;
  let scrollPositions, listKey;

  function revealRow(row) {
    if (!row?.getClientRects().length) return;
    const scroller = list.clientHeight < list.scrollHeight ? list : container.closest(".tilia-side-panel-body");
    if (scroller) reveal(row, scroller, scroller === list ? header : null);
  }

  function showError(error, focus = false) {
    const message = error ?? "";
    if (errorMessage.textContent !== message) errorMessage.textContent = message;
    if (!active) return;
    const { input, inputScope } = active;
    describeInvalidInput(input, error, errorMessage.id);
    if (focus) queueMicrotask(inputScope.guard(() => {
      input.focus({ preventScroll: true });
      revealRow(input.closest("tr"));
    }));
  }

  function focusOutside(direction) {
    const panel = list.closest(".tilia-gpx-editor-panel");
    const position = direction > 0 ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
    const candidates = [...panel.querySelectorAll(focusTargets)];
    if (direction < 0) candidates.reverse();
    candidates.find(element => !table.contains(element) &&
      (table.compareDocumentPosition(element) & position) && canTabTo(element))?.focus();
  }

  function onInputKey(event, id, field) {
    if (event.isComposing || !["Tab", "Enter", "Escape"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const direction = event.shiftKey ? -1 : 1;
    const ids = [...rows.keys()];
    const index = ids.indexOf(id) * fields.length + fields.indexOf(field) + direction;
    const targetId = ids[Math.floor(index / fields.length)];
    const targetField = fields[index % fields.length];
    const context = callbacks.getSession();
    const key = listKey;

    if (event.key === "Escape") callbacks.cancelCell();
    else if (!callbacks.commit()) return;
    if (!scopeIsOperational(scope) || !list.isConnected || callbacks.getSession() !== context || listKey !== key || !enabled) return;

    if (event.key !== "Tab") {
      rows.get(id)?.cells.get(field.property)?.button.focus({ preventScroll: true });
    } else if (targetId !== undefined) {
      const target = rows.get(targetId)?.cells.get(targetField.property)?.button;
      if (target && canTabTo(target)) target.click();
      else focusOutside(direction);
    } else {
      focusOutside(direction);
    }
  }

  function startInput(record, slot, field, cell) {
    const inputScope = record.scope.child({ label: "editor-cell-input" });
    const input = createInput(document, field, cell, inputScope);
    input.className = "tilia-gpx-editor-cell-input";
    input.setAttribute("aria-label", `${field.label} value`);
    const state = { cell, input, inputScope, slot };
    active = state;
    listen(inputScope, input, "input", () => {
      if (active !== state) return;
      callbacks.changeCell(cell, input);
      showError(cell.error);
    }, report);
    listen(inputScope, input, "blur", () => {
      if (active === state) callbacks.commit();
    }, report);
    listen(inputScope, input, "keydown", event => {
      if (active === state) onInputKey(event, record.id, field);
    }, report);
    slot.td.replaceChildren(input);
    showError(cell.error);
    input.focus({ preventScroll: true });
    if (active === state && cell.keyboard && input.type !== "datetime-local") input.select();
    cell.keyboard = false;
    revealRow(record.row);
  }

  function endInput() {
    if (!active) return;
    const { inputScope, slot } = active;
    active = null;
    void inputScope.dispose().catch(report);
    slot.td.replaceChildren(slot.button);
    showError(null);
  }

  function createRow(id) {
    const rowScope = scope.child({ label: "editor-point-row" });
    const row = document.createElement("tr");
    row.className = rowClass;
    row.dataset[rowIdAttribute] = id;
    const record = { id, row, scope: rowScope, cells: new Map() };
    if (rowSelector) {
      const heading = document.createElement("th");
      heading.scope = "row";
      const button = createButton("", "tilia-gpx-editor-cell");
      heading.append(button);
      row.append(heading);
      record.select = button;
      const symbolCell = document.createElement("td");
      row.append(symbolCell);
      record.symbol = rowSelector.mountSymbol(symbolCell, rowScope, id);
      listen(rowScope, button, "click", () => rowSelector.select(id), report);
      listen(rowScope, button, "dblclick", () => rowSelector.edit(id), report);
    } else {
      listen(rowScope, row, "focusin", () => {
        body.querySelector(".tilia-gpx-editor-inspector-row-focused")?.classList.remove("tilia-gpx-editor-inspector-row-focused");
        row.classList.add("tilia-gpx-editor-inspector-row-focused");
        callbacks.focusPoint(id);
      }, report);
    }
    for (const field of fields) {
      const td = document.createElement("td");
      row.append(td);
      if (field.property === "name") td.className = "tilia-editor-name";
      const button = createButton("", "tilia-gpx-editor-cell");
      td.append(button);
      record.cells.set(field.property, { td, button });
      listen(rowScope, button, "click", event => {
        if (!enabled) return;
        callbacks.beginCell(id, field.property, event.detail === 0);
      }, report);
    }
    return record;
  }

  listen(scope, list, "scroll", () => {
    if (list.clientHeight < list.scrollHeight) scrollPositions?.set(listKey, list.scrollTop);
  }, report);

  return {
    list,
    errorMessage,
    showError,
    closeSymbolPicker: () => rows.get(selected)?.symbol?.close(),
    refreshSymbols(resolve) {
      for (const record of rows.values()) record.symbol?.paint(resolve);
    },
    focusFirst: () => body.querySelector(".tilia-gpx-editor-cell")?.focus(),
    update({ points, selected: nextSelected, cell, enabled: nextEnabled, positions, key = label, emptyMessage,
      resetScroll = false }) {
      if (rowSelector) list.style.setProperty("--point-digits", Math.max(3, String(points.length).length));
      const switchList = scrollPositions !== positions || listKey !== key;
      if (switchList) {
        scrollPositions = positions;
        listKey = key;
      }
      const selectedChanged = nextSelected !== selected;
      selected = nextSelected;
      enabled = nextEnabled;
      const restore = active?.input === document.activeElement ? active.slot.button : null;
      if (active && (cell !== active.cell || switchList || !points.some(({ id }) => id === cell.id))) endInput();

      const visibleIds = new Set(points.map(({ id }) => id));
      for (const [id, record] of rows) {
        if (visibleIds.has(id)) continue;
        void record.scope.dispose().catch(report);
        record.row.remove();
      }

      const nextRows = new Map();
      let cursor = body.firstElementChild;
      for (const [index, point] of points.entries()) {
        const record = rows.get(point.id) ?? createRow(point.id);
        if (record.row !== cursor) body.insertBefore(record.row, cursor);
        cursor = record.row.nextElementSibling;
        nextRows.set(point.id, record);

        if (rowSelector) {
          record.row.classList.toggle(`${rowClass}-selected`, point.id === selected);
          const button = record.select;
          const number = String(index + 1);
          if (button.textContent !== number) button.textContent = number;
          button.setAttribute("aria-label", rowSelector.label(point, index));
          button.setAttribute("aria-pressed", String(point.id === selected));
          button.disabled = !enabled;
          record.symbol.update(point, index, enabled, selected === point.id && !cell);
        } else {
          record.row.classList.toggle("tilia-gpx-editor-inspector-row-focused", point.id === selected);
        }
        for (const field of fields) {
          const { button } = record.cells.get(field.property);
          const value = valueFor(point, field.property);
          if (value !== button.textContent) {
            button.textContent = value;
            button.setAttribute("aria-label", `Edit ${field.label}: ${value}`);
            button.title = field.property === "name" ? value : `Edit ${field.label}`;
          }
          button.disabled = !enabled;
        }
      }

      rows = nextRows;
      if (points.length === 0) {
        if (emptyCell.textContent !== emptyMessage) emptyCell.textContent = emptyMessage;
        if (!emptyRow.parentNode) body.append(emptyRow);
      } else if (emptyRow.parentNode) {
        emptyRow.remove();
      }
      if (resetScroll) {
        positions?.set(key, 0);
        list.scrollTop = 0;
      } else if (switchList) list.scrollTop = positions?.get(key) ?? 0;
      if (cell && !active) {
        const record = rows.get(cell.id);
        const field = fields.find(({ property }) => property === cell.property);
        if (record && field) startInput(record, record.cells.get(field.property), field, cell);
      } else if (restore?.isConnected && !active) {
        restore.focus({ preventScroll: true });
      }
      if (rowSelector && selectedChanged && !active) revealRow(rows.get(selected)?.row);
    },
  };
}
