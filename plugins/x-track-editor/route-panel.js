import { createButton, createSelect } from "../../src/map/controls.js";
import { listen } from "../../src/ui/scoped-dom.js";
import { getDraftDisplayName } from "./display-name.js";
import { createPointRows } from "./waypoint-panel.js";

export function createRoutePanel({ container, scope }, callbacks, report) {
  const document = container.ownerDocument;
  const root = document.createElement("div");
  root.className = "tilia-track-editor-tracks";
  const message = document.createElement("p");
  message.className = "tilia-track-editor-intro";
  const picker = createSelect([], "tilia-track-editor-select");
  picker.setAttribute("aria-label", "Draft route");
  const list = createPointRows({ container, scope }, callbacks, report, { routePoints: true });
  const limitMessage = document.createElement("p");
  limitMessage.className = "tilia-track-editor-intro";
  limitMessage.setAttribute("aria-live", "polite");

  const actions = (specifications) => {
    const group = document.createElement("div");
    group.className = "tilia-track-editor-actions";
    const buttons = specifications.map(([label, action]) => {
      const button = createButton(label, "tilia-track-editor-action");
      listen(scope, button, "click", action, report);
      group.append(button);
      return button;
    });
    return { group, buttons };
  };
  const routes = actions([
    ["Add Route", callbacks.addRoute], ["Edit Route", callbacks.editRoute], ["Delete Route", callbacks.deleteRoute],
  ]);
  const points = actions([
    ["Add Point", callbacks.addPoint], ["Edit Point", callbacks.editPoint], ["Delete Point", callbacks.deletePoint],
    ["Move Up", () => callbacks.movePoint(-1)], ["Move Down", () => callbacks.movePoint(1)],
  ]);
  const [addRoute, editRoute, deleteRoute] = routes.buttons;
  const [addPoint, editPoint, deletePoint, moveUp, moveDown] = points.buttons;
  const emptyPoints = document.createElement("p");
  emptyPoints.className = "tilia-track-editor-intro";
  emptyPoints.textContent = "This route has no points.";
  root.append(message, picker, routes.group, points.group, limitMessage, emptyPoints, list.root);
  listen(scope, picker, "change", () => {
    if (!callbacks.selectRoute(picker.value)) picker.value = selectedId ?? "";
  }, report);
  for (const { group } of [routes, points]) {
    listen(scope, group, "mousedown", event => {
      if (event.button === 0 && list.hasPendingInput()) event.preventDefault();
    }, report);
  }
  let selectedId;

  return {
    root,
    showError: list.showError,
    focusEdit: point => (point ? editPoint : editRoute).focus({ preventScroll: true }),
    update({ routes, selected, pointId, cell, editing, enabled, routeError, pointError }) {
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
      emptyPoints.hidden = !route || routePoints.length > 0;
      const limits = [
        routeError && (routeError.field === "maxRoutes"
          ? `Add Route is limited to ${routeError.limit} routes per GPX.`
          : "Add Route requires room for its first point (point limit: 0)."),
        pointError && `Add Point is limited to ${pointError.limit} points per route.`,
      ].filter(Boolean).join(" ");
      if (limitMessage.textContent !== limits) limitMessage.textContent = limits;
      limitMessage.hidden = !limits;
      message.textContent = routes.length ? "" : editing ? "This GPX has no routes." : "Start a session to select draft routes.";
      message.hidden = routes.length > 0;
      picker.hidden = routes.length === 0;
      picker.disabled = !enabled;
      const current = picker.options;
      const labels = routes.map(getDraftDisplayName);
      if (current.length !== routes.length || routes.some(({ id }, index) => current[index].value !== id || current[index].textContent !== labels[index])) {
        picker.replaceChildren(...routes.map(({ id }, index) => {
          const option = document.createElement("option");
          option.value = id;
          option.textContent = labels[index];
          return option;
        }));
      }
      if (picker.value !== (selected ?? "")) picker.value = selected ?? "";
      list.update({ points: routePoints, selected: pointId, cell, enabled });
    },
  };
}
