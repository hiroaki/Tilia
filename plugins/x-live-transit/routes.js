import { CircleMarker, LayerGroup, Polyline } from "leaflet";

import { creditText } from "./credits.js";
import { routeCache } from "./cache.js";
import { panelAction, routeSign, stopSearchTitle } from "./panel-ui.js";
import { findBoardingPaths } from "./stop-search.js";

export function createRouteBrowser(context, feeds, ja, revealRoutes, onChange, onCredit) {
  const overview = new LayerGroup();
  const networkPane = context.map.createPane({ name: "transit-network", band: "geometry" });
  const routePane = context.map.createPane({ name: "transit-focus", band: "geometry" });
  context.map.attachLayer(overview);
  let showNetwork = false, comparison = [], filterLive = true, compareExpanded = false;
  let refreshArea = () => {};
  let search, boarding;
  const hits = new WeakMap();
  let networkCredits = new Set(), selectionCredits = new Set();
  function creditSources() { onCredit(new Set([...networkCredits, ...selectionCredits])); }
  const group = new LayerGroup();
  context.map.attachLayer(group);
  const job = new AbortController();
  let data, selected = 0, variant = 0, pending = false;
  let refresh = () => {};

  context.scope.signal.addEventListener("abort", () => {
    job.abort();
    overview.clearLayers();
    group.clearLayers();
  }, { once: true });

  let message = "";
  const tr = (j, e) => ja ? j : e;
  const installed = new Map(), overlays = new Set(), checked = new Set();
  let main, dataFeed;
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
    dataFeed = main;
    data = installed.get(main)?.data;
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
      dataFeed ??= feed;
      if (feed === dataFeed) {
        selected = 0;
        variant = 0;
        data = fresh;
      }
      comparison = [];
      search = boarding = undefined;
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
    if (feed === main && dataFeed === main) return;
    main = feed;
    dataFeed = feed;
    overlays.delete(feed);
    data = installed.get(feed)?.data;
    selected = variant = 0;
    comparison = [];
    search = boarding = undefined;
    draw();
    const bounds = data && coverage(data).bounds;
    if (bounds) context.map.fitBounds([[bounds[0], bounds[1]], [bounds[2], bounds[3]]],
      { maxZoom: 13, animate: false });
    drawOverview();
    refresh();
    onChange();
  }

  const spatial = new WeakMap();
  function extent(points) {
    const bounds = [90, 180, -90, -180];
    for (const [lat, lon] of points) {
      bounds[0] = Math.min(bounds[0], lat); bounds[1] = Math.min(bounds[1], lon);
      bounds[2] = Math.max(bounds[2], lat); bounds[3] = Math.max(bounds[3], lon);
    }
    return points.length ? bounds : null;
  }
  function coverage(dataset) {
    if (!spatial.has(dataset)) {
      const stops = dataset.coverage ?? dataset.routes.flatMap(route =>
        route.variants.flatMap(trip => trip.stops.map(stop => stop.point).filter(Boolean)));
      spatial.set(dataset, { stops, bounds: extent(stops),
        shapes: new Map([...dataset.shapes].map(([id, points]) => [id, extent(points)])) });
    }
    return spatial.get(dataset);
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
  function intersects(a, b) {
    return a && b && a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
  }
  const palette = ["#244ca0", "#8b2763", "#006955", "#9a4014", "#5545a0", "#865518"];
  const keyOf = ({feed, routeIndex, variantIndex}) => JSON.stringify([feed.staticUrl, routeIndex, variantIndex]);
  function focus() { return selected && dataFeed ? { feed: dataFeed, routeIndex: selected - 1, variantIndex: variant } : null; }
  function selection() { return comparison.length ? comparison : focus() ? [focus()] : []; }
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
    const active = focus();
    const feeds = filterLive && active ? [active.feed] :
      showNetwork ? visibleFeeds() : [];
    return [...new Set(feeds)].filter(feed => feed?.url && installed.get(feed)?.data);
  }
  function hasLive() {
    const active = focus();
    const feeds = active && filterLive ? [active.feed] : visibleFeeds();
    return feeds.some(feed => feed?.url && installed.get(feed)?.data);
  }
  function matches(feed, record) {
    const active = focus();
    if (!active || !filterLive) return showNetwork && visibleFeeds().includes(feed);
    if (active.feed !== feed) return false;
    const match = tripMatch(feed, record);
    return !!match && active.routeIndex === match.routeIndex && active.variantIndex === match.variantIndex;
  }
  context.map.listen("moveend", () => { drawOverview(); refreshArea(); });

  function pick({ feed, routeIndex, variantIndex }) {
    dataFeed = feed;
    data = installed.get(feed)?.data;
    selected = routeIndex + 1;
    variant = variantIndex;
    search = boarding = undefined;
    draw();
    refresh();
    onChange();
  }

  function narrow(choice = focus()) {
    if (!choice) return;
    comparison = [];
    compareExpanded = false;
    pick(choice);
  }
  function clearSelection() {
    if (!focus() && !comparison.length && !search) return;
    comparison = [];
    compareExpanded = false;
    dataFeed = main;
    data = installed.get(main)?.data;
    selected = variant = 0;
    manualStop = null;
    search = boarding = undefined;
    draw();
    refresh();
    onChange();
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
    if (distinguishing) details.push(tr("停車：", "Stops at: ") + distinguishing.name);
    return {head, details};
  }
  function variantLabel(route, trip) {
    const {head, details} = variantCopy(route, trip);
    return [head, ...details].join(" · ");
  }

  function drawOverview() {
    overview.clearLayers();
    const sources = new Set();
    if (!showNetwork) { networkCredits = sources; creditSources(); return; }
    const bounds = viewport();
    const unique = new Map();
    for (const feed of visibleFeeds()) {
      const dataset = installed.get(feed)?.data;
      if (!dataset) continue;
      const spatial = coverage(dataset);
      const byShape = new Map();
      dataset.routes.forEach((route, routeIndex) => route.variants.forEach(({ shapeId }, variantIndex) => {
        const points = dataset.shapes.get(shapeId);
        if (!points || points.length < 2 || !intersects(spatial.shapes.get(shapeId), bounds)) return;
        if (!byShape.has(shapeId)) byShape.set(shapeId, { points, owners: new Map() });
        const id = keyOf({ feed, routeIndex, variantIndex });
        byShape.get(shapeId).owners.set(id, { feed, routeIndex, variantIndex });
      }));
      for (const { points, owners } of byShape.values()) {
        const key = JSON.stringify(points);
        if (!unique.has(key)) unique.set(key, { points, owners: new Map() });
        for (const [id, choice] of owners) {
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
      const element = line.getElement();
      if (element) hits.set(element, owners);
      line.on("click", ({ originalEvent }) => {
        const found = new Map(owners);
        if (Number.isFinite(originalEvent?.clientX) && Number.isFinite(originalEvent?.clientY)) {
          for (const hit of document.elementsFromPoint(originalEvent.clientX, originalEvent.clientY)) {
            for (const [index, choice] of hits.get(hit) ?? []) if (!found.has(index)) found.set(index, choice);
          }
        }
        if (comparison.length < 2 || search) compareExpanded = false;
        comparison = [...found.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
        const occupied = new Set();
        for (const item of comparison) {
          const key = keyOf(item);
          let index = palette.indexOf(colorOf(item));
          if (occupied.has(index) && occupied.size < palette.length) {
            index = palette.findIndex((_, n) => !occupied.has(n));
            compareColors.set(key, index);
          }
          occupied.add(index);
        }
        const prior = focus();
        pick(comparison.find(item => prior && keyOf(item) === keyOf(prior)) ?? comparison[0]);
        revealRoutes();
      });
    }
    networkCredits = sources;
    creditSources();
  }

  let manualStop = null;
  const stopMarkers = new Map();
  function selectStop(index, fromMap, center = false) {
    manualStop = !center && manualStop === index ? null : index;
    paintStopLabels();
    for (const [i, { marker }] of stopMarkers) {
      marker.setStyle(i === manualStop
        ? { color: "#7b3600", fillColor: "#ffd36a", weight: 3 }
        : { color: colorOf(focus()), fillColor: "#fff", weight: 2.5 });
    }
    if (manualStop !== null) stopMarkers.get(manualStop)?.marker.bringToFront();
    if (fromMap) {
      revealRoutes();
      if (search || (comparison.length > 1 && !compareExpanded)) {
        search = undefined;
        compareExpanded = comparison.length > 1;
        refresh();
        onChange();
      }
    }
    highlight(fromMap ? "manual" : false);
    const chosen = stopMarkers.get(index);
    if (center && chosen) {
      const [lat, lng] = chosen.stop.point;
      context.map.panTo({ lat, lng }, { animate: false });
    } else if (!fromMap && chosen && manualStop !== null) {
      const markerElement = chosen.marker.getElement();
      const bounds = markerElement?.getBoundingClientRect();
      if (!bounds) return;
      const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      const map = markerElement.closest(".leaflet-container");
      // If the stop is offscreen or the same map's Tilia panel covers it, center without changing zoom.
      if (!hit || !map?.contains(hit) || hit.closest(".tilia-side-panel")) {
        context.map.panTo({ lat: chosen.stop.point[0], lng: chosen.stop.point[1] }, { animate: false });
      }
    }
  }

  function paintStopLabels() {
    const visible = new Map();
    for (const [index, {stop}] of stopMarkers) {
      const key = stop.point.join(",");
      if (!visible.has(key) || index === manualStop) visible.set(key, index);
    }
    for (const [index, {marker, stop}] of stopMarkers) {
      const tooltip = marker.getTooltip();
      tooltip?.setOpacity(visible.get(stop.point.join(",")) === index ? 1 : 0);
      tooltip?.getElement()?.classList.toggle("transit-ordinal-active", index === manualStop);
    }
  }

  function focusedTrip() {
    const trip = data?.routes[selected - 1]?.variants[variant];
    return trip && boarding ? {...trip, stops:boarding.stops} : trip;
  }
  function searchFrom(stop, index) {
    selectStop(index, false, true);
    search = { origin:stop, items:findBoardingPaths(stop, dataFeed,
      [...installed].map(([feed,record]) => [feed,record.data])) };
    refresh();
    onChange();
  }
  function board(choice) {
    comparison = [];
    compareExpanded = false;
    dataFeed = choice.feed;
    data = installed.get(dataFeed)?.data;
    selected = choice.routeIndex + 1;
    variant = choice.variantIndex;
    search = undefined;
    boarding = choice;
    manualStop = null;
    draw();
    refresh();
    selectStop(choice.visitIndex, false);
    highlight("manual");
    onChange();
  }
  let drawnFocus = "";
  function draw() {
    const active = focus();
    const key = active ? keyOf(active) : "";
    if (key !== drawnFocus) manualStop = null;
    drawnFocus = key;
    for (const {marker} of stopMarkers.values()) {
      const tooltip = marker.getTooltip();
      tooltip?.getElement()?.classList.remove("transit-ordinal-active");
      tooltip?.setOpacity(0);
    }
    stopMarkers.clear();
    group.clearLayers();
    const sources = new Set();
    const trip = focusedTrip();
    if (!trip) { selectionCredits = sources; creditSources(); return; }
    for (const choice of comparison) {
      if (keyOf(choice) === key) continue;
      const dataset = installed.get(choice.feed)?.data;
      const other = dataset?.routes[choice.routeIndex]?.variants[choice.variantIndex];
      if (!other) continue;
      const shape = dataset.shapes.get(other.shapeId);
      if (shape?.length >= 2 || other.stops.some(stop => stop.point)) sources.add(choice.feed);
      const color = colorOf(choice);
      if (shape?.length >= 2) group.addLayer(new Polyline(shape, {
        pane: routePane.name, color, weight: 5, opacity: .8, interactive: false,
        dashArray: "7 5", dashOffset: String(comparison.indexOf(choice) * 3), className: "transit-compared-shape",
      }));
      for (const stop of other.stops) if (stop.point) group.addLayer(new CircleMarker(stop.point, {
        pane: routePane.name, radius: 5, color, fillColor: "#fff", fillOpacity: .85,
        interactive: false, className: "transit-compared-stop",
      }));
    }
    const line = data.shapes.get(trip.shapeId);
    if (line?.length >= 2 || trip.stops.some(stop => stop.point)) sources.add(dataFeed);
    const color = colorOf(active);
    if (line?.length >= 2) group.addLayer(new Polyline(line, { pane: routePane.name, color, weight: 5, interactive: false, className: "static-transit-shape" }));
    trip.stops.forEach((stop, index) => {
      if (!stop.point) return;
      const marker = new CircleMarker(stop.point, {
        pane: routePane.name, radius: 8, color: index === manualStop ? "#7b3600" : color, weight: 2.5, fillColor: index === manualStop ? "#ffd36a" : "#fff",
        fillOpacity: 1, bubblingMouseEvents: false, className: "static-transit-stop",
      });
      marker.on("click", () => {
        // For an exactly shared stop position, repeated clicks cycle its ordered occurrences.
        const same = [...stopMarkers].filter(([, item]) => item.stop.point[0] === stop.point[0] &&
          item.stop.point[1] === stop.point[1]).map(([i]) => i);
        const current = same.indexOf(manualStop);
        selectStop(current >= 0 && same.length > 1 ? same[(current + 1) % same.length] : index, true);
      });
      marker.bindTooltip(String(index + 1), {
        permanent: true, direction: "center", className: "transit-stop-ordinal", interactive: false,
      });
      stopMarkers.set(index, { marker, stop });
      group.addLayer(marker);
    });
    paintStopLabels();
    if (manualStop !== null) stopMarkers.get(manualStop)?.marker.bringToFront();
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

  function mount(container, controls, scope, openData) {
    const section = document.createElement("section");
    container.append(section);
    let scrollKey = "", scrollTop = 0, compareScroll = 0;
    function render() {
      section.className = "transit-routes-body";
      const old = section.querySelector(":scope > ol");
      const settingsOpen = section.querySelector(".transit-change")?.open;
      const oldLegend = section.querySelector(".transit-comparison");
      if (oldLegend && !container.hidden) compareScroll = oldLegend.scrollTop;
      if (old && !container.hidden) scrollTop = old.scrollTop;
      const active = focus();
      const current = active ? keyOf(active) : "";
      const samePath = scrollKey === current;
      if (!samePath) { scrollKey = current; scrollTop = 0; }
      if (!comparison.length) compareScroll = 0;
      section.replaceChildren();
      refreshArea = () => {};
      renderData();
      loadButton.disabled = pending;

      const settings = document.createElement("div");
      settings.className = "transit-route-settings";
      const change = document.createElement("details");
      change.className = "transit-change";
      const summary = document.createElement("summary");
      summary.textContent = comparison.length > 1 || search ?
        tr("地図・データ設定", "Map and data settings") : tr("系統・経路を変更", "Change route or path");
      change.append(summary, settings);
      change.open = samePath && !!settingsOpen && !search && (!oldLegend || comparison.length > 1);
      const mainLabel = document.createElement("label");
      mainLabel.className = "transit-field";
      mainLabel.textContent = tr("メインの路線データ ", "Main route data ");
      const mainChoice = document.createElement("select");
      for (const feed of feeds.filter(feed => installed.has(feed))) mainChoice.add(new Option(feed.label, feed.staticUrl));
      mainChoice.value = main?.staticUrl ?? "";
      mainChoice.onchange = () => selectMain(feeds.find(feed => feed.staticUrl === mainChoice.value));
      mainChoice.className = "tilia-control-select";
      mainLabel.append(mainChoice);
      if (main) settings.append(mainLabel);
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
        showNetwork = network.checked;
        drawOverview();
        onChange();
        render();
        section.querySelector(".transit-network-control input")?.focus();
      };
      networkLabel.append(network, tr("このエリアの路線を表示", "Show routes in this area"));
      settings.prepend(networkLabel);
      const nearbySection = document.createElement("div");
      settings.append(nearbySection);
      refreshArea = () => {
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
      if (!active && !search) section.append(settings);
      if (!active && showNetwork && !search) {
        const help = document.createElement("p");
        help.className = "transit-explore-hint";
        help.textContent = tr("地図上の線を押すと、その場所を通る経路を比べられます。",
          "Choose a line on the map to compare the paths that pass there.");
        networkLabel.after(help);
      }
      if (dataFeed !== main && !search) {
        const focus = document.createElement("p");
        focus.textContent = tr("選択中のデータ：", "Focused dataset: ") + dataFeed.label;
        settings.append(focus);
      }
      if (search) {
        const header = document.createElement("h3");
        header.tabIndex = -1;
        header.className = "transit-search-title";
        header.append(stopSearchTitle(tr("停留所：", "Stop: "), search.origin.name));
        const clear = document.createElement("button");
        clear.type = "button";
        clear.textContent = tr("解除", "Clear");
        clear.onclick = () => {
          search = undefined;
          render();
          onChange();
          paint("manual");
          section.querySelector('[aria-pressed="true"] + .transit-stop-search')?.focus({preventScroll:true});
        };
        clear.className = "tilia-control-button";
        header.append(clear);
        section.append(header);
        if (!search.items.length) {
          section.append(change);
          section.append(document.createTextNode(tr("取得済みデータに乗車できる経路が見つかりません。", "No boarding paths in the acquired data.")));
          return;
        }
        const list = document.createElement("ul");
        list.className = "transit-boarding-paths";
        const multipleFeeds = new Set(search.items.map(item => item.feed)).size > 1;
        const signs = search.items.map(choice => {
          const actual = installed.get(choice.feed).data.routes[choice.routeIndex];
          const selectedVariant = {...choice.variant, stops:choice.stops};
          const siblings = search.items.filter(item => item !== choice && item.feed === choice.feed &&
            item.routeIndex === choice.routeIndex && item.stops !== choice.stops);
          const label = variantCopy({...actual, variants:[selectedVariant, ...siblings.map(item =>
            ({...item.variant, stops:item.stops}))]}, selectedVariant);
          const key = JSON.stringify([choice.feed.staticUrl, actual.label, label.head, label.details]);
          return {choice, actual, label, key};
        });
        for (const {choice, actual, label, key} of signs) {
          if (signs.some(other => other.choice !== choice && other.key === key)) {
            const nextStop = choice.stops[choice.visitIndex + 1];
            const position = choice.visitIndex + 1;
            label.direction = tr(position + "番 · " + (nextStop ? "次は" + nextStop.name : "終点"),
              "Stop " + position + " · " + (nextStop ? "Next: " + nextStop.name : "Terminus"));
          }
          const item = document.createElement("li");
          const button = document.createElement("button");
          button.type = "button";
          button.append(routeSign(actual.label, label, colorOf(choice), multipleFeeds ? choice.feed.label : ""));
          button.onclick = () => {
            board(choice);
            section.querySelector('.transit-stop-rail [aria-pressed="true"]')?.focus({preventScroll:true});
          };
          item.append(button);
          list.append(item);
        }
        section.append(list, change);
        return;
      }
      if (comparison.length > 1) {
        const legend = document.createElement("ul");
        legend.className = "transit-comparison";
        legend.setAttribute("aria-label", tr("比較中の経路", "Compared paths"));
        legend.addEventListener("focusin", event => {
          const pinned = legend.querySelector(".is-expanded");
          if (!pinned || pinned.contains(event.target)) return;
          const overlap = pinned.getBoundingClientRect().bottom - event.target.getBoundingClientRect().top;
          if (overlap > 0) legend.scrollTop -= overlap;
        });
        const switchRow = (choice, action, expand) => {
          const previous = new Map([...legend.children].map(item =>
            [item.dataset.path, item.firstElementChild.getBoundingClientRect().top]));
          const priorTop = previous.get(keyOf(choice));
          const resetStops = expand && (!compareExpanded || keyOf(choice) !== current);
          compareExpanded = expand;
          pick(choice);
          const items = [...section.querySelectorAll(".transit-compare-item")];
          const row = items.find(item => item.dataset.path === keyOf(choice))?.firstElementChild;
          const scroller = row?.closest(".transit-comparison");
          if (!scroller) return;
          if (resetStops) scroller.scrollTop = 0;
          const before = row.getBoundingClientRect(), frame = scroller.getBoundingClientRect();
          if (Number.isFinite(priorTop)) {
            // Leave room for the first stops even when opening the last visible route.
            const room = row.classList.contains("is-expanded") ? 96 : 0;
            const target = Math.max(frame.top, Math.min(priorTop, frame.bottom - before.height - room));
            scroller.scrollTop += before.top - target;
          }
          const after = row.getBoundingClientRect();
          if (after.top < frame.top || after.bottom > frame.bottom) row.scrollIntoView({block:"nearest"});
          row.querySelector(action)?.focus({preventScroll:true});
          if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
          for (const item of items) {
            const element = item.firstElementChild;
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
        const multipleFeeds = new Set(comparison.map(c => c.feed)).size > 1;
        for (const choice of comparison) {
          const route = installed.get(choice.feed).data.routes[choice.routeIndex];
          const trip = route.variants[choice.variantIndex];
          const selected = keyOf(choice) === current;
          const expanded = selected && compareExpanded;
          const item = document.createElement("li");
          item.className = "transit-compare-item";
          item.setAttribute("role", "listitem");
          item.classList.toggle("has-stops", expanded);
          item.dataset.path = keyOf(choice);
          const row = document.createElement("div");
          row.className = "transit-compare-row";
          row.classList.toggle("is-focused", selected);
          row.classList.toggle("is-expanded", expanded);
          const button = document.createElement("button");
          button.type = "button";
          button.className = "transit-route-focus";
          button.setAttribute("aria-pressed", String(selected));
          const label = variantCopy(route, trip);
          const provider = multipleFeeds ? choice.feed.label : "";
          button.append(routeSign(route.label, label, colorOf(choice), provider));
          button.onclick = () => switchRow(choice, ".transit-route-focus", compareExpanded);
          const stops = panelAction(expanded ? "close" : "stops",
            expanded ? tr("停留所を閉じる", "Close stops") : tr("停留所を見る", "Show stops"),
            () => switchRow(choice, ".transit-compare-stops", !expanded));
          stops.classList.add("transit-compare-stops");
          stops.setAttribute("aria-expanded", String(expanded));
          const narrowButton = panelAction("narrow", tr("この経路に絞る", "Keep only this path"), () => {
            narrow(choice);
            section.querySelector(".transit-stop-rail")?.focus({preventScroll:true});
          });
          row.append(button, stops, narrowButton);
          item.append(row);
          if (expanded) appendStops(item, trip, true);
          legend.append(item);
        }
        section.append(legend, change);
        legend.scrollTop = compareScroll;
        paint(oldLegend ? false : "manual");
        return;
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
          render();
          const disclosure = section.querySelector(".transit-change");
          if (disclosure) disclosure.querySelector("summary").focus();
          else section.querySelector(".transit-field:last-child select")?.focus();
        };
        field.className = "tilia-control-select";
        wrapper.append(field);
        settings.append(wrapper);
      }
      select(tr("系統", "Route"), [tr("なし", "None"), ...data.routes.map(r => r.label)], selected, i => {
        selected = i;
        comparison = [];
        search = boarding = undefined;
        variant = 0;
        draw();
        onChange();
      });
      const route = data.routes[selected - 1];
      if (!route) return;
      const trip = focusedTrip();
      select(tr("行先・経路", "Destination / path"), route.variants.map(t => variantLabel(route, t)), variant,
      i => { comparison = []; search = boarding = undefined; variant = i; draw(); onChange(); });
      if (!(data.shapes.get(trip.shapeId)?.length >= 2)) {
        const note = document.createElement("p");
        note.textContent = tr("経路形状なし。代表便の停留所のみ表示します。", "No shape available. Showing scheduled stops only.");
        note.className = "transit-note";
        section.append(note);
      }
      const heading = document.createElement("h3");
      heading.className = "transit-single-heading";
      heading.append(routeSign(route.label, variantCopy(route, trip), colorOf(active),
        dataFeed !== main ? dataFeed.label : ""));
      section.prepend(heading, change);
      appendStops(section, trip);
      paint(old ? false : "manual");
    }

    function appendStops(target, trip, inline = false) {
      next = stopFor(selectedVehicle);
      const list = document.createElement("ol");
      list.className = "transit-stop-rail";
      if (inline) list.classList.add("transit-stops-inline");
      list.tabIndex = 0;
      list.setAttribute("aria-label", tr("停留所一覧", "Stops"));
      trip.stops.forEach((stop, index) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        const ordinal = document.createElement("span");
        ordinal.textContent = index + 1;
        ordinal.className = "transit-ordinal";
        ordinal.setAttribute("aria-hidden", "true");
        const name = document.createElement("span");
        name.className = "transit-stop-name";
        name.textContent = stop.name;
        button.append(ordinal, name);
        button.setAttribute("aria-label", stop.name);
        button.onclick = () => selectStop(index, false);
        const explore = panelAction("search", tr(stop.name + "から経路を探す", "Find paths from " + stop.name), () => {
          searchFrom(stop, index);
          section.querySelector(".transit-search-title")?.focus({preventScroll:true});
        });
        explore.classList.add("transit-stop-search");
        item.append(button, explore);
        item.dataset.stopIndex = index;
        item.dataset.sequence = stop.sequence;
        list.append(item);
      });
      target.append(list);
      if (!inline) list.scrollTop = scrollTop;
    }
    function paint(scroll) {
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
            button.setAttribute("aria-description", tr("次の停留所", "Next stop"));
            button.append(nextLabel);
          }
        } else {
          row.removeAttribute("aria-current");
          row.querySelector(".transit-next-label")?.remove();
          row.querySelector("button")?.removeAttribute("aria-description");
        }
        const manual = row.dataset.stopIndex === String(manualStop);
        row.querySelector("button")?.setAttribute("aria-pressed", String(manual));
        if (((scroll === "live" && active) || (scroll === "manual" && manual)) && !container.hidden) {
          const bounds = scrollBox.getBoundingClientRect(), item = row.getBoundingClientRect();
          const pinned = scrollBox.querySelector(".transit-compare-row.is-expanded")?.getBoundingClientRect();
          const visibleTop = bounds.top + (pinned?.height ?? 0);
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
        if (!installed.has(dataFeed)) {
          dataFeed = main;
          data = installed.get(main)?.data;
          selected = variant = 0;
        }
        comparison = [];
        search = boarding = undefined;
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
    refresh = render;
    highlight = paint;
    scope.defer(() => { if (refresh === render) { refresh = () => {}; highlight = () => {}; refreshArea = () => {}; } });
    render();
  };
  function describeVehicle(feed, record) {
    const match = tripMatch(feed, record);
    return match ? [match.route.label, match.trip.headsign].filter(Boolean).join(" · ") : "";
  }
  return { mount, observeVehicle, liveFeeds, hasLive, matches, describeVehicle, vehicleVisit, clearSelection,
    canNarrowVehicle(feed, record) {
      const match = tripMatch(feed, record), chosen = selection();
      return !!match && (chosen.length !== 1 || chosen[0].feed !== feed ||
        chosen[0].routeIndex !== match.routeIndex || chosen[0].variantIndex !== match.variantIndex);
    },
    narrowVehicle(feed, record) {
      const match = tripMatch(feed, record);
      if (match) narrow({feed, routeIndex: match.routeIndex, variantIndex: match.variantIndex});
    },
    hasSelection: () => !search && !!selection().length,
    setFilter(value) { filterLive = value; onChange(); },
    credits: () => [...new Set([...installed.keys()].map(feed => feed.source?.credit).filter(Boolean))] };
}
