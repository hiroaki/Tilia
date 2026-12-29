// Resolve once for both map SVG and UI artwork. The base color is also the
// default for an external replacement, even when every path overrides it.
export function createArtwork({ color, paths }) {
  const resolved = paths.map(({ d, fill = false, strokeWidth = 0, color: paint = color }) =>
    Object.freeze({ d, fill, strokeWidth, color: paint.toUpperCase() }));
  const first = resolved[0].color;
  const singleColor = resolved.every(path => path.color === first) ? first : null;
  return Object.freeze({ color, singleColor, paths: Object.freeze(resolved) });
}
