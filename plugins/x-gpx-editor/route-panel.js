import { createButton, createSelect } from "../../src/map/controls.js";
import { listen } from "../../src/ui/scoped-dom.js";
import { getDraftDisplayName } from "./display-name.js";
import { createPointRows } from "./waypoint-panel.js";
import { createPointSelectionFooter } from "./panel.js";

export function createRoutePanel({ container, scope }, callbacks, report) {
  const document = container.ownerDocument;
  const root = document.createElement("div");
  root.className = "tilia-editor-mode";
  const picker = createSelect([], "tilia-gpx-editor-select");
  picker.setAttribute("aria-label", "Draft route");
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "No routes";
  const list = createPointRows({ container, scope }, callbacks, report, { routePoints: true });
  function buildLimitMessage() {
    const message = document.createElement("p");
    message.className = "tilia-gpx-editor-intro";
    message.setAttribute("aria-live", "polite");
    return message;
  }
  const routeLimitMessage = buildLimitMessage();
  const pointLimitMessage = buildLimitMessage();

  function action(label, callback, style = "") {
    const button = createButton(label, `tilia-gpx-editor-action ${style}`.trim());
    listen(scope, button, "click", callback, report);
    return button;
  }
  const addRoute = action("Add Route", callbacks.addRoute);
  const editRoute = action("Edit Route", callbacks.editRoute);
  const deleteRoute = action("Delete Route", callbacks.deleteRoute, "tilia-editor-danger");
  const addPoint = action("Add Point", callbacks.addPoint, "tilia-editor-add");
  const editPoint = action("Edit Point", callbacks.editPoint);
  const deletePoint = action("Delete Point", callbacks.deletePoint, "tilia-editor-danger");
  const moveUp = action("Move Up", () => callbacks.movePoint(-1), "tilia-editor-icon tilia-editor-move-up");
  const moveDown = action("Move Down", () => callbacks.movePoint(1), "tilia-editor-icon tilia-editor-move-down");
  for (const button of [moveUp, moveDown]) {
    button.setAttribute("aria-label", button.textContent);
    button.title = button.textContent;
    button.textContent = "";
  }
  const routeActions = document.createElement("div");
  routeActions.className = "tilia-gpx-editor-actions";
  routeActions.append(addRoute, editRoute, deleteRoute);
  const footer = createPointSelectionFooter(document, editPoint, deletePoint, moveUp, moveDown);
  root.append(picker, routeActions, routeLimitMessage, list.list, list.errorMessage, addPoint, pointLimitMessage, footer.root);
  listen(scope, picker, "change", () => {
    if (!callbacks.selectRoute(picker.value)) picker.value = selectedId ?? "";
  }, report);
  let selectedId;

  return {
    root,
    showError: list.showError,
    closeSymbolPicker: list.closeSymbolPicker,
    focusEdit: point => (point ? editPoint : editRoute).focus({ preventScroll: true }),
    update({ routes, selected, pointId, cell, enabled, routeError, pointError, positions }) {
      selectedId = selected;
      const route = routes.find(candidate => candidate.id === selected);
      const routePoints = route?.points ?? [];
      const index = routePoints.findIndex(point => point.id === pointId);
      addRoute.disabled = !enabled || Boolean(routeError);
      editRoute.disabled = deleteRoute.disabled = !enabled || !route;
      addPoint.disabled = !enabled || !route || Boolean(pointError);
      editPoint.disabled = deletePoint.disabled = !enabled || index < 0;
      moveUp.disabled = !enabled || index <= 0;
      moveDown.disabled = !enabled || index < 0 || index === routePoints.length - 1;
      const routeLimit = routeError && (routeError.field === "maxRoutes"
        ? `Add Route is limited to ${routeError.limit} routes per GPX.`
        : "Add Route requires room for its first point (point limit: 0).");
      const pointLimit = pointError && `Add Point is limited to ${pointError.limit} points per route.`;
      for (const [message, text] of [[routeLimitMessage, routeLimit], [pointLimitMessage, pointLimit]]) {
        if (message.textContent !== (text || "")) message.textContent = text || "";
        message.hidden = !text;
      }
      footer.summary.textContent = `Selected: ${index < 0 ? "none" : routePoints[index].name || `Route Point #${index + 1}`}`;
      picker.disabled = !enabled || routes.length === 0;
      const current = picker.options;
      const labels = routes.map(getDraftDisplayName);
      if (routes.length === 0) {
        if (current[0] !== placeholder) picker.replaceChildren(placeholder);
      } else if (current.length !== routes.length || routes.some(({ id }, index) => current[index].value !== id || current[index].textContent !== labels[index])) {
        picker.replaceChildren(...routes.map(({ id }, index) => {
          const option = document.createElement("option");
          option.value = id;
          option.textContent = labels[index];
          return option;
        }));
      }
      if (picker.value !== (selected ?? "")) picker.value = selected ?? "";
      list.update({
        points: routePoints, selected: pointId, cell, enabled, positions, key: selected,
        emptyMessage: route ? "This route has no points." : "This GPX has no routes.",
      });
    },
  };
}
