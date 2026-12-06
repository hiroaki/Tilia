import { afterEach, describe, expect, it, vi } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
vi.mock("leaflet", () => import("./helpers/leaflet-ui.js"));
import { serializeGpxSource } from "../src/gpx/serialize.js";
import { uiFixture, byClass, settle } from "./helpers/production-ui.js";
import { Element } from "./helpers/scoped-dom.js";
let f;
afterEach(async () => { vi.useRealTimers(); await f?.close(); f = null; vi.restoreAllMocks(); });
const data = name => ({ name, metadata: { name }, tracks: [{ segments: [{ points: [{ lat: 0, lon: 0, elevation: 0 }, { lat: 1, lon: 2 }] }] }], routes: [{ points: [{ lat: 3, lon: 4 }] }], waypoints: [{ lat: 5, lon: 6, name: "<&>" }] });
describe("Phase 4J-A production GPX Export", () => {
  it("exports selected hidden semantic data without renderer; owns downloads through uninstall", async () => {
    vi.useFakeTimers();
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    f = await uiFixture(["x-gpx-export"]);
    const first = await f.app.domains.gpx.create(data("first"));
    const second = await f.app.domains.gpx.create(data("Second.GPX"), { visible: false });
    f.click("GPX export"); await settle();
    const select = byClass(f.map.container, "tilia-gpx-export-select")[0];
    expect(select.children).toHaveLength(2); select.value = "1"; select.dispatchEvent(new Event("change"));
    byClass(f.map.container, "tilia-gpx-export-action")[0].click(); await settle();
    const blob = create.mock.calls[0][0], xml = await blob.text();
    expect(xml).toContain("Second.GPX"); expect(xml).toContain("<rte>"); expect(xml).toContain("<wpt"); expect(xml).toContain("&lt;&amp;&gt;");
    expect(xml).toContain("<ele>0</ele>"); expect(xml.match(/<ele>/g)).toHaveLength(1);
    expect(byClass(f.map.container, "tilia-gpx-export-download")[0].download).toBe("Second.GPX");
    await f.app.unuse("x-gpx-export");
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:export"); expect(vi.getTimerCount()).toBe(0);
    expect(byClass(f.map.container, "tilia-gpx-export-download")).toHaveLength(0);
    expect(f.app.entries.get(first.id)).not.toBeNull(); expect(f.app.entries.get(second.id)).not.toBeNull();
  });
  it("keeps a captured snapshot after reentrant deletion at URL acquisition and reconciles empty choices", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    f = await uiFixture(["x-gpx-export"]); const entry = await f.app.domains.gpx.create(data("captured"));
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => { void f.app.entries.remove(entry.id); return "blob:captured"; });
    f.click("GPX export"); await settle(); byClass(f.map.container, "tilia-gpx-export-action")[0].click(); await settle();
    expect(await create.mock.calls[0][0].text()).toContain("captured");
    expect(byClass(f.map.container, "tilia-gpx-export-action")[0].disabled).toBe(true);
    await f.app.unuse("x-gpx-export"); expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:captured");
  });
  it("cleans URL/anchor after click failure without a revoke timer or false completion", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:failure");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = Element.prototype.click;
    vi.spyOn(Element.prototype, "click").mockImplementation(function () { if (this.tagName === "A") throw new Error("download click failed"); return click.call(this); });
    f = await uiFixture(["x-gpx-export"]); await f.app.domains.gpx.create(data("failure"));
    f.click("GPX export"); await settle(); byClass(f.map.container, "tilia-gpx-export-action")[0].click(); await settle();
    expect(revoke).toHaveBeenCalledOnce(); expect(byClass(f.map.container, "tilia-gpx-export-download")).toHaveLength(0);
    expect(byClass(f.map.container, "tilia-gpx-export-message")[0].textContent).toContain("download click failed");
  });
});

function exportControl(name) {
  return byClass(f.map.container, `tilia-gpx-export-${name}`)[0];
}

function exportTypes() {
  return byClass(f.map.container, "tilia-gpx-export-type-input");
}

function changeType(input, checked) {
  input.checked = checked;
  input.dispatchEvent(new Event("change"));
}

async function openExport() {
  f.click("GPX export");
  await settle();
}

function gpxChildren(xml) {
  const { documentElement } = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(documentElement.childNodes).filter(node => node.nodeType === 1);
}

describe("Phase 5-C2 GPX Export data types", () => {
  const point = { lat: 12, lon: 180, name: "A < B", description: "Note & details", symbol: "Flag", elevation: 0, timestamp: 0 };
  const next = { lat: 13, lon: -180, name: "Second" };
  const rich = {
    name: "Survey",
    metadata: { name: "Field survey", description: "Notes", timestamp: 0 },
    waypoints: [point, next],
    routes: [{ name: "First route", description: "Round trip", points: [{ ...point, lat: 20, lon: 35 }, { ...next, lat: 24, lon: 40 }] },
      { name: "Empty route", points: [] }],
    tracks: [{ name: "First track", description: "Trail",
      segments: [{ points: [{ ...next, lat: -30, lon: -75 }, { ...point, lat: 30, lon: 75 }] }, { points: [] }, { points: [{ ...next, lon: -60 }] }] },
      { name: "Empty track", segments: [] }],
  };
  const tags = ["wpt", "rte", "trk"];

  it.each([
    [true, true, true, [-30, -180, 30, 75]],
    [true, true, false, [12, -180, 24, 40]],
    [true, false, true, [-30, -180, 30, 75]],
    [false, true, true, [-30, -75, 30, 75]],
    [true, false, false, [12, -180, 13, -180]],
    [false, true, false, [20, 35, 24, 40]],
    [false, false, true, [-30, -75, 30, 75]],
    [false, false, false, null],
  ])("exports the expected XML and bounds with Waypoints=%s Routes=%s Tracks=%s", async (waypoints, routes, tracks, expectedBounds) => {
    const selected = [waypoints, routes, tracks];
    const create = vi.spyOn(URL, "createObjectURL");
    f = await uiFixture(["x-gpx-export"]);
    const entry = await f.app.domains.gpx.create(rich, { visible: false });
    const before = f.app.domains.gpx.getDocument(entry.id);
    const entries = f.app.entries.list();
    const originalXml = serializeGpxSource(before.document);
    expect(gpxChildren(originalXml).map(node => node.localName)).toEqual(["metadata", "wpt", "wpt", "rte", "rte", "trk", "trk"]);

    await openExport();
    expect(exportTypes().map(input => input.checked)).toEqual([true, true, true]);
    exportTypes().forEach((input, index) => {
      if (!selected[index]) changeType(input, false);
    });
    const button = exportControl("action");
    expect(button.disabled).toBe(false);
    button.click();
    expect(create).toHaveBeenCalledOnce();
    const xml = await create.mock.calls[0][0].text();
    const bounds = gpxChildren(xml)[0].getElementsByTagName("bounds")[0];
    const coordinates = bounds ? ["minlat", "minlon", "maxlat", "maxlon"].map(name => Number(bounds.getAttribute(name))) : null;
    expect(coordinates).toEqual(expectedBounds);
    const expected = gpxChildren(originalXml).filter(node => node.localName === "metadata" || selected[tags.indexOf(node.localName)]);
    const xmlWithoutBounds = xml.replace(/^    <bounds .*\/>\n/m, "");
    expect(gpxChildren(xmlWithoutBounds).map(String)).toEqual(expected.map(String));
    if (selected.every(Boolean)) expect(xmlWithoutBounds).toBe(originalXml);
    const after = f.app.domains.gpx.getDocument(entry.id);
    expect(after).toEqual(before);
    expect(after.document).toBe(before.document);
    expect(serializeGpxSource(after.document)).toBe(originalXml);
    expect(f.app.entries.list()).toEqual(entries);
    expect(f.app.entries.get(entry.id).visible).toBe(false);
  });

  it.each([
    ["waypoints", [point], 0],
    ["routes", [{ points: [] }], 1],
    ["tracks", [{ segments: [{ points: [] }] }], 2],
  ])("exports available %s or empty GPX when that type is unchecked", async (type, values, index) => {
    const create = vi.spyOn(URL, "createObjectURL");
    f = await uiFixture(["x-gpx-export"]);
    await f.app.domains.gpx.create({ [type]: values });
    await openExport();
    const inputs = exportTypes();
    expect(inputs.map(input => input.checked)).toEqual([true, true, true]);
    expect(inputs.map(input => input.disabled)).toEqual(tags.map((_, i) => i !== index));
    exportControl("action").click();
    const expected = type === "waypoints" ? ["metadata", tags[index]] : [tags[index]];
    expect(gpxChildren(await create.mock.calls[0][0].text()).map(node => node.localName)).toEqual(expected);
    changeType(inputs[index], false);
    expect(exportControl("action").disabled).toBe(false);
    exportControl("action").click();
    expect(create).toHaveBeenCalledTimes(2);
    expect(await create.mock.calls[1][0].text()).toBe(serializeGpxSource({}));
  });

  it("reads the committed revision even before the entry notification reaches Export", async () => {
    const create = vi.spyOn(URL, "createObjectURL");
    f = await uiFixture(["x-gpx-export"]);
    const entry = await f.app.domains.gpx.create(rich);
    const gpx = f.app.domains.gpx;
    const disabledAtClick = [];
    f.context.entries.subscribe(event => {
      if (event.type !== "domain-changed") return;
      const button = exportControl("action");
      disabledAtClick.push(button.disabled);
      button.click();
    }, { emitCurrent: false });
    await openExport();
    changeType(exportTypes()[1], false);
    changeType(exportTypes()[2], false);

    await gpx.replaceData(entry.id, { ...rich, waypoints: [{ ...point, name: "Latest waypoint" }] }, { expectedRevision: 1 });
    const xml = await create.mock.calls[0][0].text();
    expect(gpxChildren(xml).map(node => node.localName)).toEqual(["metadata", "wpt"]);
    expect(xml).toContain("Latest waypoint");
    await gpx.replaceData(entry.id, { ...rich, waypoints: [] }, { expectedRevision: 2 });
    expect(disabledAtClick).toEqual([false, false]);
    expect(create).toHaveBeenCalledTimes(2);
    const emptyXml = await create.mock.calls[1][0].text();
    expect(gpxChildren(emptyXml).map(node => node.localName)).toEqual(["metadata"]);
    expect(emptyXml).not.toContain("<bounds");
    expect(exportControl("action").disabled).toBe(false);
  });

  it("aborts when there is no valid selection, including during selected entry deletion", async () => {
    const create = vi.spyOn(URL, "createObjectURL");
    f = await uiFixture(["x-gpx-export"]);
    const removed = await f.app.domains.gpx.create(rich);
    await f.app.domains.gpx.create({ ...rich, name: "Fallback" });
    await openExport();
    const select = exportControl("select");
    const button = exportControl("action");
    select.value = "";
    select.dispatchEvent(new Event("change"));
    expect(button.disabled).toBe(true);
    button.click();
    expect(create).not.toHaveBeenCalled();
    select.value = "0";
    select.dispatchEvent(new Event("change"));
    expect(button.disabled).toBe(false);
    const scope = f.context.scope.child();
    scope.signal.addEventListener("abort", () => button.click());
    f.context.entries.bindPresentationLifetime(removed.id, { scope });
    await f.app.entries.remove(removed.id);
    expect(create).not.toHaveBeenCalled();
    expect(select.children[0].textContent).toBe("Fallback");
    expect(button.disabled).toBe(false);

    await f.app.entries.clear();
    expect(button.disabled).toBe(true);
    button.click();
    expect(create).not.toHaveBeenCalled();
    expect(exportControl("availability").textContent).toBe("No GPX document is available.");
  });

  it("keeps choices across closed-panel document changes and resets on plugin reinstallation", async () => {
    const create = vi.spyOn(URL, "createObjectURL");
    f = await uiFixture(["x-gpx-export"]);
    const gpx = f.app.domains.gpx;
    await gpx.create({ ...rich, name: "Fallback" });
    const selected = await gpx.create(rich);
    await openExport();
    const select = exportControl("select");
    select.value = "1";
    select.dispatchEvent(new Event("change"));
    const [, routes, tracks] = exportTypes();
    const oldButton = exportControl("action");
    changeType(routes, false);

    f.click("GPX export");
    await settle();
    expect(exportTypes()).toHaveLength(0);
    changeType(tracks, false);
    oldButton.click();
    expect(create).not.toHaveBeenCalled();
    await gpx.replaceData(selected.id, { ...rich, name: "Revised survey", routes: [] }, { expectedRevision: 1 });

    await openExport();
    expect(exportControl("select").value).toBe("1");
    expect(exportControl("select").children[1].textContent).toBe("Revised survey");
    expect(exportTypes()[1]).toMatchObject({ checked: true, disabled: true });
    expect(exportTypes()[2]).toMatchObject({ checked: true, disabled: false });
    exportControl("action").click();
    expect(create).toHaveBeenCalledOnce();
    expect(gpxChildren(await create.mock.calls[0][0].text()).map(node => node.localName))
      .toEqual(["metadata", "wpt", "wpt", "trk", "trk"]);

    f.click("GPX export");
    await settle();
    await f.app.entries.remove(selected.id);
    await openExport();
    expect(exportControl("select").value).toBe("0");
    expect(exportControl("select").children[0].textContent).toBe("Fallback");
    expect(exportTypes()[1]).toMatchObject({ checked: false, disabled: false });
    changeType(exportTypes()[0], false);
    exportControl("action").click();
    expect(create).toHaveBeenCalledTimes(2);
    expect(gpxChildren(await create.mock.calls[1][0].text()).map(node => node.localName))
      .toEqual(["metadata", "trk", "trk"]);

    await f.app.unuse("x-gpx-export");
    expect(exportTypes()).toHaveLength(0);
    await f.app.use("x-gpx-export");
    await openExport();
    expect(exportTypes().map(input => input.checked)).toEqual([true, true, true]);
  });
});
