// Only catalog or validated resolver output reaches the SVG. Cache by immutable
// artwork, so repeated points share a URL and retired sets can be collected.
const masks = new WeakMap();

export function paintSymbolMask(element, symbol) {
  let mask = masks.get(symbol);
  if (!mask) {
    const paths = symbol.paths.map(({ d, fill, strokeWidth }) =>
      `<path d="${d}" fill="${fill ? "black" : "none"}" stroke="black" stroke-width="${strokeWidth}"/>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    masks.set(symbol, mask);
  }
  element.style.setProperty("--gpx-symbol-mask", mask);
  element.style.setProperty("--gpx-symbol-color", symbol.color);
}
