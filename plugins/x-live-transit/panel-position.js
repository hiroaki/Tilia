// Keep a row and an offset rather than trusting absolute pixels after reflow.
function scroller(section) {
  return section.querySelector(":scope > .transit-comparison, :scope > .transit-stop-rail");
}
function topEdge(box) {
  const pinned = box.querySelector(".is-expanded:not(.is-unpinned)");
  const top = box.getBoundingClientRect().top;
  if (!pinned) return top;
  const y = layoutTop(pinned);
  return y <= top + 1 ? Math.max(top,y + pinned.offsetHeight) : top;
}

// When scrolling a visit into view, allow for its own heading at the destination.
export function visitTop(box, visit) {
  const item = visit.closest(".transit-compare-item");
  const pinned = item?.querySelector(".is-expanded:not(.is-unpinned)");
  return box.getBoundingClientRect().top + (pinned?.offsetHeight ?? 0);
}
function rowKey(row) {
  return row.closest("[data-path]")?.dataset.path ?? "";
}
// A row can still be sliding into place when another panel opens.
// Save layout coordinates so the animation does not shift the restored row.
function layoutTop(row) {
  const transform = getComputedStyle(row).transform;
  return row.getBoundingClientRect().top - (transform === "none" ? 0 : new DOMMatrix(transform).m42);
}
export function readPosition(section) {
  const box = scroller(section);
  if (!box?.clientHeight) return null;
  const top = topEdge(box);
  const row = [...box.querySelectorAll(".transit-compare-row:not(.is-expanded), [data-stop-index]")]
    .find(item => layoutTop(item) + item.offsetHeight > top);
  return {scroll:box.scrollTop, width:box.clientWidth, height:box.clientHeight,
    control:section.contains(document.activeElement) ? document.activeElement.dataset.transitFocus : undefined,
    path:row && rowKey(row), visit:row?.dataset.stopIndex,
    offset:row && layoutTop(row) - top};
}
export function applyPosition(section, position) {
  const box = scroller(section);
  if (!position || !box?.clientHeight) return false;
  const {path,visit,offset,scroll} = position;
  box.scrollTop = scroll;
  if (!scroll && position.width === box.clientWidth && position.height === box.clientHeight) return true;
  const rows = [...box.querySelectorAll(".transit-compare-row, [data-stop-index]")]
    .filter(item => rowKey(item) === path);
  const row = rows.find(item => item.dataset.stopIndex === visit);
  if (!row) {
    const heading = rows.find(item => item.matches(".transit-compare-row"));
    if (heading) {
      // A sticky heading's painted top does not identify the start of its path.
      const rail = heading.parentElement.querySelector(".transit-stop-rail");
      const start = rail ? layoutTop(rail) - heading.offsetHeight : layoutTop(heading);
      box.scrollTop += start - box.getBoundingClientRect().top;
    }
    return true; // Same frame: keep the clamped pixel position if the path disappeared.
  }
  // Crossing the sticky boundary can change the visible edge after the first move.
  box.scrollTop += layoutTop(row) - topEdge(box) - offset;
  if (visit !== undefined) {
    const delta = layoutTop(row) - topEdge(box) - offset;
    if (Math.abs(delta) > 1) box.scrollTop += delta;
  }
  return true;
}

export function restoreControl(section, key, onClamp) {
  if (!key || !section?.clientHeight) return false;
  const target = section.closest(".transit-tab-layout")?.querySelector('[data-transit-focus="' + CSS.escape(key) + '"]');
  if (!target?.offsetHeight) return false;
  const box = scroller(section);
  if (box?.contains(target)) {
    let rect = target.getBoundingClientRect();
    const top = target.closest("[data-stop-index]") ? topEdge(box) : box.getBoundingClientRect().top;
    const bottom = box.getBoundingClientRect().bottom;
    // A shorter panel may clip a previously visible control above the live bar.
    // Reveal just that edge on remount, without following an off-screen selection.
    if (onClamp && rect.top < bottom && rect.bottom > top && rect.height <= bottom-top) {
      const delta = Math.ceil(rect.bottom-bottom);
      if (delta > 0) {
        box.scrollTop += delta;
        onClamp(box);
        rect = target.getBoundingClientRect();
      }
    }
    if (rect.top < top-1 || rect.bottom > bottom+1) return false;
  }
  target.focus({preventScroll:true});
  return document.activeElement === target;
}
