// Keep a row and an offset rather than trusting absolute pixels after reflow.
function scroller(section) {
  return section.querySelector(":scope > .transit-comparison, :scope > .transit-stop-rail");
}
function topEdge(box) {
  const pinned = box.querySelector(".is-expanded");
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
  return {scroll:box.scrollTop, path:row && rowKey(row), visit:row?.dataset.stopIndex,
    offset:row && layoutTop(row) - top};
}
export function applyPosition(section, position) {
  const box = scroller(section);
  if (!position || !box?.clientHeight) return false;
  box.scrollTop = position.scroll;
  if (position.scroll === 0) return true;
  const row = [...box.querySelectorAll(".transit-compare-row, [data-stop-index]")]
    .find(item => rowKey(item) === position.path && item.dataset.stopIndex === position.visit);
  if (!row) return false;
  box.scrollTop += layoutTop(row) - topEdge(box) - position.offset;
  return true;
}
