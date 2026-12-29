import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { MAX_ROUTE_POINTS_PER_ROUTE, parseGpxText } from "../src/gpx/parse.js";
import { serializeGpxSource } from "../src/gpx/serialize.js";
import { symbolCategories, symbols, defaultFlag, resolveSymbol } from "../src/gpx/symbols/catalog.js";
import { createSymbolResolver } from "../src/gpx/symbols/resolve.js";
import { createArtwork } from "../src/gpx/symbols/artwork.js";
import { validPath } from "../src/gpx/symbols/path.js";
import { createServiceRegistry } from "../src/extensions/services.js";
import { createScopeController } from "../src/ownership/index.js";
import { gpxSymbolSetKey, watchGpxSymbols } from "../src/plugins/contracts/gpx-symbol-set.js";
import { graph } from "./helpers/module-audit.js";

const tent = { id: "campground", color: "#137458", paths: [
  { d: "M2 20L12 4L22 20Z", strokeWidth: 2 },
  { d: "M9 19L12 13L15 19Z", fill: true },
] };
const flag = { id: "flag-blue", color: "#FF0000", paths: [{ d: "M4 21V4H20V13H4", strokeWidth: 2 }] };
const snapshot = icons => JSON.stringify({ version: 1, id: "outdoors", name: "Outdoors", author: "Example", license: "MIT", icons });
const provider = icons => ({ getSet: () => snapshot(icons) });

it("keeps the public key eager and the catalog, artwork and parser lazy", async () => {
  const roots = ["src/index.js", "src/plugins/domains/gpx.js", "src/plugins/input/gpx.js", "plugins/x-route-search/loader.js"];
  const eager = await graph(roots, { lazy: false });
  expect(eager.has("src/plugins/contracts/gpx-symbol-set.js")).toBe(true);
  expect([...eager].filter(path => path.startsWith("src/gpx/symbols/"))).toEqual([]);
});

it("matches the fixed English names and category assignments as artwork is registered", () => {
  const list = JSON.parse(readFileSync(new URL("./fixtures/gpx-symbols.json", import.meta.url), "utf8"));
  expect(list).toHaveLength(310);
  expect(new Set(list.map(item => item.name.toLowerCase())).size).toBe(310);
  expect(symbolCategories).toHaveLength(13);
  expect(new Set(list.map(item => item.category))).toEqual(new Set(symbolCategories));
  const registered = symbols.map(({ name, category }) => ({ name, category }));
  expect(registered).toEqual(list);
});

it("keeps the original 24 IDs and 21 outlines and resolves every registered name", () => {
  const ids = new Set([
    "flag", "flag-blue", "flag-red", "flag-green", "pin-blue", "danger-area", "water-source", "drinking-water",
    "food-source", "restaurant", "convenience-store", "picnic-area", "campground", "lodging", "restroom",
    "parking-area", "gas-station", "bike-trail", "summit", "scenic-area", "trail-head", "bridge", "tunnel", "crossing",
  ]);
  const original = symbols.filter(item => ids.has(item.id));
  expect(new Set(original.map(item => item.id))).toEqual(ids);
  expect(new Set(original.map(item => item.paths[0].d)).size).toBe(21);
  for (const item of symbols) {
    expect(resolveSymbol(" " + item.name.toUpperCase() + "\n")).toBe(item);
    expect(item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "")).toBe(item.id);
    expect(item.color).toMatch(/^#[0-9A-F]{6}$/);
    expect(item.paths.every(path => validPath(path.d))).toBe(true);
    const paint = new Set(item.paths.map(path => path.color));
    expect(item.singleColor).toBe(paint.size === 1 ? item.color : null);
    expect(Object.isFrozen(item.paths[0])).toBe(true);
  }
  expect(defaultFlag).not.toHaveProperty("id");
  expect(defaultFlag.paths.some(p => p.fill)).toBe(true);
  expect(defaultFlag.paths.every(p => validPath(p.d))).toBe(true);
  for (const value of [null, undefined, 1, {}, ["Flag"], "", " ", "Unknown", "__proto__", "<svg>"]) {
    expect(resolveSymbol(value)).toBe(defaultFlag);
  }
});

it("registers all 310 symbols with distinct IDs and visible paint", () => {
  expect(symbols).toHaveLength(310);
  expect(new Set(symbols.map(s => s.id)).size).toBe(symbols.length);
  const colors = { Blue: "#1864BD", Red: "#CC3942", Green: "#008564", White: "#FFFFFF" };
  for (const [group, count] of [
    ["Markers", 14], ["Shapes", 23], ["Letters & Numbers", 42],
    ["Aviation & Radio", 19], ["Marine", 37], ["Hunting & Fishing", 22], ["Contacts", 24], ["Geocaching", 11],
    ["Nature", 17], ["Services", 37], ["Food & Sights", 18], ["Outdoors", 12], ["Transport", 34],
  ]) {
    expect(symbols.filter(s => s.category === group)).toHaveLength(count);
  }
  const unique = new Set();
  for (const item of symbols) {
    const suffix = item.name.split(", ")[1];
    if (!item.id.startsWith("navaid-") && Object.hasOwn(colors, suffix)) expect(item.color).toBe(colors[suffix]);
    unique.add(JSON.stringify(item.paths));
  }
  expect(unique.size).toBe(symbols.length);
  expect(resolveSymbol("Dot, White").paths).toMatchObject([
    { fill: true, color: "#FFFFFF" }, { strokeWidth: 2.2, color: "#33475B" },
  ]);
  expect(resolveSymbol("Null").id).toBe("null");
  expect(resolveSymbol(null)).toBe(defaultFlag);
});

it("paints Navaid colors in name order, with opaque white and reversed diagonals", () => {
  const palette = {
    Amber: "#A66900", Black: "#182435", Blue: "#1864BD", Green: "#008564",
    Orange: "#BE4C09", Red: "#CC2941", Violet: "#7051A4", White: "#FFFFFF",
  };
  const aids = symbols.filter(s => s.id.startsWith("navaid-"));
  expect(aids).toHaveLength(14);
  for (const aid of aids) {
    const colors = aid.name.slice("Navaid, ".length).split("/");
    const fills = aid.paths.filter(path => path.fill);
    expect(fills.map(p => p.color)).toEqual(colors.map(c => palette[c]));
    if (colors.length === 2 || colors[0] === "White") {
      expect(aid.paths.at(-1)).toMatchObject({ color: "#263B50", strokeWidth: colors.length === 2 ? 1.7 : 2.2 });
    }
    if (colors.length === 2) {
      const reverse = resolveSymbol("Navaid, " + colors.reverse().join("/"));
      expect(fills[1].d).not.toBe(reverse.paths[1].d);
    }
  }
});

it("validates every standard artwork through v1 and allows independent overrides and fallback", () => {
  const icons = symbols.map(({ id, color, paths }) => ({ id, color, paths }));
  const report = vi.fn();
  const same = createSymbolResolver(provider(icons), report);
  const changed = createSymbolResolver(provider(icons.map(({ id }) => ({ ...flag, id }))), report);
  expect(report).not.toHaveBeenCalled();
  const invalid = createSymbolResolver(provider(icons.map(icon => ({ ...icon, color: "none" }))), report);
  expect(report).toHaveBeenCalledTimes(1);
  for (const item of symbols) {
    expect(same(item.name)).toEqual(item);
    expect(same(item.name)).not.toBe(item);
    expect(changed(item.name)).toMatchObject({ id: item.id, name: item.name, singleColor: flag.color });
    expect(invalid(item.name)).toBe(item);
  }
});

it("round-trips every literal symbol and a missing value on both GPX point types", () => {
  const entries = [...symbols, defaultFlag];
  const points = (tag, items) => items.map(s =>
    `<${tag} lat="35" lon="139">${s.name ? "<sym>" + s.name + "</sym>" : ""}</${tag}>`).join("");
  const routes = [];
  for (let i = 0; i < entries.length; i += MAX_ROUTE_POINTS_PER_ROUTE) {
    const batch = entries.slice(i, i + MAX_ROUTE_POINTS_PER_ROUTE);
    routes.push(`<rte>${points("rtept", batch)}</rte>`);
  }
  const parse = xml => parseGpxText(xml, { createDomParser: () => new DOMParser() });
  const data = parse(`<gpx>${points("wpt", entries)}${routes.join("")}</gpx>`);
  const copy = parse(serializeGpxSource(data));
  expect(copy.routes).toHaveLength(routes.length);
  for (const list of [copy.waypoints, copy.routes.flatMap(route => route.points)]) {
    expect(list.map(p => p.symbol)).toEqual(entries.map(s => s.name));
  }
});

it("keeps Tilia normalization and XML output unchanged for waypoints, route points and tracks", () => {
  const points = tag => ["", "<sym/>", "<sym>  </sym>", "<sym> flag, blue </sym>", "<sym>A&amp;B</sym>"]
    .map(sym => `<${tag} lat="35" lon="139">${sym}</${tag}>`).join("");
  const data = parseGpxText(`<gpx>${points("wpt")}<rte>${points("rtept")}</rte><trk><trkseg>${points("trkpt")}</trkseg></trk></gpx>`,
    { createDomParser: () => new DOMParser() });
  const before = serializeGpxSource(data);
  const resolve = createSymbolResolver(provider([flag]));
  for (const list of [data.routes[0].points, data.waypoints]) {
    expect(list.map(p => resolve(p.symbol).id)).toEqual([undefined, undefined, undefined, "flag-blue", undefined]);
  }
  expect(serializeGpxSource(data)).toEqual(before);
  expect(before.match(/<sym>.*?<\/sym>/g)).toEqual(Array(3).fill(["<sym>flag, blue</sym>", "<sym>A&amp;B</sym>"]).flat());
});

it("accepts existing monochrome sets and preserves names independently of paint", () => {
  const resolve = createSymbolResolver(provider([tent, flag]));
  const result = resolve("Campground");
  expect(result.paths).toHaveLength(2);
  expect(result.color).toBe(tent.color);
  expect(Object.isFrozen(result.paths)).toBe(true);
  expect(Object.isFrozen(result.paths[0])).toBe(true);
  expect(resolve("flag, blue").paths[0].d).toBe(flag.paths[0].d);
  expect(resolve("flag, blue")).toMatchObject({ name: "Flag, Blue", category: "Markers", singleColor: "#FF0000" });
  for (const id of ["flag-blue", "flag-red", "flag-green", "pin-blue"]) {
    const standard = symbols.find(item => item.id === id);
    const override = createSymbolResolver(provider([{ ...flag, id, color: "#000000" }]))(standard.name);
    expect(override.singleColor).toBe("#000000");
    expect(override.name).toBe(standard.name);
  }
  expect(resolve("Flag, Green")).toBe(resolveSymbol("Flag, Green"));
  expect(resolve("outdoors")).toBe(defaultFlag);
});

it("resolves the same path colors for built-in and replacement artwork", () => {
  const paths = [flag.paths[0], { d: "M4 4H9V9Z", color: "#aB10cd", fill: true, strokeWidth: 1 }];
  const resolve = icon => createSymbolResolver(provider([icon]))("Flag, Blue");
  const inherited = resolve({ id: flag.id, paths });
  expect(inherited.singleColor).toBeNull();
  expect(inherited.paths.map(p => p.color)).toEqual(["#1864BD", "#AB10CD"]);
  expect(inherited).toMatchObject(createArtwork({ color: "#1864BD", paths }));
  const overridden = resolve({ ...flag, paths });
  expect(overridden.paths.map(p => p.color)).toEqual(["#FF0000", "#AB10CD"]);
  const same = resolve({ ...flag, paths: [{ ...paths[0], color: "#Ab10Cd" }, paths[1]] });
  expect(same.singleColor).toBe("#AB10CD");
  expect(same.paths.every(p => Object.isFrozen(p) && p.color === same.singleColor)).toBe(true);
  expect(resolve({ ...flag, paths: [{ ...paths[0], color: "#000000" }] }).singleColor).toBe("#000000");
});

it("rejects invalid base and path colors without applying any part of that icon", () => {
  for (const color of [null, false, 42, [], {}, "", "red", "#123", "#AA00GG", "#12345678", " #012345",
    "url(other)", "var(--color)", '#abcdef" onload="x']) {
    for (const icon of [
      { ...flag, color, paths: [{ ...flag.paths[0], color: "#123456" }] },
      { ...flag, paths: [...flag.paths, { ...flag.paths[0], color }] },
    ]) {
      const resolve = createSymbolResolver(provider([icon, tent]));
      expect(resolve("Flag, Blue")).toBe(resolveSymbol("Flag, Blue"));
      expect(resolve("Campground").singleColor).toBe(tent.color);
    }
  }
});

it("counts unknown IDs toward the 310-entry limit and still applies known IDs", () => {
  const extras = Array.from({ length: 309 }, (_, i) => ({ ...flag, id: "unknown-" + i }));
  const report = vi.fn();
  expect(createSymbolResolver(provider([...extras, tent]), report)("Campground").color).toBe(tent.color);
  expect(report).not.toHaveBeenCalled();
  expect(createSymbolResolver(provider([...extras, tent, flag]), report)("Campground")).toBe(resolveSymbol("Campground"));
  expect(report).toHaveBeenCalledTimes(1);
});

it("isolates duplicate, unknown and invalid entries without losing valid overrides", () => {
  const invalidPaths = [
    { fill: true, strokeWidth: 4.1 }, { strokeWidth: 0.4 }, { fill: false, strokeWidth: 0 },
    { fill: "red" }, { color: "#000" }, { href: "other" }, { d: 'M0 0L1 1" onload="x' },
  ].map(attributes => [{ ...flag.paths[0], ...attributes }]);
  const badPaths = [[], Array(5).fill(flag.paths[0]), ...invalidPaths];
  for (const bad of [
    [flag, flag], [{ ...flag, meaning: "other" }], [{ ...flag, color: "url(example)" }],
    ...badPaths.map(paths => [{ ...flag, paths }]),
  ]) {
    const report = vi.fn();
    const resolve = createSymbolResolver(provider([tent, ...bad, null, { ...flag, id: "unknown" }]), report);
    expect(resolve("Campground").color).toBe(tent.color);
    expect(resolve("Flag, Blue")).toBe(resolveSymbol("Flag, Blue"));
    expect(resolve("unknown")).toBe(defaultFlag);
    expect(report).toHaveBeenCalledTimes(1);
  }
});

it("rejects invalid paths including out-of-range relative and reflected controls", () => {
  for (const d of ["", "M0 0", "L1 2", "M0 0h25", "M12 12l-13 0", "M0 0C0 25 0 0 1 1",
    "M0 0Q0 0 20 20T10 10", "M1 1A2 2 361 0 0 1 1", "M1 1a2 2 0 2 0 1 1", "M1 1a-1 1 0 1 1 1 1",
    "M0 0L1", "M1 1X1 1", "M0 0LNaN 1", "M0 0L1 2;", "M0 0" + "H2".repeat(128), "M1 1H2" + " ".repeat(1024)]) {
    expect(validPath(d), d).toBe(false);
  }
  expect(validPath("M0 0" + "H2".repeat(127))).toBe(true);
});

it("falls back once for bad envelopes, exceptions, entry and UTF-8 limits", () => {
  const json = snapshot([tent]);
  for (const getSet of [() => { throw Error("offline"); }, () => null, () => "{", () => json.replace('"version":1', '"version":2'),
    () => snapshot([tent, ...Array(310).fill(null)]), () => json.replace("Outdoors", "x".repeat(257)),
    () => json.replace("Outdoors", "旗") + " ".repeat(262144 - json.length + 8)]) {
    const report = vi.fn();
    const resolve = createSymbolResolver({ getSet }, report);
    expect(resolve("Campground")).toBe(resolveSymbol("Campground"));
    expect(report).toHaveBeenCalledTimes(1);
  }
  expect(createSymbolResolver({ getSet: () => json.padEnd(262144) })("Campground").color).toBe(tent.color);
});

function symbolApp() {
  const registry = createServiceRegistry();
  const report = vi.fn();
  async function mount(setup) {
    const owner = createScopeController();
    const queue = [];
    const services = registry.createFacade({
      scope: owner.scope,
      stage: definition => owner.stage(definition),
      enqueuePostCommit: callback => queue.push(callback),
    });
    await setup({ services, scope: owner.scope, diagnostics: { report } });
    await owner.commit();
    for (const callback of queue) callback();
    return () => owner.close();
  }
  return {
    report,
    provide: implementation => mount(({ services }) => services.provide(gpxSymbolSetKey, implementation)),
    watch: updates => mount(context => watchGpxSymbols(context, resolve => updates.push(resolve("Campground")))),
  };
}

it.each([
  ["throw", () => { throw new Error("sync failure"); }],
  ["resolved Promise", async () => snapshot([tent])],
  ["rejected Promise", async () => { throw new Error("async failure"); }],
  ["non-string", () => ({})],
])("reports a %s once per registration without suppressing subscribers", async (_, getSet) => {
  const a = symbolApp(), b = symbolApp();
  const implementation = { getSet };
  const standard = resolveSymbol("Campground");
  const updates = [[], [], []];
  const remove = await a.provide(implementation);
  const close = await Promise.all(updates.map(list => a.watch(list)));
  expect(updates).toEqual([[standard], [standard], [standard]]);
  expect(a.report).toHaveBeenCalledTimes(1);

  // Even a period with no mounted consumers does not reset the registration.
  await Promise.all(close.map(stop => stop()));
  const current = [], other = [];
  const stopA = await a.watch(current);
  const stopB = await b.watch(other);
  const removeB = await b.provide(implementation);
  expect(a.report).toHaveBeenCalledTimes(1);
  expect(b.report).toHaveBeenCalledTimes(1);

  await remove();
  const removeAgain = await a.provide(implementation);
  await new Promise(resolve => setImmediate(resolve)); // allow unhandled rejections to surface in Vitest
  expect(a.report).toHaveBeenCalledTimes(2);
  expect(b.report).toHaveBeenCalledTimes(1);
  expect(current).toEqual([standard, standard, standard]);
  expect(other).toEqual([standard, standard]);
  expect(updates).toEqual([[standard], [standard], [standard]]);
  await Promise.all([stopA(), stopB()]);
  await Promise.all([removeAgain(), removeB()]);
});

it("rejects async snapshots synchronously and observes their rejection", async () => {
  for (const getSet of [async () => snapshot([tent]), async () => { throw new Error("rejected"); }]) {
    const report = vi.fn();
    const resolve = createSymbolResolver({ getSet }, report);
    expect(resolve("Campground")).toBe(resolveSymbol("Campground"));
    await new Promise(done => setImmediate(done));
    expect(resolve("Campground")).toBe(resolveSymbol("Campground"));
    expect(report).toHaveBeenCalledTimes(1);
  }
});
