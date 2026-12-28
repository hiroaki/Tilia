import { paintSymbolMask } from "./symbols/mask.js";
import { domainMount, requestFromLayers } from "../ui/domain-mount.js";
import { mountLayerDisclosure } from "../ui/layer-disclosure.js";
import { listen, node } from "../ui/scoped-dom.js";
import { resolveGpxTarget } from "./document.js";
import { formatGpxSummary, getTrackDisplayName } from "./interpretation.js";
import { resolveGpxStyle } from "./style.js";
import { clearSelectionHiddenByGpxCheckbox } from "./visibility.js";
import { createWaypointPopupContent, createRoutePointPopupContent, createTrackPointPopupContent } from "./popup.js";

// Only the collections represented by this UI determine its DOM structure.
// Coordinates, names and preferences are projected into the existing nodes.
function sameTreeStructure(previous, next) {
  return previous && previous.tracks.length === next.tracks.length
    && previous.routes.length === next.routes.length && previous.waypoints.length === next.waypoints.length
    && previous.tracks.every((track, i) => track.segments.length === next.tracks[i].segments.length)
    && previous.routes.every((route, i) => route.points.length === next.routes[i].points.length);
}

const categoryLabels = { waypoints: "Waypoints", routes: "Routes", tracks: "Tracks" };

export function createGpxTreeState() {
  return { entryOpen: true, categories: new Set(), tracks: new Set(), routes: new Set() };
}

export function resetGpxTreeState(state, data) {
  state.tracks.clear();
  state.routes.clear();
  for (const category of state.categories) {
    if (!data[category].length) state.categories.delete(category);
  }
}

export function mountGpxRow(input) {
  const { container, leading, scope, entry, gpx, selection, report, map, colorService, subscribeColors } = input;
  const header = input.header ?? container;
  const state = input.treeState ?? createGpxTreeState();
  const model = domainMount({ ...input, domain: gpx });
  let structure, structuralScope, viewRevision, projections = [], colorProjections = [], buttons = [];
  const symbolProjections = [];
  let disclosures = [], summary;
  const renderExpansion = () => {
    for (const { project } of disclosures) project();
    if (disclosures.length) summary.hidden = state.entryOpen;
  };
  const setAllExpanded = (expanded) => {
    for (const { setOpen } of disclosures) setOpen(expanded);
    renderExpansion();
  };
  const expandAncestors = (ref) => {
    switch (ref.kind) {
      case "document": return;
      case "waypoint": state.categories.add("waypoints"); break;
      case "route-point": state.routes.add(ref.routeIndex);
      // Fall through to the shared ancestor.
      case "route": state.categories.add("routes"); break;
      case "segment":
      case "track-point": state.tracks.add(ref.trackIndex);
      // Fall through to the shared ancestor.
      case "track": state.categories.add("tracks"); break;
      default: return;
    }
    state.entryOpen = true;
    renderExpansion();
  };
  const renderColors = (view) => {
    for (const project of colorProjections) project(view);
  };
  const renderSelection = () => {
    const selected = selection.getCurrent();
    for (const { button, target } of buttons) {
      const match = selected?.entryId === entry.id && selected.ref.kind === target.kind
        && Object.entries(target).every(([key, value]) => selected.ref[key] === value);
      button.classList.toggle("tilia-gpx-selected", match);
      button.setAttribute("aria-pressed", String(match));
    }
  };
  const render = (view) => {
    viewRevision = view.revision;
    const { data } = view.snapshot;
    if (structure !== data) {
      if (!sameTreeStructure(structure, data)) rebuild(data);
      structure = data;
    }
    for (const project of projections) project(view);
    renderColors(view);
    renderSelection();
    renderExpansion();
  };
  const rebuild = (data) => {
    structure = data; void structuralScope?.dispose().catch(report); container.replaceChildren();
    leading?.replaceChildren();
    if (header !== container) header.replaceChildren();
    symbolProjections.length = 0;
    disclosures = [];
    structuralScope = scope.child({ label: "gpx-tree" }); projections = []; colorProjections = []; buttons = [];
    const child = structuralScope;
    const disclose = (row, isOpen, setOpen) => {
      const disclosure = mountLayerDisclosure(row, child, () => {
        setOpen(!isOpen());
        renderExpansion();
      }, report);
      return (list, name) => {
        disclosures.push({ setOpen, project: () => disclosure.project(list, isOpen()) });
        projections.push(() => disclosure.button.setAttribute("aria-label", `Toggle ${name()}`));
      };
    };
    const discloseMember = (row, members, key) => disclose(row, () => members.has(key), (open) => {
      if (open) members.add(key);
      else members.delete(key);
    });
    const select = (parent, label, target, className = "tilia-layer-label tilia-gpx-node") => {
      const hasColor = target.kind === "track" || target.kind === "route";
      const nameGroup = hasColor ? node(parent, "span", "tilia-gpx-color-name") : parent;
      const button = node(nameGroup, "button", className, label); button.type = "button"; buttons.push({ button, target });
      if (target.kind === "route-point" || target.kind === "waypoint") {
        let previous;
        const projectSymbol = view => {
          const symbol = input.resolveSymbol(resolveGpxTarget(view.snapshot.data, target).symbol);
          if (previous === symbol) return;
          paintSymbolMask(button, symbol);
          button.title = symbol.name ?? "Default flag";
          button.setAttribute("aria-description", button.title);
          // The fixed-color GPX names include the color after the comma.
          if (symbol.fixedColor) button.dataset.symbolColor = symbol.name.split(", ")[1];
          else delete button.dataset.symbolColor;
          previous = symbol;
        };
        projections.push(projectSymbol);
        symbolProjections.push(projectSymbol);
      }
      let picker;
      if (hasColor) {
        const colorSlot = node(nameGroup, "span", "tilia-gpx-color-slot");
        const swatch = node(colorSlot, "span", "tilia-gpx-swatch");
        swatch.setAttribute("aria-hidden", "true");
        if (colorService) {
          picker = node(colorSlot, "input", "tilia-gpx-color-picker");
          picker.type = "color";
          let projectedToken, activationToken;
          const resetPicker = () => { activationToken = projectedToken; };
          listen(child, picker, "click", resetPicker, report);
          const projectColor = ({ snapshot }) => {
            const state = colorService()?.get(entry.id, target);
            projectedToken = state?.token;
            const color = state?.color ?? state?.override ?? resolveGpxStyle(snapshot).color;
            swatch.hidden = !!projectedToken;
            swatch.style.backgroundColor = color;
            picker.hidden = picker.disabled = !projectedToken;
            if (picker.value !== color) picker.value = color;
          };
          colorProjections.push(projectColor);
          listen(child, picker, "change", () => {
            const token = activationToken ?? projectedToken;
            if (projectedToken && token) colorService()?.set(entry.id, target, token, picker.value);
            if (child.alive) model.update(projectColor);
          }, report);
        } else colorProjections.push(({ snapshot }) => { swatch.style.backgroundColor = resolveGpxStyle(snapshot).color; });
      }
      projections.push((view) => {
        const value = resolveGpxTarget(view.snapshot.data, target);
        const text = target.kind === "document" ? value.name : target.kind === "track" ? getTrackDisplayName(value, target.trackIndex) : target.kind === "segment" ? `Segment #${target.segmentIndex + 1} (${value.points.length} points)` : value.name || label;
        if (button.textContent !== text) button.textContent = text;
        picker?.setAttribute("aria-label", `Change color of ${text}`);
      });
      const current = () => {
        if (!child.alive) return null;
        const view = model.current();
        return view?.revision === viewRevision ? view : null;
      };
      listen(child, button, "click", () => {
        const view = current(); if (!view) return;
        const selected = selection.getCurrent();
        const matches = selected?.entryId === entry.id && selected.domain === entry.domain
          && (target.kind === "document" || selected.ref.revision === view.revision)
          && selected.ref.kind === target.kind && Object.entries(target).every(([key, value]) => selected.ref[key] === value);
        if (matches) return selection.clear({ ifCurrent: selected });
        const candidate = gpx.selection.createCandidate(entry.id, target);
        return target.kind === "waypoint" || target.kind === "route-point"
          ? requestFromLayers(selection, candidate, button)
          : selection.request(candidate);
      }, report);
      const extent = (view) => gpx.getExtent(entry.id, {
        target: target.kind === "document" ? target : { ...target, revision: view.revision },
      }).bounds;
      const action = node(parent, "button", "tilia-control-button tilia-layer-fit tilia-gpx-fit");
      action.type = "button";
      projections.push((view) => {
        action.disabled = !extent(view);
        action.setAttribute("aria-label", `Fit ${button.textContent}`);
        action.title = action.disabled ? "No coordinates available" : "Fit";
      });
      listen(child, action, "click", () => {
        const view = current();
        if (!view) return;
        const bounds = extent(view), latest = current();
        if (bounds && latest?.revision === view.revision) map?.fitBounds(
          [[bounds.southWest.lat, bounds.southWest.lon], [bounds.northEast.lat, bounds.northEast.lon]],
          { padding: [20, 20], maxZoom: 18 },
        );
      }, report);
      return button;
    };
    const mountRouteLines = row => {
      const service = input.routeLines;
      const button = node(row, "button", "tilia-control-button tilia-gpx-route-lines");
      button.type = "button";
      button.setAttribute("aria-label", "Route connecting lines");
      const project = () => {
        const visible = service.get(entry.id);
        button.setAttribute("aria-pressed", String(visible));
        button.title = visible ? "Hide route connecting lines" : "Show route connecting lines";
      };
      service.subscribe(child, change => {
        if (change.entryId === entry.id) project();
      });
      project();
      listen(child, button, "click", () => service.set(entry.id, !service.get(entry.id)), report);
    };
    const categories = Object.keys(categoryLabels).filter((category) => data[category].length);
    const documentRow = node(header, "div", "tilia-layer-heading-content");
    const disclosure = categories.length && disclose(leading ?? documentRow, () => state.entryOpen, (open) => { state.entryOpen = open; });
    const name = select(documentRow, data.name, { kind: "document" }, "tilia-layer-name");
    summary = node(container, "div", "tilia-layer-meta tilia-gpx-summary");
    projections.push((v) => {
      const text = formatGpxSummary(v.snapshot.data);
      if (summary.textContent !== text) summary.textContent = text;
    });
    input.setExpansionHandler?.(disclosure ? setAllExpanded : null);
    if (!disclosure) return;
    const tree = node(container, "ul", "tilia-gpx-tree");
    disclosure(tree, () => name.textContent);
    for (const category of categories) {
      const item = node(tree, "li", "tilia-gpx-category");
      const row = node(item, "div", "tilia-gpx-row");
      const disclosure = discloseMember(row, state.categories, category);
      const label = node(row, "label", "tilia-gpx-category-label");
      const toggle = node(label, "input", "tilia-layer-checkbox tilia-gpx-category-visible"); toggle.type = "checkbox"; model.controls.add(toggle); child.defer(() => model.controls.delete(toggle));
      const title = node(label, "span", "tilia-gpx-category-name", categoryLabels[category]);
      node(title, "span", "tilia-gpx-category-count", ` (${data[category].length})`);
      projections.push((v) => {
        toggle.setAttribute("aria-label", `${v.snapshot.data.name} ${category}`);
        toggle.checked = v.snapshot.preferences[`${category}Visible`];
      });
      listen(child, toggle, "change", () => { const visible = toggle.checked; return model.command(async (v) => {
        await gpx.setCategoryVisibility(entry.id, { category, visible }, { expectedRevision: v.revision });
        await clearSelectionHiddenByGpxCheckbox(input, v, { category, visible });
      }, render); }, report);
      if (category === "routes" && input.routeLines) mountRouteLines(row);
      const children = node(item, "ul", "tilia-gpx-children");
      disclosure(children, () => categoryLabels[category]);
      if (category === "tracks") data.tracks.forEach((track, trackIndex) => {
        const branch = node(children, "li", "tilia-gpx-track");
        const row = node(branch, "div", "tilia-gpx-row");
        const disclosure = track.segments.length && discloseMember(row, state.tracks, trackIndex);
        const visibility = node(row, "label", "tilia-layer-check-slot");
        const check = node(visibility, "input", "tilia-layer-checkbox tilia-gpx-track-visible"); check.type = "checkbox"; model.controls.add(check); child.defer(() => model.controls.delete(check));
        projections.push((v) => {
          check.setAttribute("aria-label", `${v.snapshot.data.name} show track ${trackIndex + 1}`);
          check.checked = v.snapshot.preferences.trackVisibility[trackIndex] !== false;
        });
        listen(child, check, "change", () => { const visible = check.checked; return model.command(async (v) => {
          await gpx.setTrackVisibility(entry.id, { trackIndex, visible }, { expectedRevision: v.revision });
          await clearSelectionHiddenByGpxCheckbox(input, v, { trackIndex, visible });
        }, render); }, report);
        const name = select(row, getTrackDisplayName(track, trackIndex), { kind: "track", trackIndex });
        if (!disclosure) return;
        const segments = node(branch, "ul", "tilia-gpx-segments");
        disclosure(segments, () => name.textContent);
        track.segments.forEach((segment, segmentIndex) => select(node(segments, "li", "tilia-gpx-row tilia-gpx-segment"), `Segment #${segmentIndex + 1} (${segment.points.length} points)`, { kind: "segment", trackIndex, segmentIndex }));
      });
      else if (category === "routes") data.routes.forEach((route, routeIndex) => {
        const branch = node(children, "li", "tilia-gpx-route");
        const row = node(branch, "div", "tilia-gpx-row");
        const disclosure = route.points.length && discloseMember(row, state.routes, routeIndex);
        const visibility = node(row, "label", "tilia-layer-check-slot");
        const check = node(visibility, "input", "tilia-layer-checkbox tilia-gpx-route-visible"); check.type = "checkbox"; model.controls.add(check); child.defer(() => model.controls.delete(check));
        projections.push((v) => {
          check.setAttribute("aria-label", `${v.snapshot.data.name} show route ${routeIndex + 1}`);
          check.checked = v.snapshot.preferences.routeVisibility[routeIndex] !== false;
        });
        listen(child, check, "change", () => { const visible = check.checked; return model.command(async (v) => {
          await gpx.setRouteVisibility(entry.id, { routeIndex, visible }, { expectedRevision: v.revision });
          await clearSelectionHiddenByGpxCheckbox(input, v, { routeIndex, visible });
        }, render); }, report);
        const name = select(row, `Route #${routeIndex + 1}`, { kind: "route", routeIndex });
        if (!disclosure) return;
        const points = node(branch, "ul", "tilia-gpx-route-points");
        disclosure(points, () => name.textContent);
        route.points.forEach((point, pointIndex) => select(node(points, "li", "tilia-gpx-row"), `Point #${pointIndex + 1}`, { kind: "route-point", routeIndex, pointIndex }));
      });
      else data.waypoints.forEach((point, waypointIndex) => select(node(children, "li", "tilia-gpx-row"), `Waypoint #${waypointIndex + 1}`, { kind: "waypoint", waypointIndex }));
    }
  };
  model.subscribe(render, (event) => {
    if (!input.treeState && event.type === "domain-changed" && event.entry.id === entry.id && event.change?.type === "replace-data") {
      model.update(({ snapshot }) => resetGpxTreeState(state, snapshot.data));
    }
  });
  const subscription = selection.subscribe(({ previous, current, reason }) => {
    if (previous?.entryId !== entry.id && current?.entryId !== entry.id) return;
    model.update(({ revision }) => {
      if (reason === "requested" && current?.entryId === entry.id && current.domain === entry.domain && current.ref.revision === revision) {
        expandAncestors(current.ref);
      }
      renderSelection();
    });
  });
  scope.defer(() => subscription.unsubscribe(), { retry: "safe" });
  input.subscribeSymbols?.(() => model.update(view => {
    for (const project of symbolProjections) project(view);
  }));
  subscribeColors?.(() => model.update(renderColors));
  model.update(render);
}
export function mountGpxPopup({ container, selection, gpx, resolveSymbol, subscribeSymbols }) {
  function bindSymbol(element, raw) {
    const refresh = () => {
      const symbol = resolveSymbol(raw);
      paintSymbolMask(element, symbol);
      if (!symbol.name) element.setAttribute("aria-description", "Default flag");
    };
    refresh();
    subscribeSymbols(refresh);
  }
  const view = gpx.get(selection.entryId), document = view.snapshot.data;
  const ref = selection.ref;
  const value = resolveGpxTarget(document, ref);
  if (ref.kind === "waypoint") container.appendChild(createWaypointPopupContent(document.name, value, bindSymbol));
  else if (ref.kind === "route-point") container.appendChild(createRoutePointPopupContent(document, value, ref, bindSymbol));
  else if (ref.kind === "track-point") {
    const samples = gpx.getPresentationProfile(selection.entryId, { target: { kind: "track", trackIndex: ref.trackIndex } }).profiles[0].samples;
    const sample = samples.find((s) => s.locator.segmentIndex === ref.segmentIndex && s.locator.pointIndex === ref.pointIndex);
    container.appendChild(createTrackPointPopupContent({ ...document, name: document.tracks[ref.trackIndex].name || document.name }, { ...value, distanceMeters: sample?.distanceMeters }));
  } else {
    container.classList.add("tilia-popup");
    node(container, "h3", "tilia-popup-title", value.name || document.name);
    node(container, "div", "tilia-popup-row", `Type: ${ref.kind}`);
    const metadata = ref.kind === "document" ? document.metadata : value;
    if (ref.kind === "document" && metadata.name) node(container, "div", "tilia-popup-row", `Name: ${metadata.name}`);
    if (metadata.description) node(container, "div", "tilia-popup-row", `Description: ${metadata.description}`);
    if (Object.hasOwn(metadata, "timestamp")) {
      const date = new Date(metadata.timestamp);
      node(container, "div", "tilia-popup-row", `Time: ${metadata.timestamp === null || !Number.isFinite(date.getTime()) ? "-" : date.toLocaleString()}`);
    }
    const distance = gpx.getDistance(selection.entryId, { target: ref });
    const meters = view.snapshot.derived.presentationMode === "segment" ? distance.recordedMeters : distance.totalMeters;
    node(container, "div", "tilia-popup-row", `Distance: ${Math.round(meters)} m`);
  }
}
