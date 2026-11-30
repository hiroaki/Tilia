import { createButton, createSelect } from "../../src/map/controls.js";
import { listen } from "../../src/ui/scoped-dom.js";
import { scopeIsOperational } from "../../src/ownership/scope.js";

let nextPanelId = 0;

export function mountEditorPanel({ container, scope }, { common, trackHeader, waypointPanel, routePanel, selectTab, hasPendingInput, report }) {
  const document = container.ownerDocument;
  const prefix = `tilia-track-editor-${++nextPanelId}`;
  const root = document.createElement("div");
  root.className = "tilia-track-editor-panel";
  const tabList = document.createElement("div");
  tabList.className = "tilia-track-editor-tabs";
  tabList.setAttribute("role", "tablist");
  tabList.setAttribute("aria-label", "GPX editing modes");

  const tabs = [
    ["tracks", "Tracks"],
    ["waypoints", "Waypoints"],
    ["routes", "Routes"],
  ].map(([id, label]) => {
    const button = createButton(label, "tilia-track-editor-tab");
    button.id = `${prefix}-${id}-tab`;
    button.setAttribute("role", "tab");
    const content = document.createElement("div");
    content.id = `${prefix}-${id}-panel`;
    content.setAttribute("role", "tabpanel");
    content.setAttribute("aria-labelledby", button.id);
    button.setAttribute("aria-controls", content.id);
    tabList.appendChild(button);
    return { id, button, content };
  });
  const [tracks, waypoints, routes] = tabs;
  const trackLayout = document.createElement("div");
  const trackRows = document.createElement("div");
  trackLayout.className = "tilia-track-editor-tracks";
  trackLayout.append(trackHeader, trackRows);
  tracks.content.appendChild(trackLayout);
  waypoints.content.appendChild(waypointPanel);
  routes.content.appendChild(routePanel);

  let selectedId;
  function updateTabStops(focusedElement) {
    const focusedId = tabs.find(({ button }) => button === focusedElement)?.id;
    for (const { id, button } of tabs) button.tabIndex = id === (focusedId ?? selectedId) ? 0 : -1;
  }

  listen(scope, tabList, "focusout", event => updateTabStops(event.relatedTarget), report);
  for (const [index, { id, button }] of tabs.entries()) {
    listen(scope, button, "focus", () => updateTabStops(button), report);
    // Let the switch validate the inspector once, without an intervening blur.
    listen(scope, button, "mousedown", event => {
      if (event.button === 0 && hasPendingInput()) event.preventDefault();
    }, report);
    listen(scope, button, "click", () => {
      if (selectTab(id) && scopeIsOperational(scope)) button.focus();
    }, report);
    listen(scope, button, "keydown", event => {
      let next;
      if (event.key === "Home") next = tabs[0];
      else if (event.key === "End") next = tabs.at(-1);
      else if (event.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
      else if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
      else return;
      event.preventDefault();
      event.stopPropagation();
      next.button.focus();
    }, report);
  }

  root.append(common, tabList, ...tabs.map(({ content }) => content));
  container.appendChild(root);

  return {
    update({ activeTab, editing, tracks: trackControls }) {
      selectedId = activeTab;
      updateTabStops(document.activeElement);
      root.classList.toggle("tilia-track-editor-is-editing", editing);
      trackRows.replaceChildren(...(trackControls ? [trackControls] : []));
      for (const { id, button, content } of tabs) {
        const selected = id === activeTab;
        button.setAttribute("aria-selected", String(selected));
        content.hidden = !selected;
        content.tabIndex = selected ? 0 : -1;
      }
    },
  };
}

export function createRoutePanel({ container, scope }, selectRoute, report) {
  const document = container.ownerDocument;
  const root = document.createElement("div");
  root.className = "tilia-track-editor-tracks";
  const message = document.createElement("p");
  message.className = "tilia-track-editor-intro";
  const picker = createSelect([], "tilia-track-editor-select");
  picker.setAttribute("aria-label", "Draft route");
  root.append(message, picker);
  listen(scope, picker, "change", () => selectRoute(picker.value), report);

  return {
    root,
    update({ routes, selected, editing, enabled }) {
      message.textContent = routes.length ? "" : editing ? "This GPX has no routes." : "Start a session to select draft routes.";
      message.hidden = routes.length > 0;
      picker.hidden = routes.length === 0;
      picker.disabled = !enabled;
      const current = picker.options;
      const labels = routes.map(({ name }, index) => {
        const ordinal = `Route #${index + 1}`;
        return name && name !== ordinal ? `${ordinal} — ${name}` : ordinal;
      });
      if (current.length !== routes.length || routes.some(({ id }, index) => current[index].value !== id || current[index].textContent !== labels[index])) {
        picker.replaceChildren(...routes.map(({ id }, index) => {
          const option = document.createElement("option");
          option.value = id;
          option.textContent = labels[index];
          return option;
        }));
      }
      if (picker.value !== (selected ?? "")) picker.value = selected ?? "";
    },
  };
}
