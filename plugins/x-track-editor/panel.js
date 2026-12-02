import { createButton } from "../../src/map/controls.js";
import { listen } from "../../src/ui/scoped-dom.js";
import { scopeIsOperational } from "../../src/ownership/scope.js";

let nextPanelId = 0;

export function createPointSelectionFooter(document, ...buttons) {
  const root = document.createElement("div");
  root.className = "tilia-editor-footer";
  const summary = document.createElement("p");
  summary.className = "tilia-track-editor-point-meta";
  const actions = document.createElement("div");
  actions.className = "tilia-track-editor-actions";
  actions.append(...buttons);
  root.append(summary, actions);
  return { root, summary };
}

export function mountEditorPanel({ container, scope }, { common, trackPanel, waypointPanel, routePanel, selectTab, hasPendingInput, report }) {
  const document = container.ownerDocument;
  const prefix = `tilia-track-editor-${++nextPanelId}`;
  const root = document.createElement("div");
  root.className = "tilia-track-editor-panel";
  const tabList = document.createElement("div");
  tabList.className = "tilia-track-editor-tabs";
  tabList.setAttribute("role", "tablist");
  tabList.setAttribute("aria-label", "GPX editing modes");

  const tabs = [
    ["waypoints", "Waypoints"],
    ["routes", "Routes"],
    ["tracks", "Tracks"],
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
  const [waypoints, routes, tracks] = tabs;
  const intro = document.createElement("p");
  intro.className = "tilia-editor-start-intro";
  intro.textContent = "Choose a GPX and press Start Edit, or create a new GPX to edit its waypoints, routes and tracks.";
  tracks.content.append(trackPanel);
  waypoints.content.append(waypointPanel);
  routes.content.append(routePanel);

  // Keep an active input through the click so the receiving command can
  // validate it once. Cancel and Close can still discard or preserve it.
  listen(scope, root, "mousedown", event => {
    if (event.button === 0 && hasPendingInput() && event.target.closest?.("button")) event.preventDefault();
  }, report);

  let selectedId;
  function updateTabStops(focusedElement) {
    const focusedId = tabs.find(({ button }) => button === focusedElement)?.id;
    for (const { id, button } of tabs) button.tabIndex = id === (focusedId ?? selectedId) ? 0 : -1;
  }

  listen(scope, tabList, "focusout", event => updateTabStops(event.relatedTarget), report);
  for (const [index, { id, button }] of tabs.entries()) {
    listen(scope, button, "focus", () => updateTabStops(button), report);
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
    focusTab: () => tabs.find(({ id }) => id === selectedId)?.button.focus(),
    update({ activeTab, editing }) {
      selectedId = activeTab;
      updateTabStops(document.activeElement);
      root.classList.toggle("tilia-track-editor-is-editing", editing);
      intro.hidden = editing;
      for (const { id, button, content } of tabs) {
        const selected = id === activeTab;
        button.setAttribute("aria-selected", String(selected));
        content.hidden = !selected;
        content.tabIndex = selected ? 0 : -1;
        content.firstElementChild.hidden = !editing;
        if (selected && intro.parentNode !== content) content.append(intro);
      }
    },
  };
}
