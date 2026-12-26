import { DivIcon, Marker, LayerGroup, Popup, Polyline, CircleMarker } from "leaflet";
import { panelServiceKey } from "../../src/index.js";
import { startPolling } from "./poll.js";
import { createRouteBrowser } from "./routes.js";

import { mountTabs } from "./tabs.js";
import { mapCredits } from "./credits.js";

const id = "x-live-transit";
const busOffsets = new WeakMap();
const anchorIcon = new DivIcon({
  className: "transit-bus-origin", iconSize: [20, 22], iconAnchor: [10, 11],
  html: `<svg class="transit-bus-anchor" width="20" height="22" aria-hidden="true"><line x1="10" y1="11"/><circle cx="10" cy="11" r="2.1"/></svg>`,
});
const busIcon = new DivIcon({
  className: "live-transit-vehicle",
  iconSize: [20, 22],
  iconAnchor: [10, 11],
  html: `  <svg class="transit-bus-icon" viewBox="0 0 20 22" aria-hidden="true" focusable="false">
    <path class="transit-bus-shield" d="M5 1h10a4 4 0 0 1 4 4v9l-4 6H5l-4-6V5a4 4 0 0 1 4-4Z"/>
    <path class="transit-bus-body" d="M6 4h8a2 2 0 0 1 2 2v8l-1 1v2h-2v-2H7v2H5v-2l-1-1V6a2 2 0 0 1 2-2Z"/>
    <path class="transit-bus-window" d="M6 6h8v4H6zm0 6h2v1H6zm6 0h2v1h-2z"/>
  </svg>
  <svg class="transit-vehicle-clock" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
    <circle cx="7" cy="7" r="5.75"/><path d="M7 3.7v3.5l2.3 1.4"/>
  </svg>`,
});
function markVehicle(marker, selected) {
  marker.getElement()?.classList.toggle("transit-vehicle-selected", selected);
  marker.setZIndexOffset(selected ? 1000 : 0);
}

export default {
  id,
  requires: ["tilia-panel", "tilia-toolbar"],
  setup(context, { feeds = [], intervalMs = 30000, language = document.documentElement.lang } = {}) {
    if (!Number.isFinite(intervalMs) || intervalMs < 1000) throw new RangeError("Invalid intervalMs");
    const ja = /^ja(?:-|$)/i.test(language);
    const tr = (j, e) => ja ? j : e;
    const title = tr("ライブ交通", "Live transit");
    feeds = feeds.filter(feed => feed.staticUrl);
    if (new Set(feeds.map(feed => feed.staticUrl)).size !== feeds.length) throw new Error("Duplicate transit datasets");
    const measurementTime = new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", {
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "Asia/Tokyo",
    });
    for (const source of feeds) {
      const cadence = source.intervalMs ?? intervalMs;
      if (!Number.isFinite(cadence) || cadence < 1000) throw new RangeError("Invalid feed intervalMs");
    }
    let activeTab = 0;
    const panel = context.services.require(panelServiceKey);
    context.styles.use({ id, href: new URL("./styles.css", import.meta.url).href });
    // Create these before the route browser: within the geometry band, its stops
    // paint over vehicle tails and next-stop cues, not the other way around.
    const anchorPane = context.map.createPane({ name: "transit-origin", band: "geometry" });
    const cuePane = context.map.createPane({ name: "transit-cue", band: "geometry" });
    const updateCredits = mapCredits(context);
    let staticCredits = new Set();
    const compact = matchMedia("(max-width: 640px)");
    function openPanel() {
      return panel.open({id, title, mount, layout:compact.matches ? "bottom" : "side"});
    }
    compact.addEventListener("change", () => {
      if (panel.isOpen(id)) {
        const restore = mountRoutes?.rememberPanel();
        handle = openPanel();
        restore?.();
      }
    }, {signal:context.scope.signal});
    const mountRoutes = feeds.length ? createRouteBrowser(context, feeds, ja, () => {
      if (panel.isOpen(id)) selectTab?.(0);
      else { activeTab = 0; handle = openPanel(); }
    }, () => syncLive(), sources => { staticCredits = sources; syncCredits(); }, mapInput) : null;
    const livePane = context.map.createPane({ name: "transit-live", band: "markers" });
    const group = new LayerGroup();
    const markers = new Map();
    context.map.attachLayer(group);
    let enabled = false, vehicle, handle, selectTab, chooser, status = () => {};
    let filter = true, vehiclePopup, vehicleText, cueLine, cueStop, ageTimer, popupReason;
    let scheduledFrame;
    const sessions = new Map();

    function freshness(session, record, now = Date.now()) {
      const observed = record?.observed;
      const measured = observed > 0 && Number.isFinite(new Date(observed * 1000).getTime()) ? observed : null;
      const expires = Math.min(session.timestamp, measured ?? session.timestamp) * 1000 + 90_000;
      const stale = session.timestamp > 0 && expires <= now;
      const reason = session.failed ? "error" : stale ? "stale" : measured === null ? "missing" :
        measured * 1000 > now ? "future" : "fresh";
      return { measured, expires, stale, reason };
    }

    const tripKey = r => r?.tripId ? JSON.stringify([r.tripId, r.tripDate, r.tripStart, r.relationship, r.routeId]) : "";
    function rememberStops(feed, session) {
      for (const key of session.history.keys()) if (!session.vehicles.has(key)) session.history.delete(key);
      for (const [key, record] of session.vehicles) {
        const signature = tripKey(record);
        if (session.history.get(key)?.signature !== signature) session.history.delete(key);
        if (!signature || freshness(session, record).reason !== "fresh") continue;
        const match = mountRoutes?.vehicleVisit(feed, record);
        if (match?.visit) session.history.set(key, {signature, name: match.visit.name, stopped: match.stopped,
          observed: record.observed});
      }
    }

    function atStop(pos, point) {
      return !!point && Math.abs(pos.lat - point[0]) <= .000005 && Math.abs(pos.lng - point[1]) <= .000005;
    }

    function measurementLabel({ measured }) {
      return measured === null ? tr("測位時刻なし", "No position timestamp") :
        tr("最終測位 ", "Last measured ") + measurementTime.format(measured * 1000) + " JST";
    }

    function refreshAges(updatePopup = true) {
      clearTimeout(ageTimer);
      const now = Date.now();
      let deadline = Infinity, activeReason;
      for (const session of sessions.values()) {
        session.delayed = 0;
        session.latest = null;
      }
      for (const [feed, session] of sessions) for (const [key, marker] of session.markers) {
        const age = freshness(session, session.vehicles.get(key), now);
        if (age.stale) session.delayed++;
        if (age.measured && age.measured > session.latest) session.latest = age.measured;
        if (vehicle?.feed === feed && vehicle.key === key) activeReason = age.reason;
        const el = marker.getElement();
        if (el) {
          el.classList.toggle("transit-vehicle-stale", age.stale);
          const state = age.reason === "error" ? tr("配信の取得に失敗", "Feed unavailable") :
            age.stale ? tr("位置情報が古い", "Stale position") : "";
          const title = [feed.label, tr("車両 ", "Vehicle ") + key, measurementLabel(age), state].filter(Boolean).join(" · ");
          if (el.title !== title) {
            el.title = title;
            el.setAttribute("aria-label", title);
          }
        }
        if (session.timestamp > 0 && age.expires > now) deadline = Math.min(deadline, age.expires);
        if (age.reason === "future") deadline = Math.min(deadline, age.measured * 1000);
      }
      if (updatePopup || activeReason !== popupReason) showVehicle();
      if (!updatePopup) { scheduleBadges(); status(); }
      if (Number.isFinite(deadline)) ageTimer = setTimeout(() => refreshAges(false), Math.max(1, deadline - Date.now()));
    }

    function updateVehicleMarks() {
      for (const [source, session] of sessions) for (const [id, marker] of session.markers) {
        markVehicle(marker, source === vehicle?.feed && id === vehicle?.key);
      }
    }
    function removeCue() {
      if (cueLine) group.removeLayer(cueLine);
      if (cueStop) group.removeLayer(cueStop);
      cueLine = cueStop = undefined;
    }
    let popupClock, clockMeasured, clockElapsed, clockLast, clockNow, vehicleDetail;
    function updatePopupClock() {
      const now = Date.now();
      clockElapsed.textContent = clockMeasured === null ? tr("測位時刻なし", "No position timestamp") :
        now < clockMeasured * 1000 ? tr("測位時刻が現在より先", "Measurement is in the future") :
        tr("測位から +" + Math.floor((now - clockMeasured * 1000) / 1000) + "秒",
          "+" + Math.floor((now - clockMeasured * 1000) / 1000) + " s since measurement");
      clockLast.textContent = clockMeasured === null ? tr("なし", "Not available") : measurementTime.format(clockMeasured * 1000);
      clockNow.textContent = measurementTime.format(now);
    }
    function mountPopupClock(root) {
      clockElapsed = document.createElement("strong");
      clockElapsed.className = "transit-vehicle-elapsed";
      const times = document.createElement("dl");
      times.className = "transit-vehicle-times";
      const row = name => {
        const label = document.createElement("dt"), value = document.createElement("dd");
        label.textContent = name;
        times.append(label, value);
        return value;
      };
      clockLast = row(tr("最終測位", "Last measured"));
      clockNow = row(tr("現在時刻", "Current time"));
      const zone = document.createElement("small");
      zone.className = "transit-vehicle-zone";
      zone.textContent = "JST";
      vehicleDetail = document.createElement("div");
      const timing = document.createElement("div");
      timing.className = "transit-vehicle-timing";
      timing.append(times, zone);
      root.append(clockElapsed, timing, vehicleDetail);
      clearInterval(popupClock);
      popupClock = setInterval(updatePopupClock, 1000);
    }

    function closeVehicle() {
      clearInterval(popupClock);
      vehicle = popupReason = undefined;
      const popup = vehiclePopup;
      vehiclePopup = vehicleText = undefined;
      if (popup) group.removeLayer(popup);
      removeCue();
      updateVehicleMarks();
      mountRoutes?.observeVehicle(undefined);
    }
    function showVehicle(explicit = false) {
      if (!vehicle) return;
      const session = sessions.get(vehicle.feed);
      const marker = session?.markers.get(vehicle.key);
      const record = session?.vehicles.get(vehicle.key);
      if (!marker || !record) return closeVehicle();
      const age = freshness(session, record);
      popupReason = age.reason;
      const fresh = age.reason === "fresh";
      mountRoutes?.observeVehicle(fresh ? { ...record, feed: vehicle.feed } : undefined, explicit);
      const description = mountRoutes?.describeVehicle(vehicle.feed, record);
      // Exact trip/route matching and position freshness are independent facts.
      const match = mountRoutes?.vehicleVisit(vehicle.feed, record);
      const pos = marker.getLatLng();
      const next = fresh ? match?.visit : undefined;
      const coincident = atStop(pos, next?.point);
      const historical = age.stale ? (age.measured && match?.visit ? {
        name: match.visit.name, stopped: match.stopped, observed: age.measured,
      } : session.history.get(vehicle.key)) : null;
      if (explicit) {
        const popup = vehiclePopup;
        vehiclePopup = undefined;
        if (popup) group.removeLayer(popup);
        vehicleText = document.createElement("div");
        vehicleText.className = "transit-vehicle-info";
        mountPopupClock(vehicleText);
        vehiclePopup = new Popup({ autoPan: false, closeOnClick: false, offset: popupOffset(marker) })
          .setLatLng(pos).setContent(vehicleText);
        const current = vehiclePopup;
        current.on("remove", () => {
          if (vehiclePopup === current) closeVehicle();
        });
        group.addLayer(current);
      }
      if (vehiclePopup) {
        const title = document.createElement("strong");
        title.className = "transit-vehicle-title";
        title.textContent = [vehicle.feed.label, description].filter(Boolean).join(" · ");
        const metadata = document.createElement("small");
        metadata.className = "transit-vehicle-meta";
        metadata.textContent = tr("車両 ", "Vehicle ") + vehicle.key;
        vehicleText.dataset.freshness = age.reason;
        clockMeasured = age.measured;
        updatePopupClock();
        const state = document.createElement("p");
        state.textContent = age.reason === "error" ? tr("配信エラー", "Feed unavailable") :
          age.reason === "stale" ? tr("古い位置情報", "Stale position") :
          age.reason !== "fresh" ? "" :
          next ? (match.stopped ?
          tr(next.name + "に停車中", "Stopped at " + next.name) :
          tr("次の停留所：" + next.name + "（接近）", "Next stop: " + next.name + " (approaching)")) :
          tr("次の停留所：不明", "Next stop: unknown");
        const keepFocus = vehicleDetail.contains(document.activeElement);
        vehicleDetail.replaceChildren(title, metadata);
        if (state.textContent) vehicleDetail.append(state);
        if (historical) {
          const previous = document.createElement("small");
          previous.className = "transit-historical-stop";
          const recordedAt = historical.observed === age.measured ? "" :
            "（" + measurementTime.format(historical.observed * 1000) + " JST）";
          previous.textContent = historical.stopped
            ? tr("過去の配信：" + historical.name + "に停車中" + recordedAt,
              "Earlier report: stopped at " + historical.name + recordedAt)
            : tr("過去の配信：" + historical.name + "へ接近" + recordedAt,
              "Earlier report: approaching " + historical.name + recordedAt);
          vehicleDetail.append(previous);
        }
        if (match && mountRoutes?.canNarrowVehicle(vehicle.feed, record)) {
          const narrow = document.createElement("button");
          narrow.type = "button";
          narrow.textContent = tr("この経路を表示", "Show this path");
          narrow.onclick = () => mountRoutes?.narrowVehicle(vehicle.feed, record);
          vehicleDetail.append(narrow);
          if (keepFocus) narrow.focus({preventScroll: true});
        } else if (keepFocus) vehiclePopup.getElement()?.querySelector(".leaflet-popup-close-button")?.focus({preventScroll: true});
        if (next?.point && !match.stopped && !coincident) {
          const hint = document.createElement("small");
          hint.textContent = tr("破線は次の停留所への目印です。走行経路ではありません。",
            "The dashed line points to the next stop; it is not a travel path.");
          vehicleDetail.append(hint);
        }
        vehiclePopup.options.offset = popupOffset(marker);
        vehiclePopup.setLatLng(pos);
        vehiclePopup.update();
      }
      if (!next?.point || match.stopped) return removeCue();
      if (coincident && cueLine) { group.removeLayer(cueLine); cueLine = undefined; }
      if (!coincident) {
        if (!cueLine) {
          cueLine = new Polyline([pos, next.point], {
            pane: cuePane.name, color: "#007968", dashArray: "4 5", weight: 2,
            interactive: false, className: "transit-next-cue",
          });
          group.addLayer(cueLine);
        } else cueLine.setLatLngs([pos, next.point]);
      }
      if (!cueStop) {
        cueStop = new CircleMarker(next.point, {
          pane: cuePane.name, color: "#007968", radius: 11, weight: 3,
          fill: false, interactive: false, className: "transit-next-stop",
        });
        group.addLayer(cueStop);
      } else cueStop.setLatLng(next.point);
    }

    function syncCredits() {
      updateCredits(staticCredits, [...sessions].filter(([,session]) => session.markers.size > 0).map(([feed]) => feed));
    }
    function clickVehicle(feed, key) {
      if (feed === vehicle?.feed && key === vehicle?.key) return closeVehicle();
      vehicle = { feed, key };
      updateVehicleMarks();
      selectTab?.(0);
      showVehicle(true);
    }

    function candidatesAt(x, y, radius) {
      const hits = [];
      for (const [feed, session] of sessions) for (const [key, marker] of session.markers) {
        const svg = marker.getElement()?.querySelector(".transit-bus-icon");
        if (!svg?.isConnected) continue;
        const b = svg.getBoundingClientRect();
        const map = svg.closest(".leaflet-container")?.getBoundingClientRect();
        if (!map || x < map.left || x > map.right || y < map.top || y > map.bottom ||
            b.right < map.left || b.left > map.right || b.bottom < map.top || b.top > map.bottom) continue;
        const cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
        const top = document.elementFromPoint(cx, cy);
        if (!top || top.closest(".tilia-side-panel")) continue;
        if (x >= b.left - radius && x <= b.right + radius && y >= b.top - radius && y <= b.bottom + radius) {
          hits.push({ feed, key, marker });
        }
      }
      return hits;
    }

    function closeChooser() { if (chooser) group.removeLayer(chooser); chooser = undefined; }
    function mapInput({originalEvent,latlng},direct) {
      const {clientX,clientY} = originalEvent;
      const nearby = candidatesAt(clientX,clientY,6);
      if (direct?.vehicle) {
        const index = nearby.findIndex(hit => hit.marker === direct.vehicle.marker);
        if (index >= 0) nearby.splice(index,1);
        nearby.unshift(direct.vehicle);
      }
      const vehicles = nearby.map(({feed,key,marker}) => ({
        label:[feed.label,tr("車両 ","Vehicle ")+key,mountRoutes.describeVehicle(feed,sessions.get(feed)?.vehicles.get(key))].filter(Boolean).join(" · "),
        run() {
          if (sessions.get(feed)?.markers.get(key) === marker) clickVehicle(feed,key);
        },
      }));
      closeChooser();
      if (mountRoutes.resolveInput(originalEvent,latlng,direct,vehicles)) return true;
      return nearby.length > 1 && chooseAt(originalEvent,latlng,direct?.vehicle);
    }
    function chooseAt(event, latlng, clicked) {
      const { clientX, clientY } = event ?? {};
      const hits = Number.isFinite(clientX) ? candidatesAt(clientX, clientY, 6) : [];
      if (!hits.length && clicked) hits.push(clicked);
      if (!hits.length) return false;
      closeChooser();
      if (hits.length === 1) { clickVehicle(hits[0].feed, hits[0].key); return true; }
      const box = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = tr("この位置の車両：", "Vehicles here: ") + hits.length;
      box.append(heading);
      for (const { feed, key } of hits) {
        const button = document.createElement("button");
        button.type = "button";
        const record = sessions.get(feed)?.vehicles.get(key);
        const label = mountRoutes?.describeVehicle(feed, record);
        const session = sessions.get(feed);
        const verified = freshness(session, record).reason === "fresh" && mountRoutes?.vehicleVisit(feed, record);
        const info = [label, verified?.visit && (verified.stopped ?
          tr("停車中：" + verified.visit.name, "Stopped at " + verified.visit.name) :
          tr("次：" + verified.visit.name, "Next: " + verified.visit.name))].filter(Boolean).join(" · ");
        button.textContent = [sessions.size > 1 ? feed.label : "", info, tr("車両 ", "Vehicle ") + key].filter(Boolean).join(" · ");
        button.onclick = () => { closeChooser(); clickVehicle(feed, key); };
        box.append(button);
      }
      box.className = "transit-vehicle-chooser";
      chooser = new Popup({ autoPan: false, closeOnClick: false }).setLatLng(latlng).setContent(box);
      group.addLayer(chooser);
      return true;
    }

    function popupOffset(marker) {
      const el = marker.getElement();
      const bounds = el?.querySelector(".transit-bus-icon")?.getBoundingClientRect();
      const panel = el?.closest(".leaflet-container")?.querySelector(".tilia-side-panel:not(.tilia-side-panel-hidden)")?.getBoundingClientRect();
      const [dx, dy] = busOffsets.get(el) ?? [0, 0];
      const avoid = bounds && panel && bounds.right + 130 > panel.left && panel.left > bounds.left
        ? Math.max(-115, panel.left - bounds.right - 115) : 0;
      return [dx + avoid, dy - 12];
    }

    function removeAnchor(session, key) {
      const anchor = session.anchors.get(key);
      if (!anchor) return;
      group.removeLayer(anchor);
      session.anchors.delete(key);
    }
    function placeBus(feed, session, key, marker, el, stops, zoom) {
      const a = el.getBoundingClientRect();
      const map = el.closest(".leaflet-container");
      const frame = map?.getBoundingClientRect();
      if (!frame || a.right < frame.left || a.left > frame.right ||
          a.bottom < frame.top || a.top > frame.bottom) { removeAnchor(session, key); return; }
      const panel = map.querySelector(".tilia-side-panel:not(.tilia-side-panel-hidden)")?.getBoundingClientRect();
      const overlaps = (b, x, y, gap = 0) => a.left + x < b.right + gap &&
        a.right + x > b.left - gap && a.top + y < b.bottom + gap && a.bottom + y > b.top - gap;
      const previous = busOffsets.get(el) ?? [0, 0];
      const wasShifted = !!(previous[0] || previous[1]);
      let approach;
      const record = session.vehicles.get(key);
      const pos = marker.getLatLng();
      const match = freshness(session, record).reason === "fresh" && mountRoutes?.vehicleVisit(feed, record);
      if (match?.previous?.point && !match.stopped && atStop(pos, match.visit?.point) && !atStop(pos, match.previous.point)) {
        const here = context.map.project(pos, zoom);
        const before = context.map.project({lat: match.previous.point[0], lng: match.previous.point[1]}, zoom);
        const dx = before.x - here.x, dy = before.y - here.y, length = Math.hypot(dx, dy);
        if (length >= 1) approach = [Math.round(30 * dx / length), Math.round(30 * dy / length)];
      }
      let chosen = [0, 0];
      if (approach || stops.some(b => overlaps(b, 0, 0, wasShifted ? 3 : 0))) {
        const choices = [...(approach ? [approach] : []), previous, [26, 0], [-26, 0], [0, -27], [0, 27], [23, -20], [-23, -20]];
        chosen = choices.find(([x,y]) => (x || y) && a.left + x >= frame.left && a.right + x <= frame.right &&
          a.top + y >= frame.top && a.bottom + y <= frame.bottom && (!panel || !overlaps(panel,x,y,3)) &&
          !stops.some(b => overlaps(b,x,y,2))) ??
          choices.filter(([x,y]) => (x || y) && a.left+x >= frame.left && a.right+x <= frame.right &&
            a.top+y >= frame.top && a.bottom+y <= frame.bottom && (!panel || !overlaps(panel,x,y,3)))
          .sort((p,q) => stops.filter(b => overlaps(b,...p)).length - stops.filter(b => overlaps(b,...q)).length)[0] ?? [0,0];
      }
      const [x,y] = chosen;
      busOffsets.set(el, chosen);
      el.style.setProperty("--transit-bus-x", x + "px");
      el.style.setProperty("--transit-bus-y", y + "px");
      el.classList.toggle("transit-bus-shifted", !!(x || y));
      el.classList.toggle("transit-bus-approach", !!approach && x === approach[0] && y === approach[1] && !stops.some(b => overlaps(b,x,y,2)));
      if (!x && !y) { removeAnchor(session, key); return; }
      let anchor = session.anchors.get(key);
      if (!anchor) {
        anchor = new Marker(pos, {pane: anchorPane.name, icon: anchorIcon, keyboard: false, interactive: false});
        group.addLayer(anchor);
        session.anchors.set(key, anchor);
      } else anchor.setLatLng(pos);
      const line = anchor.getElement()?.querySelector(".transit-bus-anchor line");
      if (!line) return;
      line.setAttribute("x2", 10 + x);
      line.setAttribute("y2", 11 + y);
    }

    function scheduleBadges() {
      cancelAnimationFrame(scheduledFrame);
      scheduledFrame = requestAnimationFrame(() => {
        const seen = [], stopBounds = new Map();
        const zoom = context.map.getViewport().zoom;
        for (const [feed, session] of sessions) for (const [key, marker] of session.markers) {
          const el = marker.getElement(), map = el?.closest(".leaflet-container");
          if (!el || !map) continue;
          if (!stopBounds.has(map)) stopBounds.set(map, [...map.querySelectorAll(".static-transit-stop, .transit-compared-stop, .transit-area-stop")]
            .map(stop => stop.getBoundingClientRect()).filter(bounds => bounds.width && bounds.height));
          placeBus(feed, session, key, marker, el, stopBounds.get(map), zoom);
          if (vehiclePopup && sessions.get(vehicle?.feed)?.markers.get(vehicle.key) === marker) {
            vehiclePopup.options.offset = popupOffset(marker);
            vehiclePopup.update();
          }
        }
        for (const session of sessions.values()) for (const marker of session.markers.values()) {
          const el = marker.getElement();
          if (!el) continue;
          el.querySelector(".transit-vehicle-count")?.remove();
          const box = el.querySelector(".transit-bus-icon").getBoundingClientRect();
          const bounds = el.closest(".leaflet-container")?.getBoundingClientRect();
          if (bounds && box.right >= bounds.left && box.left <= bounds.right &&
              box.bottom >= bounds.top && box.top <= bounds.bottom) seen.push({el, box});
        }
        // Index rendered rectangles by screen cell; test only actual overlapping icon bounds.
        const cells = new Map(), groups = new Map();
        for (const current of seen) {
          const { box } = current, x = Math.floor(box.x / 24), y = Math.floor(box.y / 24);
          let found;
          for (let dx = -1; dx <= 1 && !found; dx++) for (let dy = -1; dy <= 1 && !found; dy++) {
            found = cells.get((x + dx) + ":" + (y + dy))?.find(({ box: a }) =>
              box.left < a.right && box.right > a.left && box.top < a.bottom && box.bottom > a.top);
          }
          if (found) {
            current.group = found.group;
            groups.set(found.group, (groups.get(found.group) ?? 1) + 1);
          } else current.group = current;
          const key = x + ":" + y;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(current);
        }
        for (const [anchor, count] of groups) {
          const badge = document.createElement("span");
          badge.className = "transit-vehicle-count";
          badge.textContent = count;
          anchor.el.append(badge);
        }
      });
    }

    function reconcile(feed, session) {
      for (const [key, marker] of session.markers) {
        if (session.positions.has(key) && mountRoutes.matches(feed, session.vehicles.get(key))) continue;
        group.removeLayer(marker);
        removeAnchor(session, key);
        session.markers.delete(key);
      }
      for (const [key, coords] of session.positions) {
        if (!mountRoutes.matches(feed, session.vehicles.get(key))) continue;
        const existing = session.markers.get(key);
        if (existing) existing.setLatLng(coords);
        else {
          const marker = new Marker(coords, { pane: livePane.name, icon: busIcon, keyboard: false,
            bubblingPointerEvents:false, bubblingMouseEvents:false });
          marker.on("click", event => mapInput(event,{vehicle:{feed,key,marker}}));
          group.addLayer(marker);
          session.markers.set(key, marker);
          markVehicle(marker, vehicle?.feed === feed && vehicle.key === key);
        }
      }
    }

    function start(feed) {
      const session = { markers: new Map(), anchors: new Map(), history: new Map(), positions: new Map(), vehicles: new Map(),
        status: tr("取得中…", "Fetching…"), timestamp: 0 };
      sessions.set(feed, session);
      session.stop = startPolling(feed.url, feed.intervalMs ?? intervalMs, snapshot => {
        if (sessions.get(feed) !== session) return;
        session.received = Date.now();
        session.timestamp = snapshot.timestamp;
        session.failed = false;
        session.positions = snapshot.positions;
        session.vehicles = snapshot.vehicles;
        rememberStops(feed, session);
        closeChooser();
        reconcile(feed, session);
        syncCredits();
        refreshAges();
        scheduleBadges();
        clearTimeout(session.expiry);
        const remaining = snapshot.timestamp * 1000 + 90_000 - Date.now();
        const count = snapshot.positions.size;
        const stale = () => {
          session.receiving = false;
          session.status = tr("古い配信", "Stale feed");
          refreshAges();
          status();
        };
        if (remaining > 0) {
          session.receiving = true;
          session.status = count ? tr("受信中", "Receiving") : tr("車両なし", "No vehicles");
          session.expiry = setTimeout(stale, remaining + 1);
        } else stale();
        status();
      }, terminal => {
        clearTimeout(session.expiry);
        session.failed = true;
        session.receiving = false;
        session.status = terminal ? tr("取得停止", "Stopped") : tr("取得失敗 再試行", "Retrying");
        refreshAges();
        status();
      });
    }

    function syncLive() {
      if (!mountRoutes) return;
      const wanted = enabled ? mountRoutes.liveFeeds() : [];
      for (const [feed, session] of sessions) {
        if (wanted.includes(feed)) continue;
        session.stop?.();
        clearTimeout(session.expiry);
        for (const marker of session.markers.values()) group.removeLayer(marker);
        for (const key of session.anchors.keys()) removeAnchor(session, key);
        sessions.delete(feed);
        if (vehicle?.feed === feed) closeVehicle();
      }
      for (const feed of wanted) if (!sessions.has(feed)) start(feed);
      for (const [feed, session] of sessions) reconcile(feed, session);
      syncCredits();
      closeChooser();
      refreshAges();
      status();
      scheduleBadges();
    }

    context.map.listen("click", ({ containerPoint, latlng }) => {
      if (chooser) return closeChooser();
      if (mountRoutes?.dismissMapMenu()) return;
      const bounds = mountRoutes?.mapBounds();
      if (bounds && containerPoint && mapInput({latlng,originalEvent:{
        clientX:bounds.left+containerPoint.x,clientY:bounds.top+containerPoint.y,
      }})) return;
      if (!bounds && containerPoint) {
        const marker = [...sessions.values()].find(s => s.markers.size)?.markers.values().next().value;
        const frame = marker?.getElement()?.closest(".leaflet-container")?.getBoundingClientRect();
        if (frame && chooseAt({clientX:frame.left+containerPoint.x,clientY:frame.top+containerPoint.y},latlng)) return;
      }
      closeVehicle();
      mountRoutes?.clearSelection();
    });
    context.map.listen("moveend", () => { closeChooser(); scheduleBadges(); });
    function mount({ container, scope }) {
      const tabs = mountTabs(container, [tr("路線", "Routes"), tr("データ", "Data")], activeTab,
        index => { activeTab = index; if (!index) mountRoutes?.restorePosition(); },
        () => mountRoutes?.capturePosition());
      const [routes, controls] = tabs.panels;
      routes.classList.add("transit-live-host");
      const openData = () => { tabs.select(1); container.querySelector('[role="tab"][aria-selected="true"]').focus(); };
      selectTab = tabs.select;
      scope.defer(() => { if (selectTab === tabs.select) selectTab = undefined; });

      const row = document.createElement("div");
      row.className = "transit-live-row";
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.onchange = () => { enabled = check.checked; syncLive(); };
      check.dataset.transitFocus = "vehicles";
      check.setAttribute("aria-label",tr("ライブ車両","Live vehicles"));
      label.append(check,tr("車両","Live"));
      const filterLabel = document.createElement("label");
      const only = document.createElement("input");
      only.type = "checkbox";
      only.dataset.transitFocus = "filter";
      only.setAttribute("aria-label",tr("選択経路のみ","Selected paths only"));
      only.checked = filter;
      only.onchange = () => { filter = only.checked; mountRoutes?.setFilter(filter); };
      filterLabel.append(only,tr("注目のみ","Focused only"));

      const indicator = document.createElement("button");
      indicator.type = "button";
      indicator.className = "transit-live-indicator";
      indicator.dataset.transitFocus = "feed-status";
      indicator.setAttribute("aria-haspopup","dialog");
      const output = document.createElement("span");
      output.setAttribute("role","status");
      output.className = "transit-live-status";
      const numbers = document.createElement("span");
      numbers.className = "transit-feed-time";
      indicator.append(output,numbers);

      const dialog = document.createElement("dialog");
      dialog.className = "transit-feed-details";
      const heading = document.createElement("strong");
      heading.textContent = tr("配信状況","Live feed status");
      dialog.setAttribute("aria-label",heading.textContent);
      const content = document.createElement("p");
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = tr("閉じる","Close");
      close.onclick = () => dialog.close();
      dialog.onkeydown = event => { if (event.key === "Escape") event.stopPropagation(); };
      dialog.append(heading,content,close);
      indicator.onclick = () => { status(); dialog.showModal(); };
      row.append(label,filterLabel,indicator,dialog);
      // Reserve the strip before the route browser measures its reading anchor.
      routes.append(row);
      if (mountRoutes) mountRoutes.mount(routes, controls, scope, openData, tabs.actions, compact);
      else routes.prepend(document.createTextNode(tr("路線データは設定されていません。", "No static route data configured.")));

      const write = (element,value) => {
        if (element.textContent !== value) element.textContent = value;
      };
      const time = seconds => seconds ? measurementTime.format(seconds*1000) : "—";
      const update = () => {
        const available = mountRoutes?.hasLive();
        only.disabled = !mountRoutes?.hasSelection() || !available || !enabled;
        check.disabled = !available;
        check.checked = enabled && !!available;
        const feeds = [...sessions.values()];
        const first = feeds[0];
        const failed = feeds.filter(s => s.failed).length;
        const stale = feeds.find(s => !s.failed && s.timestamp && !s.receiving);
        const delayed = feeds.some(s => s.delayed);
        const waiting = enabled && available && mountRoutes?.waiting();
        function summaryText() {
          if (!available) return tr("配信なし","No live feed");
          if (!enabled) return tr("停止中","Off");
          if (waiting) return tr("注目待ち","Pick a path");
          if (!first) return tr("対象なし","No targets");
          if (failed && failed < feeds.length) return tr("一部失敗","Partial failure");
          if (failed && feeds.length > 1) return tr("取得失敗","Feed error");
          const inactive = stale ?? feeds.find(s => !s.receiving);
          if (inactive) return inactive.status;
          if (delayed) return tr("受信中・測位遅延","Position delay");
          return feeds.find(s => s.positions.size)?.status ?? first.status;
        }
        const summary = summaryText();
        const displayed = feeds.reduce((n,s)=>n+s.markers.size,0);
        const received = feeds.reduce((n,s)=>n+s.positions.size,0);
        const totals = displayed+"/"+received+tr("台","");
        const clock = feeds.length === 1 ? time(first.timestamp) : feeds.length+tr("配信"," feeds");
        write(output,summary);
        write(numbers,first ? totals+" · "+clock : "");
        indicator.classList.toggle("is-warning",!!(failed || stale || delayed));
        const counts = tr("表示 / 受信 ","Shown / received ")+totals;
        const name = [heading.textContent,summary,first && counts,first && clock].filter(Boolean).join(" · ");
        if (indicator.title !== name) {
          indicator.setAttribute("aria-label",name);
          indicator.title = name;
        }
        const detail = waiting ? tr("経路を選ぶと車両を表示","Select a path to show vehicles") :
          enabled && available && !first ? tr("エリア表示をオンにするか、経路を選んで「注目のみ」をオンにしてください。",
            "Show the area or select a path and turn on Focused only.") : summary;
        const lines = [detail];
        for (const [feed,s] of sessions) {
          lines.push("",feed.label+" · "+s.status,
            tr("表示 / 受信 ","Shown / received ")+s.markers.size+"/"+s.positions.size+tr("台",""),
            tr("配信時刻 ","Feed time ")+time(s.timestamp)+" JST",
            tr("最終受信 ","Last received ")+time(s.received/1000)+" JST");
          if (s.markers.size) lines.push(tr("表示車両の最新測位 ","Latest shown position ")+time(s.latest)+" JST",
            tr("測位遅延 ","Delayed positions ")+s.delayed+tr("台",""));
        }
        write(content,lines.join("\n"));
      };
      status = update;
      update();
      scope.defer(() => { if (status === update) status = () => {}; });
    }

    context.scope.signal.addEventListener("abort", () => {
      cancelAnimationFrame(scheduledFrame);
      clearTimeout(ageTimer);
      closeChooser();
      closeVehicle();
      for (const session of sessions.values()) { session.stop?.(); clearTimeout(session.expiry); }
      sessions.clear();
    }, { once: true });
    context.scope.defer(() => handle?.dispose(), { retry: "safe" });
    context.contributions.toolbar.register({
      id, group: "topleft", rank: 10,
      descriptor: {
        kind: "action", priority: "normal", label: title, iconText: "🚍",
        activate() {
          if (panel.isOpen(id)) return panel.close(id);
          handle = openPanel();
        },
      },
    });
  },
};
