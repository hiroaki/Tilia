import { LatLng, Marker, Polyline, DivIcon } from "leaflet";

// Avoid running initialization hooks on temporary validation instances.
class FlatCheckPolyline extends Polyline {
  callInitHooks() {}
}

// Two-dimensional copy: drops alt and never shares the instance.
function cloneLatLng(latlng) {
  return new LatLng(latlng.lat, latlng.lng);
}

// Leaflet alone decides what is a valid coordinate and what is a nested
// structure, so this plugin does not interpret the input itself. Leaflet's
// own errors for invalid values propagate unchanged.
//
// The result is not safe to keep: Leaflet reuses LatLng instances it was given
// (so they may belong to the caller) and keeps their alt. Copy each element
// with cloneLatLng() before using it.
function normalizeFlatLatLngs(latlngs) {
  const normalized = new FlatCheckPolyline(latlngs).getLatLngs();

  if (normalized.some(Array.isArray)) {
    throw new Error("Nested coordinate arrays are not supported.");
  }

  return normalized;
}

/**
 * Error raised when an application tries to start editing while editing is
 * disabled.
 */
export class EditingDisabledError extends Error {
  constructor() {
    super("Editing is disabled.");
    this.name = "EditingDisabledError";
  }
}

/**
 * A small Leaflet v2 polyline editor.
 *
 * Editing is deliberately limited to the two-dimensional LatLng geometry.
 * The consumer remains responsible for application-specific data and
 * persistence.
 *
 * Only a bounded neighborhood is represented by Leaflet markers, which keeps
 * large polylines responsive. During a drag, only short helper lines are
 * updated; the complete polyline is committed when the drag ends.
 */
export class PartiallyEditablePolyline extends Polyline {
  static defaultPointIcon = new DivIcon({
    className: "leaflet-partially-editable-polyline-point",
    iconSize: [10, 10],
    iconAnchor: [5, 5],
  });

  static defaultNewPointIcon = new DivIcon({
    className: "leaflet-partially-editable-polyline-new-point",
    iconSize: [8, 8],
    iconAnchor: [4, 4],
  });

  static defaultOptions = {
    editablePointRadius: 100,
    pointIcon: PartiallyEditablePolyline.defaultPointIcon,
    newPointIcon: PartiallyEditablePolyline.defaultNewPointIcon,
  };

  constructor(latlngs, options = {}) {
    // Arguments are evaluated before super(), where `this` is unavailable;
    // hence the module-level helpers. Passing the copies here also means that
    // init hooks, which run inside super(), see the final geometry rather than
    // the caller's instances with alt.
    super(normalizeFlatLatLngs(latlngs).map(cloneLatLng), {
      ...options,
      bubblingPointerEvents: false,
      bubblingMouseEvents: false,
    });

    this._editorOptions = {
      ...PartiallyEditablePolyline.defaultOptions,
      ...options,
    };

    this._editingEnabled = true;
    this._editingStartSuppressed = false;
    this._phase = "idle";
    this._processingEdit = false;
    this._ownedLayers = new Map();
    // Only for updates during a drag. The Map owns every editing layer.
    this._dragGuides = new Set();
    this._vertexEvents = {
      click: this._handleMarkerClick,
      dragstart: this._handlePointDragStart,
      drag: this._handleDrag,
      dragend: this._handlePointDragEnd,
      contextmenu: this._handlePointDelete,
    };
    this._midpointEvents = {
      click: this._handleMarkerClick,
      dragstart: this._handleNewPointDragStart,
      drag: this._handleDrag,
      dragend: this._handleNewPointDragEnd,
      contextmenu: this._handleNewPointDelete,
    };
    this._busy = false;
    this._pointRecords = [];
    this._editableStart = -1;
    this._editableEnd = -1;
    this._editableRadius = this._editorOptions.editablePointRadius;
  }

  /**
   * Not supported. Always throws.
   *
   * This polyline is an editing copy of geometry owned by the application, so
   * the copy must not be changed independently of the application's data.
   * Update your own data first, then replace the geometry with setLatLngs().
   */
  addLatLng() {
    throw new Error(
      "addLatLng() is not supported. Update your own data and call setLatLngs().",
    );
  }

  /**
   * Replace this Polyline's geometry and synchronize the editor state.
   *
   * External geometry replacement invalidates all existing marker indices, so
   * an active editing session is ended before the new points are recorded.
   */
  setLatLngs(latlngs) {
    return this._suppressEditingStart(() => {
      // Validate and copy before touching the session or the geometry, so a
      // rejected input leaves everything as it was and fires no editingend.
      const coordinates = normalizeFlatLatLngs(latlngs).map(cloneLatLng);

      this.endEditing();

      // Call the public setter once: each call converts every point, updates the
      // bounds and, on a map, redraws the whole path. Altitude is already
      // stripped, so no Leaflet internals need to be modified afterwards.
      super.setLatLngs(coordinates);

      // The records get their own copies; they must stay independent of the
      // objects that getLatLngs() exposes to the application.
      this._replacePointRecords(this.getLatLngs());

      return this;
    });
  }

  onAdd(map) {
    // An earlier Leaflet removal listener may have interrupted dispatch.
    this.off("remove", this._fireEditingEndAfterRemove, this);
    super.onAdd(map);
    this._initializePointRecords();
  }

  onRemove(map) {
    this._suppressEditingStart(() => {
      const notifyAfterRemove = !this._processingEdit &&
        (this._phase === "editing" || this._phase === "closing");
      if (notifyAfterRemove) {
        this._requestClose();
        this._runEditingOperation(undefined, false);
      } else {
        this.endEditing();
      }

      super.onRemove(map);
      if (notifyAfterRemove) {
        // Leaflet deregisters the parent after onRemove, before firing remove.
        this.once("remove", this._fireEditingEndAfterRemove, this);
      }
    });
  }

  _fireEditingEndAfterRemove() {
    this._suppressEditingStart(() => this.fire("editingend"));
  }

  /**
   * Allow editing operations again. This does not start an editing session.
   */
  enableEditing() {
    this._editingEnabled = true;
    return this;
  }

  /**
   * Prevent all editing operations. If an editing session is active it is
   * ended immediately.
   */
  disableEditing() {
    return this._suppressEditingStart(() => {
      this.endEditing();

      this._editingEnabled = false;
      return this;
    });
  }

  /**
   * Start editing at a zero-based vertex index or the vertex nearest to a LatLng.
   *
   * `options.editablePointRadius` overrides the value given to the
   * constructor for this session only. It applies to the whole session,
   * including the ranges recomputed after an insertion or a deletion.
   */
  startEditing(center, options) {
    // Leaflet fires layerremove and remove after onRemove(), before clearing _map.
    if (
      this._editingStartSuppressed ||
      this._processingEdit ||
      this._phase === "closing" ||
      (this._map && !this._map.hasLayer(this))
    ) {
      return this;
    }

    this._assertEditingEnabled();

    const byIndex = typeof center === "number";
    if (byIndex) {
      if (!Number.isSafeInteger(center) || center < 0 || center >= this.getLatLngs().length) {
        throw new RangeError("startEditing() requires a valid vertex index.");
      }
    } else if (!(center instanceof LatLng)) {
      throw new TypeError("startEditing() requires a Leaflet LatLng or a vertex index.");
    }

    const radius =
      options?.editablePointRadius ?? this._editorOptions.editablePointRadius;

    if (radius !== Infinity && !(Number.isInteger(radius) && radius >= 0)) {
      throw new RangeError("editablePointRadius must be a non-negative integer.");
    }

    if (!this._map || this._pointRecords.length === 0) {
      return this;
    }

    const index = byIndex ? center : this._findNearestPointIndex(center);

    if (index < 0) {
      return this;
    }

    const map = this._map;
    const records = this._pointRecords;
    this.endEditing();

    // An editingend listener can disable, remove, or replace the polyline.
    if (
      this._phase !== "idle" ||
      !this._editingEnabled ||
      this._map !== map ||
      !map.hasLayer(this) ||
      this._pointRecords !== records
    ) {
      return this;
    }

    this._phase = "editing";
    this._editableRadius = radius;
    this._updateEditableRange(index);
    this._runEditingOperation(() => this._rebuildEditableMarkers());
    if (this._phase === "editing") {
      this._suppressEditingStart(() => this.fire("editingstart", { index }));
    }

    return this;
  }

  /**
   * Return the inclusive indices of the existing points that are currently
   * editable, or null when there is no current editable point range.
   */
  getEditablePointRange() {
    if (
      this._phase !== "editing" ||
      this._editableStart < 0 ||
      this._editableEnd < this._editableStart
    ) {
      return null;
    }

    return {
      startIndex: this._editableStart,
      endIndex: this._editableEnd,
    };
  }

  /**
   * End the current editing session and remove all editing markers.
   */
  endEditing() {
    if (!this._phase || this._phase === "idle") return this;
    this._requestClose();
    if (!this._processingEdit) this._runEditingOperation();
    return this;
  }

  _requestClose() {
    this._phase = "closing";
    this._busy = false;
    this._editableStart = -1;
    this._editableEnd = -1;
  }

  _runEditingOperation(action, notifyEnd = true) {
    this._processingEdit = true;
    try {
      action?.();
      // Only the outer operation releases layers and completes a requested end.
      // An exception leaves the remaining ownership intact for an explicit retry.
      if (this._phase === "closing") {
        this._releaseEditingLayers();
        this._phase = "idle";
        if (notifyEnd) this.fire("editingend");
      }
    } catch (error) {
      if (this._phase !== "idle") this._requestClose();
      throw error;
    } finally {
      this._processingEdit = false;
    }
  }

  _suppressEditingStart(callback) {
    const previous = this._editingStartSuppressed;
    this._editingStartSuppressed = true;
    try {
      return callback();
    } finally {
      this._editingStartSuppressed = previous;
    }
  }

  _assertEditingEnabled() {
    if (this._editingEnabled) {
      return;
    }

    const error = new EditingDisabledError();
    this.fire("editingerror", { error });
    throw error;
  }

  _initializePointRecords() {
    this._replacePointRecords(this.getLatLngs());
  }

  _replacePointRecords(latlngs) {
    this._pointRecords = latlngs.map((latlng) => ({
      latlng: this._cloneLatLng(latlng),
    }));
  }

  _findNearestPointIndex(latlng) {
    const target = this._cloneLatLng(latlng);
    let nearestIndex = -1;
    let nearestDistance = Infinity;

    for (let i = 0; i < this._pointRecords.length; i += 1) {
      const distance = target.distanceTo(this._pointRecords[i].latlng);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = i;
      }
    }

    return nearestIndex;
  }

  _updateEditableRange(centerIndex) {
    this._editableStart = Math.max(0, centerIndex - this._editableRadius);
    this._editableEnd = Math.min(
      this._pointRecords.length - 1,
      centerIndex + this._editableRadius,
    );
  }

  _rebuildEditableMarkers() {
    this._releaseEditingLayers();
    if (this._phase !== "editing") return;

    for (let i = this._editableStart; i <= this._editableEnd; i += 1) {
      this._createPointMarker(i);
      if (this._phase !== "editing") return;
      if (i > this._editableStart) {
        this._createNewPointMarker(i - 1, i);
        if (this._phase !== "editing") return;
      }
    }
  }

  _createPointMarker(index) {
    const record = this._pointRecords[index];
    const options = {
      draggable: true,
      bubblingPointerEvents: false,
    };

    if (this._editorOptions.pointIcon) {
      options.icon = this._editorOptions.pointIcon;
    }

    if (this._editorOptions.handlePane !== undefined) {
      options.pane = this._editorOptions.handlePane;
    }

    const map = this._map;
    const marker = new Marker(record.latlng, options);

    marker._editablePointIndex = index;
    this._addEditingLayer(marker, map, this._vertexEvents);
  }

  _createNewPointMarker(previousIndex, nextIndex) {
    const previous = this._pointRecords[previousIndex];
    const next = this._pointRecords[nextIndex];

    const options = {
      draggable: true,
      bubblingPointerEvents: false,
    };

    if (this._editorOptions.newPointIcon) {
      options.icon = this._editorOptions.newPointIcon;
    }

    if (this._editorOptions.handlePane !== undefined) {
      options.pane = this._editorOptions.handlePane;
    }

    const map = this._map;
    const marker = new Marker(this._midpoint(previous.latlng, next.latlng), options);

    marker._editablePreviousIndex = previousIndex;
    marker._editableNextIndex = nextIndex;
    this._addEditingLayer(marker, map, this._midpointEvents);
  }

  _canRegisterEditingLayer(map) {
    return this._phase === "editing" && map === this._map && map?.hasLayer(this);
  }

  _addEditingLayer(layer, map, events) {
    if (!this._canRegisterEditingLayer(map)) return;

    if (events) layer.on(events, this);
    this._ownedLayers.set(layer, map);
    if (!(layer instanceof Marker)) this._dragGuides.add(layer);
    layer.addTo(map);
  }

  _releaseEditingLayers() {
    for (const guide of this._dragGuides) this._releaseEditingLayer(guide);
    for (const layer of this._ownedLayers.keys()) this._releaseEditingLayer(layer);
  }

  _releaseEditingLayer(layer) {
    const map = this._ownedLayers.get(layer);
    if (map.hasLayer(layer)) {
      // Leaflet's remove listener releases the layer's map subscriptions.
      map.removeLayer(layer);
    } else {
      // A failed layerremove listener can have skipped Leaflet's remove event.
      const events = layer.getEvents?.();
      if (events) map.off(events, layer);
    }

    if (layer instanceof Marker) {
      const events = layer._editablePointIndex === undefined
        ? this._midpointEvents
        : this._vertexEvents;
      layer.off(events, this);
    }

    this._ownedLayers.delete(layer);
    this._dragGuides.delete(layer);
  }

  _canUseHandles() {
    return this._phase === "editing" && this._editingEnabled && !this._processingEdit;
  }

  _handleMarkerClick(event) {
    if (!this._canUseHandles()) return;

    const index = event.target._editablePointIndex;
    if (index == null || !this._pointRecords[index]) {
      return;
    }

    this.fire("pointclick", {
      index,
      latlng: this._cloneLatLng(this._pointRecords[index].latlng),
    });
  }

  _handlePointDragStart(event) {
    if (!this._canUseHandles() || this._busy) return;

    this._runEditingOperation(() => {
      const marker = event.target;
      const index = marker._editablePointIndex;
      if (index == null) {
        return;
      }

      this._busy = true;

      const previous = index > 0 ? this._pointRecords[index - 1].latlng : null;
      const next =
        index < this._pointRecords.length - 1
          ? this._pointRecords[index + 1].latlng
          : null;

      this._createDragGuides(marker, previous, next);
      if (this._phase === "editing") this._hideEditableMarkersExcept(marker);
    });
  }

  _handleDrag(event) {
    if (!this._canUseHandles()) return;

    this._runEditingOperation(() => {
      const latlng = event.target.getLatLng();
      for (const guide of this._dragGuides) {
        if (this._phase !== "editing") break;
        guide.setLatLngs([latlng, guide.getLatLngs()[1]]);
      }
    });
  }

  _handlePointDragEnd(event) {
    if (!this._canUseHandles()) return;

    this._runEditingOperation(() => {
      const marker = event.target;
      const index = marker._editablePointIndex;
      if (index == null || !this._pointRecords[index]) {
        this._busy = false;
        this._rebuildEditableMarkers();
        return;
      }

      const previousLatLng = this._pointRecords[index].latlng;
      const latlng = this._cloneLatLng(marker.getLatLng());

      this._pointRecords[index].latlng = latlng;
      this._commitGeometry();
      this._busy = false;

      this.fire("pointchange", {
        index,
        latlng: this._cloneLatLng(latlng),
        previousLatLng: this._cloneLatLng(previousLatLng),
      });
      if (this._phase === "editing") this._rebuildEditableMarkers();
    });
  }

  _handlePointDelete(event) {
    if (!this._canUseHandles() || this._busy) return;

    this._runEditingOperation(() => {
      const index = event.target._editablePointIndex;
      if (index == null || !this._pointRecords[index]) {
        return;
      }

      const deletedLatLng = this._pointRecords[index].latlng;
      this._pointRecords.splice(index, 1);

      this._commitGeometry();

      const deletedLastPoint = this._pointRecords.length === 0;
      if (deletedLastPoint) {
        this._editableStart = -1;
        this._editableEnd = -1;
      } else {
        const replacementIndex = Math.min(index, this._pointRecords.length - 1);
        this._updateEditableRange(replacementIndex);
      }

      this.fire("pointdelete", {
        index,
        latlng: this._cloneLatLng(deletedLatLng),
      });

      if (deletedLastPoint) this._requestClose();
      if (this._phase === "editing") this._rebuildEditableMarkers();
    });
  }

  _handleNewPointDragStart(event) {
    if (!this._canUseHandles() || this._busy) return;

    this._runEditingOperation(() => {
      const marker = event.target;
      const previousIndex = marker._editablePreviousIndex;
      const nextIndex = marker._editableNextIndex;

      if (
        previousIndex == null ||
        nextIndex == null ||
        !this._pointRecords[previousIndex] ||
        !this._pointRecords[nextIndex]
      ) {
        return;
      }

      this._busy = true;
      this._createDragGuides(
        marker,
        this._pointRecords[previousIndex].latlng,
        this._pointRecords[nextIndex].latlng,
      );
      if (this._phase === "editing") this._hideEditableMarkersExcept(marker);
    });
  }

  _handleNewPointDragEnd(event) {
    if (!this._canUseHandles()) return;

    this._runEditingOperation(() => {
      const marker = event.target;
      const previousIndex = marker._editablePreviousIndex;
      const nextIndex = marker._editableNextIndex;

      if (
        previousIndex == null ||
        nextIndex == null ||
        !this._pointRecords[previousIndex] ||
        !this._pointRecords[nextIndex]
      ) {
        this._busy = false;
        this._rebuildEditableMarkers();
        return;
      }

      const latlng = this._cloneLatLng(marker.getLatLng());
      const index = nextIndex;

      this._pointRecords.splice(index, 0, {
        latlng,
      });

      this._commitGeometry();
      this._busy = false;
      this._updateEditableRange(index);

      this.fire("pointinsert", {
        index,
        latlng: this._cloneLatLng(latlng),
      });
      if (this._phase === "editing") this._rebuildEditableMarkers();
    });
  }

  _handleNewPointDelete() {
    // Midpoint markers are insertion handles, not data points. There is no
    // meaningful delete operation for one; keep the context menu inert.
  }

  _hideEditableMarkersExcept(except) {
    for (const [layer, map] of this._ownedLayers) {
      if (this._phase !== "editing") break;
      if (layer instanceof Marker && layer !== except) map.removeLayer(layer);
    }
  }

  _createDragGuides(marker, point1, point2) {
    for (const point of [point1, point2]) {
      if (point && this._phase === "editing") {
        const map = this._map;
        const guide = new Polyline([marker.getLatLng(), point], {
          dashArray: "5,1",
          weight: 1,
          interactive: false,
        });
        if (!this._canRegisterEditingLayer(map)) return;

        // A shared renderer can emit layeradd during preparation. Prepare it
        // before Leaflet registers the guide and check again before adding it.
        map.getRenderer(guide);
        this._addEditingLayer(guide, map);
      }
    }
  }

  _commitGeometry() {
    // Do not use this.setLatLngs(): it is the public synchronization API and
    // would end the active session and rebuild point records.
    super.setLatLngs(this._pointRecords.map((record) => this._cloneLatLng(record.latlng)));
  }

  _midpoint(a, b) {
    return new LatLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
  }

  _cloneLatLng(latlng) {
    return cloneLatLng(latlng);
  }
}
