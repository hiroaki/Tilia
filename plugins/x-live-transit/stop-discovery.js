import { stopPlate } from "./panel-ui.js";
import { searchStops } from "./stop-search.js";

export function distanceText(meters, tr) {
  if (!Number.isFinite(meters)) return tr("位置不明","No coordinates");
  return meters < 1000 ? Math.round(meters) + " m" : (meters / 1000).toFixed(1) + " km";
}

// Labels are local to one origin. Provider codes remain verbatim.
export function boardingPoint(item, index, tr) {
  const code = item.stop.platformCode;
  if (code) return tr("乗り場 ","Platform ") + code;
  let letters = "";
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + (n-1)%26) + letters;
  return tr("地点","Point ") + letters;
}

// Terminal candidates retain the actual order of the trip. Distinguish
// branches from the start, then same-name locations, then remaining patterns.
export function terminalLabel(choice, choices, tr) {
  const {stops, feed, route, stop} = choice;
  const first = stops[0];
  const head = stops.length === 1 ? tr("1停留所のみ","Single stop") :
    tr(first.name+" 発","From "+first.name);
  const details = [];
  let peers = choices.filter(c => c.feed === feed && c.route.id === route.id &&
    c.stop.stopId === stop.stopId && c.stops[0].name === first.name);
  for (let i = 1; peers.length > 1 && i < stops.length; i++) {
    const via = c => i < c.stops.length-1 ? c.stops[i].name : null;
    const name = via(choice);
    const same = peers.filter(c => via(c) === name);
    if (same.length < peers.length) {
      details.push(name === null ? tr(stops.length+"停留所",stops.length+" stops") : tr("経由 ","Via ")+name);
    }
    peers = same;
  }
  for (let i = 0; peers.length > 1 && i < stops.length; i++) {
    const here = stops[i];
    const same = peers.filter(c => c.stops[i]?.stopId === here.stopId);
    if (same.length < peers.length) details.push(here.name+" · "+here.stopId);
    peers = same;
  }
  if (peers.length > 1) details.push(tr("運行パターン ","Pattern ")+(peers.indexOf(choice)+1));
  return {head, details};
}

export function departureLabel(choice, choices, tr) {
  const {route, variant, stops, stop, visitIndex, headsign, next} = choice;
  const details = [tr("次は","Next: ") + next.name];
  if (choice.checkPickup && !choice.limited) {
    details.push(stop.pickupType === "2" ? tr("要電話予約","Phone ahead") :
      stop.pickupType === "3" ? tr("乗務員に確認","Contact driver") : tr("乗車条件要確認","Check pickup"));
  }
  const visits = stops.filter(s => s.stopId === stop.stopId);
  if (visits.length > 1) details.push(tr((visits.indexOf(stop)+1)+"回目","Visit "+(visits.indexOf(stop)+1)));
  // Compare what riders see first. Different stop IDs can still display
  // the same name, and one fork can leave several trips indistinguishable.
  let peers = choices.filter(c => c !== choice && c.feed === choice.feed && c.route.id === route.id &&
    c.stop?.stopId === stop.stopId && c.headsign === headsign && c.next?.name === next.name);
  const at = (c,i) => c.stops[c.visitIndex+i];
  const length = stops.length - visitIndex;
  for (let i = 2; peers.length && i <= length; i++) {
    const here = at(choice,i);
    const same = peers.filter(c => at(c,i)?.name === here?.name);
    if (same.length !== peers.length) {
      details.push(here ? tr("経由 ","Via ") + here.name : tr("終点 ","Ends at ") + stops.at(-1).name);
    }
    peers = same;
  }
  // Only resort to point IDs for trips with identical remaining names.
  for (let i = 1; peers.length && i < length; i++) {
    const here = at(choice,i);
    const same = peers.filter(c => at(c,i).stopId === here.stopId);
    if (same.length !== peers.length) {
      details.push(here.name + " · " + here.stopId);
    }
    peers = same;
  }
  if (peers.some(c => c.stops[0].name !== stops[0].name)) {
    details.push(tr("始発 ","From ") + stops[0].name);
    peers = peers.filter(c => c.stops[0].name === stops[0].name);
  }
  if (peers.some(c => c.variant.shapeId !== variant.shapeId)) {
    // Local numbering identifies alternatives without inventing a via stop.
    const shapes = new Set(choices.filter(c => c === choice || peers.includes(c)).map(c => c.variant.shapeId));
    const number = [...shapes].indexOf(variant.shapeId)+1;
    details.push(tr("経路違い ","Path variant ")+number);
  }
  return {head:headsign || tr("行先不明","Unknown destination"), details};
}

// Temporary panel view. Search text and scroll belong to the dataset generation,
// not to the comparison history. The underlying panel stays mounted on Cancel.
export function stopPicker({tr, pointLabel, memory, datasets, center, visible, related, choose, cancel}) {
  const root = document.createElement("section");
  root.className = "transit-picker";
  const bar = document.createElement("div");
  const input = document.createElement("input");
  const title = document.createElement("strong");
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = tr("キャンセル","Cancel");
  close.onclick = cancel;
  title.textContent = tr("関連地点 · 直線距離","Related stops · straight-line distance");
  input.type = "search";
  input.placeholder = tr("停留所名で探す","Find a stop by name");
  input.setAttribute("aria-label",input.placeholder);
  input.value = memory.term ?? "";
  bar.append(related ? title : input,close);
  const status = document.createElement("p");
  status.setAttribute("role","status");
  const list = document.createElement("div");
  list.className = "transit-picker-list";
  root.append(bar);
  if (!related) {
    const scope = document.createElement("p");
    scope.textContent = tr("選んだ地点と周辺の乗り場が対象です","Includes the selected stop and nearby boarding points.");
    root.append(scope);
  }
  root.append(status,list);
  const pageSize = 20;
  let results, composing = false;
  function render() {
    list.replaceChildren();
    const count = related ? results.length : Math.min(memory.limit,results.length);
    status.textContent = !related && !input.value.trim() ? tr("取得済みの全データから検索","Search all downloaded datasets") :
      !results.length ? tr("取得済みデータに該当なし。別の名前をお試しください。","No local matches. Try another name.") :
      tr(count+" / "+results.length+"件",count+" of "+results.length);
    const byLabel = new Map();
    results.slice(0,count).forEach(item => {
      const {stop,feed} = item;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "transit-picker-result";
      const name = document.createElement("strong");
      const code = related || stop.platformCode ? pointLabel(item) : "";
      name.textContent = stop.name;
      if (code) name.append(stopPlate(code));
      name.title = stop.name+" · "+stop.stopId;
      const meta = document.createElement("small");
      meta.textContent = [feed.label, !visible(feed) && tr("エリア外のデータ","Outside active datasets"),
        related ? (item.reason === "origin" ? tr("選択地点","Selected stop") : distanceText(item.distance,tr))
          : tr("地図中心から ","From center ") + distanceText(item.distance,tr)].filter(Boolean).join(" · ");
      // Keep otherwise identical stops distinguishable even without a tooltip.
      const key = JSON.stringify([name.textContent,meta.textContent]);
      const prior = byLabel.get(key);
      if (prior) {
        if (!prior.marked) prior.meta.append(" · "+prior.id);
        prior.marked = true;
        meta.append(" · "+stop.stopId);
      } else byLabel.set(key,{meta,id:stop.stopId});
      button.title = name.title;
      button.append(name,meta);
      button.onclick = () => choose(feed,stop);
      list.append(button);
    });
    if (count < results.length) {
      const more = document.createElement("button");
      more.type = "button";
      more.textContent = tr("続きを表示","Show more");
      more.onclick = () => {
        memory.limit += pageSize;
        render();
        list.children[count]?.focus();
      };
      list.append(more);
    }
  }
  function search() {
    if (composing) return;
    if (memory.term !== input.value) {
      memory.term = input.value;
      memory.limit = pageSize;
      memory.scroll = 0;
    }
    results = related ?? searchStops(input.value,datasets,center);
    render();
  }
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; search(); });
  input.oninput = event => { if (!event.isComposing) search(); };
  root.onkeydown = event => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!composing && !event.isComposing) { event.preventDefault(); cancel(); }
    }
  };
  if (!related) list.onscroll = () => { memory.scroll = list.scrollTop; };
  search();
  return {root, show() {
    if (!related) list.scrollTop = memory.scroll ?? 0;
    (related ? close : input).focus({preventScroll:true});
  }};
}
