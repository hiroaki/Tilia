import { watchGpxSymbols } from "../../src/plugins/contracts/gpx-symbol-set.js";
import { createOwnedPanelOpener } from "../../src/ui/panel-mount.js";
import { gpxDomainKey } from "../../src/domains/index.js";
import { normalizeGpxDocument } from "../../src/gpx/document.js";
import { panelServiceKey } from "../../src/plugins/contracts/panel.js";
import { statusServiceKey } from "../../src/plugins/contracts/status.js";
import { listen, reportError } from "../../src/ui/scoped-dom.js";
import { registerLauncher } from "../../src/ui/toolbar-launcher.js";
import { createButton, createSelect } from "../../src/map/controls.js";
import { scopeIsOperational } from "../../src/ownership/scope.js";
import { RenderingError, renderingErrorCodes } from "../../src/rendering/errors.js";
import { createInsertedDraftPoint, findDraftPoint, findDraftSegment, findDraftTrack } from "./draft.js";
import { getDraftDisplayName } from "./display-name.js";
import { createEditorSession, createEntryRenameOperation } from "./session.js";
import { describeInvalidInput } from "./cell-table.js";
import { createPointSelectionFooter, mountEditorPanel } from "./panel.js";
import { createRoutePanel } from "./route-panel.js";
import { createDraftTrackLayers } from "./editing-layers.js";
import { createRouteLayers } from "./route-layers.js";
import { createWaypointLayers } from "./waypoint-layers.js";
import { createWaypointPanel, makeWaypointCell, openWaypointDialog, readWaypointCell } from "./waypoint-panel.js";
import { initialWaypointPosition } from "./waypoint-placement.js";
import {
  createWaypointDeleteOperation,
  createWaypointInsertOperation,
  createWaypointPatchOperation,
  findDraftWaypoint,
} from "./waypoint-operations.js";
import { initialTrackCoordinates } from "./track-placement.js";
import {
  createPointInspector,
  describePointSelection,
  isFormTarget,
  makeInspectorCell,
  readInspectorCell,
} from "./form.js";
import {
  createInsertOperation,
  createPointPatchOperation,
  createSegmentDeleteOperation,
  createSegmentInsertOperation,
  createPointsDeleteOperation,
  createTrackDeleteOperation,
  createTrackInsertOperation,
  createTrackPatchOperation,
} from "./track-operations.js";
import {
  createEmptySelection,
  createPointSelection,
  createRangeSelection,
  POINT_PAGE_SIZE,
  projectPointPage,
  reconcileSelection,
  reconcileSelectionWithSegment,
  resolveEditablePointDomain,
  resolveSelectedPoints,
  validatePointRange,
} from "./selection.js";
import { createSelectionOverlay } from "./selection-overlay.js";
import {
  createRectangleSelection,
  selectPointIdsInContainerBounds,
} from "./rectangle-selection.js";

const HANDLE_MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
let nextRangeFormId = 0;

function editorOption(label, value) {
  const option = document.createElement("option");
  option.textContent = label;
  option.value = value;
  return option;
}

export function recoverSelectionConsistencyFailure({
  details,
  reportError = console.error,
  cancelRectangleSelection,
  detachLocalEditing,
  clearSelection,
  syncSelectionPresentation,
  setStatus,
}) {
  reportError("GPX Editor selection consistency failure", details);
  cancelRectangleSelection();
  detachLocalEditing();
  clearSelection();
  syncSelectionPresentation();
  setStatus("The selected points no longer match the current track; editing was reset. Select the track and try again");
}

export const gpxEditorPlugin = {
  id: "x-gpx-editor",
  requires: ["tilia-gpx-domain", "tilia-panel", "tilia-toolbar"],
  async setup(context, options = {}) {
    const gpx = context.domains.require(gpxDomainKey);
    const panel = context.services.require(panelServiceKey);
    const status = context.services.optional(statusServiceKey);
    const map = context.map.advancedLeafletMap();
    const report = error => reportError(context, error);
    context.styles.use({ id: "tilia-gpx-map", href: new URL("../../src/gpx/map.css", import.meta.url).href });
    context.styles.use({ id: "x-gpx-editor", href: new URL("./styles.css", import.meta.url).href });
    context.styles.use({ id: "x-gpx-editor-vendor", href: new URL("./vendor/leaflet-partially-editable-polyline.css", import.meta.url).href });
    let mount, panelContent, commonControls, trackPanel, waypointPanel, routePanel, gestureContainer;
    const openPanel = createOwnedPanelOpener(context.scope, panel, report);
    context.ui.mountSurface({ id: "editor-gestures", surface: "floating", ariaLabel: "GPX Editor gestures",
      mount({ container }) {
        gestureContainer = container;
        Object.assign(container.style, { position: "absolute", inset: "0", pointerEvents: "none" });
      } });
    const editablePointRadius = options.editablePointRadius ?? 100;
    let selectedEntryId = null;
    let session = null;
    let resolveSymbol;
    const previews = new Set();
    function bindPreview(scope, paint) {
      const refresh = () => { if (scope.alive) paint(resolveSymbol); };
      previews.add(refresh);
      scope.defer(() => previews.delete(refresh));
      return refresh;
    }
    await watchGpxSymbols(context, resolve => {
      resolveSymbol = resolve;
      for (const refresh of previews) refresh();
      if (!isCurrentSession(session)) return;
      session.routeLayers?.refreshSymbols();
      session.waypointLayers?.refreshSymbols();
    });
    if (!scopeIsOperational(context.scope)) return;
    let activeTab = "waypoints";

    function setStatus(message) {
      if (scopeIsOperational(context.scope)) { try { status?.set(`GPX Editor: ${message}`); } catch (error) { report(error); } }
    }

    function getEntry(entryId) {
      return context.entries.get(entryId);
    }

    function getSelectedEntry(entries = context.entries.list().filter(entry => entry.domain === gpxDomainKey)) {
      if (!entries.some((entry) => entry.id === selectedEntryId)) {
        selectedEntryId = entries[0]?.id || null;
      }
      return getEntry(selectedEntryId);
    }

    function setPointSelection(selection) {
      if (!session || session.saving) {
        return;
      }
      if (selection) {
        session.selectedTrackId = selection.trackId;
        session.selectedSegmentId = selection.segmentId;
      }
      replacePointSelection(session, selection ? createPointSelection({
        trackId: selection.trackId,
        segmentId: selection.segmentId,
        pointIds: [selection.pointId],
      }) : createEmptySelection());
    }

    function replacePointSelection(current, selection) {
      current.selection = selection;
      current.inspector.page = 0;
      current.inspector.resetScroll = true;
      current.inspector.focusedPointId = null;
    }

    function clearSelection() {
      if (session) {
        replacePointSelection(session, createEmptySelection());
      }
    }

    function isCurrentSession(current) {
      return current != null && session === current && scopeIsOperational(current.scope);
    }

    function renderPanel() {
      if (session && (session.range.trackId !== session.selectedTrackId ||
          session.range.segmentId !== session.selectedSegmentId)) {
        session.range = { trackId: session.selectedTrackId, segmentId: session.selectedSegmentId, start: "1", count: "1" };
      }
      const panelMount = mount;
      if (!scopeIsOperational(context.scope) || !scopeIsOperational(panelMount?.scope)) return;
      panelContent.update({ activeTab, editing: session != null });
      commonControls.update();
      if (mount !== panelMount || !scopeIsOperational(panelMount.scope)) return;
      const positions = session?.tableScrollPositions;
      if (activeTab === "waypoints") {
        waypointPanel.update({
          points: session?.draft.waypoints ?? [],
          selected: session?.selectedWaypointId,
          cell: session?.waypointCell,
          enabled: Boolean(canEditWaypoints()),
          positions,
        });
      } else if (activeTab === "routes") {
        const route = selectedRoute(session);
        routePanel.update({
          routes: session?.draft.routes ?? [],
          selected: session?.selectedRouteId,
          enabled: canSelectRoute(session),
          pointId: session?.selectedRoutePointId,
          cell: session?.routeCell,
          routeError: session?.routeAdditionError(),
          pointError: route && session.routePointAdditionError(route),
          positions,
        });
      } else {
        trackPanel.update(positions);
      }
    }

    function selectTab(tab) {
      if (tab === activeTab) return true;
      if (session?.buildingTracks) return false;
      if (!commitActiveInput()) return false;

      if (activeTab === "waypoints") waypointPanel.closeSymbolPicker();
      if (activeTab === "routes") routePanel.closeSymbolPicker();
      activeTab = tab;
      if (session) {
        const current = session;
        reconcileRouteSelection(current);
        syncRouteMode(current);
        if (!isCurrentSession(current)) return false;
        syncWaypointMode();
        if (!isCurrentSession(current)) return false;
        detachLocalEditing();
        clearSelection();
        cancelRectangleSelection();
        if (!isCurrentSession(current)) return false;
        current.buildingTracks = true;
        try {
          for (const track of current.draft.tracks) {
            if (!isCurrentSession(current)) return false;
            current.layersByTrackId.get(track.id)?.setEditable(activeTab === "tracks", track);
          }
        } finally {
          current.buildingTracks = false;
        }
        if (!isCurrentSession(current)) return false;
        restoreSinglePointOrder();
        syncSelectionPresentation();
      } else {
        renderPanel();
      }
      return true;
    }

    function cancelRectangleSelection() {
      session?.rectangleSelection?.cancel();
    }

    function syncSelectionPresentation() {
      const current = session;
      if (!isCurrentSession(current)) return;
      const { pointIds } = current.selection;
      if (!pointIds.has(current.inspector.focusedPointId)) current.inspector.focusedPointId = null;
      if (!pointIds.has(current.inspector.editingCell?.id)) current.inspector.editingCell = null;
      const points = activeTab === "tracks" ? resolveSelectedPoints(current.draft, current.selection) : [];
      current.selectionOverlay.sync(points, { focusedPointId: current.inspector.focusedPointId });
      if (isCurrentSession(current)) renderPanel();
    }

    function syncInspectorFocus() {
      if (!isCurrentSession(session)) return;
      session.selectionOverlay.focus(session.inspector.focusedPointId);
    }

    function detachLocalEditing() {
      const localEditing = session?.localEditing;
      if (!localEditing) {
        return;
      }
      session.localEditing = null;
      localEditing.layer.endEditing();
    }

    function endUserLocalEditing() {
      cancelRectangleSelection();
      if (!session || session.selection.source === "form" ||
          (!session.localEditing && session.selection.pointIds.size === 0)) {
        return;
      }
      detachLocalEditing();
      clearSelection();
      syncSelectionPresentation();
    }

    function reconcileSelectionWithRange({ trackId, segmentId }, range) {
      if (!session || session.selection.source === "form") return;
      const domain = resolveEditablePointDomain(session.draft, { trackId, segmentId }, range);
      session.selection = reconcileSelection(session.selection, domain);
    }

    function reconcileSelectionWithDraft() {
      if (session) session.selection = reconcileSelectionWithSegment(session.draft, session.selection);
    }

    function captureRestoreHint() {
      const localEditing = session?.localEditing;
      if (!localEditing) return null;
      if (localEditing.anchor) return { trackId: localEditing.trackId, segmentId: localEditing.segmentId, ...localEditing.anchor };
      const range = localEditing.layer.getEditablePointRange();
      const domain = resolveEditablePointDomain(session.draft, localEditing, range);
      if (!domain?.points.length) return null;
      const offset = Math.floor((domain.points.length - 1) / 2);
      return {
        trackId: localEditing.trackId,
        segmentId: localEditing.segmentId,
        pointId: domain.points[offset].id,
        index: domain.startIndex + offset,
      };
    }

    function resolveRestorePointId(hint) {
      if (!session || !hint) return null;
      const segment = findDraftSegment(session.draft, hint.trackId, hint.segmentId);
      if (!segment?.points.length) return null;
      if (segment.points.some((point) => point.id === hint.pointId)) {
        return hint.pointId;
      }
      return segment.points[Math.min(hint.index, segment.points.length - 1)]?.id || null;
    }

    function startIndexedEditing(current, { trackId, segmentId, pointId, index, radius }, actionIsCurrent = () => true) {
      const owner = current.layersByTrackId.get(trackId);
      const layer = owner?.findLayer(segmentId);
      const segment = findDraftSegment(current.draft, trackId, segmentId);
      const targetIsCurrent = () => isCurrentSession(current) && canEditTracks() && actionIsCurrent() &&
        current.selectedTrackId === trackId && current.selectedSegmentId === segmentId &&
        current.layersByTrackId.get(trackId)?.findLayer(segmentId) === layer && !current.localEditing;
      if (!layer || !segment?.points.length || !targetIsCurrent()) return false;
      const matched = segment.points[index]?.id === pointId ? index : segment.points.findIndex(point => point.id === pointId);
      const center = matched < 0 ? Math.min(index, segment.points.length - 1) : matched;
      const anchor = { pointId: segment.points[center].id, index: center, radius };
      const editing = owner.startEditingAt(segmentId, center, radius);
      if (!editing) return false;
      if (!targetIsCurrent() || segment.points[center]?.id !== anchor.pointId) {
        if (isCurrentSession(current) && owner.findLayer(segmentId) === layer && current.localEditing?.layer !== layer) {
          layer.endEditing();
        }
        return false;
      }
      current.localEditing = { ...editing, anchor };
      return true;
    }

    function startLocalEditing({ trackId, segmentId, latlng }) {
      const current = session;
      if (!canEditTracks() || !commitInspectorCell() || !isCurrentSession(current) || !canEditTracks()) return;
      const layer = current.layersByTrackId.get(trackId)?.findLayer(segmentId);
      if (!layer) return;
      cancelRectangleSelection();
      detachLocalEditing();
      if (!isCurrentSession(current) || !canEditTracks() ||
          current.layersByTrackId.get(trackId)?.findLayer(segmentId) !== layer) return;
      clearSelection();
      current.selectedTrackId = trackId;
      current.selectedSegmentId = segmentId;
      layer.startEditing(latlng);
      if (!isCurrentSession(current) || activeTab !== "tracks") return;
      if (layer.getEditablePointRange()) current.localEditing = { trackId, segmentId, layer };
      syncSelectionPresentation();
    }

    function reconcileTrackSelection(current, operation) {
      const track = findDraftTrack(current.draft, current.selectedTrackId);
      if (!track) current.selectedTrackId = null;
      if (!current.selectedSegmentId || track?.segments.some(({ id }) => id === current.selectedSegmentId)) return;
      const removedIndex = operation?.segmentId === current.selectedSegmentId ? operation.index : undefined;
      current.selectedSegmentId = removedIndex === undefined ? null
        : track?.segments[Math.min(removedIndex, track.segments.length - 1)]?.id ?? null;
    }

    function syncTrackLayers(trackId, { restoreHint, operation, startAt } = {}) {
      const current = session;
      const panelMount = mount;
      if (!isCurrentSession(current)) return;
      const track = findDraftTrack(current.draft, trackId);
      const controller = current.layersByTrackId.get(trackId);
      if (current.rectangleSelection.isDragging()) cancelRectangleSelection();
      if (!isCurrentSession(current)) return;
      const restoreLocalEditing = current.localEditing?.trackId === trackId;
      if (restoreLocalEditing) detachLocalEditing();
      if (!isCurrentSession(current)) return;
      reconcileTrackSelection(current, operation);
      if (!track) {
        if (controller) {
          current.layersByTrackId.delete(trackId);
          void controller.dispose().catch(report);
        }
      } else if (controller) {
        controller.sync(track);
      } else {
        createTrackLayers(track);
      }
      if (!isCurrentSession(current)) return;
      const hint = startAt ?? (restoreLocalEditing ? restoreHint : null);
      if (hint?.radius !== undefined) {
        startIndexedEditing(current, hint);
      } else if (hint) {
        const owner = current.layersByTrackId.get(trackId);
        const layer = owner?.findLayer(hint.segmentId);
        const targetIsCurrent = () => isCurrentSession(current) && canEditTracks() &&
          current.selectedTrackId === trackId && current.selectedSegmentId === hint.segmentId &&
          current.layersByTrackId.get(trackId)?.findLayer(hint.segmentId) === layer &&
          (!startAt || (mount === panelMount && scopeIsOperational(panelMount?.scope) &&
            current.selection.pointIds.has(startAt.pointId)));
        if (layer && targetIsCurrent()) {
          const pointId = startAt ? startAt.pointId : resolveRestorePointId(hint);
          if (pointId) {
            const localEditing = owner.startEditingPoint(pointId, { selectPoint: false });
            if (!isCurrentSession(current)) return;
            if (localEditing?.layer === layer && targetIsCurrent()) {
              current.localEditing = localEditing;
            } else if (startAt && owner.findLayer(hint.segmentId) === layer && current.localEditing?.layer !== layer) {
              layer.endEditing();
            }
          }
        }
      }
      if (!isCurrentSession(current)) return;
      reconcileSelectionWithDraft();
      syncSelectionPresentation();
    }

    function restoreSinglePointOrder(raiseChangedTrack) {
      if (!session?.scope.alive || session.buildingTracks) return;
      for (const layers of session.layersByTrackId.values()) {
        if (layers.bringSinglePointsToFront !== raiseChangedTrack) layers.bringSinglePointsToFront();
      }
      // Includes the initial controller before it has been registered in the session.
      raiseChangedTrack?.();
    }

    function createTrackLayers(draftTrack) {
      const current = session;
      const controller = createDraftTrackLayers({
        map,
        scope: current.scope.child({ label: `draft-track:${draftTrack.id}` }),
        report,
        draft: current.draft,
        initialTrack: draftTrack,
        editable: activeTab === "tracks",
        options: { editablePointRadius, pane: current.draftPane.name, handlePane: current.handlesPane.name },
        onOperation(operation, context) {
          if (activeTab !== "tracks" || !isCurrentSession(current) || current.detailsDialog) return false;
          const { type, trackId, segmentId, pointId, index, range } = context;
          const segment = type === "pointinsert" || type === "pointdelete"
            ? findDraftSegment(current.draft, trackId, segmentId) : null;
          const oldCount = segment?.points.length;
          if (!current.edit(operation)) return false;
          if (segment && segment.points.length !== oldCount) {
            const selection = current.selection;
            if (selection.trackId === trackId && selection.segmentId === segmentId) {
              if (selection.source === "form") {
                // The vendor has updated the geometry and range. It rebuilds handles after this event if editing continues.
                clearSelection();
              } else if (type === "pointdelete") {
                selection.pointIds.delete(pointId);
                if (selection.pointIds.size === 0) clearSelection();
              }
            }
            if (segment.points.length === 0) {
              syncTrackLayers(trackId);
              return true;
            }
            const editing = current.localEditing;
            if (editing?.anchor && editing.trackId === trackId && editing.segmentId === segmentId && range) {
              const center = Math.min(index, segment.points.length - 1);
              editing.anchor = { pointId: segment.points[center].id, index: center, radius: editing.anchor.radius };
            }
            if (current.selection.pointIds.size) reconcileSelectionWithRange(context, range);
          }
          syncSelectionPresentation();
          return true;
        },
        onPointSelect(selection) {
          if (!isCurrentSession(current) || current.detailsDialog || !validateInspectorCell().valid) return;
          setPointSelection(selection);
          syncSelectionPresentation();
        },
        onLayersChanged: restoreSinglePointOrder,
        onLocalEditingRequest: startLocalEditing,
        onLocalEditingEnd({ layer }) {
          if (isCurrentSession(current) && current.localEditing?.layer === layer) {
            cancelRectangleSelection();
            if (!isCurrentSession(current) || current.localEditing?.layer !== layer) return;
            current.localEditing = null;
            if (current.selection.source !== "form") clearSelection();
            syncSelectionPresentation();
          }
        },
      });
      if (current.scope.alive) current.layersByTrackId.set(draftTrack.id, controller);
    }

    function startEditing() {
      if (session) return;
      const entry = getSelectedEntry();
      if (!entry) {
        setStatus("select a GPX layer first");
        return;
      }
      return startSession(gpx.get(entry.id));
    }

    function suppressSource(view, scope) {
      const entryId = view.entry.id;
      let revision = view.revision;
      for (let attempt = 0; ; attempt++) {
        try {
          return context.rendering.suppress({ entryId, domain: gpxDomainKey,
            target: { kind: "document" }, expectedRevision: revision, scope });
        } catch (error) {
          if (!context.entries.get(entryId)) throw error;
          const latest = gpx.get(entryId).revision;
          if (attempt > 0 || latest === revision) throw error;
          revision = latest;
        }
      }
    }

    async function startSession(view = null) {
      if (session) return;
      const source = view ? view.snapshot.data : normalizeGpxDocument({ name: "Untitled.gpx" });
      const advisoryLimits = gpx.getAdvisoryLimits();
      const scope = context.scope.child({ label: "editor-session" });
      const initialized = createEditorSession({
        scope,
        source,
        newDocument: !view,
        advisoryLimits,
        createEntry: (output, options) => gpx.create(output, options),
        onRouteEdit: operation => syncRouteChange(initialized, operation, true),
        report,
      });
      session = Object.assign(initialized, {
        selection: createEmptySelection(),
        selectedTrackId: null,
        selectedSegmentId: null,
        detailsDialog: null,
        selectedWaypointId: null,
        waypointCell: null,
        waypointDialog: null,
        waypointLayers: null,
        selectedRouteId: null,
        selectedRoutePointId: null,
        routeLayers: null,
        routeCell: null,
        routeDialog: null,
        layersByTrackId: new Map(),
        buildingTracks: true,
        draftPane: null,
        handlesPane: null,
        localEditing: null,
        selectionOverlay: createSelectionOverlay({ context, scope, report }),
        rectangleSelection: null,
        inspector: { focusedPointId: null, editingCell: null, page: 0, resetScroll: false },
        range: { trackId: null, segmentId: null, start: "1", count: "1" },
        tableScrollPositions: new Map(),
      });
      scope.defer(() => { if (session === initialized) session = null; }, { label: "draft-authority", retry: "safe" });
      const isCurrent = () => isCurrentSession(initialized);
      try {
        const paneScope = scope.child({ label: "editor-panes" });
        let draftPane, handlesPane;
        paneScope.defer(() => draftPane?.dispose(), { label: "editor-draft-pane", retry: "safe" });
        draftPane = context.map.createPane({ name: "editor-draft", band: "modal" });
        initialized.draftPane = draftPane;
        paneScope.defer(() => handlesPane?.dispose(), { label: "editor-handles-pane", retry: "safe" });
        handlesPane = context.map.createPane({ name: "editor-handles", band: "modal" });
        initialized.handlesPane = handlesPane;
        const handleElement = map.getPane?.(handlesPane.name);
        if (handleElement) {
          // Capture before Leaflet moves the handle. Only pointer edits are supported here;
          // keep the handles reachable by Tab and leave activation keys to Leaflet.
          const guardHandleGesture = scope.guard(event => {
            const blocked = event.type === "keydown"
              ? HANDLE_MOVE_KEYS.has(event.key) && !(event.altKey || event.ctrlKey || event.metaKey)
              : !validateInspectorCell().valid;
            if (!blocked) return;
            event.preventDefault();
            event.stopPropagation();
          });
          for (const type of ["pointerdown", "contextmenu", "keydown"]) {
            handleElement.addEventListener(type, guardHandleGesture, true);
            paneScope.defer(() => handleElement.removeEventListener(type, guardHandleGesture, true), { retry: "safe" });
          }
        }
        session.rectangleSelection = createRectangleSelection({
          report,
          map,
          scope: scope.child({ label: "editor-rectangle" }),
          parent: gestureContainer,
          onComplete(bounds) {
            const localEditing = session?.localEditing;
            if (activeTab !== "tracks" || !localEditing) return "cancel";
            if (!validateInspectorCell().valid) return "retry";
            const range = localEditing.layer.getEditablePointRange();
            const domain = resolveEditablePointDomain(session.draft, localEditing, range);
            if (!domain) return "cancel";
            const pointIds = selectPointIdsInContainerBounds(map, domain, bounds);
            if (pointIds.length === 0) return "retry";
            replacePointSelection(session, createPointSelection({
              trackId: localEditing.trackId,
              segmentId: localEditing.segmentId,
              pointIds,
            }));
            syncSelectionPresentation();
            return "success";
          },
          onActiveChange() {
            if (activeTab === "tracks") renderPanel();
          },
        });
        if (view) {
          // Child scopes withdraw layers and panes before the session releases the lease.
          await suppressSource(view, scope).applied;
        }
        if (!isCurrent()) return;
        initialized.routeLayers = createRouteLayers({
          resolveSymbol: value => resolveSymbol(value),
          map, pane: draftPane.name, scope: scope.child({ label: "draft-routes" }),
          isCurrent,
          getRoute: id => initialized.draft.routes.find(route => route.id === id),
          onSelect: (routeId, pointId) => selectRoutePoint(initialized, routeId, pointId),
          onEdit(routeId, pointId, invoker) {
            if (selectRoutePoint(initialized, routeId, pointId)) editRouteItem(true, invoker);
          },
          onMove(routeId, pointId, patch) {
            if (canSelectRoute(initialized) && !initialized.routeCell &&
                initialized.selectedRouteId === routeId && initialized.selectedRoutePointId === pointId) {
              initialized.editRoute({ type: "route-point-patch", routeId, pointId, patch });
            }
          },
          report,
        });
        for (const route of initialized.draft.routes) {
          if (!isCurrent()) return;
          initialized.routeLayers.sync(route.id, route);
        }
        if (!isCurrent()) return;
        initialized.waypointLayers = createWaypointLayers({
          resolveSymbol: value => resolveSymbol(value),
          draft: initialized.draft, map, pane: draftPane.name,
          scope: scope.child({ label: "draft-waypoints" }), report,
          isActive: () => isCurrent() && canEditWaypoints(),
          onSelect: selectWaypoint,
          onEdit: editWaypoint,
          onMove(id, position) {
            changeWaypoint(createWaypointPatchOperation(initialized.draft, id, position));
          },
        });
        for (const point of initialized.draft.waypoints) {
          if (!isCurrent()) return;
          initialized.waypointLayers.sync(point.id, point);
        }
        for (const draftTrack of initialized.draft.tracks) {
          if (!isCurrent()) return;
          createTrackLayers(draftTrack);
        }
        if (!isCurrent()) return;
        initialized.buildingTracks = false;
        reconcileRouteSelection(initialized);
        syncRouteMode(initialized);
        if (!isCurrent()) return;
        syncWaypointMode();
        if (!isCurrent()) return;
        restoreSinglePointOrder();
        if (!isCurrent()) return;
      } catch (error) {
        const interrupted = !isCurrent();
        const cancelled = interrupted && error instanceof RenderingError && error.cause === undefined &&
          (error.code === renderingErrorCodes.terminated || error.code === renderingErrorCodes.stale);
        if (session === initialized) session = null;
        void scope.dispose().catch(report);
        if (!cancelled) report(error);
        if (interrupted || !scopeIsOperational(context.scope)) return;
        setStatus(`could not start session: ${error.message}`);
        renderPanel(); return;
      }
      let message = "session started";
      if (initialized.layersByTrackId.size > 0) {
        message += activeTab === "tracks" ? "; click a draft track segment to edit it" : "; open Tracks to edit";
      }
      setStatus(message);
      renderPanel();
    }

    function finishSession({ save, focusBefore = false }) {
      if (!session) return Promise.resolve();
      const finished = session;
      if (!save) {
        session = null;
        const closing = finished.scope.dispose();
        void closing.catch(report);
        setStatus("discarded draft");
        renderPanel();
        if (focusBefore) commonControls?.focusBefore();
        return closing;
      }
      if (finished.saving) return finished.saving;
      if (finished.buildingTracks || !commitActiveInput()) return Promise.resolve();
      commonControls?.focusSave();
      finished.waypointLayers.cancelDrag();
      if (!isCurrentSession(finished)) return Promise.resolve();
      finished.routeLayers.cancelDrag();
      if (!isCurrentSession(finished)) return Promise.resolve();
      const restoreHint = finished.selection.source === "form" ? captureRestoreHint() : null;
      finished.rectangleSelection.cancel();
      detachLocalEditing();
      if (!isCurrentSession(finished)) return Promise.resolve();
      const saving = finished.saveCopy({
        onSaved() {
          if (!isCurrentSession(finished)) return;
          session = null;
          void finished.scope.dispose().catch(report);
          setStatus("saved draft as a new layer");
          renderPanel();
        },
        onError(error) {
          if (session !== finished) return;
          report(error);
          if (!isCurrentSession(finished)) return;
          syncWaypointMode();
          syncRouteMode(finished);
          if (!isCurrentSession(finished)) return;
          setStatus(`save failed: ${error.message}`);
          if (restoreHint) startIndexedEditing(finished, restoreHint);
          if (isCurrentSession(finished)) renderPanel();
        },
      });
      syncWaypointMode();
      syncRouteMode(finished);
      renderPanel(); return saving;
    }

    function validateInspectorCell(editingCell = session?.inspector.editingCell) {
      if (!editingCell) return { valid: true };
      const parsed = readInspectorCell(editingCell);
      if (parsed.valid) return parsed;
      editingCell.error = "Enter a valid value.";
      trackPanel?.showError(editingCell.error, true);
      commonControls?.updateInputState();
      return parsed;
    }

    function commitInspectorCell() {
      const current = session;
      const editingCell = current?.inspector.editingCell;
      if (!editingCell) return true;
      if (current.saving) return false;
      const parsed = validateInspectorCell(editingCell);
      if (!parsed.valid) return false;
      current.inspector.editingCell = null;
      if (!Object.hasOwn(parsed, "value")) {
        renderPanel();
        return true;
      }

      const { trackId, segmentId, pointIds } = current.selection;
      const pointId = editingCell.id;
      if (!pointIds.has(pointId)) {
        syncSelectionPresentation();
        return true;
      }
      const operation = createPointPatchOperation(current.draft, {
        trackId,
        segmentId,
        pointId,
        patch: { [editingCell.property]: parsed.value },
      });
      if (!operation) {
        renderPanel();
        return true;
      }
      current.edit(operation);
      syncTrackLayers(trackId, { restoreHint: captureRestoreHint() });
      return isCurrentSession(current);
    }

    function resetAfterSelectionConsistencyFailure(details) {
      recoverSelectionConsistencyFailure({
        details,
        cancelRectangleSelection,
        detachLocalEditing,
        clearSelection,
        syncSelectionPresentation,
        setStatus,
      });
    }

    function deleteSelectedPoints() {
      const current = beginTrackAction();
      if (!current || current.selection.pointIds.size === 0) return;
      const { trackId, segmentId, pointIds } = session.selection;
      if (session.selectedTrackId !== trackId || session.selectedSegmentId !== segmentId) {
        resetAfterSelectionConsistencyFailure({
          reason: "selected-segment-mismatch",
          selectionTrackId: trackId,
          selectionSegmentId: segmentId,
          editingTrackId: session.selectedTrackId,
          editingSegmentId: session.selectedSegmentId,
          expectedCount: pointIds.size,
        });
        return;
      }

      const { operation, error } = createPointsDeleteOperation(session.draft, {
        trackId,
        segmentId,
        pointIds,
      });
      if (!operation) {
        resetAfterSelectionConsistencyFailure(error);
        return;
      }

      const restoreHint = current.selection.source === "form" ? null : captureRestoreHint();
      cancelRectangleSelection();
      if (!isCurrentSession(current) || !current.edit(operation)) return;
      clearSelection();
      syncTrackLayers(trackId, { restoreHint });
    }

    function applyHistory(direction) {
      const current = session;
      if (!isCurrentSession(current) || current.saving || current.buildingTracks || !commitActiveInput()) return;
      current.waypointLayers.cancelDrag();
      if (!isCurrentSession(current)) return;
      current.routeLayers.cancelDrag();
      if (!isCurrentSession(current)) return;
      const restoreHint = captureRestoreHint();
      const selection = current.selection;
      const selectedPointCount = () => findDraftSegment(current.draft, selection.trackId, selection.segmentId)?.points.length;
      const oldCount = selection.source === "form" ? selectedPointCount() : undefined;
      const operation = direction === "undo" ? current.history.undo() : current.history.redo();
      if (!operation) {
        return;
      }
      // A successful structural history operation changes the selected segment's count or removes it.
      if (oldCount !== undefined && selectedPointCount() !== oldCount) clearSelection();
      if (operation.routeId) syncRouteChange(current, operation);
      else if (operation.waypointId) syncWaypoint(operation.waypointId);
      else if (operation.type === "entry-rename" || operation.type === "track-patch") renderPanel();
      else syncTrackLayers(operation.trackId, { restoreHint, operation });
    }

    function commitActiveInput() {
      const current = session;
      if (!current) return true;
      if (!isCurrentSession(current) || current.detailsDialog) return false;
      const committed = activeTab === "tracks" ? commitInspectorCell()
        : activeTab === "waypoints" ? !current.waypointDialog && commitWaypointCell()
        : !current.routeDialog && commitRouteCell();
      return committed && isCurrentSession(current);
    }

    function canSelectRoute(current) {
      return activeTab === "routes" && scopeIsOperational(mount?.scope) &&
        isCurrentSession(current) && !current.buildingTracks && !current.saving && !current.routeDialog && !current.detailsDialog;
    }

    function selectedRoute(current) {
      return current?.draft.routes.find(route => route.id === current.selectedRouteId);
    }

    function reconcileRouteSelection(current, operation, selectAdded = false) {
      const { routes } = current.draft;
      if (selectAdded && (operation.type === "route-insert" || operation.type === "route-point-insert")) {
        current.selectedRouteId = operation.routeId;
        current.selectedRoutePointId = operation.type === "route-point-insert" ? operation.pointId : null;
      }
      const selected = routes.find(route => route.id === current.selectedRouteId);
      if (!selected) {
        const fallback = current.selectedRouteId !== null
          ? routes[Math.min(operation?.index ?? 0, routes.length - 1)]
          : activeTab === "routes" ? routes[0] : null;
        current.selectedRouteId = fallback?.id ?? null;
      }
      if (!selected?.points.some(point => point.id === current.selectedRoutePointId)) current.selectedRoutePointId = null;
    }

    function syncRouteMode(current) {
      if (!isCurrentSession(current)) return;
      current.routeLayers?.updateMode({
        routeId: current.selectedRouteId, pointId: current.selectedRoutePointId,
        active: canSelectRoute(current), allowDrag: !current.routeCell,
      });
    }

    function syncRouteChange(current, operation, selectAdded = false) {
      if (!isCurrentSession(current)) return;
      reconcileRouteSelection(current, operation, selectAdded);
      const geometryChanged = operation.type !== "route-patch" && (operation.type !== "route-point-patch" ||
        Object.hasOwn(operation.after, "lat") || Object.hasOwn(operation.after, "lon"));
      if (geometryChanged) {
        current.routeLayers?.cancelDrag();
        if (!isCurrentSession(current)) return;
        current.routeLayers?.sync(operation.routeId, current.draft.routes.find(route => route.id === operation.routeId));
      } else if (operation.type === "route-point-patch" && Object.hasOwn(operation.after, "symbol")) {
        current.routeLayers?.refreshSymbols(operation.routeId);
      }
      if (!isCurrentSession(current)) return;
      syncRouteMode(current);
      if (isCurrentSession(current)) renderPanel();
    }

    function selectRoute(routeId) {
      const current = session;
      if (!canSelectRoute(current) || !commitRouteCell() || !canSelectRoute(current) ||
          !current.draft.routes.some(route => route.id === routeId)) return false;
      if (routeId === current.selectedRouteId) return true;
      current.selectedRouteId = routeId;
      current.selectedRoutePointId = null;
      syncRouteMode(current);
      if (isCurrentSession(current)) renderPanel();
      return true;
    }

    function selectRoutePoint(current, routeId, pointId) {
      if (!canSelectRoute(current) || routeId !== current.selectedRouteId ||
          !commitRouteCell() || !canSelectRoute(current)) return false;
      if (!selectedRoute(current)?.points.some(point => point.id === pointId)) return false;
      current.selectedRoutePointId = pointId;
      syncRouteMode(current);
      if (isCurrentSession(current)) renderPanel();
      return true;
    }

    function commitRouteCell() {
      const current = session;
      const cell = current?.routeCell;
      if (!cell) return true;
      if (!canSelectRoute(current)) return false;
      const result = readWaypointCell(cell);
      if (result.error) {
        cell.error = result.error;
        routePanel.showError(result.error, true);
        commonControls.updateInputState();
        return false;
      }
      current.routeCell = null;
      if (Object.hasOwn(result, "value")) {
        const { applied } = current.editRoute({
          type: "route-point-patch", routeId: current.selectedRouteId, pointId: cell.id,
          patch: { [cell.property]: result.value },
        });
        if (applied) return isCurrentSession(current);
      }
      syncRouteMode(current);
      if (isCurrentSession(current)) renderPanel();
      return isCurrentSession(current);
    }

    function beginRouteAction() {
      const current = session;
      if (!canSelectRoute(current) || !commitRouteCell() || !canSelectRoute(current)) return null;
      current.routeLayers.cancelDrag();
      return canSelectRoute(current) ? current : null;
    }

    function addRouteItem(asPoint) {
      const current = beginRouteAction();
      if (!current) return;
      const route = selectedRoute(current);
      if (asPoint ? !route || current.routePointAdditionError(route) : current.routeAdditionError()) return;
      const position = initialWaypointPosition(map);
      if (!position || !canSelectRoute(current)) return;
      current.editRoute({ type: asPoint ? "route-point-insert" : "route-insert", routeId: route?.id, position });
    }

    function deleteRouteItem(asPoint) {
      const current = beginRouteAction();
      if (!current) return;
      current.editRoute({
        type: asPoint ? "route-point-delete" : "route-delete",
        routeId: current.selectedRouteId, pointId: current.selectedRoutePointId,
      });
    }

    function moveRoutePoint(offset) {
      const current = beginRouteAction();
      if (!current) return;
      const route = selectedRoute(current);
      const index = route?.points.findIndex(point => point.id === current.selectedRoutePointId) ?? -1;
      const toIndex = index + offset;
      if (index < 0 || toIndex < 0 || toIndex >= route.points.length) return;
      current.editRoute({ type: "route-point-move", routeId: route.id, pointId: current.selectedRoutePointId, toIndex });
    }

    function closeRouteDialog(current, { restoreFocus = false } = {}) {
      const dialog = current?.routeDialog;
      if (!dialog) return;
      current.routeDialog = null;
      void dialog.scope.dispose().catch(report);
      if (!isCurrentSession(current)) return;
      syncRouteMode(current);
      if (!canSelectRoute(current)) return;
      renderPanel();
      if (restoreFocus && canSelectRoute(current)) {
        if (dialog.invoker?.isConnected) dialog.invoker.focus({ preventScroll: true });
        else routePanel.focusEdit(dialog.asPoint);
      }
    }

    function editRouteItem(asPoint, invoker) {
      const current = beginRouteAction();
      if (!current) return;
      const route = selectedRoute(current);
      const record = asPoint ? route?.points.find(point => point.id === current.selectedRoutePointId) : route;
      if (!record) return;
      const panelMount = mount;
      const dialog = current.routeDialog = {
        scope: current.scope.child({ label: asPoint ? "route-point-details" : "route-details" }),
        asPoint, invoker,
      };
      syncRouteMode(current);
      if (!isCurrentSession(current) || mount !== panelMount || !scopeIsOperational(panelMount.scope) ||
          !scopeIsOperational(dialog.scope)) return;
      const close = () => {
        if (current.routeDialog === dialog) closeRouteDialog(current, { restoreFocus: true });
      };
      try {
        openWaypointDialog({
          container: panelMount.container, scope: dialog.scope, bindPreview, point: record, report,
          recordType: asPoint ? "Route Point" : "Route", onClose: close,
          onCommit(patch) {
            close();
            if (canSelectRoute(current)) current.editRoute({
              type: asPoint ? "route-point-patch" : "route-patch",
              routeId: route.id, pointId: asPoint ? record.id : undefined, patch,
            });
          },
        });
      } catch (error) {
        close();
        throw error;
      }
    }

    function canEditWaypoints() {
      return activeTab === "waypoints" && mount && scopeIsOperational(mount.scope) &&
        isCurrentSession(session) && !session.buildingTracks && !session.saving && !session.detailsDialog;
    }

    function syncWaypointMode() {
      const current = session;
      if (!isCurrentSession(current)) return;
      current.waypointLayers?.updateMode({
        selected: current.selectedWaypointId,
        active: Boolean(canEditWaypoints()) && !current.waypointDialog,
        allowDrag: !current.waypointCell,
      });
    }

    function syncWaypoint(id) {
      const current = session;
      if (!isCurrentSession(current)) return;
      const point = findDraftWaypoint(current.draft, id);
      current.waypointLayers.sync(id, point);
      if (!isCurrentSession(current)) return;
      if (current.selectedWaypointId === id && !point) current.selectedWaypointId = null;
      syncWaypointMode();
      renderPanel();
    }

    function changeWaypoint(operation) {
      if (!isCurrentSession(session)) return;
      if (session.edit(operation)) syncWaypoint(operation.waypointId);
      else {
        syncWaypointMode();
        renderPanel();
      }
    }

    function commitWaypointCell() {
      const cell = session?.waypointCell;
      if (!cell) return true;
      if (!canEditWaypoints() || session.waypointDialog) return false;
      const result = readWaypointCell(cell);
      if (result.error) {
        cell.error = result.error;
        waypointPanel.showError(result.error, true);
        commonControls.updateInputState();
        return false;
      }
      session.waypointCell = null;
      const operation = Object.hasOwn(result, "value") ?
        createWaypointPatchOperation(session.draft, cell.id, { [cell.property]: result.value }) : null;
      changeWaypoint(operation);
      return true;
    }

    function selectWaypoint(id) {
      if (!canEditWaypoints() || !commitActiveInput() || !findDraftWaypoint(session.draft, id)) return;
      session.selectedWaypointId = id;
      syncWaypointMode();
      renderPanel();
      return true;
    }

    function addWaypoint() {
      if (!canEditWaypoints() || !commitActiveInput()) return;
      const current = session;
      current.waypointLayers.cancelDrag();
      if (!isCurrentSession(current)) return;
      const position = initialWaypointPosition(map);
      if (!position || session !== current || !canEditWaypoints()) return;
      const operation = createWaypointInsertOperation(current.draft, position);
      current.selectedWaypointId = operation.waypointId;
      changeWaypoint(operation);
      if (isCurrentSession(current) && canEditWaypoints()) waypointPanel.focusAdd();
    }

    function deleteWaypoint() {
      if (!canEditWaypoints() || !commitActiveInput()) return;
      const current = session;
      current.waypointLayers.cancelDrag();
      if (!isCurrentSession(current)) return;
      changeWaypoint(createWaypointDeleteOperation(current.draft, current.selectedWaypointId));
      if (isCurrentSession(current) && canEditWaypoints()) waypointPanel.focusAdd();
    }

    function closeWaypointDialog(current, { restoreFocus = false } = {}) {
      const dialog = current?.waypointDialog;
      if (!dialog) return;
      current.waypointDialog = null;
      void dialog.dispose().catch(report);
      if (!isCurrentSession(current)) return;
      syncWaypointMode();
      if (restoreFocus && isCurrentSession(current) && canEditWaypoints()) waypointPanel.focusEdit();
    }

    function editWaypoint(id = session?.selectedWaypointId) {
      if (!canEditWaypoints() || !commitActiveInput()) return;
      const current = session;
      const point = findDraftWaypoint(current.draft, id);
      if (!point) return;
      current.selectedWaypointId = id;
      const panelMount = mount;
      const dialogScope = current.scope.child({ label: "waypoint-details" });
      current.waypointDialog = dialogScope;
      syncWaypointMode();
      renderPanel();
      if (!isCurrentSession(current) || mount !== panelMount || !scopeIsOperational(dialogScope)) return;
      const close = () => closeWaypointDialog(current, { restoreFocus: true });
      try {
        openWaypointDialog({
          container: panelMount.container, scope: dialogScope, bindPreview, point, report, onClose: close,
          onCommit(patch) {
            close();
            if (session === current && canEditWaypoints()) {
              changeWaypoint(createWaypointPatchOperation(current.draft, id, patch));
            }
          },
        });
      } catch (error) {
        close();
        throw error;
      }
    }

    function canEditTracks() {
      return activeTab === "tracks" && isCurrentSession(session) &&
        !session.buildingTracks && !session.saving && !session.detailsDialog;
    }

    function beginTrackAction() {
      const current = session;
      const panelMount = mount;
      return canEditTracks() && commitInspectorCell() && canEditTracks() &&
        session === current && mount === panelMount && scopeIsOperational(panelMount?.scope) ? current : null;
    }

    function changeTrackSelection(current, trackId, segmentId) {
      cancelRectangleSelection();
      if (!isCurrentSession(current)) return false;
      detachLocalEditing();
      if (!isCurrentSession(current)) return false;
      clearSelection();
      current.selectedTrackId = trackId;
      current.selectedSegmentId = segmentId;
      return true;
    }

    function addTrackOrSegment(asSegment) {
      const current = beginTrackAction();
      if (!current) return;
      const panelMount = mount;
      const trackId = current.selectedTrackId;
      if (asSegment && !findDraftTrack(current.draft, trackId)) return;
      const coordinates = initialTrackCoordinates(map);
      if (!isCurrentSession(current) || !canEditTracks() || panelMount !== mount ||
          !scopeIsOperational(panelMount.scope) || current.selectedTrackId !== trackId) return;
      if (!coordinates) {
        setStatus(`the map is too small to place a ${asSegment ? "segment" : "track"}`);
        return;
      }
      const operation = asSegment ? createSegmentInsertOperation(current.draft, trackId, coordinates)
        : createTrackInsertOperation(current.draft, coordinates);
      const segmentId = asSegment ? operation.segmentId : operation.track.segments[0].id;
      if (!changeTrackSelection(current, operation.trackId, segmentId) || !current.edit(operation)) return;
      syncTrackLayers(operation.trackId);
      if (mount === panelMount && isCurrentSession(current)) trackPanel.focusAdd(asSegment);
    }

    function deleteTrackOrSegment(asSegment) {
      const current = beginTrackAction();
      if (!current) return;
      const { selectedTrackId, selectedSegmentId } = current;
      const operation = asSegment ? createSegmentDeleteOperation(current.draft, selectedTrackId, selectedSegmentId)
        : createTrackDeleteOperation(current.draft, selectedTrackId);
      if (!operation) return;
      const panelMount = mount;
      cancelRectangleSelection();
      if (!isCurrentSession(current) || !current.edit(operation)) return;
      syncTrackLayers(operation.trackId, { operation });
      if (mount === panelMount && isCurrentSession(current)) trackPanel.focusAdd(asSegment);
    }

    function appendTrackPoint() {
      const current = beginTrackAction();
      if (!current) return;
      const panelMount = mount;
      const { selectedTrackId: trackId, selectedSegmentId: segmentId } = current;
      const segment = findDraftSegment(current.draft, trackId, segmentId);
      if (!segment) return;
      const position = initialWaypointPosition(map);
      if (!position || !isCurrentSession(current) || !canEditTracks() || mount !== panelMount ||
          !scopeIsOperational(panelMount.scope) || current.selectedTrackId !== trackId ||
          current.selectedSegmentId !== segmentId || findDraftSegment(current.draft, trackId, segmentId) !== segment) return;
      cancelRectangleSelection();
      if (!isCurrentSession(current) || current.selectedTrackId !== trackId || current.selectedSegmentId !== segmentId) return;
      const point = createInsertedDraftPoint(current.draft, { lat: position.lat, lng: position.lon });
      const operation = createInsertOperation({ trackId, segmentId, index: segment.points.length, point });
      if (!current.edit(operation)) return;
      setPointSelection({ trackId, segmentId, pointId: point.id });
      syncTrackLayers(trackId, { startAt: { segmentId, pointId: point.id } });
    }

    function closeDetailsDialog(current, restoreFocus = false) {
      const dialog = current?.detailsDialog;
      if (!dialog) return;
      current.detailsDialog = null;
      void dialog.scope.dispose().catch(report);
      if (restoreFocus && isCurrentSession(current) && mount === dialog.mount && scopeIsOperational(mount.scope)) {
        renderPanel();
        if (mount === dialog.mount && isCurrentSession(current) && scopeIsOperational(mount.scope)) {
          dialog.invoker.focus({ preventScroll: true });
        }
      }
    }

    function openDetailsDialog(current, record, recordType, invoker, createOperation) {
      const panelMount = mount;
      const dialog = current.detailsDialog = {
        scope: current.scope.child({ label: "editor-details" }),
        mount: panelMount,
        invoker,
      };
      const close = () => {
        if (current.detailsDialog === dialog) closeDetailsDialog(current, true);
      };
      try {
        openWaypointDialog({
          container: panelMount.container, scope: dialog.scope, point: record, recordType, report, onClose: close,
          onCommit(patch) {
            if (isCurrentSession(current) && mount === panelMount && scopeIsOperational(panelMount.scope) &&
                current.detailsDialog === dialog) current.edit(createOperation(patch));
            close();
          },
        });
      } catch (error) {
        close();
        throw error;
      }
    }

    function editEntryName(event) {
      const current = session;
      const panelMount = mount;
      if (!isCurrentSession(current) || current.saving || current.buildingTracks || !commitActiveInput() ||
          mount !== panelMount || !scopeIsOperational(panelMount?.scope)) return;
      openDetailsDialog(current, current.draft, "GPX name", event.currentTarget,
        patch => createEntryRenameOperation(current.draft, patch.name));
    }

    function editTrack(event) {
      const current = beginTrackAction();
      const track = findDraftTrack(current?.draft, current?.selectedTrackId);
      if (!track) return;
      openDetailsDialog(current, track, "Track", event.currentTarget,
        patch => createTrackPatchOperation(current.draft, track.id, patch));
    }

    function createCommonControls(scope) {
      const root = document.createElement("div");
      root.className = "tilia-gpx-editor-common";
      const before = document.createElement("div");
      const during = document.createElement("div");
      before.className = during.className = "tilia-editor-session-group";
      const source = createSelect([], "tilia-gpx-editor-select");
      source.setAttribute("aria-label", "GPX");
      let entryIds = [];
      let options = [];
      listen(scope, source, "change", () => {
        selectedEntryId = entryIds[Number(source.value)] ?? null;
      }, report);

      function action(label, callback, style = "") {
        const button = createButton(label, `tilia-gpx-editor-action ${style}`.trim());
        listen(scope, button, "click", callback, report);
        return button;
      }
      const start = action("Start Edit", startEditing, "tilia-editor-primary tilia-gpx-editor-start");
      const create = action("Create new GPX", () => startSession(), "tilia-editor-secondary");
      const save = action("Save Copy", () => finishSession({ save: true }), "tilia-editor-primary");
      const cancel = action("Cancel", () => {
        return finishSession({ save: false, focusBefore: true });
      });
      const primaryActions = document.createElement("div");
      primaryActions.className = "tilia-gpx-editor-actions tilia-gpx-editor-actions-primary";
      primaryActions.append(start, create);
      before.append(source, primaryActions);

      const heading = document.createElement("div");
      heading.className = "tilia-editor-session-heading";
      const name = document.createElement("strong");
      const status = document.createElement("span");
      status.className = "tilia-editor-session-status";
      status.textContent = "Editing";
      const editName = action("✎", editEntryName, "tilia-editor-icon");
      editName.setAttribute("aria-label", "Edit GPX name");
      editName.title = "Edit GPX name";
      const documentName = document.createElement("div");
      documentName.className = "tilia-editor-document-name";
      documentName.append(name, editName);
      heading.append(documentName, status);
      const actions = document.createElement("div");
      actions.className = "tilia-gpx-editor-actions";
      function historyAction(label, direction) {
        const button = action("", () => applyHistory(direction), "tilia-editor-icon");
        button.setAttribute("aria-label", label);
        button.title = label;
        const namespace = "http://www.w3.org/2000/svg";
        const icon = document.createElementNS(namespace, "svg");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("aria-hidden", "true");
        const arrow = document.createElementNS(namespace, "path");
        arrow.setAttribute("d", "M9 4 4 9l5 5 M4 9h11a5 5 0 0 1 0 10h-3");
        if (direction === "redo") arrow.setAttribute("transform", "translate(24 0) scale(-1 1)");
        icon.append(arrow);
        button.append(icon);
        return button;
      }
      const undo = historyAction("Undo", "undo");
      const redo = historyAction("Redo", "redo");
      cancel.classList.add("tilia-editor-cancel");
      actions.append(undo, redo, cancel, save);
      during.append(heading, actions);
      root.append(before, during);

      function updateInputState() {
        const cell = session?.inspector.editingCell ?? session?.waypointCell ?? session?.routeCell;
        save.disabled = !session || session.buildingTracks || Boolean(session.saving || cell?.error);
      }

      let returnToSave = false;
      return {
        root,
        updateInputState,
        focusBefore: () => (start.disabled ? create : start).focus(),
        focusSave: () => save.focus({ preventScroll: true }),
        update() {
          const focused = document.activeElement;
          const editing = session != null;
          const saving = Boolean(session?.saving);
          const entering = editing && !before.hidden && before.contains(focused);
          const leaving = !editing && during.contains(focused);
          const entries = context.entries.list().filter(entry => entry.domain === gpxDomainKey);
          const selectedEntry = getSelectedEntry(entries);
          entryIds = entries.map(entry => entry.id);
          const next = entries.map(entry => gpx.getDocument(entry.id).document.name || `Layer ${entry.id}`);
          if (options.length !== next.length || next.some((label, index) => label !== options[index])) {
            source.replaceChildren(...next.map((label, index) => editorOption(label, String(index))));
            options = next;
          }
          source.value = selectedEntry ? String(entryIds.indexOf(selectedEntry.id)) : "";
          source.disabled = entries.length === 0;
          start.disabled = !selectedEntry;
          undo.disabled = !session?.history.canUndo() || saving;
          redo.disabled = !session?.history.canRedo() || saving;
          editName.disabled = !editing || saving || session.buildingTracks;
          before.hidden = editing;
          during.hidden = !editing;
          name.textContent = session?.draft.name ?? "";
          name.title = name.textContent;
          if (saving && focused === save) {
            returnToSave = true;
            cancel.focus({ preventScroll: true });
          }
          updateInputState();
          if (entering) panelContent.focusTab();
          if (leaving) (start.disabled ? create : start).focus();
          if (!saving && returnToSave) {
            returnToSave = false;
            if (editing && focused === cancel && !save.disabled) save.focus({ preventScroll: true });
          }
        },
      };
    }

    function createTrackPanel(value) {
      const { scope } = value;
      const root = document.createElement("div");
      root.className = "tilia-editor-mode";
      const picker = createSelect([], "tilia-gpx-editor-select");
      picker.setAttribute("aria-label", "Draft track");
      const placeholder = editorOption("Choose a track", "");
      picker.append(placeholder);

      const segmentPicker = createSelect([], "tilia-gpx-editor-select");
      segmentPicker.setAttribute("aria-label", "Draft segment");
      const segmentPlaceholder = editorOption("No segment selected", "");
      segmentPicker.append(segmentPlaceholder);

      for (const select of [picker, segmentPicker]) {
        listen(scope, select, "mousedown", event => {
          if (event.button === 0 && !validateInspectorCell().valid) event.preventDefault();
        }, report);
        listen(scope, select, "change", () => {
          const id = select.value || null;
          const current = beginTrackAction();
          if (!current) {
            select.value = (select === picker ? session?.selectedTrackId : session?.selectedSegmentId) ?? "";
            return;
          }
          const trackId = select === picker ? id : current.selectedTrackId;
          const segmentId = select === segmentPicker ? id : null;
          if ((select === picker && trackId === current.selectedTrackId) ||
              (select === segmentPicker && segmentId === current.selectedSegmentId)) return;
          if (trackId && !findDraftTrack(current.draft, trackId) ||
              segmentId && !findDraftSegment(current.draft, trackId, segmentId)) {
            renderPanel();
            return;
          }
          if (changeTrackSelection(current, trackId, segmentId)) syncSelectionPresentation();
        }, report);
      }

      function action(label, callback, style = "") {
        const button = createButton(label, `tilia-gpx-editor-action ${style}`.trim());
        listen(scope, button, "click", callback, report);
        return button;
      }

      const trackActions = document.createElement("div");
      trackActions.className = "tilia-gpx-editor-actions";
      const add = action("Add Track", () => addTrackOrSegment(false), "tilia-gpx-editor-add-track");
      const edit = action("Edit Track", editTrack);
      const remove = action("Delete Track", () => deleteTrackOrSegment(false), "tilia-gpx-editor-delete-track tilia-editor-danger");
      trackActions.append(add, edit, remove);

      const segmentActions = document.createElement("div");
      segmentActions.className = "tilia-gpx-editor-actions";
      const addSegment = action("Add Segment", () => addTrackOrSegment(true));
      const deleteSegment = action("Delete Segment", () => deleteTrackOrSegment(true), "tilia-editor-danger");
      segmentActions.append(addSegment, deleteSegment);

      const areaActions = document.createElement("div");
      areaActions.className = "tilia-gpx-editor-actions tilia-editor-segment";
      const segmentMeta = document.createElement("p");
      segmentMeta.className = "tilia-gpx-editor-intro";
      const selectArea = action("Select area", () => {
        const current = beginTrackAction();
        if (!current?.localEditing) return;
        if (current.rectangleSelection.isActive()) current.rectangleSelection.cancel();
        else current.rectangleSelection.activate();
      }, "tilia-gpx-editor-select-area");
      areaActions.append(segmentMeta, selectArea);

      const rangeId = `tilia-gpx-editor-range-${++nextRangeFormId}`;
      const rangeForm = document.createElement("form");
      rangeForm.noValidate = true;
      rangeForm.className = "tilia-editor-point-range";
      rangeForm.setAttribute("aria-label", "Select point range");
      const rangeError = document.createElement("p");
      rangeError.className = "tilia-waypoint-error";
      rangeError.id = `${rangeId}-error`;
      rangeError.setAttribute("aria-live", "polite");
      const rangeInputs = {};
      for (const [field, caption] of [["start", "Start"], ["count", "Count"]]) {
        const label = document.createElement("label");
        label.textContent = caption;
        const input = document.createElement("input");
        input.type = "text";
        input.name = field;
        input.id = `${rangeId}-${field}`;
        input.inputMode = "numeric";
        input.required = true;
        label.htmlFor = input.id;
        input.className = "tilia-gpx-editor-select";
        label.append(input);
        rangeForm.append(label);
        rangeInputs[field] = input;
        listen(scope, input, "input", () => {
          if (!canEditTracks()) return;
          session.range[field] = input.value;
          delete session.range.error;
          updateRangeError();
        }, report);
      }
      const selectRange = createButton("Select", "tilia-gpx-editor-action");
      selectRange.type = "submit";
      rangeForm.append(selectRange);

      function updateRangeError() {
        const error = session?.range.error;
        const message = error?.message ?? "";
        if (rangeError.textContent !== message) rangeError.textContent = message;
        for (const [field, input] of Object.entries(rangeInputs)) {
          describeInvalidInput(input, field === error?.field ? message : null, rangeError.id);
        }
      }

      listen(scope, rangeForm, "submit", event => {
        event.preventDefault();
        const current = session;
        if (!canEditTracks() || !validateInspectorCell().valid) return;
        const { trackId, segmentId, start, count } = current.range;
        const segment = findDraftSegment(current.draft, trackId, segmentId);
        if (!segment?.points.length) return;
        const range = validatePointRange(segment.points.length, start, count);
        if (range.field) {
          current.range.error = range;
          updateRangeError();
          if (!current.inspector.editingCell) rangeInputs[range.field].focus();
          return;
        }
        const targetIsCurrent = () => scopeIsOperational(scope) && session === current && canEditTracks() &&
          current.selectedTrackId === trackId && current.selectedSegmentId === segmentId &&
          findDraftSegment(current.draft, trackId, segmentId) === segment;
        if (beginTrackAction() !== current || !targetIsCurrent()) return;
        cancelRectangleSelection();
        if (!targetIsCurrent()) return;
        detachLocalEditing();
        if (!targetIsCurrent()) return;
        if (range.count > segment.points.length - range.start + 1) return;
        const radius = Math.floor(range.count / 2);
        const index = range.start - 1 + radius;
        const selection = createRangeSelection(trackId, segment, range);
        if (!startIndexedEditing(current, { trackId, segmentId, index, radius, pointId: segment.points[index].id },
          targetIsCurrent)) return;
        delete current.range.error;
        replacePointSelection(current, selection);
        syncSelectionPresentation();
      }, report);

      const pagination = document.createElement("div");
      pagination.className = "tilia-editor-point-pages";
      const pageSummary = document.createElement("span");
      pageSummary.setAttribute("role", "status");
      const previous = action("Previous", () => changePage(-1));
      const next = action("Next", () => changePage(1));
      pagination.append(previous, pageSummary, next);

      function changePage(direction) {
        const selection = session?.selection;
        const page = session?.inspector.page;
        const current = beginTrackAction();
        if (!current || current.selection !== selection || current.inspector.page !== page) return;
        const requested = page + direction;
        if (requested < 0 || requested * POINT_PAGE_SIZE >= selection.pointIds.size) return;
        current.inspector.page = requested;
        current.inspector.resetScroll = true;
        renderPanel();
        if (!scopeIsOperational(scope) || !canEditTracks() || session !== current ||
            current.selection !== selection || current.inspector.page !== requested) return;

        const preferred = direction < 0 ? previous : next;
        const target = preferred.disabled ? (direction < 0 ? next : previous) : preferred;
        const scroller = root.closest(".tilia-side-panel-body");
        const bounds = scroller?.getBoundingClientRect();
        const tableTop = inspector.list.getBoundingClientRect().top;
        if (bounds && tableTop < bounds.top) scroller.scrollTop += tableTop - bounds.top;
        const button = target.getBoundingClientRect();
        if (!target.disabled && !pagination.hidden && bounds &&
            button.top >= bounds.top && button.bottom <= bounds.bottom) {
          target.focus({ preventScroll: true });
        } else {
          inspector.focusFirst();
        }
      }

      const addPoint = action("Add Point", appendTrackPoint, "tilia-editor-add");
      const deletePoints = action("Delete points", deleteSelectedPoints, "tilia-gpx-editor-delete-points tilia-editor-danger");
      const footer = createPointSelectionFooter(document, deletePoints);
      const inspector = createPointInspector(value, {
        getSession: () => canEditTracks() ? session : null,
        focusPoint(id) {
          if (!canEditTracks() || (session.inspector.editingCell && session.inspector.editingCell.id !== id)) return;
          session.inspector.focusedPointId = id;
          syncInspectorFocus();
        },
        beginCell(id, property, keyboard) {
          const current = session;
          if (!canEditTracks() || !commitInspectorCell() || !isCurrentSession(current) || !canEditTracks()) return;
          const { trackId, segmentId, pointIds } = current.selection;
          const point = pointIds.has(id) && findDraftPoint(current.draft, trackId, segmentId, id);
          if (!point) return;
          current.inspector.focusedPointId = id;
          current.inspector.editingCell = makeInspectorCell(id, point, property, keyboard);
          syncInspectorFocus();
          if (isCurrentSession(current)) renderPanel();
        },
        updateInputState: () => commonControls.updateInputState(),
        commit: commitInspectorCell,
        cancelCell() {
          if (!canEditTracks()) return;
          session.inspector.editingCell = null;
          renderPanel();
        },
      }, report);
      root.append(picker, trackActions, segmentPicker, segmentActions, areaActions, rangeForm, rangeError,
        inspector.list, inspector.errorMessage, pagination, addPoint, footer.root);

      function updatePicker(select, placeholderOption, options, value, enabled) {
        const existing = select.options;
        if (existing.length !== options.length + 1 || options.some(({ id, label }, index) =>
          existing[index + 1].value !== id || existing[index + 1].textContent !== label)) {
          select.replaceChildren(placeholderOption, ...options.map(({ id, label }) => editorOption(label, id)));
        }
        if (select.value !== (value ?? "")) select.value = value ?? "";
        select.disabled = !enabled || options.length === 0;
      }

      return {
        root,
        showError: inspector.showError,
        focusAdd: segment => (segment ? addSegment : add).focus(),
        update(positions) {
          const tracks = session?.draft.tracks ?? [];
          const track = findDraftTrack(session?.draft, session?.selectedTrackId);
          const segmentId = session?.selectedSegmentId;
          const segment = track?.segments.find(({ id }) => id === segmentId);
          const enabled = canEditTracks();
          updatePicker(picker, placeholder, tracks.map(track => ({ id: track.id, label: getDraftDisplayName(track) })),
            track?.id, enabled);
          updatePicker(segmentPicker, segmentPlaceholder, (track?.segments ?? []).map(({ id }, index) =>
            ({ id, label: `Segment ${index + 1}` })), segmentId, enabled);
          add.disabled = !enabled;
          edit.disabled = remove.disabled = addSegment.disabled = !enabled || !track;
          deleteSegment.disabled = addPoint.disabled = !enabled || !segment;
          const countInSegment = segment?.points.length;
          segmentMeta.textContent = segment ? `${countInSegment} ${countInSegment === 1 ? "point" : "points"} in segment` : "";
          selectArea.disabled = !enabled || !session?.localEditing;
          const areaActive = session?.rectangleSelection?.isActive() === true;
          selectArea.classList.toggle("tilia-gpx-editor-select-area-active", areaActive);
          selectArea.setAttribute("aria-pressed", String(areaActive));

          for (const [field, input] of Object.entries(rangeInputs)) {
            const value = session?.range[field] ?? "1";
            if (input.value !== value) input.value = value;
            input.disabled = !enabled || !countInSegment;
          }
          selectRange.disabled = !enabled || !countInSegment;
          updateRangeError();

          const state = session?.inspector;
          const selection = session?.selection;
          const selectedIds = selection && selection.trackId === track?.id && selection.segmentId === segmentId
            ? selection.pointIds : null;
          const { points, page, count } = projectPointPage(segment, selectedIds, state?.page ?? 0);
          const resetScroll = state && (state.resetScroll || state.page !== page);
          if (state) {
            state.page = page;
            state.resetScroll = false;
          }
          pagination.hidden = count <= POINT_PAGE_SIZE;
          previous.disabled = !enabled || page === 0;
          const offset = page * POINT_PAGE_SIZE;
          next.disabled = !enabled || offset + points.length >= count;
          const status = count ? `${offset + 1}–${offset + points.length} of ${count} selected` : "";
          if (pageSummary.textContent !== status) pageSummary.textContent = status;
          const { label } = describePointSelection(count);
          footer.summary.textContent = label;
          deletePoints.textContent = count ? `Delete ${count} ${count === 1 ? "point" : "points"}` : "Delete points";
          deletePoints.disabled = !enabled || count === 0;
          inspector.update({
            points,
            resetScroll,
            selected: session?.inspector.focusedPointId,
            cell: session?.inspector.editingCell,
            enabled,
            positions,
            key: segmentId ?? "tracks",
            emptyMessage: tracks.length === 0 ? "This GPX has no tracks."
              : segment && !segment.points.length ? "This segment has no points."
              : "Click a draft track segment to edit its points.",
          });
        },
      };
    }

    registerLauncher(context, options, { kind: "action", label: "GPX Editor", iconText: "E",
      className: "tilia-gpx-editor-control", activate() {
        if (panel.isOpen("gpx-editor")) return panel.close("gpx-editor");
        openPanel({ id: "gpx-editor", title: "GPX Editor", mount(value) {
          mount = value;
          const preservePointInput = value.scope.guard(event => {
            if (event.button === 0 && (session?.waypointCell || session?.routeCell || session?.inspector.editingCell) &&
                event.target.closest?.(".tilia-toolbar-item button, .tilia-side-panel-close")) {
              // Let the close click revoke the panel scope before focus leaves the cell.
              event.preventDefault();
            }
          });
          const mapContainer = map.getContainer();
          mapContainer.addEventListener("mousedown", preservePointInput, true);
          value.scope.defer(() => mapContainer.removeEventListener("mousedown", preservePointInput, true), { retry: "safe" });
          if (!session) activeTab = "waypoints";
          commonControls = createCommonControls(value.scope);
          trackPanel = createTrackPanel(value);
          routePanel = createRoutePanel(value, {
            selectRoute,
            addRoute: () => addRouteItem(false), editRoute: () => editRouteItem(false), deleteRoute: () => deleteRouteItem(false),
            addPoint: () => addRouteItem(true), editPoint: () => editRouteItem(true), deletePoint: () => deleteRouteItem(true),
            movePoint: moveRoutePoint,
            select: id => selectRoutePoint(session, session?.selectedRouteId, id),
            edit(id) {
              if (selectRoutePoint(session, session?.selectedRouteId, id)) editRouteItem(true);
            },
            bindPreview,
            applySymbol(id, symbol) {
              const current = session;
              if (!canSelectRoute(current) || current.routeCell || current.selectedRoutePointId !== id) return;
              current.editRoute({ type: "route-point-patch", routeId: current.selectedRouteId, pointId: id, patch: { symbol } });
            },
            commit: commitRouteCell,
            getSession: () => canSelectRoute(session) ? session : null,
            updateInputState: () => commonControls.updateInputState(),
            beginCell(id, property, keyboard) {
              const current = beginRouteAction();
              const point = selectedRoute(current)?.points.find(point => point.id === id);
              if (!point) return;
              current.selectedRoutePointId = id;
              current.routeCell = makeWaypointCell(point, property, keyboard);
              syncRouteMode(current);
              if (isCurrentSession(current)) renderPanel();
            },
            cancelCell() {
              const current = session;
              if (!canSelectRoute(current)) return;
              current.routeCell = null;
              syncRouteMode(current);
              if (isCurrentSession(current)) renderPanel();
            },
          }, report);
          waypointPanel = createWaypointPanel(value, {
            add: addWaypoint,
            edit: () => editWaypoint(),
            remove: deleteWaypoint,
            select: selectWaypoint,
            bindPreview,
            applySymbol(id, symbol) {
              if (!canEditWaypoints() || session.waypointDialog || session.waypointCell || session.selectedWaypointId !== id) return;
              changeWaypoint(createWaypointPatchOperation(session.draft, id, { symbol }));
            },
            commit: commitWaypointCell,
            selectAndEdit: editWaypoint,
            getSession: () => canEditWaypoints() ? session : null,
            updateInputState: () => commonControls.updateInputState(),
            beginCell(id, property, keyboard) {
              if (!canEditWaypoints() || !commitActiveInput() || !canEditWaypoints()) return;
              const point = findDraftWaypoint(session.draft, id);
              if (!point) return;
              session.selectedWaypointId = id;
              session.waypointCell = makeWaypointCell(point, property, keyboard);
              syncWaypointMode();
              renderPanel();
            },
            cancelCell() {
              if (!canEditWaypoints()) return;
              session.waypointCell = null;
              syncWaypointMode();
              renderPanel();
            },
          }, report);
          panelContent = mountEditorPanel(value, {
            common: commonControls.root,
            trackPanel: trackPanel.root,
            waypointPanel: waypointPanel.root,
            routePanel: routePanel.root,
            selectTab,
            hasPendingInput: () => Boolean(session?.inspector.editingCell || session?.waypointCell || session?.routeCell),
            report,
          });
          value.scope.signal.addEventListener("abort", () => {
            if (mount !== value) return;
            closeDetailsDialog(session);
            if (session?.waypointDialog) closeWaypointDialog(session);
            else syncWaypointMode();
            if (session?.routeDialog) closeRouteDialog(session);
            else syncRouteMode(session);
          }, { once: true });
          value.scope.defer(() => {
            if (mount !== value) return;
            mount = panelContent = commonControls = trackPanel = waypointPanel = routePanel = null;
          }, { retry: "safe" });
          syncWaypointMode();
          syncRouteMode(session);
          renderPanel();
        } });
      } });
    context.selection.subscribe(() => {
      if (session) return;
      const selected = context.selection.getCurrent();
      if (selected?.domain === gpxDomainKey) {
        selectedEntryId = selected.entryId; renderPanel();
      }
    });
    context.entries.subscribe(event => {
      // Display-only changes do not affect the source list or detached draft.
      // Keep a focused inspector field and its in-progress text selection.
      if (event.type === "domain-changed" && event.change.type === "apply-presentation-mode") return;
      renderPanel();
    }, { emitCurrent: false });
    context.map.listen("click", () => {
      if (!canEditTracks() || !commitInspectorCell() || !canEditTracks()) return;
      endUserLocalEditing();
    });
    const onKeyDown = context.scope.guard(event => {
      if (!session || session.saving || isFormTarget(event.target) || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "z") { event.preventDefault(); applyHistory(event.shiftKey ? "redo" : "undo"); }
      else if (key === "y" && event.ctrlKey) { event.preventDefault(); applyHistory("redo"); }
    });
    const container = map.getContainer();
    context.scope.defer(() => container.removeEventListener("keydown", onKeyDown, true), { retry: "safe" });
    container.addEventListener("keydown", onKeyDown, true);
  },
};
export default gpxEditorPlugin;
