export function routeSign(route, {head, details, direction}, color, provider) {
  const sign = document.createElement("span");
  sign.className = "transit-route-sign";
  const number = document.createElement("span");
  number.className = "transit-route-number";
  number.style.backgroundColor = color;
  number.textContent = route;
  const copy = document.createElement("span");
  copy.className = "transit-route-copy";
  const name = document.createElement("span");
  name.className = "transit-route-destination";
  name.textContent = head;
  copy.append(name);
  if (details.length || provider) {
    const detail = document.createElement("small");
    for (const value of [...details, provider].filter(Boolean)) {
      const part = document.createElement("span");
      part.textContent = value;
      detail.append(part);
    }
    copy.append(detail);
  }
  if (direction) {
    const visit = document.createElement("span");
    visit.className = "transit-direction";
    visit.textContent = direction;
    copy.append(visit);
  }
  sign.append(number, copy);
  return sign;
}

const paths = {
  stops: "M4 4h2m3 0h7M4 8h2m3 0h7M4 12h2m3 0h7M4 16h2m3 0h7",
  close: "m5 12 5-5 5 5",
  narrow: "M4 4h12l-5 6v5l-2 1v-6z",
  search: "M13 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0zm-1.5 3.5L17 17",
};
export function panelAction(kind, label, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tilia-control-button-icon transit-panel-action";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="' +
    paths[kind] + '"/></svg>';
  button.onclick = handler;
  return button;
}

export function stopSearchTitle(label, stopName) {
  const title = document.createElement("span");
  title.className = "transit-search-stop";
  title.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 12v6m-3 0h6"/><circle cx="10" cy="7" r="5"/><path d="M8 7h4"/></svg>';
  const context = document.createElement("span");
  context.className = "transit-sr-only";
  context.textContent = label;
  title.append(context, document.createTextNode(stopName));
  return title;
}
