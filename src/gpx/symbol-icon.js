import { DivIcon } from "leaflet";

function paintSymbol(element, symbol) {
  const svg = element.lastElementChild;
  svg.style.color = symbol.singleColor ?? "";
  svg.replaceChildren(...symbol.paths.map(({ d, fill, strokeWidth, color }) => {
    const paint = symbol.singleColor ? "currentColor" : color;
    const path = svg.ownerDocument.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", fill ? paint : "none");
    path.setAttribute("stroke", strokeWidth ? paint : "none");
    path.setAttribute("stroke-width", String(strokeWidth));
    return path;
  }));
  element.setAttribute("aria-description", symbol.name ?? "Default flag");
}

// Keep the last resolved artwork for remounts. In-place changes preserve
// Leaflet's interactive element and any gesture or focus it currently owns.
export class SymbolIcon extends DivIcon {
  createIcon(old) {
    const element = super.createIcon(old);
    if (this.options.label) element.setAttribute("aria-label", this.options.label);
    const svg = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", this.options.symbolClass);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    element.appendChild(svg);
    paintSymbol(element, this.options.symbol);
    return element;
  }

  setSymbol(element, symbol) {
    if (symbol === this.options.symbol) return;
    if (element) paintSymbol(element, symbol);
    this.options.symbol = symbol;
  }
}

export function createWaypointIcon(symbol, label) {
  return new SymbolIcon({
    className: "tilia-waypoint-pin", label,
    symbolClass: "tilia-waypoint-symbol",
    iconSize: [25, 46], iconAnchor: [12.5, 41],
    popupAnchor: [1, -34], tooltipAnchor: [16, -28],
    symbol,
  });
}
