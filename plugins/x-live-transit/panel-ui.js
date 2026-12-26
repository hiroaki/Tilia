export function routeSign(route, {head, details, direction}, color, provider) {
  const sign = document.createElement("span");
  sign.className = "transit-route-sign";
  const number = document.createElement("span");
  number.className = "transit-route-number";
  number.style.backgroundColor = color;
  const parts = route.match(/^(.+?)([（(].+[）)])$/u);
  if (parts) {
    for (const part of parts.slice(1)) {
      const line = document.createElement("span");
      line.textContent = part;
      number.append(line);
    }
  } else number.textContent = route;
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
  tools: "M3 10h2m4 0h2m4 0h2",
  info: "M10 2a8 8 0 1 0 .01 0M10 9v6m0-10v2",
  fit: "M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5",
  center: "M10 4a6 6 0 1 0 .01 0M10 1v5m0 8v5M1 10h5m8 0h5M9 10h2",
  bus: "M4 15V5Q4 3 10 3T16 5V15H4ZM4 10H16M6 15V18M14 15V18M6 12.5H8M12 12.5H14",
  route: "M4 15h4l5-10h4M2 13h4v4H2zM14 3h4v4h-4z",

  stops: "M4 4h2m3 0h7M4 8h2m3 0h7M4 12h2m3 0h7M4 16h2m3 0h7",
  close: "m5 12 5-5 5 5",
  narrow: "M4 4h12l-5 6v5l-2 1v-6z",
  search: "M13 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0zm-1.5 3.5L17 17",
};
export function panelIcon(kind) {
  const holder = document.createElement("template");
  holder.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="' +
    paths[kind] + '"/></svg>';
  return holder.content.firstChild;
}

export function panelAction(kind, label, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tilia-control-button-icon transit-panel-action";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(panelIcon(kind));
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

export function networkGuide(tr) {
  const guide = document.createElement("div");
  guide.className = "transit-guide";
  const captions = [tr("線で行先を比較","Compare paths"),tr("バス停で地点を確認","Check stops")];
  captions.forEach((caption,i) => {
    const cell = document.createElement("span");
    const drawing = i ?
      '<path d="M4 17h104" stroke="#007260"/><circle cx="32" cy="17" r="5" fill="white" stroke="#007260"/><path d="M78 12v16m-6 0h12" stroke="#27414e"/><circle cx="78" cy="10" r="8" fill="white" stroke="#27414e"/>' :
      '<path d="M4 18h34L51 6h57" stroke="#1463aa"/><path d="M4 26h37l13-12h54" stroke="#a63769"/><circle cx="74" cy="10" r="9" fill="#ffffff88" stroke="#27414e"/>';
    cell.innerHTML = '<svg viewBox="0 0 112 32" fill="none" stroke-width="3" aria-hidden="true">'+drawing+'</svg>';
    cell.append(caption);
    guide.append(cell);
  });
  return guide;
}

export function stopPlate(text) {
  const plate = document.createElement("span");
  plate.className = "transit-plate";
  plate.textContent = text;
  if (text.length > 14) plate.classList.add("is-long");
  return plate;
}

// Actions occupy the same columns even when there is nothing to narrow.
export function pathHeading(route, label, color, provider, selected, onFocus) {
  const row = document.createElement("div");
  row.className = "transit-compare-row";
  row.classList.toggle("is-focused",selected);
  row.style.setProperty("--path-color",color);
  const body = document.createElement(onFocus ? "button" : "h3");
  body.className = onFocus ? "transit-route-focus" : "transit-route-heading";
  if (onFocus) {
    body.type = "button";
    body.onclick = onFocus;
    body.setAttribute("aria-pressed",String(selected));
  }
  body.append(routeSign(route,label,color,provider));
  row.append(body);
  return {row,body};
}
