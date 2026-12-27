import { DivIcon } from "leaflet";

function routeNumberColor(background) {
  const [red, green, blue] = [1, 3, 5].map(offset => {
    const channel = Number.parseInt(background.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? "#000" : "#fff";
}

function numberOptions(index) {
  const html = String(index + 1);
  const width = 32 + html.length * 6;
  return { html, iconSize: [width, 22], iconAnchor: [width / 2, 28] };
}

function paintColor(element, color) {
  element.style.setProperty("--route-color", color);
  element.style.setProperty("--route-number-color", routeNumberColor(color));
}

function paintSymbol(element, symbol) {
  const svg = element.lastElementChild;
  svg.style.color = symbol.color;
  svg.replaceChildren(...symbol.paths.map(({ d, fill, strokeWidth }) => {
    const path = svg.ownerDocument.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", fill ? "currentColor" : "none");
    path.setAttribute("stroke", strokeWidth ? "currentColor" : "none");
    path.setAttribute("stroke-width", String(strokeWidth));
    return path;
  }));
  element.setAttribute("aria-description", symbol.name ?? "Default flag");
}

// Leaflet owns the marker element. Keep options current for the next add,
// and patch only the affected part of the mounted sign.
class RoutePointIcon extends DivIcon {
  createIcon(old) {
    const element = super.createIcon(old);
    const svg = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "tilia-route-symbol");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    element.appendChild(svg);
    paintColor(element, this.options.routeColor);
    paintSymbol(element, this.options.symbol);
    return element;
  }

  setColor(element, color) {
    if (element) paintColor(element, color);
    this.options.routeColor = color;
  }

  setSymbol(element, symbol) {
    if (symbol === this.options.symbol) return;
    if (element) paintSymbol(element, symbol);
    this.options.symbol = symbol;
  }

  setNumber(element, index) {
    const next = numberOptions(index);
    Object.assign(this.options, next);
    if (!element) return;
    element.firstChild.nodeValue = next.html;
    element.style.width = next.iconSize[0] + "px";
    element.style.marginLeft = -next.iconAnchor[0] + "px";
  }
}

export function createRoutePointIcon(index, routeColor, symbol) {
  return new RoutePointIcon({
    className: "tilia-route-point-marker",
    ...numberOptions(index),
    routeColor,
    symbol,
  });
}
