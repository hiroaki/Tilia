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
    this._editing = false;
    this._busy = false;
    this._pointRecords = [];
    this._editableStart = -1;
    this._editableEnd = -1;
    this._editableRadius = this._editorOptions.editablePointRadius;
    this._pointMarkers = [];
    this._newPointMarkers = [];
    this._dragHelpers = [];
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
    // Validate and copy before touching the session or the geometry, so a
    // rejected input leaves everything as it was and fires no editingend.
    const coordinates = normalizeFlatLatLngs(latlngs).map(cloneLatLng);

    if (this._editing) {
      this.endEditing();
    }

    // Call the public setter once: each call converts every point, updates the
    // bounds and, on a map, redraws the whole path. Altitude is already
    // stripped, so no Leaflet internals need to be modified afterwards.
    super.setLatLngs(coordinates);

    // The records get their own copies; they must stay independent of the
    // objects that getLatLngs() exposes to the application.
    this._replacePointRecords(this.getLatLngs());

    return this;
  }

  onAdd(map) {
    super.onAdd(map);
    this._initializePointRecords();
  }

  onRemove(map) {
    this.endEditing();
    this._clearPointMarkers();
    super.onRemove(map);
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
    if (this._editing) {
      this.endEditing();
    }

    this._editingEnabled = false;
    return this;
  }

  /**
   * Start an editing session around the point nearest to a LatLng, or around
   * the vertex at the given zero-based index.
   *
   * `options.editablePointRadius` overrides the value given to the
   * constructor for this session only. It applies to the whole session,
   * including the ranges recomputed after an insertion or a deletion.
   */
  startEditing(center, options) {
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
    if (this._editing || !this._editingEnabled || this._map !== map || this._pointRecords !== records) {
      return this;
    }

    this._editing = true;
    this._editableRadius = radius;
    this._updateEditableRange(index);
    if (this._rebuildEditableMarkers()) {
      this.fire("editingstart", { index });
    }

    return this;
  }

  /**
   * Return the inclusive indices of the existing points that are currently
   * editable, or null when there is no current editable point range.
   */
  getEditablePointRange() {
    if (
      !this._editing ||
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
    if (!this._editing) {
      return this;
    }

    this._editing = false;
    this._busy = false;
    this._editableStart = -1;
    this._editableEnd = -1;
    this._removeDragHelpers();
    this._clearPointMarkers();

    this.fire("editingend");

    return this;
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
      marker: null,
      newPointMarker: null,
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
    const markers = this._clearPointMarkers();

    if (
      this._pointMarkers !== markers ||
      !this._editing ||
      !this._map ||
      this._editableStart < 0 ||
      this._editableEnd < this._editableStart
    ) {
      return false;
    }

    for (let i = this._editableStart; i <= this._editableEnd; i += 1) {
      this._createPointMarker(i);
      // Adding a layer can synchronously end editing or replace this build.
      if (this._pointMarkers !== markers) return false;
      if (i > this._editableStart) {
        this._createNewPointMarker(i - 1, i);
        if (this._pointMarkers !== markers) return false;
      }
    }
    return true;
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

    const marker = new Marker(record.latlng, options);

    record.marker = marker;
    marker._editablePointIndex = index;
    marker.on("click", this._handleMarkerClick, this);
    marker.on("dragstart", this._handlePointDragStart, this);
    marker.on("drag", this._handlePointDrag, this);
    marker.on("dragend", this._handlePointDragEnd, this);
    marker.on("contextmenu", this._handlePointDelete, this);

    this._pointMarkers.push(marker);
    marker.addTo(this._map);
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

    const marker = new Marker(this._midpoint(previous.latlng, next.latlng), options);

    marker._editablePreviousIndex = previousIndex;
    marker._editableNextIndex = nextIndex;
    marker.on("click", this._handleMarkerClick, this);
    marker.on("dragstart", this._handleNewPointDragStart, this);
    marker.on("drag", this._handleNewPointDrag, this);
    marker.on("dragend", this._handleNewPointDragEnd, this);
    marker.on("contextmenu", this._handleNewPointDelete, this);

    previous.newPointMarker = marker;
    this._newPointMarkers.push(marker);
    marker.addTo(this._map);
  }

  _clearPointMarkers() {
    const map = this._map;
    const pointMarkers = this._pointMarkers;
    const newPointMarkers = this._newPointMarkers;
    const replacement = [];
    this._pointMarkers = replacement;
    this._newPointMarkers = [];

    for (const record of this._pointRecords) {
      record.marker = null;
      record.newPointMarker = null;
    }

    for (const markers of [pointMarkers, newPointMarkers]) {
      for (const marker of markers) {
        // Leaflet removes its map subscriptions from the marker's remove event.
        map?.removeLayer(marker);
        marker.off();
      }
    }
    return replacement;
  }

  _handleMarkerClick(event) {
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
    if (!this._editingEnabled || !this._editing) {
      return;
    }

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

    this._setupDragHelpers(marker, previous, next);
    this._hideEditableMarkersExcept(marker);
  }

  _handlePointDrag(event) {
    if (!this._editingEnabled || !this._editing) {
      return;
    }

    this._updateDragHelpers(event.target.getLatLng());
  }

  _handlePointDragEnd(event) {
    if (!this._editingEnabled || !this._editing) {
      this._busy = false;
      this._removeDragHelpers();
      return;
    }

    const marker = event.target;
    const index = marker._editablePointIndex;
    if (index == null || !this._pointRecords[index]) {
      this._busy = false;
      this._removeDragHelpers();
      return;
    }

    const previousLatLng = this._pointRecords[index].latlng;
    const latlng = this._cloneLatLng(marker.getLatLng());

    this._pointRecords[index].latlng = latlng;
    this._commitGeometry();
    this._busy = false;
    this._removeDragHelpers();
    this._rebuildEditableMarkers();

    this.fire("pointchange", {
      index,
      latlng: this._cloneLatLng(latlng),
      previousLatLng: this._cloneLatLng(previousLatLng),
    });
  }

  _handlePointDelete(event) {
    if (!this._editingEnabled || !this._editing || this._busy) {
      return;
    }

    const index = event.target._editablePointIndex;
    if (index == null || !this._pointRecords[index]) {
      return;
    }

    const deletedLatLng = this._pointRecords[index].latlng;
    this._pointRecords.splice(index, 1);

    this._commitGeometry();

    if (this._pointRecords.length === 0) {
      this._editableStart = -1;
      this._editableEnd = -1;
      this._rebuildEditableMarkers();
    } else {
      const replacementIndex = Math.min(index, this._pointRecords.length - 1);
      this._updateEditableRange(replacementIndex);
      this._rebuildEditableMarkers();
    }

    this.fire("pointdelete", {
      index,
      latlng: this._cloneLatLng(deletedLatLng),
    });

    if (this._pointRecords.length === 0) {
      this.endEditing();
      return;
    }
  }

  _handleNewPointDragStart(event) {
    if (!this._editingEnabled || !this._editing) {
      return;
    }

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
    this._setupDragHelpers(
      marker,
      this._pointRecords[previousIndex].latlng,
      this._pointRecords[nextIndex].latlng,
    );
    this._hideEditableMarkersExcept(marker);
  }

  _handleNewPointDrag(event) {
    if (!this._editingEnabled || !this._editing) {
      return;
    }

    this._updateDragHelpers(event.target.getLatLng());
  }

  _handleNewPointDragEnd(event) {
    if (!this._editingEnabled || !this._editing) {
      this._busy = false;
      this._removeDragHelpers();
      return;
    }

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
      this._removeDragHelpers();
      return;
    }

    const latlng = this._cloneLatLng(marker.getLatLng());
    const index = nextIndex;

    this._pointRecords.splice(index, 0, {
      latlng,
      marker: null,
      newPointMarker: null,
    });

    this._commitGeometry();
    this._busy = false;
    this._removeDragHelpers();
    this._updateEditableRange(index);
    this._rebuildEditableMarkers();

    this.fire("pointinsert", {
      index,
      latlng: this._cloneLatLng(latlng),
    });
  }

  _handleNewPointDelete() {
    // Midpoint markers are insertion handles, not data points. There is no
    // meaningful delete operation for one; keep the context menu inert.
  }

  _hideEditableMarkersExcept(except) {
    for (const marker of this._pointMarkers) {
      if (marker !== except) {
        this._map.removeLayer(marker);
      }
    }

    for (const marker of this._newPointMarkers) {
      if (marker !== except) {
        this._map.removeLayer(marker);
      }
    }
  }

  _setupDragHelpers(marker, point1, point2) {
    this._removeDragHelpers();

    if (point1) {
      this._dragHelpers.push(
        new Polyline([marker.getLatLng(), point1], {
          dashArray: "5,1",
          weight: 1,
          interactive: false,
        }).addTo(this._map),
      );
    }

    if (point2) {
      this._dragHelpers.push(
        new Polyline([marker.getLatLng(), point2], {
          dashArray: "5,1",
          weight: 1,
          interactive: false,
        }).addTo(this._map),
      );
    }
  }

  _updateDragHelpers(latlng) {
    for (const helper of this._dragHelpers) {
      const points = helper.getLatLngs();
      helper.setLatLngs([latlng, points[1]]);
    }
  }

  _removeDragHelpers() {
    if (this._map) {
      for (const helper of this._dragHelpers) {
        this._map.removeLayer(helper);
      }
    }

    this._dragHelpers = [];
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
