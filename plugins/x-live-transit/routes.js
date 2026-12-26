import { mapHits, pathOwners } from "./map-hits.js";
import { boardingPoint, departureLabel, terminalLabel, distanceText, stopPicker } from "./stop-discovery.js";
import { visitTop, readPosition, applyPosition, restoreControl } from "./panel-position.js";
import { candidateExtent, hasCoordinates, coverage, intersects, nearbyPaths, pathKey as keyOf } from "./spatial.js";
import { CircleMarker, LayerGroup, Polyline, Tooltip } from "leaflet";

import { creditText } from "./credits.js";
import { routeCache } from "./cache.js";
import { stopPlate, pathHeading, networkGuide, panelIcon, panelAction, stopSearchTitle } from "./panel-ui.js";
import * as explore from "./exploration.js";
import { boardingChoices, locationKey, registerStopPaths, relatedStops, searchCapabilities, visitedStops, tripPath } from "./stop-search.js";

export function createRouteBrowser(context, feeds, ja, revealRoutes, onChange, onCredit, mapInput) {
  const overview = new LayerGroup();
  const networkPane = context.map.createPane({ name: "transit-network", band: "geometry" });
  const areaPane = context.map.createPane({name:"transit-area-stops", band:"geometry"});
  const routePane = context.map.createPane({ name: "transit-focus", band: "geometry" });
  context.map.attachLayer(overview);
  let showNetwork = false, filterLive = true;
  let refreshArea = () => {}, capture = () => {}, restorePosition = () => {};
  let state = explore.initialExploration();
  const paths = new Map(), locations = new Map();
  const choiceKey = choice => choice.key ?? keyOf(choice);
  function pointLabel(item) {
    const {feed,stop} = item;
    const key = locationKey(feed,stop);
    const {pointIndices} = state.current;
    if (!stop.platformCode && !pointIndices.has(key)) pointIndices.set(key,pointIndices.size);
    return boardingPoint(item,pointIndices.get(key),tr);
  }
  function registerStop(feed, stop) {
    const key = locationKey(feed, stop);
    if (!locations.has(key)) locations.set(key, {feed, stop});
    return key;
  }
  function registerPath(choice) {
    const key = choiceKey(choice);
    paths.set(key, choice);
    return key;
  }
  let nameMemory = {}, dismissPicker = () => {};
  const datasets = () => [...installed].filter(([,record]) => record.data).map(([feed,record]) => [feed,record.data]);
  function relatedAt(key) {
    const {feed,stop} = locations.get(key);
    return relatedStops(stop,feed,datasets());
  }
  let resetNotice = false;
  function reset() {
    resetNotice ||= !!(state.current.origin || state.current.point || state.history.length);
    state = explore.initialExploration();
    clearOffer();
    dismissPicker();
    nameMemory = {};
    paths.clear();
    locations.clear();
    compareColors.clear();
  }
  const hits = new WeakMap();
  let offer = () => {}, clearOffer = () => {};
  function dismissMapMenu() {
    clearOffer();
    return dismissPicker("map");
  }
  let networkCredits = new Set(), selectionCredits = new Set(), areaCredits = new Set();
  function creditSources() { onCredit(new Set([...networkCredits, ...selectionCredits, ...areaCredits])); }
  const group = new LayerGroup();
  context.map.attachLayer(group);
  const job = new AbortController();
  let pending = false;
  let refresh = () => {};

  context.scope.signal.addEventListener("abort", () => {
    job.abort();
    reset();
    stopMarkers.clear();
    overview.clearLayers();
    group.clearLayers();
  }, { once: true });

  let message = "";
  const tr = (j, e) => ja ? j : e;
  const installed = new Map(), overlays = new Set(), checked = new Set();
  let main;
  const pendingFeeds = new Set();
  const cacheUrl = feed => feed.staticUrl;
  const cached = Promise.all(feeds.map(async feed => {
    const value = await routeCache(cacheUrl(feed)).catch(() => undefined);
    if (!job.signal.aborted && (value?.routes?.length || value?.registered)) {
      installed.set(feed, value.routes?.length ? { data: value } : value);
    }
  })).then(() => {
    if (job.signal.aborted) return;
    main = feeds.find(feed => installed.has(feed));
    refresh();
    onChange();
  });

  async function load(feed) {
    if (!feed) return;
    await cached;
    if (pending || pendingFeeds.has(feed) || job.signal.aborted) return;
    pendingFeeds.add(feed);
    pending = true;
    message = tr("取得・処理中…", "Downloading and processing…");
    refresh();
    let currentWorker;
    const signal = AbortSignal.any([job.signal, AbortSignal.timeout(60_000)]);
    try {
      const response = await fetch(feed.staticUrl, { signal, credentials: "omit", cache: "no-cache" });
      if (!response.ok) throw new Error("GTFS download failed");
      const bytes = await response.arrayBuffer();
      signal.throwIfAborted();
      if (bytes.byteLength > 20_000_000) throw new Error("GTFS ZIP exceeds demo size limit");
      const zipBytes = bytes.byteLength;
      currentWorker = new Worker(new URL("./gtfs-worker.js", import.meta.url), { type: "module" });
      const fresh = await new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        currentWorker.onmessage = ({data: result}) => result.error ? reject(new Error("GTFS decode failed")) : resolve(result.data);
        currentWorker.onerror = reject;
        currentWorker.postMessage(bytes, [bytes]);
      });
      signal.throwIfAborted();
      if (!fresh?.routes?.length) throw new Error("No usable routes");
      const record = { registered: true, data: fresh, downloadedAt: Date.now(), zipBytes };
      let stored = true;
      await routeCache(cacheUrl(feed), record).catch(() => { stored = false; });
      if (job.signal.aborted) return;
      installed.set(feed, record);
      main ??= feed;
      reset();
      drawOverview();
      draw();
      onChange();
      message = stored ? tr("路線データを更新しました。", "Route data updated.") :
        tr("更新済み。端末には保存できませんでした。", "Updated; could not save on this device.");
    } catch {
      message = feed.label + ": " + tr("路線データを読み込めませんでした。", "Could not load route data.");
    } finally {
      currentWorker?.terminate();
      pendingFeeds.delete(feed);
      pending = !!pendingFeeds.size;
      if (!job.signal.aborted) refresh();
    }
    return message;
  }

  function selectMain(feed) {
    if (feed === main) return;
    main = feed;
    overlays.delete(feed);
    const data = installed.get(main)?.data;
    reset();
    draw();
    const bounds = data && coverage(data).bounds;
    if (bounds) context.map.fitBounds([[bounds[0], bounds[1]], [bounds[2], bounds[3]]],
      { maxZoom: 13, animate: false });
    drawOverview();
    refresh();
    onChange();
  }

  function viewport() {
    const bounds = context.map.getViewport().bounds;
    return bounds && [bounds.southWest.lat, bounds.southWest.lng, bounds.northEast.lat, bounds.northEast.lng];
  }
  function inside([lat, lon], b) {
    return lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3];
  }
  function inArea(dataset, b) {
    if (!dataset || !b) return false;
    const { bounds, stops } = coverage(dataset);
    return intersects(bounds, b) && stops.some(point => inside(point, b));
  }
  const palette = ["#244ca0", "#8b2763", "#006955", "#9a4014", "#5545a0", "#865518"];
  function focus() { return paths.get(state.current.focus); }
  function selection() { return state.current.paths.map(key => paths.get(key)); }
  function waiting() { return filterLive && state.current.origin?.kind === "stop" && !focus(); }
  const compareColors = new Map();
  function colorOf(choice) {
    if (!choice) return palette[0];
    const key = keyOf(choice);
    if (!compareColors.has(key)) compareColors.set(key, compareColors.size % palette.length);
    return palette[compareColors.get(key)];
  }
  function visibleFeeds() {
    return showNetwork ? [...new Set([main, ...overlays])] : [main];
  }
  function liveFeeds() {
    if (waiting()) return [];
    const active = focus();
    const feeds = filterLive && active ? [active.feed] :
      showNetwork ? visibleFeeds() : [];
    return [...new Set(feeds)].filter(feed => feed?.url && installed.get(feed)?.data);
  }
  function hasLive() {
    const active = focus();
    const feeds = active && filterLive ? [active.feed, ...visibleFeeds()] : visibleFeeds();
    return feeds.some(feed => feed?.url && installed.get(feed)?.data);
  }
  function matches(feed, record) {
    if (waiting()) return false;
    const active = focus();
    if (!active || !filterLive) return showNetwork && visibleFeeds().includes(feed);
    if (active.feed !== feed) return false;
    const match = tripMatch(feed, record);
    return !!match && active.routeIndex === match.routeIndex && active.variantIndex === match.variantIndex;
  }
  context.map.listen("movestart", dismissMapMenu);
  context.map.listen("moveend", () => { drawOverview(); refreshArea(); });

  function update(nextState) {
    clearOffer();
    dismissPicker();
    resetNotice = false;
    if (state === nextState) return;
    state = nextState;
    draw();
    refresh();
    onChange();
  }
  function startRoute(choice, kind = "route") {
    capture();
    const id = registerPath(choice);
    update(explore.startComparison(state, {kind, id}, [id], id));
  }
  function clearSelection() {
    if (dismissPicker()) return;
    capture();
    update(explore.clear(state));
  }
  function variantCopy(route, trip) {
    // GTFS-JP permits the provider to include via wording in the display headsign.
    const head = trip.headsign || tr("行先不明", "Unknown destination");
    const origin = trip.stops[0]?.name;
    const details = origin ? [tr("始発：", "From: ") + origin] : [];
    const duplicates = route.variants.filter(other => other.signature !== trip.signature && other.headsign === trip.headsign &&
      other.stops[0]?.name === origin);
    const distinguishing = duplicates.length && trip.stops.find((stop, i) =>
      i > 0 && duplicates.every(other => other.stops[i]?.name !== stop.name));
    const terminal = trip.stops.at(-1)?.name;
    if (terminal && duplicates.some(other => other.stops.at(-1)?.name !== terminal)) {
      details.push(tr("終点：", "To: ") + terminal);
    } else if (distinguishing) details.push(tr("停車：", "Stops at: ") + distinguishing.name);
    else if (duplicates.length) {
      const index = route.variants.findIndex(other => other.signature === trip.signature);
      details.push(tr("停車数：","Stops: ") + trip.stops.length + " · " + tr("経路 ","Path ") + (index+1));
    }
    return {head, details};
  }
  function variantLabel(route, trip) {
    const {head, details} = variantCopy(route, trip);
    return [head, ...details].join(" · ");
  }

  function drawOverview() {
    overview.clearLayers();
    syncArea();
    const sources = new Set();
    if (!showNetwork) { networkCredits = sources; creditSources(); return; }
    const bounds = viewport();
    const unique = new Map();
    for (const feed of visibleFeeds()) {
      const dataset = installed.get(feed)?.data;
      if (!dataset) continue;
      const spatial = coverage(dataset);
      for (const [shapeId, owners] of spatial.ownersByShape) {
        if (!intersects(spatial.shapes.get(shapeId), bounds)) continue;
        const points = dataset.shapes.get(shapeId);
        const key = JSON.stringify(points);
        if (!unique.has(key)) unique.set(key, { points, owners: new Map() });
        for (const owner of owners) {
          const choice = {feed, ...owner};
          const id = keyOf(choice);
          if (!unique.get(key).owners.has(id)) unique.get(key).owners.set(id, choice);
        }
      }
    }
    for (const { points, owners } of unique.values()) {
      for (const choice of owners.values()) sources.add(choice.feed);
      const line = new Polyline(points, {
        pane: networkPane.name, color: "#426995", opacity: 1, weight: 5,
        bubblingMouseEvents: false, className: "transit-network-shape",
      });
      overview.addLayer(line);
      bindLine(line,points,owners);
    }
    networkCredits = sources;
    creditSources();
  }

  const stopMarkers = new Map();
  // Retain path membership across pans without mounting offscreen white dots.
  const pathStops = new Map(), tags = new Map();
  function tripFor(choice) {
    if (!choice) return;
    const trip = installed.get(choice.feed).data.routes[choice.routeIndex].variants[choice.variantIndex];
    return choice.stops ? {...trip, stops:choice.stops} : trip;
  }
  function focusedTrip() { return tripFor(focus()); }
  function uniqueVisit(choice, point) {
    if (!choice || !point) return null;
    const indices = [];
    tripFor(choice).stops.forEach((stop, index) => {
      if (locationKey(choice.feed, stop) === point) indices.push(index);
    });
    return indices.length === 1 ? indices[0] : null;
  }
  function targetFor(choice) {
    if (choice.stop) return [registerStop(choice.feed, choice.stop), choice.visitIndex];
    const {point, visit, focus} = state.current;
    return [point, focus === choiceKey(choice) ? visit : uniqueVisit(choice, point)];
  }

  function narrowTarget(choice) {
    const {point,visit,focus} = state.current;
    // Narrowing the focused path does not select its boarding visit again.
    // Keep an ambiguous repeated stop unassigned until a visit is chosen.
    if (choice.stop && focus === choiceKey(choice) && point &&
        choice.stops.some(stop => locationKey(choice.feed,stop) === point)) {
      return [point,visit];
    }
    return targetFor(choice);
  }

  // Include the outside gap exactly once, in the panel's own map coordinates.
  function mapSpace(map) {
    const frame = map?.getBoundingClientRect();
    if (!frame?.width || !frame.height) return null;
    const panel = map.querySelector(".tilia-side-panel:not(.tilia-side-panel-hidden)");
    const rect = panel?.getBoundingClientRect();
    let right = 0, bottom = 0;
    if (rect && rect.left < frame.right && rect.right > frame.left &&
        rect.top < frame.bottom && rect.bottom > frame.top) {
      if (panel.dataset.tiliaPanelLayout === "bottom") bottom = Math.min(frame.height,frame.bottom-rect.top);
      else right = Math.min(frame.width,frame.right-rect.left);
    }
    return {frame,right,bottom};
  }

  function geometry(choice) {
    const trip = tripFor(choice);
    return {shape:installed.get(choice.feed).data.shapes.get(trip.shapeId), stops:trip.stops};
  }

  function addFit(header, comparison) {
    const note = document.createElement("small");
    note.className = "transit-fit-note";
    note.setAttribute("role","status");
    const unavailable = tr("表示できる経路の位置情報がありません","No path coordinates available");
    const fit = panelAction("fit",tr("経路全体を表示","Show all paths"),() => {
      const space = mapSpace(header.closest(".leaflet-container"));
      const margin = 32;
      if (!space || space.frame.width-space.right <= 2*margin || space.frame.height-space.bottom <= 2*margin) {
        note.textContent = tr("地図の表示領域が足りません","Not enough map space");
        return;
      }
      const {bounds,missing,stopsOnly} = candidateExtent(selection().map(geometry));
      if (!bounds) {
        note.textContent = unavailable;
        fit.disabled = true;
        return;
      }
      context.map.fitBounds(bounds, {
        paddingTopLeft:[margin,margin],
        paddingBottomRight:[margin+space.right,margin+space.bottom],
        maxZoom:18, animate:false,
      });
      note.textContent = [
        missing && tr("位置を取得できる経路のみ表示","Showing paths with coordinates only"),
        stopsOnly && tr("形状のない経路は停留所の位置で表示","Using stops for paths without shapes"),
      ].filter(Boolean).join(" · ");
    });
    fit.classList.add("transit-fit");
    fit.dataset.transitFocus = "fit";
    fit.disabled = !comparison.some(choice => hasCoordinates(geometry(choice)));
    if (fit.disabled && comparison.length) note.textContent = unavailable;
    header.append(fit);
    header.after(note);
  }

  // Keep manual map movement unless the requested point is obscured.
  function showPoint(key, force = false) {
    const point = locations.get(key)?.stop.point;
    if (!point) return;
    const el = stopMarkers.get(key)?.marker.getElement();
    const map = el?.closest(".leaflet-container");
    const box = el?.getBoundingClientRect();
    const {frame,right,bottom} = mapSpace(map) ?? {};
    if (!force && box?.width && frame && box.top >= frame.top && box.bottom <= frame.bottom &&
        box.left >= frame.left && box.right <= frame.right) {
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (hit && map.contains(hit) && !hit.closest(".tilia-side-panel")) return;
    }
    let center = {lat:point[0], lng:point[1]};
    if (right || bottom) {
      const {zoom} = context.map.getViewport();
      const pixel = context.map.project(center, zoom);
      center = context.map.unproject({x:pixel.x + right/2, y:pixel.y + bottom/2}, zoom);
    }
    context.map.panTo(center, {animate:false});
  }

  function confirmPoint(point, visit, fromMap = false, toggle = true) {
    clearOffer();
    dismissPicker();
    capture();
    const previous = state.current;
    state = explore.selectStop(state, point, visit, toggle);
    if (fromMap) revealRoutes();
    const detached = key => key && !stopMarkers.get(key)?.path;
    if (detached(previous.point) || detached(state.current.point)) syncArea();
    if (previous.expanded !== state.current.expanded || !previous.origin) refresh();
    paintMarkers([previous.point, state.current.point]);
    // The visit selector can reduce the visible list after the user presses a row.
    highlight("manual");
    if (!fromMap && state.current.point) showPoint(point);
  }

  function searchFrom(point, visit, center) {
    capture();
    if (center) {
      state = explore.selectStop(state, point, visit, false);
      highlight(false);
      capture();
    }
    if (!explore.isOpenDeparture(state.current,point)) {
      const related = relatedAt(point);
      for (const {feed,stop} of related) registerStop(feed,stop);
      const choices = registerStopPaths(related,datasets(),registerPath);
      const capabilities = related.map(item => searchCapabilities(installed.get(item.feed).data));
      const limited = capabilities.some(item => item.limited);
      const representative = capabilities.some(item => item.representativeOnly);
      const origin = {kind:"stop", id:point, limited, representative, ...choices};
      update(explore.startComparison(state, origin));
    } else {
      paintMarkers();
      highlight("manual");
    }
    if (center) showPoint(point, true);
  }

  // A decorative halo never changes the radius used by mapHits.
  const halo = ["white","#ce5b0b"].map((color,i) => new CircleMarker([0,0], {
    pane:routePane.name, radius:12, weight:i ? 3 : 6, color, fill:false,
    interactive:false, className:"transit-check-ring",
  }));
  function paintMarkers(keys = stopMarkers.keys()) {
    const {point, visit} = state.current;
    const boarding = focus();
    const boardKey = explore.boardingVisit(state.current,boarding) !== null && locationKey(boarding.feed, boarding.stop);
    for (const key of keys) {
      if (!stopMarkers.has(key)) continue;
      const {marker, color, visits, tag, path} = stopMarkers.get(key);
      const chosen = point === key;
      // Leaflet chooses the pane renderer on add. Move only area stops
      // across panes, before styling the newly created SVG path.
      const pane = path || chosen ? routePane.name : areaPane.name;
      if (marker.options.pane !== pane) {
        group.removeLayer(marker);
        marker.options.pane = pane;
        group.addLayer(marker);
      }
      const board = boardKey === key;
      marker.setStyle({color:chosen ? "#7b3600" : color, fillColor:chosen ? "#ffd36a" : "#fff",
        weight:chosen || board ? 3 : 2});
      marker.getElement()?.classList.toggle("transit-board-point", board);
      marker.getElement()?.classList.toggle("transit-origin-point", state.current.origin?.id === key);
      const tooltip = marker.getTooltip();
      tag?.getElement()?.classList.toggle("transit-location-active",chosen);
      if (tooltip && visits.length) {
        const index = chosen && visit !== null ? visit : visits[0];
        if (tooltip.getContent() !== String(index + 1)) marker.setTooltipContent(String(index + 1));
        tooltip.getElement()?.classList.toggle("transit-ordinal-active", chosen);
      }
    }
    const checked = stopMarkers.get(point)?.marker;
    // Paint low priority first, then reserve label space in the opposite order.
    // The checked stop always wins. Other stops use their displayed visit.
    const priority = entry => entry.marker === checked ? Infinity : entry.visits[0];
    const numbered = [...stopMarkers.values()].filter(entry => entry.visits.length)
      .sort((a,b) => priority(a) - priority(b));
    for (const {marker} of numbered) marker.bringToFront();
    const labels = [];
    const zoom = context.map.getViewport().zoom;
    for (const {marker,stop} of numbered.reverse()) {
      const [lat,lng] = stop.point;
      const pixel = context.map.project({lat,lng},zoom);
      const crowded = labels.some(p => Math.hypot(pixel.x - p.x, pixel.y - p.y) < 11);
      marker.getTooltip().getElement()?.classList.toggle("is-crowded", crowded);
      if (!crowded) labels.push(pixel);
    }
    for (const ring of halo) {
      if (!checked) group.removeLayer(ring);
      else {
        ring.setLatLng(checked.getLatLng());
        if (!group.hasLayer(ring)) group.addLayer(ring);
        ring.bringToFront();
      }
    }
    checked?.bringToFront();
  }
  function bindLine(layer,points,owners,focused = false) {
    const line = {points,owners};
    hits.set(layer.getElement(),line);
    layer.on("click",event => mapInput(event,{line,focused}));
  }

  function compareLine(line, strokes, latlng) {
    const direct = [...line.owners.values()];
    if (!showNetwork) {
      // An explicitly selected line must not activate the rest of the network.
      const key = focus() && line.owners.has(keyOf(focus())) ? state.current.focus :
        state.current.paths.find(id => line.owners.has(keyOf(paths.get(id))));
      if (key) {
        capture();
        update(explore.focusChoice(state,key,true,...targetFor(paths.get(key))));
        revealRoutes();
        highlight("manual");
      }
      return;
    }
    const all = new Map(datasets());
    const visible = new Map([...all].filter(([feed]) => visibleFeeds().includes(feed)));
    const click = [latlng.lat,latlng.lng];
    const result = nearbyPaths(click,line.points,direct,visible,pathOwners(strokes),20,all);
    const comparison = [...result.direct,...result.nearby];
    const keys = comparison.map(registerPath);
    const prior = focus();
    const active = prior && line.owners.has(keyOf(prior)) ? keyOf(prior) : keys[0];
    const occupied = new Set();
    for (const item of comparison) {
      let index = palette.indexOf(colorOf(item));
      if (occupied.has(index) && occupied.size < palette.length) {
        index = palette.findIndex((_, n) => !occupied.has(n));
        compareColors.set(keyOf(item), index);
      }
      occupied.add(index);
    }
    const overlap = result.overlap.map(registerPath);
    const feeds = [...visible.keys()].map(feed=>feed.staticUrl);
    const origin = {kind:"line",id:JSON.stringify([keys,result.direct.length,overlap,feeds]),
      click, center:result.center, feeds, direct:result.direct.length, overlap};
    capture();
    const next = explore.startComparison(state,origin,keys,active);
    if (next === state) {
      const changed = active !== state.current.focus;
      update({...state,current:{...state.current,origin,focus:active,
        point:null,visit:null,detail:changed ? null : state.current.detail}});
    } else update(next);
    revealRoutes();
  }

  function resolveInput(event,latlng,direct,vehicles) {
    const {points,strokes} = mapHits(event,direct,stopMarkers,hits);
    if (!direct && !points.length) strokes.length = 0;
    if (!points.length && !strokes.length && vehicles.length !== 1) return false;
    dismissMapMenu();
    if (points.length > 1 && points.some(p => !p.entry.directions.length)) {
      const locationsHere = points.map(({key}) => locations.get(key));
      const {departures} = boardingChoices(locationsHere,datasets());
      for (const {feed,stop,headsign,next} of departures) {
        const entry = stopMarkers.get(locationKey(feed,stop));
        const direction = headsign || next.name;
        if (!entry.path && !entry.directions.includes(direction)) entry.directions.push(direction);
      }
    }
    const options = points.map(({key,entry}) => {
      const {feed,stop} = locations.get(key);
      const position = stop.platformCode && tr("乗り場 ","Platform ")+stop.platformCode;
      const directions = [...new Set(entry.directions)].filter(Boolean);
      return {label:[stop.name,feed.label,position,stop.stopId,...directions.slice(0,2)].filter(Boolean).join(" · "),
        run:() => confirmPoint(key,entry.visits.length === 1 ? entry.visits[0] : null,true)};
    });
    const line = strokes[0];
    const path = line && {label:showNetwork ? tr("同じ位置の経路を比較","Compare paths here") :
      tr("表示中の経路を確認","Check displayed path"),run:() => compareLine(line,strokes,latlng)};
    if (path) options.push(path);
    options.push(...vehicles);
    // The focused stroke can cover a white comparison stop. Treat a hit inside
    // its disk as a marker click, without extending that priority to touch slop.
    const nearest = points[0];
    if (direct?.focused && nearest?.entry.path && !nearest.entry.visits.length &&
        nearest.distance <= nearest.entry.marker.getRadius()) {
      direct = {point:nearest.key};
    }
    // Ambiguous stops need a decision before any exploration state changes.
    if ((!direct?.line && !direct?.vehicle && points.length > 1) || (vehicles.length > 1 && !direct?.line && !direct?.point)) {
      revealRoutes();
      offer(options,true);
      return true;
    }
    const primary = direct?.vehicle ? vehicles[0] : direct?.line ? path : options[0];
    primary.run();
    const others = options.filter(item=>item !== primary);
    if (others.length) {
      revealRoutes();
      offer(others,false);
    }
    return true;
  }

  function addMarker(key,entry) {
    const {stop,visits,path} = entry;
    const marker = new CircleMarker(stop.point, {
      pane:path || state.current.point === key ? routePane.name : areaPane.name,
      radius:visits.length ? 8 : path ? 5 : 6, fillOpacity:1,
      bubblingPointerEvents:false, bubblingMouseEvents:false,
      className:visits.length ? "static-transit-stop" : path ? "transit-compared-stop" : "transit-area-stop",
    });
    entry.marker = marker;
    marker.on("click", event => mapInput(event,{point:key}));
    if (visits.length) marker.bindTooltip(String(visits[0]+1), {
      permanent:true, opacity:1, direction:"center", className:"transit-stop-ordinal", interactive:false,
    });
    group.addLayer(marker);
    // Keep the physical sign independent of the visit number on the same stop.
    if (tags.has(key)) {
      entry.tag = new Tooltip({permanent:true,interactive:false,direction:"top",
        offset:[0,-10],className:"transit-location-tag",opacity:1})
        .setLatLng(stop.point).setContent(stopPlate(tags.get(key)));
      group.addLayer(entry.tag);
    }
  }
  function syncArea() {
    const wanted = new Set();
    const bounds = viewport();
    const {point,origin} = state.current;
    for (const [key,entry] of pathStops) {
      if (!entry.visits.length && key !== point && key !== origin?.id && bounds && !inside(entry.stop.point,bounds)) continue;
      wanted.add(key);
      if (!stopMarkers.has(key)) {
        stopMarkers.set(key,entry);
        addMarker(key,entry);
      }
    }
    areaCredits = new Set();
    function include(feed,stop) {
      if (!stop.point) return;
      const key = registerStop(feed,stop);
      wanted.add(key);
      areaCredits.add(feed);
      if (!stopMarkers.has(key)) {
        const entry = {stop,visits:[],directions:[],color:"#426995"};
        stopMarkers.set(key,entry);
        addMarker(key,entry);
      }
    }
    if (showNetwork && bounds && context.map.getViewport().zoom >= 16) {
      for (const feed of visibleFeeds()) {
        const dataset = installed.get(feed)?.data;
        if (!dataset) continue;
        for (const stop of visitedStops(dataset)) if (stop.point && inside(stop.point,bounds)) include(feed,stop);
      }
    }
    for (const key of [point,origin?.kind === "stop" && origin.id]) {
      const location = locations.get(key);
      if (location) include(location.feed,location.stop);
    }
    for (const [key,entry] of stopMarkers) {
      if (wanted.has(key)) continue;
      if (entry.tag) group.removeLayer(entry.tag);
      group.removeLayer(entry.marker);
      entry.marker = null;
      stopMarkers.delete(key);
    }
    // Compared stops can enter the viewport after the focused path was drawn.
    group.eachLayer(layer => {
      if (layer.options.className === "static-transit-shape") layer.bringToFront();
    });
    paintMarkers(wanted);
    creditSources();
  }

  function draw() {
    for (const {marker,tag} of stopMarkers.values()) {
      tag?.getElement()?.classList.remove("transit-location-active");
      tag?.setOpacity(0);
      marker.getTooltip()?.getElement()?.classList.remove("transit-ordinal-active");
      marker.getTooltip()?.setOpacity(0);
    }
    stopMarkers.clear();
    pathStops.clear();
    tags.clear();
    group.clearLayers();
    const sources = new Set(), lines = new Map();
    const active = focus();
    function include(feed, stop, choice, index, direction) {
      if (!stop.point) return;
      const key = registerStop(feed, stop);
      sources.add(feed);
      if (!pathStops.has(key)) pathStops.set(key, {stop, path:true, visits:[], directions:[], color:"#526572"});
      const entry = pathStops.get(key);
      entry.directions.push(direction);
      entry.color = colorOf(choice);
      if (choice && choice === active) entry.visits.push(index);
    }
    function drawPath(choice) {
      const trip = tripFor(choice);
      const line = installed.get(choice.feed).data.shapes.get(trip.shapeId);
      if (line?.length >= 2) {
        const key = JSON.stringify(line);
        if (!lines.has(key)) lines.set(key,{points:line,owners:new Map()});
        const entry = lines.get(key);
        entry.owners.set(keyOf(choice),{feed:choice.feed,routeIndex:choice.routeIndex,variantIndex:choice.variantIndex});
        entry.choice = choice;
        sources.add(choice.feed);
      }
      trip.stops.forEach((stop,index) => include(choice.feed,stop,choice,index,stop.stopHeadsign || trip.headsign));
    }
    for (const choice of selection()) if (choice !== active) drawPath(choice);
    if (active) drawPath(active);
    for (const {points,owners,choice} of [...lines.values()].sort((a,b) => (a.choice===active)-(b.choice===active))) {
      const layer = new Polyline(points, {pane:routePane.name,color:colorOf(choice),weight:5,
        bubblingPointerEvents:false,bubblingMouseEvents:false,
        ...(choice===active ? {className:"static-transit-shape"} :
          {opacity:.8,dashArray:"7 5",className:"transit-compared-shape"})});
      group.addLayer(layer);
      bindLine(layer,points,owners,choice === active);
    }
    const origin = state.current.origin;
    if (origin?.kind === "stop") {
      relatedAt(origin.id).forEach(item => {
        tags.set(locationKey(item.feed,item.stop),pointLabel(item));
      });
    }
    syncArea();
    selectionCredits = sources;
    creditSources();
  }

  let next, selectedVehicle;
  const tripIndexes = new WeakMap();
  function tripMatch(feed, record) {
    if (!record?.tripId || (record.relationship !== undefined && record.relationship !== 0)) return null;
    const dataset = installed.get(feed)?.data;
    const signature = dataset?.trips.get(record.tripId);
    if (!signature) return null;
    if (!tripIndexes.has(dataset)) {
      const index = new Map();
      dataset.routes.forEach((route, routeIndex) => route.variants.forEach((trip, variantIndex) => {
        index.set(trip.signature, { route, trip, routeIndex, variantIndex });
      }));
      tripIndexes.set(dataset, index);
    }
    const match = tripIndexes.get(dataset).get(signature);
    if (!match || record.routeId && record.routeId !== match.route.id) return null;
    return {dataset, ...match};
  }
  function vehicleVisit(feed, record) {
    const match = tripMatch(feed, record);
    if (!match) return null;
    const {dataset, trip} = match;
    let visit, previous;
    const status = record.status ?? 2;
    if ([0, 1, 2].includes(status) && record.stopId && Number.isInteger(record.sequence)) {
      const visits = dataset.tripVisits?.get(record.tripId);
      if (visits) {
        const choices = [];
        let previousSequence = -1, previousCount = 0;
        for (let i = 0; i < visits.length; i += 2) {
          const sequence = visits[i], stop = dataset.stopDirectory[visits[i + 1]];
          if (sequence === record.sequence) choices.push(stop);
          else if (sequence < record.sequence && sequence >= previousSequence) {
            previousCount = sequence === previousSequence ? previousCount + 1 : 1;
            previousSequence = sequence;
            previous = stop;
          }
        }
        if (choices.length === 1 && choices[0]?.stopId === record.stopId) visit = choices[0];
        if (previousCount !== 1) previous = undefined;
      } else if (record.tripId === trip.tripId) {
        // A prior cached dataset has only the representative trip's exact visits.
        const index = trip.stops.findIndex(stop => stop.sequence === record.sequence && stop.stopId === record.stopId);
        visit = trip.stops[index];
        previous = trip.stops[index - 1];
      }
    }
    return { ...match, visit, previous, stopped: status === 1 };
  }
  function stopFor(record) {
    const focused = focus();
    if (!focused || record?.feed !== focused.feed) return;
    const match = vehicleVisit(record.feed, record);
    if (!match?.visit || match.stopped || match.routeIndex !== focused.routeIndex || match.variantIndex !== focused.variantIndex) return;
    return focusedTrip()?.stops.find(stop => stop.sequence === record.sequence && stop.stopId === match.visit.stopId);
  }
  let highlight = () => {};
  function observeVehicle(record, explicit) {
    selectedVehicle = record;
    next = stopFor(record);
    highlight(explicit ? "live" : false);
  }

  let panelSection;
  const clampedScroll = new WeakMap();
  function mount(container, controls, scope, openData, actions, compact) {
    const bottom = compact.matches;
    const section = document.createElement("section");
    container.prepend(section);
    let previousFocus, inspection, picker;
    const resizePicker = () => {
      const viewport = window.visualViewport;
      if (!viewport || !picker) return;
      const covered = Math.max(0,window.innerHeight - viewport.height - viewport.offsetTop);
      container.closest(".tilia-side-panel")?.style.setProperty("--transit-keyboard",covered+"px");
    };
    window.visualViewport?.addEventListener("resize",resizePicker,{signal:scope.signal});
    function dismiss(kind) {
      const settings = section.querySelector(".transit-change[open]");
      if (!kind && settings) {
        settings.open = false;
        const network = settings.querySelector(".transit-network-control");
        if (network) section.querySelector(".transit-home > div")?.prepend(network);
        actions.lastElementChild?.setAttribute("aria-expanded","false");
      }
      if (!picker || (kind && kind !== picker.kind)) return false;
      picker.root.remove();
      container.closest(".tilia-side-panel")?.style.removeProperty("--transit-keyboard");
      picker = null;
      reposition();
      return true;
    }
    dismissPicker = dismiss;
    let alternative;
    clearOffer = () => { alternative?.remove(); alternative = null; };
    offer = (options, immediate) => {
      clearOffer();
      function open() {
        save();
        dismiss();
        const root = document.createElement("section");
        root.className = "transit-picker";
        const bar = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = tr("同じ位置の候補","Options here");
        const cancel = () => { dismiss(); alternative?.focus({preventScroll:true}); };
        bar.append(title,action(tr("キャンセル","Cancel"),cancel));
        const list = document.createElement("div");
        list.className = "transit-picker-list";
        for (const item of options) list.append(action(item.label, () => {
          dismiss();
          clearOffer();
          item.run();
        }));
        root.append(bar,list);
        root.onkeydown = event => {
          if (event.key === "Escape") { event.stopPropagation(); cancel(); }
        };
        picker = {root,kind:"map"};
        section.after(root);
        list.firstChild.focus({preventScroll:true});
      }
      if (immediate) open();
      else {
        alternative = action(tr("同じ位置の候補","Other options here")+" ("+options.length+")",open);
        alternative.className = "transit-alternative";
        section.before(alternative);
      }
    };
    function openPicker(trigger, related) {
      clearOffer();
      save();
      dismiss();
      const {lat,lng} = context.map.getViewport().center;
      picker = stopPicker({
        tr, pointLabel, memory:related ? {} : nameMemory, related, datasets:datasets(), center:[lat,lng],
        visible:feed => visibleFeeds().includes(feed),
        cancel() { dismiss(); trigger.focus({preventScroll:true}); },
        choose(feed,stop) {
          const key = registerStop(feed,stop);
          confirmPoint(key,uniqueVisit(focus(),key),false,false);
          inspection?.querySelector("button")?.focus({preventScroll:true});
        },
      });
      section.after(picker.root);
      picker.show();
      resizePicker();
    }
    panelSection = section;
    function save() {
      // The media query has already restyled the outgoing panel before its
      // change event. Never replace the last stable anchor with that layout.
      if (bottom !== compact.matches) return;
      const position = readPosition(section);
      if (position) state = explore.rememberPosition(state, position);
    }
    function reposition() {
      if (container.hidden || !section.clientHeight) return;
      sizeHeading();
      if (!applyPosition(section, state.current.position)) paint("manual");
    }
    function action(text, run) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.onclick = run;
      return button;
    }
    function begin(point, visit, center) {
      searchFrom(point, visit, center);
      section.querySelector(".transit-search-title")?.focus({preventScroll:true});
    }
    function paintInspection() {
      if (!inspection) return;
      const {point, visit} = state.current;
      const location = locations.get(point);
      const identity = JSON.stringify([point,visit,state.current.focus,state.current.origin?.id]);
      if (inspection.dataset.identity === identity) return;
      inspection.dataset.identity = identity;
      inspection.replaceChildren();
      inspection.hidden = !location;
      if (!location) return;
      const {stop} = location;
      const {origin,single} = state.current;
      const same = origin?.kind === "stop" && point === origin.id;
      const display = pointLabel(location);
      const order = visit === null ? "" : tr((visit+1)+"番目","Stop "+(visit+1));
      const target = [stop.name,display,order].filter(Boolean).join(" · ");
      const name = same ? document.createElement("span") : action("", () => openPicker(name,relatedAt(point)));
      name.className = "transit-related";
      inspection.classList.toggle("is-point",!origin);
      if (!origin) {
        name.append(stopSearchTitle(tr("確認中 ","Checking "),stop.name),stopPlate(display));
      } else if (same) {
        name.textContent = order || tr("周辺の乗り場を含む","Includes nearby stops");
      } else {
        const text = document.createElement("span");
        text.textContent = stop.name;
        name.append(text);
        const detail = document.createElement("small");
        detail.append(stopPlate(display),order);
        name.append(detail);
      }
      if (!same) {
        name.title = tr("関連地点を確認 · ","Related stops · ") + target;
        name.setAttribute("aria-label",name.title);
      }
      const map = panelAction("center",tr(target+" を中心に移動","Center on "+target), () => showPoint(point,true));
      map.disabled = !stop.point;
      inspection.append(name,map);
      if (stop.point) {
        const zoom = action("＋", () => {
          context.map.setView(stop.point,Math.max(17,context.map.getViewport().zoom + 1),{animate:false});
          showPoint(point,true);
        });
        zoom.title = tr("地点を拡大 · ","Zoom to stop · ")+target;
        zoom.setAttribute("aria-label",zoom.title);
        inspection.append(zoom);
      }
      if (!same || single) {
        const search = action(same ? tr("再探索","Search again") : tr("ここからの経路","Paths from here"),
          () => begin(point, state.current.visit, true));
        search.className = "transit-restart";
        search.dataset.transitFocus = JSON.stringify(["restart",point,visit]);
        inspection.append(search);
      }
      const visits = stopMarkers.get(point)?.visits ?? [];
      const candidates = selection();
      const others = candidates.filter(choice => choice !== focus() && choice.feed === location.feed &&
        tripFor(choice).stops.some(s => s.stopId === stop.stopId));
      if (!visits.length && others.length && focus()) {
        const field = document.createElement("select");
        const label = tr("この地点を通る比較中の経路","Compared paths through this stop");
        field.setAttribute("aria-label",label);
        field.add(new Option(label,""));
        for (const choice of others) {
          const route = installed.get(choice.feed).data.routes[choice.routeIndex];
          const end = state.current.role === "terminal" && terminalLabel(choice,candidates,tr);
          const description = end ? [end.head,...end.details,pointLabel(choice)].join(" · ") :
            variantLabel(route,tripFor(choice));
          field.add(new Option(route.label+" · "+description,choiceKey(choice)));
        }
        field.onchange = () => {
          const item = [...section.querySelectorAll(".transit-compare-item")].find(el => el.dataset.path === field.value);
          item?.querySelector(".transit-compare-stops").click();
        };
        inspection.append(field);
      }
      if (visits.length > 1) {
        const field = document.createElement("select");
        field.dataset.transitFocus = JSON.stringify(["visit",point]);
        field.setAttribute("aria-label", tr("訪問を選択","Choose visit"));
        field.add(new Option(tr("訪問を選択","Choose visit"),""));
        visits.forEach((index,i) => {
          const next = focusedTrip().stops[index+1];
          field.add(new Option(tr((i+1)+"回目", "Visit "+(i+1)) + " · " +
            (next ? tr("次は","Next: ")+next.name : tr("終点","Terminus")),String(index)));
        });
        field.value = visit === null ? "" : String(visit);
        field.onchange = () => {
          if (field.value === "") return;
          // Repainting visit labels replaces this select. Only restore its own focus.
          const hadFocus = document.activeElement === field;
          confirmPoint(point,Number(field.value),true);
          if (hadFocus && state.current.point === point) {
            inspection.querySelector("select")?.focus({preventScroll:true});
          }
        };
        inspection.append(field);
      }
    }
    // A pinned heading must leave room for at least one stop.
    const sizeHeading = () => {
      const row = section.querySelector(".transit-compare-row.is-expanded");
      const height = row?.closest("ul").clientHeight;
      if (height) row.classList.toggle("is-unpinned",row.offsetHeight+48 > height);
    };
    const headingObserver = new ResizeObserver(sizeHeading);
    scope.defer(() => headingObserver.disconnect());
    function render() {
      headingObserver.disconnect();
      section.className = "transit-routes-body";
      const settingsOpen = section.querySelector(".transit-change")?.open;
      const active = focus();
      const current = state.current.focus;
      const {origin, expanded:compareExpanded, single} = state.current;
      const search = origin?.kind === "stop";
      const terminal = state.current.role === "terminal";
      const comparison = selection();
      const comparing = !single && (search || comparison.length > 1);
      const dataFeed = active?.feed ?? main;
      const data = installed.get(dataFeed)?.data;
      const selected = active ? active.routeIndex + 1 : 0;
      const variant = active?.variantIndex ?? 0;
      const samePath = previousFocus === current;
      previousFocus = current;
      actions.replaceChildren();
      section.replaceChildren();
      if (resetNotice) {
        const notice = document.createElement("p");
        notice.setAttribute("role","status");
        notice.textContent = tr("データ変更のため探索をリセットしました。","Exploration reset after a dataset change.");
        section.append(notice);
      }
      refreshArea = () => {};
      renderData();
      loadButton.disabled = pending;

      const settings = document.createElement("div");
      settings.className = "transit-route-settings";
      const change = document.createElement("details");
      change.className = "transit-change";
      const summary = document.createElement("summary");
      summary.textContent = tr("‹ 戻る","‹ Back");
      change.append(summary, settings);
      change.open = samePath && !!settingsOpen;
      const tools = panelAction("tools",tr("探索と表示","Explore and display"), () => {
        if (change.open) closeTools();
        else showTools(tools);
      });
      let caller = tools;
      function showTools(trigger) {
        save();
        caller = trigger;
        settings.prepend(networkLabel);
        change.open = true;
        tools.setAttribute("aria-expanded","true");
        summary.focus();
      }
      function closeTools() {
        section.querySelector(".transit-home > div")?.prepend(networkLabel);
        change.open = false;
        tools.setAttribute("aria-expanded","false");
        reposition();
        caller.focus({preventScroll:true});
      }
      tools.setAttribute("aria-expanded",String(change.open));
      summary.onclick = e => { e.preventDefault(); closeTools(); };
      change.onkeydown = e => {
        if (e.key === "Escape") { e.stopPropagation(); closeTools(); }
      };
      const mainLabel = document.createElement("label");
      mainLabel.className = "transit-field";
      mainLabel.textContent = tr("メインの路線データ ", "Main route data ");
      const mainChoice = document.createElement("select");
      for (const feed of feeds.filter(feed => installed.has(feed))) mainChoice.add(new Option(feed.label, feed.staticUrl));
      mainChoice.value = main?.staticUrl ?? "";
      mainChoice.onchange = () => selectMain(feeds.find(feed => feed.staticUrl === mainChoice.value));
      mainChoice.className = "tilia-control-select";
      mainLabel.append(mainChoice);
      if (main && installed.size > 1) settings.append(mainLabel);
      else if (main) {
        const provider = document.createElement("small");
        provider.textContent = main.label;
        settings.append(provider);
      }
      if (!data) {
        const intro = document.createElement("button");
        intro.type = "button";
        intro.textContent = tr("データタブを開く", "Open the Data tab");
        intro.onclick = openData;
        intro.className = "tilia-control-button";
        const guide = document.createElement("p");
        guide.textContent = main ? tr("データタブから路線データを修復してください。", "Repair the dataset in Data.") :
          tr("路線データを追加すると、地図から近くの路線を探せます。", "Add route data to explore nearby routes on the map.");
        if (main) section.append(settings);
        section.append(guide, intro);
        return;
      }
      const networkLabel = document.createElement("label");
      networkLabel.className = "transit-network-control";
      const network = document.createElement("input");
      network.type = "checkbox";
      network.checked = showNetwork;
      network.onchange = () => {
        save();
        dismissMapMenu();
        showNetwork = network.checked;
        drawOverview();
        onChange();
        render();
        section.querySelector(".transit-network-control input")?.focus();
      };
      networkLabel.append(network, tr("このエリアの路線・停留所を表示", "Show routes and stops in this area"));
      settings.prepend(networkLabel);
      const find = panelAction("search",tr("停留所名で探す","Find a stop by name"), () => {
        if (change.open) closeTools();
        openPicker(find);
      });
      find.classList.add("transit-find");
      find.dataset.transitFocus = "find";
      tools.dataset.transitFocus = "tools";
      actions.append(find,tools);
      const hint = document.createElement("p");
      hint.className = "transit-explore-hint";
      section.append(change);
      if (origin || state.current.point) settings.append(action(tr("選択を解除","Clear selection"),clearSelection));
      if (!origin && !state.current.point) {
        const home = document.createElement("div");
        home.className = "transit-home";
        const card = document.createElement("div");
        card.append(networkLabel,networkGuide(tr),hint);
        const lookup = action(tr("バス停検索","Search stops"),()=>openPicker(lookup));
        const routes = action(tr("系統から探す","Browse routes"),()=>{
          showTools(routes);
          settings.querySelector(".transit-route-select")?.focus();
        });
        if (change.open) settings.prepend(networkLabel);
        lookup.prepend(panelIcon("search"));
        routes.prepend(panelIcon("bus"));
        home.append(card,lookup,routes);
        section.append(home);
      }
      const nearbySection = document.createElement("div");
      settings.append(nearbySection);
      refreshArea = () => {
        hint.hidden = !showNetwork || context.map.getViewport().zoom >= 16;
        hint.textContent = tr("拡大するとバス停を表示","Zoom in to see stops");
        const wasOpen = nearbySection.querySelector("details")?.open;
        nearbySection.replaceChildren();
        const nearby = feeds.filter(feed => feed !== main &&
          (overlays.has(feed) || inArea(installed.get(feed)?.data, viewport())));
        if (!nearby.length) return;
        const more = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = tr("このエリアに追加できる路線データ：", "Additional route datasets: ") +
          nearby.filter(feed => !overlays.has(feed)).length + (ja ? "件" : "");
        more.append(summary);
        for (const feed of nearby) {
          const label = document.createElement("label");
          const field = document.createElement("input");
          field.type = "checkbox";
          field.checked = overlays.has(feed);
          field.onchange = () => {
            if (field.checked) overlays.add(feed);
            else overlays.delete(feed);
            drawOverview();
            onChange();
            summary.textContent = tr("このエリアに追加できる路線データ：", "Additional route datasets: ") +
              nearby.filter(feed => !overlays.has(feed)).length + (ja ? "件" : "");
          };
          label.append(field, feed.label);
          more.append(label);
        }
        nearbySection.append(more);
        more.open = !!wasOpen;
      };
      refreshArea();
      section.classList.toggle("has-comparison", comparing);
      if (dataFeed !== main && !search) {
        const focus = document.createElement("p");
        focus.textContent = tr("選択中のデータ：", "Focused dataset: ") + dataFeed.label;
        settings.append(focus);
      }
      function select(label, items, index, changed) {
        const wrapper = document.createElement("label");
        wrapper.textContent = label;
        wrapper.className = "transit-field";
        const field = document.createElement("select");
        items.forEach((item, i) => field.add(new Option(item, label === tr("行先・経路", "Destination / path") ? String(i) : item)));
        field.selectedIndex = index;
        field.onchange = () => {
          const next = field.selectedIndex;
          changed(next);
          actions.lastElementChild?.focus();
        };
        field.className = "tilia-control-select transit-route-select";
        wrapper.append(field);
        settings.append(wrapper);
        return field;
      }
      select(tr("系統", "Route"), [tr("なし", "None"), ...data.routes.map(r => r.label)], selected, i => {
        if (i) startRoute({feed:dataFeed,routeIndex:i-1,variantIndex:0});
        else clearSelection();
      });
      const previous = state.history.at(-1);
      function changeRole(role) {
        if (role === state.current.role) return;
        save();
        update(explore.switchRole(state,role));
        restoreControl(section,"role-"+role);
      }
      let destination;
      if (previous || origin) {
        const header = document.createElement("h3");
        header.tabIndex = -1;
        header.className = "transit-search-title";
        if (previous) {
          const prior = paths.get(previous.focus);
          const target = locations.get(previous.origin?.id)?.stop.name ??
            (prior && installed.get(prior.feed).data.routes[prior.routeIndex].label) ??
            locations.get(previous.point)?.stop.name;
          const returning = single && previous.paths.length > 1 && origin === previous.origin && state.current.role === previous.role;
          const otherSide = search && origin === previous.origin && previous.role !== state.current.role;
          const backName = otherSide ? (terminal ? tr("出発に戻る","Back to departures") : tr("終点に戻る","Back to terminating paths")) :
            returning ? tr("比較に戻る","Back to comparison") : tr("戻る","Back");
          const back = action(backName, () => {
            update(explore.restore(state));
            if (restoreControl(section,otherSide ? "role-"+previous.role : state.current.position?.control)) return;
            const fallback = section.querySelector(".transit-route-focus[aria-pressed=true], .transit-search-title, .transit-stop-rail");
            fallback?.focus({preventScroll:true});
          });
          back.className = "transit-back";
          back.dataset.transitFocus = "back";
          back.title = returning || otherSide ? back.textContent : target ? tr(target + "に戻る","Back to " + target) : tr("前の探索に戻る","Back to previous search");
          back.setAttribute("aria-label",back.title);
          if ((returning || otherSide) && !ja) back.textContent = "Back";
          actions.prepend(back);
        }
        if (search) {
          const source = locations.get(origin.id);
          const name = source.stop.name;
          const detail = action("", () => openPicker(detail,relatedAt(origin.id)));
          detail.className = "transit-origin-detail";
          detail.dataset.transitFocus = "origin";
          detail.title = tr("起点の関連地点","Related stops at origin")+" · "+name;
          detail.append(stopSearchTitle(tr("停留所：","Stop: "),name),stopPlate(pointLabel(source)));
          const modes = document.createElement("span");
          modes.className = "transit-path-modes";
          modes.setAttribute("role","group");
          modes.setAttribute("aria-label",tr("バス停と経路の関係","Paths at this stop"));
          for (const [role,label,hint] of [
            ["departure",tr("出発","From"),tr("ここから乗る","Board here")],
            ["terminal",tr("終点","To"),tr("ここが終点","Ending here")],
          ]) {
            const button = action(label, () => changeRole(role));
            button.dataset.transitFocus = "role-"+role;
            button.setAttribute("aria-pressed",String(state.current.role === role));
            button.title = hint+" · "+explore.stopPaths(origin,role).length;
            modes.append(button);
          }
          header.append(detail,modes);
          const title = terminal ? tr("停留所："+name+"が終点","Ending at "+name) : tr("停留所："+name+"から","From "+name);
          header.setAttribute("aria-label",title+" · "+pointLabel(source));
        } else if (origin) {
          const road = origin.kind === "line" || origin.kind === "screen";
          if (road) {
            const title = document.createElement("span");
            title.textContent = tr("道路上の経路","Paths on this road");
            const note = document.createElement("small");
            note.textContent = tr("乗車地点未指定","No boarding stop selected");
            title.append(note);
            header.append(panelIcon("route"),title);
          } else {
            const edit = action("", () => {
              showTools(edit);
              destination.focus();
            });
            const label = tr("系統 ","Route ")+data.routes[active.routeIndex].label;
            edit.title = label+tr(" · 行先・経路を変更"," · Change destination or path");
            edit.setAttribute("aria-label",edit.title);
            edit.append(panelIcon("bus"),label," ›");
            header.append(edit);
          }
        }
        if (origin) {
          section.prepend(header);
          addFit(header,comparison);
        }
      }
      inspection = document.createElement("div");
      inspection.className = "transit-inspection";
      section.append(inspection);
      paintInspection();

      if (search && origin.limited) {
        const note = document.createElement("details");
        note.className = "transit-limits";
        const summary = document.createElement("summary");
        summary.textContent = tr("旧データ・条件要確認","Old data · check conditions");
        note.append(summary);
        if (origin.representative) note.append(tr("代表便のみ。","Representative trips only. "));
        note.append(tr("情報が不足しています。データタブから更新できます。","Incomplete data. Update in Data."));
        section.append(note);
      }
      if (origin?.overlap?.length && !single) {
        const overlap = action(tr("画面上で重なる別経路 ","Other paths overlapping on screen ") + origin.overlap.length, () => {
          save();
          update(explore.startComparison(state,{kind:"screen",id:JSON.stringify(origin.overlap)},
            origin.overlap,origin.overlap[0]));
        });
        overlap.className = "transit-screen-only";
        section.append(overlap);
      }
      // A narrowed path needs the same distinguishing copy as in comparison.
      const full = search ? explore.stopPaths(origin,state.current.role) : previous?.paths;
      const peers = single && full ? full.map(key => paths.get(key)) : comparison;
      const multipleFeeds = new Set(peers.map(c => c.feed)).size > 1;
      const multipleAgencies = new Set(peers.map(c =>
        installed.get(c.feed).data.routes[c.routeIndex].agencyId)).size > 1;
      function headingFor(choice, onFocus) {
        const route = installed.get(choice.feed).data.routes[choice.routeIndex];
        const trip = tripFor(choice);
        const label = !choice.stop ? variantCopy(route,trip) : terminal ?
          terminalLabel(choice,peers,tr) : departureLabel(choice,peers,tr);
        if (state.current.role === "departure" && trip.headsign && trip.headsign !== choice.headsign) {
          label.details.push(tr("便の行先 ","Trip: ")+trip.headsign);
        }
        const provider = [(multipleFeeds || choice.feed !== main) && choice.feed.label,
          multipleAgencies && (route.agencyName || route.agencyId || route.id)].filter(Boolean).join(" · ");
        const title = [route.label,label.head,...label.details,provider,choice.stop && pointLabel(choice)].filter(Boolean).join(" · ");
        const {row,body} = pathHeading(route.label,label,colorOf(choice),provider,choiceKey(choice) === current,onFocus);
        if (onFocus) body.dataset.transitFocus = JSON.stringify([choiceKey(choice),"focus"]);
        body.title = title;
        if (onFocus) body.setAttribute("aria-label",title);
        return {row,title};
      }
      let shapeNote;
      if (!comparing) {
        const route = data.routes[selected - 1];
        if (!route) return;
        const trip = focusedTrip();
        destination = select(tr("行先・経路", "Destination / path"), route.variants.map(t => variantLabel(route, t)), variant,
          i => startRoute({feed:dataFeed,routeIndex:selected-1,variantIndex:i}));
        if (!(data.shapes.get(trip.shapeId)?.length >= 2)) {
          const note = document.createElement("p");
          note.textContent = tr("経路形状なし。停留所のみ表示します。", "No shape available. Showing scheduled stops only.");
          note.className = "transit-note";
          if (search) shapeNote = note;
          else section.append(note);
        }
      }
      function singleHeading(trip) {
        const {row,title} = headingFor(active);
        row.classList.add("transit-single-heading");
        const info = panelAction("info",tr("経路の詳細 ","Path details ")+title, () => {
          save();
          const root = document.createElement("section");
          root.className = "transit-picker transit-path-info";
          const close = () => { dismiss(); info.focus({preventScroll:true}); };
          const done = action(tr("‹ 戻る","‹ Back"),close);
          root.append(done);
          for (const text of [title,active.feed.label,trip.stops[0]?.name+" → "+trip.stops.at(-1)?.name,
            trip.shapeId && tr("形状ID ","Shape ID ")+trip.shapeId,
            tr("登録データ上の経路。運行日は未確認です。","Static path. Service dates not checked.")]) {
            if (!text) continue;
            const line = document.createElement("p");
            line.textContent = text;
            root.append(line);
          }
          root.onkeydown = event => {
            if (event.key === "Escape") { event.stopPropagation(); close(); }
          };
          picker = {root,kind:"info"};
          section.after(root);
          done.focus();
        });
        row.append(info);
        return row;
      }
      // Stop searches retain the same place group even with a single filtered path.
      if (comparing || search) {
        const legend = document.createElement("ul");
        legend.className = "transit-comparison";
        if (search) legend.classList.add(terminal ? "transit-terminals" : "transit-departures");
        if (search && !comparison.length) {
          const empty = document.createElement("li");
          empty.className = "transit-empty-paths";
          empty.setAttribute("role","status");
          empty.textContent = terminal ? tr("ここが終点の経路はありません","No paths end here") :
            tr("ここから乗れる経路はありません","No boarding paths here");
          const other = terminal ? "departure" : "terminal";
          if (explore.stopPaths(origin,other).length) {
            empty.append(action(terminal ? tr("出発する経路","Departures") : tr("ここが終点の経路","Paths ending here"),
              () => changeRole(other)));
          }
          legend.append(empty);
        }
        legend.setAttribute("aria-label", single ? tr("選択した経路","Selected path") : tr("比較中の経路", "Compared paths"));
        legend.addEventListener("focusin", event => {
          const visit = event.target.closest("[data-stop-index]");
          if (!visit) return;
          const overlap = visitTop(legend,visit) - visit.getBoundingClientRect().top;
          if (overlap > 0) legend.scrollTop -= overlap;
        });
        const switchRow = (choice, action, expand) => {
          const previous = new Map([...legend.children].map(item =>
            [item.dataset.path, item.querySelector(".transit-compare-row").getBoundingClientRect().top]));
          save();
          const key = choiceKey(choice);
          const priorTop = previous.get(key);
          const saved = key === current && expand && !compareExpanded && state.current.detail;
          const target = key === current && action === ".transit-compare-stops" ?
            [state.current.point, state.current.visit] : targetFor(choice);
          update(explore.focusChoice(state,key,expand,...target));
          const items = [...section.querySelectorAll(".transit-compare-item")];
          const row = items.find(item => item.dataset.path === key)?.querySelector(".transit-compare-row");
          const scroller = row?.closest(".transit-comparison");
          if (!scroller) return;
          // Anchor both controls to the clicked row, not the boarding/terminal visit.
          // Measure expanded rows before sticky positioning can pin them.
          if (expand) scroller.scrollTop = 0;
          const before = row.getBoundingClientRect(), frame = scroller.getBoundingClientRect();
          if (priorTop < frame.bottom && priorTop + before.height > frame.top) {
            scroller.scrollTop += before.top - priorTop;
          } else {
            row.scrollIntoView({block:"nearest"});
          }
          // Reopen at the previous reading position only if the heading stays put.
          if (saved && saved.path === key && saved.visit !== undefined) {
            const anchored = scroller.scrollTop;
            applyPosition(section,saved);
            if (Math.abs(row.getBoundingClientRect().top - priorTop) > 1) scroller.scrollTop = anchored;
          }
          row.querySelector(action)?.focus({preventScroll:true});
          if (choice.stop && expand) showPoint(state.current.point);
          save();
          if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
          for (const item of items) {
            const element = item.querySelector(".transit-compare-row");
            const bounds = element.getBoundingClientRect();
            const from = previous.get(item.dataset.path);
            if (from >= frame.bottom && bounds.top >= frame.bottom ||
                from + bounds.height <= frame.top && bounds.bottom <= frame.top) continue;
            const offset = Math.max(frame.top - bounds.height, Math.min(frame.bottom, from)) - bounds.top;
            if (Math.abs(offset) > 2) {
              element.animate([{transform:"translateY(" + offset + "px)"}, {transform:"none"}],
                {duration:160, easing:"ease-out"});
            }
          }
        };
        const points = new Map();
        if (search) {
          const related = relatedAt(origin.id);
          related.forEach(item => {
            const key = locationKey(item.feed,item.stop);
            const samePlace = item.stop.point && related.some(other => other !== item &&
              other.stop.point?.join() === item.stop.point.join());
            const duplicate = item.stop.platformCode && related.some(other => other !== item &&
              other.stop.platformCode === item.stop.platformCode);
            points.set(key,{item,label:pointLabel(item),samePlace,duplicate});
          });
        }
        let lastPoint;
        for (const choice of comparison) {
          const trip = tripFor(choice);
          const selected = choiceKey(choice) === current;
          const expanded = selected && compareExpanded;
          const item = document.createElement("li");
          item.className = "transit-compare-item";
          item.setAttribute("role", "listitem");
          item.dataset.path = choiceKey(choice);
          if (shapeNote) item.append(shapeNote);
          if (origin.kind === "line" && !legend.childElementCount && !search) {
            const label = document.createElement("div");
            label.className = "transit-line-band";
            label.textContent = tr("この付近を通る経路","Passes nearby");
            item.append(label);
          }
          if (choice.stop) {
            const key = locationKey(choice.feed,choice.stop);
            const {item:location,label,samePlace,duplicate} = points.get(key);
            if (key !== lastPoint) {
              lastPoint = key;
              const place = action("", () => {
                confirmPoint(key,uniqueVisit(focus(),key),false,false);
                showPoint(key,true);
              });
              place.className = "transit-place";
              place.dataset.transitFocus = JSON.stringify(["place",key]);
              const details = [duplicate && choice.stop.stopId,Number.isFinite(location.distance) && location.distance > 0 &&
                distanceText(location.distance,tr),samePlace && tr("同位置","Same location"),
                multipleFeeds && choice.feed.label,
                !visibleFeeds().includes(choice.feed) && tr("追加データ","Additional dataset")].filter(Boolean).join(" · ");
              const description = [choice.stop.name,details].filter(Boolean).join(" · ");
              const sameName = choice.stop.name === locations.get(origin.id).stop.name;
              place.append(stopPlate(label),sameName ? details : description);
              place.title = [label,description].join(" · ") + (choice.stop.point ? tr(" を中心に移動"," · Center on map") : "");
              if (choice.stop.point) place.append(panelIcon("center"));
              place.setAttribute("aria-label",place.title);
              item.append(place);
            }
          }
          if (single) {
            const row = singleHeading(trip);
            row.classList.add("is-expanded");
            item.append(row);
            appendStops(item,trip,true);
            legend.append(item);
            continue;
          }
          const {row,title} = headingFor(choice, () => {
            if (!selected) switchRow(choice, ".transit-route-focus", false);
          });
          row.classList.toggle("is-expanded",expanded);
          item.style.setProperty("--path-color",colorOf(choice));
          const stops = panelAction(expanded ? "close" : "stops",
            title+" · "+(expanded ? tr("停留所を閉じる", "Close stops") : tr("停留所を見る", "Show stops")),
            () => switchRow(choice, ".transit-compare-stops", !expanded));
          stops.classList.add("transit-compare-stops");
          stops.dataset.transitFocus = JSON.stringify([choiceKey(choice),"stops"]);
          stops.setAttribute("aria-expanded", String(expanded));
          const narrowButton = panelAction("narrow", title+" · "+tr("この経路だけ", "Keep only this path"), () => {
            save();
            const key = choiceKey(choice);
            const {position} = state.current;
            const next = explore.narrow(state,key,...narrowTarget(choice));
            // Transfer the reading position, not the confirmed visit or the comparison's controls.
            if (expanded && position?.path === key && position.visit !== undefined) {
              next.current.position = {path:key,visit:position.visit,offset:position.offset,scroll:0};
            }
            update(next);
            if (choice.stop) showPoint(state.current.point);
            section.querySelector(".transit-stop-rail")?.focus({preventScroll:true});
          });
          narrowButton.dataset.transitFocus = JSON.stringify([choiceKey(choice),"narrow"]);
          row.append(stops);
          if (comparison.length > 1) row.append(narrowButton);
          if (expanded) stops.setAttribute("aria-controls",container.id+"-visits");
          item.append(row);
          if (expanded) appendStops(item, trip, true);
          legend.append(item);
        }

        section.append(legend, change);
        const expandedRow = legend.querySelector(".transit-compare-row.is-expanded");
        if (expandedRow) {
          sizeHeading();
          headingObserver.observe(legend);
          headingObserver.observe(expandedRow);
        }
        paint(false);
        reposition();
        return;
      }
      const trip = focusedTrip();
      const row = singleHeading(trip);
      section.append(row,change);
      appendStops(section, trip);
      paint(false);
      reposition();
    }

    function appendStops(target, trip, inline = false) {
      next = stopFor(selectedVehicle);
      const list = document.createElement("ol");
      list.className = "transit-stop-rail";
      list.id = container.id+"-visits";
      list.dataset.path = state.current.focus;
      list.dataset.transitFocus = JSON.stringify([state.current.focus,"rail"]);
      list.style.setProperty("--path-color",colorOf(focus()));
      const counts = new Map(), seen = new Map();
      const ids = new Map(), ambiguous = new Set();
      for (const stop of trip.stops) {
        if (ids.has(stop.name) && ids.get(stop.name) !== stop.stopId) ambiguous.add(stop.name);
        ids.set(stop.name,stop.stopId);
        counts.set(stop.stopId,(counts.get(stop.stopId) ?? 0)+1);
      }
      if (inline) list.classList.add("transit-stops-inline");
      list.tabIndex = 0;
      list.setAttribute("aria-label", tr("停留所一覧", "Stops"));
      const boardingIndex = explore.boardingVisit(state.current,focus());
      trip.stops.forEach((stop, index) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        const ordinal = document.createElement("span");
        ordinal.textContent = index + 1;
        ordinal.className = "transit-ordinal";
        ordinal.setAttribute("aria-hidden", "true");
        ordinal.title = tr("経路の"+(index+1)+"番目","Stop "+(index+1)+" on this path");
        const name = document.createElement("span");
        name.className = "transit-stop-name";
        name.textContent = stop.name;
        button.append(ordinal, name);
        button.setAttribute("aria-label", stop.name);
        const point = registerStop(focus().feed,stop);
        button.onclick = () => confirmPoint(point,index);
        const last = index === trip.stops.length-1;
        const times = (seen.get(stop.stopId) ?? 0)+1;
        seen.set(stop.stopId,times);
        const role = last ? tr("終点","Terminus") : index === 0 ? tr("始発","Start") : "";
        const repeat = counts.get(stop.stopId)>1 ? tr(times+"回目","Visit "+times) : "";
        const board = boardingIndex === index;
        const plate = board || stop.platformCode || ambiguous.has(stop.name) ? pointLabel({feed:focus().feed,stop}) : "";
        if (board || (plate && ambiguous.has(stop.name))) name.append(stopPlate(plate));
        if (repeat) {
          const note = document.createElement("small");
          note.textContent = [repeat,role].filter(Boolean).join(" · ");
          name.append(note);
        }
        button.title = [stop.name,plate,tr((index+1)+"番目","Stop "+(index+1)),repeat,role,board && tr("乗車","Board")].filter(Boolean).join(" · ");
        button.setAttribute("aria-description",button.title);
        if (board) {
          const badge = document.createElement("span");
          badge.className = "transit-board-label";
          badge.textContent = tr("乗車","Board");
          button.append(badge);
        }
        const searchName = [tr(stop.name + "から経路を探す", "Find paths from " + stop.name),
          plate,tr((index+1)+"番目","Stop "+(index+1)),repeat].filter(Boolean).join(" · ");
        const searchButton = panelAction("search",searchName,() => begin(point,index,true));
        searchButton.classList.add("transit-stop-search");
        searchButton.append(tr("探す","Find"));
        button.dataset.transitFocus = JSON.stringify([state.current.focus,index,"check"]);
        searchButton.dataset.transitFocus = JSON.stringify([state.current.focus,index,"search"]);
        item.append(button, searchButton);
        item.dataset.stopIndex = index;
        item.dataset.sequence = stop.sequence;
        list.append(item);
      });
      target.append(list);

    }
    function paint(scroll) {
      paintInspection();
      if (scroll === "manual") sizeHeading();
      const manualStop = state.current.visit;
      const visits = inspection?.querySelector("select");
      if (visits) visits.value = manualStop === null ? "" : String(manualStop);
      const list = section.querySelector("ol");
      const scrollBox = list?.closest(".transit-comparison") ?? list;
      const before = scrollBox?.scrollTop;
      for (const row of list?.children ?? []) {
        const active = !!next && row.dataset.sequence === String(next.sequence);
        if (active) {
          row.setAttribute("aria-current", "true");
          if (!row.querySelector(".transit-next-label")) {
            const nextLabel = document.createElement("span");
            nextLabel.className = "transit-next-label";
            nextLabel.textContent = tr("次", "Next");
            nextLabel.setAttribute("aria-hidden", "true");
            const button = row.querySelector("button");
            button.setAttribute("aria-description", button.title+" · "+tr("次の停留所", "Next stop"));
            button.append(nextLabel);
          }
        } else {
          row.removeAttribute("aria-current");
          row.querySelector(".transit-next-label")?.remove();
          const button = row.querySelector("button");
          button.setAttribute("aria-description",button.title);
        }
        const manual = row.dataset.stopIndex === String(manualStop);
        row.querySelector("button")?.setAttribute("aria-pressed", String(manual));
        if (((scroll === "live" && active) || (scroll === "manual" && manual)) && !container.hidden) {
          const bounds = scrollBox.getBoundingClientRect(), item = row.getBoundingClientRect();
          const visibleTop = visitTop(scrollBox,row);
          if (item.top < visibleTop || item.bottom > bounds.bottom) {
            scrollBox.scrollTop += item.top - visibleTop;
          }
        }
      }
      if (!scroll && scrollBox) scrollBox.scrollTop = before;
    }
    const loadButton = document.createElement("button");
    loadButton.type = "button";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const dataBody = document.createElement("div");
    dataBody.className = "transit-data-body";
    controls.className = "transit-data";
    controls.append(status, dataBody);
    let preset;
    function renderData() {
      const expandedSources = new Set([...dataBody.querySelectorAll("details[open]")].map(el => el.dataset.source));
      dataBody.replaceChildren();
      status.textContent = message;
      for (const feed of feeds.filter(feed => installed.has(feed))) {
        const record = installed.get(feed);
        const row = document.createElement("section");
        const label = document.createElement("label");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = checked.has(feed);
        check.disabled = pending;
        check.onchange = () => {
          if (check.checked) checked.add(feed); else checked.delete(feed);
          syncActions();
        };
        const title = document.createElement("strong");
        title.textContent = feed.label;
        const availability = document.createElement("small");
        availability.className = "transit-data-kind";
        availability.textContent = feed.url ? tr("ライブ対応", "Live available") : tr("静的のみ", "Static only");
        label.className = "transit-data-choice";
        label.append(check, title, availability);
        row.append(label);
        const meta = document.createElement("small");
        meta.className = "transit-data-meta";
        const date = document.createElement("span"), size = document.createElement("span");
        date.textContent = tr("取得 ", "Downloaded ") + (record.downloadedAt ?
          new Date(record.downloadedAt).toLocaleString(ja ? "ja-JP" : "en") : "—");
        size.textContent = "ZIP " + (record.zipBytes?.toLocaleString() ?? "—") + " bytes";
        meta.append(date, size);
        row.append(meta);
        const source = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = tr("出典・ライセンス", "Source and license");
        source.dataset.source = feed.staticUrl;
        source.open = expandedSources.has(feed.staticUrl);
        source.append(summary);
        appendSource(source, feed);
        row.append(source);
        if (!record.data) {
          const repair = document.createElement("button");
          repair.type = "button";
          repair.className = "tilia-control-button";
          repair.textContent = tr("修復", "Repair");
          repair.disabled = pending;
          repair.onclick = () => load(feed);
          row.append(repair);
        }
        dataBody.append(row);
      }
      const update = document.createElement("button"), remove = document.createElement("button");
      update.type = remove.type = "button";
      update.textContent = tr("更新", "Update");
      remove.textContent = tr("削除", "Remove");
      update.setAttribute("aria-label", tr("選択したデータを更新", "Update checked"));
      remove.setAttribute("aria-label", tr("選択したデータを削除", "Remove checked"));
      const heading = document.createElement("h3");
      function syncActions() {
        update.disabled = remove.disabled = pending || !checked.size;
        heading.textContent = checked.size ? tr(checked.size + "件を選択", checked.size + " selected") :
          tr("取得済み " + installed.size + "件", "Saved (" + installed.size + ")");
      }
      syncActions();
      update.onclick = async () => {
        const messages = [];
        for (const feed of [...checked]) messages.push(await load(feed));
        message = messages.filter(Boolean).join(" ");
        renderData();
      };
      remove.onclick = async () => {
        const targets = [...checked];
        if (!confirm(tr("削除しますか？", "Remove these datasets?") + "\n" + targets.map(f => f.label).join("\n"))) return;
        pending = true;
        message = tr("削除中…", "Removing…");
        renderData();
        const failures = [];
        for (const feed of targets) {
          try {
            await routeCache(cacheUrl(feed), null);
            if (job.signal.aborted) return;
            installed.delete(feed);
            checked.delete(feed);
            overlays.delete(feed);
          } catch { failures.push(feed.label + ": " + tr("削除できませんでした。", "Could not delete.")); }
        }
        message = failures.join(" ") || tr("削除しました。", "Removed.");
        pending = false;
        if (!installed.has(main)) main = feeds.find(feed => installed.has(feed));
        if (failures.length < targets.length) reset();
        draw();
        drawOverview();
        onChange();
        render();
      };
      if (installed.size) {
        const toolbar = document.createElement("div");
        toolbar.className = "transit-data-actions";
        update.className = "tilia-control-button";
        remove.className = "tilia-control-button transit-remove";
        toolbar.append(heading, update, remove);
        dataBody.prepend(toolbar);
      }
      const available = feeds.filter(feed => !installed.has(feed));
      if (!available.length) return;
      if (!available.includes(preset)) preset = available[0];
      const label = document.createElement("label");
      label.textContent = tr("追加する路線データ ", "Dataset to add ");
      const select = document.createElement("select");
      available.forEach(feed => select.add(new Option(feed.label, feed.staticUrl)));
      select.value = preset.staticUrl;
      select.disabled = pending;
      select.onchange = () => { preset = available.find(feed => feed.staticUrl === select.value); renderData(); dataBody.querySelector("select")?.focus(); };
      label.append(select);
      label.className = "transit-field";
      select.className = "tilia-control-select";
      loadButton.className = "tilia-control-button transit-data-add";
      loadButton.textContent = tr("路線データを追加", "Add route data");
      loadButton.disabled = pending;
      loadButton.onclick = () => load(preset);
      const addition = document.createElement("section");
      addition.className = "transit-data-addition";
      addition.append(label);
      appendSource(addition, preset);
      addition.append(loadButton);
      dataBody.append(addition);
    }
    function appendSource(target, feed) {
      const sourceText = document.createElement("div");
      sourceText.className = "transit-data-source";
      const line = (label, value) => {
        const row = document.createElement("div");
        const key = document.createElement("b");
        key.textContent = label;
        row.append(key, value);
        sourceText.append(row);
      };
      const provider = feed.source?.label ?? feed.label;
      if (feed.source?.href && /^https?:\/\//i.test(feed.source.href)) {
        const link = document.createElement("a");
        link.href = feed.source.href;
        link.textContent = provider;
        line(tr("提供元：", "Provider: "), link);
      } else line(tr("提供元：", "Provider: "), provider);
      if (feed.source?.credit) line(tr("帰属・利用条件：", "Credit and conditions: "), creditText(feed.source));
      line(tr("内容：", "Contents: "), tr("静的GTFS ZIP（系統・経路形状・停留所・停留所順）", "Static GTFS ZIP (routes, shapes, stops and stop order)"));
      if (feed.source?.liveHref && /^https?:\/\//i.test(feed.source.liveHref)) {
        const link = document.createElement("a");
        link.href = feed.source.liveHref;
        link.textContent = "GTFS-RT";
        line(tr("ライブ配信：", "Live feed: "), link);
      }
      target.append(sourceText);
    }
    capture = save;
    restorePosition = reposition;
    section.addEventListener("scroll", event => {
      const box = event.target;
      if (scope.signal.aborted || !box.matches(".transit-comparison, .transit-stop-rail")) return;
      // Keep the original reading anchor for the return trip until the user scrolls.
      const clamped = clampedScroll.get(box);
      clampedScroll.delete(box);
      if (clamped !== box.scrollTop) save();
    }, true);
    scope.signal.addEventListener("abort", save, {once:true});
    refresh = render;
    highlight = paint;
    scope.defer(() => {
      dismiss();
      if (refresh !== render) return;
      panelSection = null;
      offer = clearOffer = dismissPicker = capture = restorePosition = refresh = highlight = refreshArea = () => {};
    });
    render();
  };
  function describeVehicle(feed, record) {
    const match = tripMatch(feed, record);
    return match ? [match.route.label, match.trip.headsign].filter(Boolean).join(" · ") : "";
  }
  return { mount, observeVehicle, liveFeeds, hasLive, matches, describeVehicle, vehicleVisit, clearSelection,
    canNarrowVehicle(feed, record) {
      const match = tripMatch(feed, record), active = focus();
      if (!match) return false;
      if (!active || state.current.paths.length !== 1 || active.feed !== feed ||
          active.routeIndex !== match.routeIndex || active.variantIndex !== match.variantIndex) return true;
      const visits = match.dataset.tripVisits?.get(record.tripId);
      const stops = focusedTrip().stops;
      return !!visits && (visits.length !== stops.length * 2 || stops.some((stop, index) =>
        visits[2*index] !== stop.sequence || match.dataset.stopDirectory[visits[2*index+1]].stopId !== stop.stopId));
    },
    narrowVehicle(feed, record) {
      const match = tripMatch(feed, record);
      if (match) {
        const path = tripPath(match.dataset,record.tripId);
        const choice = {feed, routeIndex:match.routeIndex, variantIndex:match.variantIndex};
        if (path) {
          choice.key = JSON.stringify([feed.staticUrl, path.variant.signature, path.patternIndex]);
          choice.stops = path.stops;
        }
        startRoute(choice, "vehicle");
        revealRoutes();
      }
    },
    hasSelection: () => !!state.current.origin, waiting, resolveInput, dismissMapMenu,
    mapBounds: () => stopMarkers.values().next().value?.marker.getElement()?.closest(".leaflet-container")?.getBoundingClientRect(),
    capturePosition: () => capture(),
    restorePosition: () => restorePosition(),
    rememberPanel() {
      const active = document.activeElement;
      const panel = panelSection?.closest(".tilia-side-panel");
      if (!panel?.contains(active)) {
        // Superseding the panel returns focus to its launcher, even for an outside control.
        return () => {
          if (active?.isConnected && active !== document.body) active.focus({preventScroll:true});
        };
      }
      const key = active.dataset.transitFocus;
      const path = active.closest("[data-path]")?.dataset.path;
      return () => {
        if (!key || !panelSection) return;
        if (restoreControl(panelSection,key,box => clampedScroll.set(box,box.scrollTop))) return;
        if (path && restoreControl(panelSection,JSON.stringify([path,"stops"]))) return;
        panelSection.querySelector(".transit-search-title")?.focus({preventScroll:true});
      };
    },
    setFilter(value) { filterLive = value; onChange(); },
    credits: () => [...new Set([...installed.keys()].map(feed => feed.source?.credit).filter(Boolean))] };
}
