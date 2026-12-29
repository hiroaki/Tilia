// Only immutable catalog or validated artwork reaches this serializer. In
// forced colors the same URL serves as an alpha mask, including for color SVGs.
const images = new WeakMap();

export function paintSymbolArtwork(element, symbol) {
  const { singleColor } = symbol;
  let image = images.get(symbol);
  if (!image) {
    const paths = symbol.paths.map(({ d, fill, strokeWidth, color }) => {
      const paint = singleColor ? "black" : color;
      return `<path d="${d}" fill="${fill ? paint : "none"}" stroke="${strokeWidth ? paint : "none"}" stroke-width="${strokeWidth}"/>`;
    }).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    image = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    images.set(symbol, image);
  }
  const { style } = element;
  // Empty values remove the previous mode when an existing element is reused.
  style.setProperty("--gpx-symbol-image", singleColor ? "" : image);
  style.setProperty("--gpx-symbol-mask", singleColor ? image : "");
  style.setProperty("--gpx-symbol-color", singleColor ?? "");
}
