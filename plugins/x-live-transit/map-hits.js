// Resolve screen-space hits independently of geographic path searches. Only
// registered, visible SVG paths can start a line search.
export function mapHits(event, direct, markers, lines) {
  const {clientX:x, clientY:y} = event;
  const points = [], strokes = new Set();
  if (direct?.line) strokes.add(direct.line);
  const coarse = matchMedia("(pointer:coarse)").matches;
  if (Number.isFinite(x) && Number.isFinite(y)) {
    for (const element of document.elementsFromPoint(x,y)) {
      const line = lines.get(element);
      if (line) strokes.add(line);
    }
    for (const [key, entry] of markers) {
      const box = entry.marker.getElement()?.getBoundingClientRect();
      if (!box?.width) continue;
      const distance = Math.hypot(box.x+box.width/2-x,box.y+box.height/2-y);
      if (distance <= (coarse ? 20 : box.width/2 + 1) || direct?.point === key) {
        points.push({key, distance, entry});
      }
    }
  }
  points.sort((a,b) => a.distance-b.distance);
  if (direct?.point) {
    const i = points.findIndex(p => p.key === direct.point);
    if (i >= 0) points.splice(i,1);
    points.unshift({key:direct.point,entry:markers.get(direct.point)});
  }
  return {points, strokes:[...strokes]};
}

export function pathOwners(lines) {
  const owners = new Map();
  for (const line of lines) for (const [key,value] of line.owners) owners.set(key,value);
  return [...owners.values()];
}
