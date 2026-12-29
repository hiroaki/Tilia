import { Layer, LayerGroup } from "leaflet";

// Leaflet owns refcounts and updates the ordinary map attribution control.
class CreditLayer extends Layer {
  constructor(attribution) { super(); this.options.attribution = attribution; }
  onAdd() {}
  onRemove() {}
}

function creditFor(feed, kinds) {
  const label = document.createElement("span");
  for (const live of kinds) {
    if (label.childNodes.length) label.append(" / ");
    const name = feed.label + (live ? " GTFS-RT" : " GTFS");
    const href = live ? feed.source?.liveHref : feed.source?.href;
    if (/^https?:\/\//i.test(href ?? "")) {
      const link = document.createElement("a");
      link.href = href;
      link.textContent = name;
      label.append(link);
    } else label.append(name);
  }
  if (feed.source?.credit) label.append(" · ", creditText(feed.source));
  return label.innerHTML;
}

export function creditText(source) {
  const text = document.createElement("span");
  const {credit, license, licenseHref} = source;
  const index = license ? credit.indexOf(license) : -1;
  if (index < 0 || !/^https?:\/\//i.test(licenseHref ?? "")) {
    text.textContent = credit;
  } else {
    const link = document.createElement("a");
    link.href = licenseHref;
    link.textContent = license;
    text.append(credit.slice(0, index), link, credit.slice(index + license.length));
  }
  return text;
}

export function mapCredits(context) {
  const group = new LayerGroup(), layers = new Map();
  context.map.attachLayer(group);
  return (staticFeeds, liveFeeds) => {
    const sources = new Map();
    for (const [feeds, live] of [[staticFeeds, false], [liveFeeds, true]]) {
      for (const feed of feeds) {
        if (!sources.has(feed)) sources.set(feed, new Set());
        sources.get(feed).add(live);
      }
    }
    const wanted = new Map([...sources].map(([feed, kinds]) => [JSON.stringify([feed.staticUrl, ...kinds]), {feed, kinds}]));
    // Add first so a source switch never temporarily drops all credit.
    for (const [key, {feed, kinds}] of wanted) if (!layers.has(key)) {
      const layer = new CreditLayer(creditFor(feed, kinds));
      layers.set(key, layer);
      group.addLayer(layer);
    }
    for (const [key, layer] of layers) if (!wanted.has(key)) {
      group.removeLayer(layer);
      layers.delete(key);
    }
  };
}
