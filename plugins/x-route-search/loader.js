import { createOwnedPanelOpener } from "../../src/ui/panel-mount.js";
import { DivIcon, Marker } from "leaflet";
import { createButton, createPanel } from "../../src/map/controls.js";
import { SemanticError } from "../../src/domains/errors.js";
import { gpxDomainKey } from "../../src/domains/index.js";
import { panelServiceKey } from "../../src/plugins/contracts/panel.js";
import { statusServiceKey } from "../../src/plugins/contracts/status.js";
import { listen, reportError } from "../../src/ui/scoped-dom.js";
import { registerLauncher } from "../../src/ui/toolbar-launcher.js";
import { requestPhloemRoutes } from "./client.js";
import { isValidLatitude, isValidLongitude, parseCoordinateValue } from "./coordinates.js";
import { createRouteGpx } from "./gpx.js";
import { resolveRouteLocale, routeLanguageOptions } from "./languages.js";
import { createRoutePreview } from "./preview.js";
import { diagnosticMessage, importTypes } from "./result-panel.js";
import { formatProfileLabel, resolveRouteProfileOptions } from "./profiles.js";

let nextFormId = 0;

function createEmptyPoint() {
  return { lat: "", lon: "" };
}

function copyPoint(point = null) {
  return {
    lat: point?.lat ?? "",
    lon: point?.lon ?? "",
  };
}

function isCompletePoint(point) {
  const lat = parseCoordinateValue(point?.lat);
  const lon = parseCoordinateValue(point?.lon);
  return isValidLatitude(lat) && isValidLongitude(lon);
}

function formatCoordinate(value) {
  return Number.isFinite(Number(value)) ? Number(value).toFixed(6) : "";
}

function formatDistance(distanceMeters) {
  if (!Number.isFinite(distanceMeters)) {
    return "-";
  }
  if (distanceMeters >= 1000) {
    return `${(distanceMeters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(distanceMeters)} m`;
}

function formatDuration(durationSeconds) {
  if (!Number.isFinite(durationSeconds)) {
    return "-";
  }
  const minutes = Math.round(durationSeconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainderMinutes = minutes % 60;
  return remainderMinutes > 0 ? `${hours} h ${remainderMinutes} min` : `${hours} h`;
}

function createMarkerCoordinate(value) {
  return Number(value).toFixed(6);
}

function formatPointInputValue(point) {
  if (point?.inputValue !== undefined) return point.inputValue;
  const lat = point?.lat ?? "";
  const lon = point?.lon ?? "";
  if (lat !== "" && lon !== "") {
    return `${lat}, ${lon}`;
  }
  return lat || lon || "";
}

function parsePointInputValue(inputValue) {
  const [lat, ...longitude] = inputValue.split(",");
  return {
    lat: lat.trim(),
    lon: longitude.join(",").trim(),
    inputValue,
  };
}

function createPointMarkerText(kind, index = null) {
  if (kind === "origin") {
    return "S";
  }
  if (kind === "destination") {
    return "G";
  }
  if (kind === "via" && Number.isInteger(index)) {
    return String(index + 1);
  }
  if (kind === "via") {
    return "V";
  }
  return "?";
}

function createMenuActionLabel(kind) {
  if (kind === "origin") {
    return "Start";
  }
  if (kind === "destination") {
    return "Goal";
  }
  return "Via";
}

function createPointMarkerIcon(kind, text) {
  return new DivIcon({
    className: `tilia-route-search-marker-icon tilia-route-search-marker-${kind}`,
    html: `<span class="tilia-route-search-marker"><span class="tilia-route-search-marker-dot">${text}</span></span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function listMarkerPoints(state) {
  const points = [];

  if (isCompletePoint(state.origin)) {
    points.push({
      key: "origin",
      kind: "origin",
      label: "Start",
      point: state.origin,
    });
  }

  state.viaPoints.forEach((point, index) => {
    if (!isCompletePoint(point)) {
      return;
    }
    points.push({
      key: `via-${index}`,
      kind: "via",
      label: `Via ${index + 1}`,
      point,
      index,
    });
  });

  if (isCompletePoint(state.destination)) {
    points.push({
      key: "destination",
      kind: "destination",
      label: "Goal",
      point: state.destination,
    });
  }

  return points;
}

function getOrderedPoints(state) {
  return [state.origin, ...state.viaPoints, state.destination];
}

function validateRoutePoints(state) {
  const ordered = getOrderedPoints(state);
  if (!isCompletePoint(state.origin) || !isCompletePoint(state.destination)) {
    return "Start and Goal both require valid coordinates (lat: -90..90, lon: -180..180).";
  }
  if (ordered.some((point) => !isCompletePoint(point))) {
    return "Every Start, Via, and Goal point must use valid coordinates (lat: -90..90, lon: -180..180).";
  }
  return null;
}

export const routeSearchPlugin = {
  id: "x-route-search",
  requires: ["tilia-gpx-domain", "tilia-panel", "tilia-toolbar"],
  setup(context, options = {}) {
    const gpx = context.domains.require(gpxDomainKey);
    const panel = context.services.require(panelServiceKey);
    const panelId = "route-search";
    const status = context.services.optional(statusServiceKey);
    const report = error => reportError(context, error);
    context.styles.use({ id: "x-route-search", href: new URL("./styles.css", import.meta.url).href });
    const endpoint = options.endpoint || "http://127.0.0.1:3000/route";
    const apiKey = options.apiKey || "";
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
    const { profileOptions, initialProfile } = resolveRouteProfileOptions(options);
    const languages = routeLanguageOptions(options.instructionLanguages);
    const profileName = `tilia-route-profile-${++nextFormId}`;
    context.styles.use({ id: "tilia-gpx", href: new URL("../../src/gpx/styles.css", import.meta.url).href });
    const preview = createRoutePreview(context);

    const state = {
      profile: initialProfile,
      origin: createEmptyPoint(),
      destination: createEmptyPoint(),
      viaPoints: [],
      language: "",
      selection: { waypoints: false, routes: false, tracks: true },
      result: null,
      candidateIndex: null,
      importing: false,
      notice: "",
      errorMessage: "",
      diagnostics: [],
    };

    let panelMount, panelRows, resultRows, resultRoot, searchButton, contextMenu, activeMenu, markers, request;
    context.scope.signal.addEventListener("abort", () => {
      state.result = null;
      state.candidateIndex = null;
    }, { once: true });
    const openPanel = createOwnedPanelOpener(context.scope, panel, report);
    context.ui.mountSurface({ id: "route-menu", surface: "floating", ariaLabel: "Route point menu",
      mount({ container, scope }) {
        Object.assign(container.style, { position: "absolute", inset: "0", pointerEvents: "none" });
        contextMenu = createPanel("tilia-route-search-menu tilia-route-search-menu-hidden");
        container.appendChild(contextMenu); bindPropagation(scope, contextMenu);
        listen(scope, contextMenu, "click", onMenuClick, report);
        listen(scope, container, "contextmenu", event => event.preventDefault(), report);
      } });
    function bindPropagation(scope, element) {
      for (const type of ["dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "contextmenu", "wheel"])
        listen(scope, element, type, event => event.stopPropagation(), report);
      listen(scope, element, "dblclick", event => event.preventDefault(), report);
    }
    function bindMarker(scope, marker, type, callback) {
      const guarded = scope.guard(callback);
      scope.defer(() => marker.off(type, guarded), { retry: "safe" });
      marker.on(type, guarded);
    }

    function setStatus(message) {
      if (context.scope.alive) { try { status?.set(message); } catch (error) { report(error); } }
    }

    function hideContextMenu() {
      activeMenu = null;
      contextMenu?.classList.add("tilia-route-search-menu-hidden");
      contextMenu?.replaceChildren();
    }

    function syncPointMarkers() {
      if (!context.scope.alive) return;
      const old = markers; markers = context.scope.child({ label: "route-markers" });
      void old?.dispose().catch(report);
      const markerScope = markers;

      for (const descriptor of listMarkerPoints(state)) {
        const marker = new Marker([Number(descriptor.point.lat), Number(descriptor.point.lon)], {
          draggable: !state.importing,
          keyboard: false,
          icon: createPointMarkerIcon(descriptor.kind, createPointMarkerText(descriptor.kind, descriptor.index)),
        });

        bindMarker(markerScope, marker, "click", (event) => {
          event.originalEvent?.preventDefault?.();
          event.originalEvent?.stopPropagation?.();
          hideContextMenu();
        });

        bindMarker(markerScope, marker, "dragstart", () => {
          hideContextMenu();
        });

        bindMarker(markerScope, marker, "dragend", () => {
          if (state.importing) return;
          const moved = marker.getLatLng();
          const nextPoint = {
            lat: createMarkerCoordinate(moved.lat),
            lon: createMarkerCoordinate(moved.lng),
          };

          updatePoint(descriptor.kind, nextPoint, descriptor.index);
          setStatus(`Route search: moved ${descriptor.label.toLowerCase()} point`);
          renderPanel();
          syncPointMarkers();
        });

        let lease;
        markerScope.defer(() => lease?.dispose(), { retry: "safe" });
        lease = context.map.attachLayer(marker, { band: "modal" });
      }
    }

    function updatePoint(kind, next, index) {
      if (state.importing) return;
      const prior = kind === "origin" ? state.origin : kind === "destination" ? state.destination : state.viaPoints[index];
      if (kind === "origin") state.origin = next;
      else if (kind === "destination") state.destination = next;
      else if (index === undefined) state.viaPoints.push(next);
      else state.viaPoints[index] = next;
      const samePoint = prior && parseCoordinateValue(prior.lat) === parseCoordinateValue(next.lat)
        && parseCoordinateValue(prior.lon) === parseCoordinateValue(next.lon);
      if (!samePoint) invalidateSearch();
    }

    function setPoint(kind, point) {
      if (state.importing) return;
      updatePoint(kind, copyPoint(point));
      hideContextMenu();
      renderPanel();
      syncPointMarkers();
    }

    function onMenuClick(event) {
      event.stopPropagation();
      if (state.importing || !activeMenu || activeMenu.mount !== panelMount || !panelMount.scope.alive) return;
      const button = event.target?.closest?.("button[data-route-point-kind]");
      if (button?.parentElement !== contextMenu) return;
      setPoint(button.dataset.routePointKind, activeMenu.point);
    }

    function renderContextMenu({ point, x, y }) {
      hideContextMenu();
      contextMenu.style.left = `${x}px`;
      contextMenu.style.top = `${y}px`;

      const title = document.createElement("div");
      title.className = "tilia-route-search-menu-title";
      title.textContent = `${formatCoordinate(point.lat)}, ${formatCoordinate(point.lon)}`;
      contextMenu.appendChild(title);

      const actions = [
        { label: "Set as", kind: "origin" },
        { label: "Add as", kind: "via" },
        { label: "Set as", kind: "destination" },
      ];

      for (const action of actions) {
        const button = createButton("", `tilia-route-search-menu-action tilia-route-search-menu-action-${action.kind}`);
        button.dataset.routePointKind = action.kind;
        const mark = document.createElement("span");
        mark.className = `tilia-route-search-point-mark tilia-route-search-point-mark-${action.kind}`;
        mark.textContent = createPointMarkerText(action.kind);
        button.appendChild(mark);

        const text = document.createElement("span");
        text.textContent = `${action.label} ${createMenuActionLabel(action.kind)}`;
        button.appendChild(text);
        contextMenu.appendChild(button);
      }
      activeMenu = { mount: panelMount, point };
      contextMenu.classList.remove("tilia-route-search-menu-hidden");
    }

    function createPointRow({ label, kind, index = null, point, onChange, onRemove }) {
      const row = document.createElement("div");
      row.className = "tilia-route-search-point-row";

      const marker = document.createElement("span");
      marker.className = `tilia-route-search-point-mark tilia-route-search-point-mark-${kind}`;
      marker.textContent = createPointMarkerText(kind, index);
      marker.title = label;
      row.appendChild(marker);

      const input = document.createElement("input");
      input.type = "text";
      input.disabled = state.importing;
      input.inputMode = "decimal";
      input.placeholder = `${label}: lat, lon`;
      input.className = "tilia-control-select tilia-route-search-point-input";
      input.value = formatPointInputValue(point);
      input.setAttribute("aria-label", `${label} coordinates`);
      listen(panelRows, input, "input", () => {
        onChange(parsePointInputValue(input.value));
      });
      row.appendChild(input);

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.disabled = state.importing;
      removeButton.className = "tilia-route-search-point-action";
      removeButton.textContent = kind === "via" ? "-" : "×";
      removeButton.title = kind === "via" ? `Remove ${label}` : `Clear ${label}`;
      removeButton.setAttribute("aria-label", removeButton.title);
      listen(panelRows, removeButton, "click", onRemove, report);
      row.appendChild(removeButton);

      return row;
    }

    function createAddViaRow(onAdd) {
      const row = document.createElement("div");
      row.className = "tilia-route-search-add-row";

      const addButton = document.createElement("button");
      addButton.type = "button";
      addButton.disabled = state.importing;
      addButton.className = "tilia-route-search-add-via";
      addButton.textContent = "+";
      addButton.title = "Add via point";
      addButton.setAttribute("aria-label", "Add via point");
      listen(panelRows, addButton, "click", onAdd, report);
      row.appendChild(addButton);

      return row;
    }

    function candidate() {
      return state.result?.candidates[state.candidateIndex];
    }

    function showPreview(fit = false) {
      try { preview.show(panelMount?.scope.alive ? candidate() : null, { fit }); }
      catch (error) { report(error); }
    }

    function discardResult() {
      state.result = null;
      state.candidateIndex = null;
      showPreview();
    }

    function invalidateSearch() {
      const previous = request;
      request = null;
      void previous?.dispose().catch(report);
      discardResult();
      state.notice = "";
      state.errorMessage = "";
      state.diagnostics = [];
      refreshResults();
    }

    async function runSearch() {
      if (!context.scope.alive || state.importing) return;
      const validationError = validateRoutePoints(state);
      if (validationError) {
        state.errorMessage = validationError;
        setStatus(`Route search: ${validationError}`);
        refreshResults();
        return;
      }
      const profile = state.profile;
      const points = getOrderedPoints(state).map(copyPoint);
      const locale = resolveRouteLocale(state.language, options.locale);
      invalidateSearch();
      const operation = context.scope.child({ label: "route-request" });
      request = operation;
      const current = () => context.scope.alive && operation.alive && request === operation;
      refreshResults();
      let settle;
      operation.track(new Promise(resolve => { settle = resolve; }), { await: false, label: "route-response" });
      try {
        const result = await requestPhloemRoutes({ endpoint, apiKey, profile, points, timeoutMs, options: { locale },
          signal: operation.signal, scope: operation });
        if (!current()) return;
        state.result = result;
        state.candidateIndex = 0;
        showPreview(true);
      } catch (error) {
        if (!current()) return;
        state.errorMessage = error.message;
        state.diagnostics = error.code === "invalid_response" && error.status >= 200 && error.status < 300
          ? error.details?.diagnostics ?? [] : [];
        setStatus(`Route search failed: ${state.errorMessage}`);
        report(error);
      } finally {
        settle();
        const publish = current();
        if (publish) request = null;
        void operation.dispose().catch(report);
        if (publish) refreshResults();
      }
    }

    function canImport() {
      return context.scope.alive && !request && !state.importing &&
        importTypes(state.result, candidate()).some(type => type.available && state.selection[type.key]);
    }

    async function importResult() {
      if (!canImport()) return;
      const { result, candidateIndex } = state;
      const selection = { ...state.selection };
      state.importing = true;
      state.errorMessage = "";
      state.notice = "";
      hideContextMenu();

      let creating = false;
      let committed = false;
      try {
        renderPanel();
        syncPointMarkers();
        const { document } = createRouteGpx(result, candidateIndex, selection);
        if (!document) throw new Error("Select at least one available GPX data type.");
        creating = true;
        await gpx.create(document, { visible: true });
        committed = true;
      } catch (error) {
        if (!context.scope.alive) return;
        if (!creating || (error instanceof SemanticError && error.committed === false)) {
          state.errorMessage = `Import failed: ${error.message}`;
        } else {
          discardResult();
          state.errorMessage = error?.committed === true
            ? "GPX was registered, but follow-up processing failed. Check Layers."
            : "Import could not confirm registration. Check Layers before searching and importing again.";
        }
        report(error);
      } finally {
        if (context.scope.alive) {
          state.importing = false;
          // A resolved create has committed. Consume before any subsequent UI work.
          if (committed) {
            discardResult();
            state.notice = "GPX imported.";
            setStatus("Route search: GPX imported");
          }
          syncPointMarkers();
          renderPanel();
        }
      }
    }

    function refreshResults(focusCandidate = false) {
      if (!context.scope.alive || !panelMount?.scope.alive || !resultRoot) return;
      searchButton.textContent = request ? "Searching..." : "Search Routes";
      searchButton.disabled = !!request || state.importing;
      void resultRows?.dispose().catch(report);
      resultRows = panelRows.child({ label: "route-result-controls" });
      resultRoot.replaceChildren();
      const add = (tag, className, text, parent = resultRoot) => {
        const element = document.createElement(tag);
        element.className = className;
        if (text !== undefined) element.textContent = text;
        parent.appendChild(element);
        return element;
      };
      const selected = candidate();
      if (state.errorMessage) add("p", "tilia-route-search-error", state.errorMessage).setAttribute("role", "alert");
      if (state.notice) add("p", "tilia-route-search-notice", state.notice).setAttribute("role", "status");
      if (selected) {
        add("h3", "tilia-route-search-section-title", "Search result");
        add("p", "tilia-route-search-result tilia-route-search-result-meta",
          `Distance ${formatDistance(selected.distanceMeters)} · Duration ${formatDuration(selected.durationSeconds)} · Provider ${selected.provider}`);
      }
      if ((state.result?.candidates.length ?? 0) > 1) {
        const label = add("label", "tilia-route-search-select-row", "Candidate");
        const select = add("select", "tilia-control-select tilia-route-search-candidate", undefined, label);
        for (const [index, route] of state.result.candidates.entries()) {
          const item = add("option", "", `Candidate ${index + 1} · ${formatDistance(route.distanceMeters)}`, select);
          item.value = String(index);
        }
        select.value = String(state.candidateIndex);
        select.disabled = state.importing;
        listen(resultRows, select, "change", () => {
          if (state.importing) return;
          const next = Number(select.value);
          if (!state.result?.candidates[next] || state.candidateIndex === next) return;
          state.candidateIndex = next;
          state.errorMessage = "";
          showPreview(true);
          refreshResults(true);
        }, report);
        if (focusCandidate) select.focus();
      }

      const diagnostics = [...(selected?.diagnostics ?? []), ...(state.result?.diagnostics ?? state.diagnostics)];
      const messages = new Set(selected?.warnings);
      for (const diagnostic of diagnostics) {
        messages.add(diagnosticMessage(diagnostic));
        for (const warning of diagnostic.warnings ?? []) messages.add(warning);
      }
      if (messages.size) {
        const list = add("ul", "tilia-route-search-warnings");
        list.setAttribute("aria-label", "Routing warnings");
        for (const message of messages) add("li", "", message, list);
      }

      const types = add("fieldset", "tilia-route-search-fieldset");
      add("legend", "tilia-route-search-section-title", "GPX data types", types);
      const typeRow = add("div", "tilia-route-search-type-row", undefined, types);
      for (const { key, label, available, reason } of importTypes(state.result, selected)) {
        const wrapper = add("label", "", undefined, typeRow);
        const input = add("input", `tilia-route-search-type-${key}`, undefined, wrapper);
        input.type = "checkbox";
        input.checked = state.selection[key];
        input.disabled = state.importing || (!!selected && !available);
        add("span", "", label, wrapper);
        listen(resultRows, input, "change", () => {
          if (input.disabled || state.importing) return;
          state.selection[key] = input.checked;
          importButton.disabled = !canImport();
        }, report);
        if (selected && !available && reason) add("p", "tilia-route-search-unavailable", `${label} unavailable. ${reason}`, types);
      }

      const actions = add("div", "tilia-route-search-actions");
      const importButton = createButton(state.importing ? "Importing..." : "Import", "tilia-route-search-import");
      importButton.disabled = !canImport();
      listen(resultRows, importButton, "click", importResult, report);
      const cancelButton = createButton("Cancel", "tilia-route-search-cancel");
      cancelButton.disabled = state.importing || (!request && !state.result);
      listen(resultRows, cancelButton, "click", () => {
        if (state.importing || (!request && !state.result)) return;
        invalidateSearch();
        setStatus("Route search: cancelled");
      }, report);
      actions.append(importButton, cancelButton);
    }

    function renderPanel() {
      if (!context.scope.alive || !panelMount?.scope.alive) return;
      const { container, scope } = panelMount;
      const old = panelRows; panelRows = scope.child({ label: "route-form-rows" });
      void old?.dispose().catch(report);

      const content = document.createElement("div");
      content.className = "tilia-route-search-content";

      const profiles = document.createElement("fieldset");
      profiles.className = "tilia-route-search-fieldset";
      profiles.disabled = state.importing;
      const legend = document.createElement("legend");
      legend.className = "tilia-route-search-section-title";
      legend.textContent = "Profile";
      const profileList = document.createElement("div");
      profileList.className = "tilia-route-search-profile-list";
      for (const profile of profileOptions) {
        const label = document.createElement("label");
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = profileName;
        radio.value = profile;
        radio.checked = profile === state.profile;
        radio.disabled = state.importing;
        listen(panelRows, radio, "change", () => {
          if (state.importing || !radio.checked || state.profile === profile) return;
          state.profile = profile;
          invalidateSearch();
        }, report);
        const text = document.createElement("span");
        text.textContent = formatProfileLabel(profile);
        label.append(radio, text);
        profileList.appendChild(label);
      }
      profiles.append(legend, profileList);
      content.appendChild(profiles);

      const points = document.createElement("div");
      points.className = "tilia-route-search-points";

      points.appendChild(createPointRow({
        label: "Start",
        kind: "origin",
        point: state.origin,
        onChange(nextPoint) {
          updatePoint("origin", nextPoint);
          syncPointMarkers();
        },
        onRemove() {
          if (state.importing) return;
          updatePoint("origin", createEmptyPoint());
          hideContextMenu();
          renderPanel();
          syncPointMarkers();
        },
      }));

      state.viaPoints.forEach((point, index) => {
        points.appendChild(createPointRow({
          label: `Via ${index + 1}`,
          kind: "via",
          index,
          point,
          onChange(nextPoint) {
            updatePoint("via", nextPoint, index);
            syncPointMarkers();
          },
          onRemove() {
            if (state.importing) return;
            state.viaPoints.splice(index, 1);
            invalidateSearch();
            renderPanel();
            syncPointMarkers();
          },
        }));
      });

      points.appendChild(createPointRow({
        label: "Goal",
        kind: "destination",
        point: state.destination,
        onChange(nextPoint) {
          updatePoint("destination", nextPoint);
          syncPointMarkers();
        },
        onRemove() {
          if (state.importing) return;
          updatePoint("destination", createEmptyPoint());
          hideContextMenu();
          renderPanel();
          syncPointMarkers();
        },
      }));

      points.appendChild(createAddViaRow(() => {
        if (state.importing) return;
        state.viaPoints.push(createEmptyPoint());
        invalidateSearch();
        renderPanel();
        syncPointMarkers();
      }));

      content.appendChild(points);
      const pointHint = document.createElement("p");
      pointHint.className = "tilia-route-search-result-meta";
      pointHint.textContent = "Right-click the map to set points. Drag markers to adjust them.";
      content.appendChild(pointHint);

      const languageLabel = document.createElement("label");
      languageLabel.className = "tilia-route-search-select-row";
      languageLabel.textContent = "Instruction language";
      const language = document.createElement("select");
      language.className = "tilia-control-select tilia-route-search-language";
      for (const [locale, text] of languages) {
        const option = document.createElement("option");
        option.value = locale;
        option.textContent = text;
        language.appendChild(option);
      }
      language.value = state.language;
      language.disabled = state.importing;
      listen(panelRows, language, "change", () => {
        if (state.importing || !languages.has(language.value) || language.value === state.language) return;
        state.language = language.value;
        invalidateSearch();
      }, report);
      languageLabel.appendChild(language);
      content.appendChild(languageLabel);

      const actions = document.createElement("div");
      actions.className = "tilia-route-search-actions";
      searchButton = createButton("Search Routes", "tilia-route-search-search");
      listen(panelRows, searchButton, "click", runSearch, report);

      const clearButton = createButton("Clear Form", "tilia-route-search-clear");
      clearButton.disabled = state.importing;
      listen(panelRows, clearButton, "click", () => {
        if (state.importing) return;
        state.origin = createEmptyPoint();
        state.destination = createEmptyPoint();
        state.viaPoints = [];
        invalidateSearch();
        hideContextMenu();
        renderPanel();
        syncPointMarkers();
      }, report);
      actions.append(searchButton, clearButton);
      content.appendChild(actions);

      resultRoot = document.createElement("section");
      resultRoot.className = "tilia-route-search-results";
      resultRoot.setAttribute("aria-label", "Route result and import");
      content.appendChild(resultRoot);
      container.replaceChildren(content);
      refreshResults();
    }

    registerLauncher(context, options, { kind: "action", label: "Route search", iconText: "R",
      className: "tilia-route-search-control", activate() {
        if (panel.isOpen(panelId)) return panel.close(panelId);
        openPanel({ id: panelId, title: "Route Search", layout: "side", mount(mount) {
          panelMount = mount;
          listen(mount.scope, mount.container, "contextmenu", event => event.stopPropagation(), report);
          mount.scope.signal.addEventListener("abort", () => {
            if (panelMount !== mount) return;
            panelMount = null;
            panelRows = null;
            resultRows = null;
            resultRoot = null;
            searchButton = null;
            showPreview();
            hideContextMenu();
          }, { once: true });
          renderPanel();
          showPreview();
        } });
      } });

    function onContextMenu(event) {
      if (state.importing || !panelMount?.scope.alive) return;
      renderContextMenu({
        point: { lat: event.latlng.lat, lon: event.latlng.lng },
        x: event.containerPoint.x,
        y: event.containerPoint.y,
      });
    }

    context.map.listen("contextmenu", onContextMenu);
    context.map.listen("click", hideContextMenu);
    context.map.listen("movestart", hideContextMenu);
  },
};
export default routeSearchPlugin;
