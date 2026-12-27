import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("leaflet", () => import("./helpers/leaflet-ui.js"));
import { uiFixture, byClass, settle } from "./helpers/production-ui.js";
import { graph } from "./helpers/module-audit.js";
import { builtinPluginCatalog } from "../src/builtins.js";
import gpxPlugin from "../src/plugins/domains/gpx.js";
import { semanticError, semanticErrorCodes } from "../src/domains/errors.js";
import legacy from "./fixtures/route-search/phloem/legacy.json";
import elevation from "./fixtures/route-search/phloem/elevation.json";
import partial from "./fixtures/route-search/phloem/partial.json";
import { requestPhloemRoutes } from "../plugins/x-route-search/client.js";
let f;
afterEach(async () => { await f?.close(); f = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const route = { geometry: { type: "LineString", coordinates: [[139.76,35.68],[139.77,35.69]] }, distance_meters: 1000, duration_seconds: 100, provider: "fixture" };
const response = (count = 1) => new Response(JSON.stringify({ routes: Array.from({ length: count }, () => route) }));
function form() {
  f.click("Route search");
  const inputs = byClass(f.map.container,"tilia-route-search-point-input");
  inputs[0].value = "35.68,139.76"; inputs[1].value = "35.69,139.77";
  inputs.forEach(input => input.dispatchEvent(new Event("input")));
}
const search = () => byClass(f.map.container,"tilia-route-search-search")[0].dispatchEvent(new Event("click"));
const control = name => byClass(f.map.container, `tilia-route-search-${name}`)[0];
const line = () => [...f.map.layers].find(layer => layer.options.className === "tilia-route-preview-line");
const instructions = () => [...f.map.layers].filter(layer => layer.options.icon?.options?.className?.includes("tilia-route-preview-point"));
function change(name, value) {
  const input = control(name);
  if (typeof value === "boolean") input.checked = value;
  else input.value = value;
  input.dispatchEvent(new Event("change"));
}

describe("Route Search preview and import", () => {
  it("keeps preview and search independent of the GPX marker implementation", async () => {
    const dependencies = await graph(["plugins/x-route-search/loader.js"]);
    expect(dependencies.has("src/gpx/route-point-icon.js")).toBe(false);
  });

  it.each([
    [{ geometry: null }, "Route 1 in the service response was skipped because its geometry is invalid."],
    [
      { geometry: { type: "LineString", coordinates: [[139.76, 35.68], [null, 35.69]] } },
      "Route 1 in the service response was skipped because geometry point 2 is invalid.",
    ],
  ])("distinguishes the skipped service route from selectable candidates (%#)", async (invalid, warning) => {
    const first = legacy.response.route;
    const second = {
      ...first,
      distance_meters: 2500,
      geometry: { type: "LineString", coordinates: [[139.8, 35.7, 0], [139.82, 35.72, -4]] },
    };
    const fetch = vi.fn(async () => new Response(JSON.stringify({ routes: [invalid, first, second] })));
    vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search"]);
    form(); search(); await settle();

    const candidate = control("candidate");
    expect(candidate.options.map(option => option.textContent)).toEqual([
      "Candidate 1 · 1.2 km", "Candidate 2 · 2.5 km",
    ]);
    expect(candidate.value).toBe("0");
    expect(line().point).toEqual(first.geometry.coordinates.map(([lon, lat]) => [lat, lon]));
    expect(control("warnings").children.map(item => item.textContent)).toEqual([warning]);
    expect(f.app.entries.list()).toHaveLength(0);

    change("candidate", "1");
    expect(line().point).toEqual(second.geometry.coordinates.map(([lon, lat]) => [lat, lon]));
    control("import").click(); await settle();
    const entries = f.app.entries.list();
    expect(entries).toHaveLength(1);
    const { document } = f.app.domains.gpx.getDocument(entries[0].id);
    expect(document.tracks[0].segments[0].points).toEqual(second.geometry.coordinates.map(([lon, lat, elevation]) => ({
      lat, lon, elevation, timestamp: null,
    })));
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("previews the selected candidate independently of checked types and imports exactly one document", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ routes: [legacy.response.route, elevation.response.route] })));
    vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search"]);
    const otherLayers = [...f.map.layers];
    form();
    expect(control("type-tracks").checked).toBe(true);
    expect(control("type-routes").checked).toBe(false);
    expect(control("type-waypoints").checked).toBe(false);
    change("type-tracks", false);
    search(); await settle();
    expect(f.app.entries.list()).toHaveLength(0);
    expect(line().options.interactive).toBe(false);
    expect(control("import").disabled).toBe(true);
    change("type-waypoints", true);
    expect(control("import").disabled).toBe(false);
    expect(control("type-routes").disabled).toBe(true);
    expect(control("unavailable").textContent).toContain("did not provide instructions");
    const firstLine = line();
    change("candidate", "1");
    expect(line()).not.toBe(firstLine);
    expect(f.map.layers.has(firstLine)).toBe(false);
    expect(instructions()).toHaveLength(3);
    for (const marker of instructions()) {
      expect(marker.options).toMatchObject({ interactive: false, keyboard: false });
      expect(marker.options.pane).not.toBe(line().options.pane);
    }
    change("type-routes", true);
    expect(instructions()).toHaveLength(3);
    change("type-tracks", false);
    control("import").click(); await settle();
    const entries = f.app.entries.list();
    expect(entries).toHaveLength(1);
    const document = f.app.domains.gpx.getDocument(entries[0].id).document;
    expect(document.tracks).toHaveLength(0);
    expect(document.routes[0].points[0].elevation).toBe(0);
    expect(document.waypoints.map(point => point.name)).toEqual(["Start", "Goal"]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(fetch.mock.calls[0][1].body).options.include_details).toBe(true);
    expect(line()).toBeUndefined();
    expect(control("import").disabled).toBe(true);
    await f.app.unuse("x-route-search");
    expect([...f.map.layers]).toEqual(otherLayers);
    expect(f.app.entries.list()).toHaveLength(1);
  });
  it.each([
    ["Close", false],
    ["Layers", false],
    ["Layers", true],
  ])("retains the search result after %s (reopen before response: %s)", async (action, reopen) => {
    let release;
    const fetch = vi.fn(() => new Promise(resolve => { release = resolve; }));
    vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search", "tilia-layers"]);
    form();
    search();
    await settle();
    if (action === "Close") byClass(f.map.container, "tilia-side-panel-close")[0].click();
    else f.click(action);
    await settle();
    expect(byClass(f.map.container, "tilia-route-search-content")).toHaveLength(0);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);

    if (reopen) {
      f.click("Route search");
      await settle();
      const [button] = byClass(f.map.container, "tilia-route-search-search");
      expect(button.textContent).toBe("Searching...");
      expect(button.disabled).toBe(true);
    }
    release(response());
    await settle();
    expect(f.app.entries.list()).toHaveLength(0);
    expect(Boolean(line())).toBe(reopen);
    expect(f.map.fitBounds).toHaveBeenCalledTimes(reopen ? 1 : 0);
    if (!reopen) {
      f.click("Route search");
      await settle();
    }
    expect(byClass(f.map.container, "tilia-route-search-result")).toHaveLength(1);
    expect(line()).toBeDefined();
    expect(fetch).toHaveBeenCalledOnce();
    expect(f.map.fitBounds).toHaveBeenCalledTimes(reopen ? 1 : 0);
  });
  it("disposes detached form actions and leaves another panel open on uninstall", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search", "tilia-layers"]);
    form();
    const [oldInput] = byClass(f.map.container, "tilia-route-search-point-input");
    const [oldButton] = byClass(f.map.container, "tilia-route-search-search");
    f.click("Layers");
    await settle();
    oldInput.value = "0,0";
    oldInput.dispatchEvent(new Event("input"));
    oldButton.click();
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    f.click("Route search");
    await settle();
    expect(byClass(f.map.container, "tilia-route-search-point-input")[0].value).toBe("35.68,139.76");
    f.click("Layers");
    await settle();
    const [layers] = byClass(f.map.container, "tilia-layers-panel-content");
    await f.app.unuse("x-route-search");
    expect(byClass(f.map.container, "tilia-layers-panel-content")).toEqual([layers]);
    expect(byClass(f.map.container, "tilia-route-search-menu")).toHaveLength(0);
    expect(byClass(f.map.container, "tilia-route-search-control")).toHaveLength(0);
    expect([...f.map.layers].filter(layer => layer.options.draggable)).toHaveLength(0);
  });
  it("supersedes a noncooperative fetch without late publication, then uninstalls without joining another plain response", async () => {
    const releases = [];
    const fetch = vi.fn(() => new Promise(resolve => releases.push(resolve))); vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search"]); form(); search(); await settle(); search(); await settle();
    expect(fetch).toHaveBeenCalledTimes(2); expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    releases[1](response()); await settle(); releases[0](response(3)); await settle();
    expect(f.app.entries.list()).toHaveLength(0);
    expect(control("candidate")).toBeUndefined();
    expect(line()).toBeDefined();
    search(); await settle(); const old = byClass(f.map.container,"tilia-route-search-search")[0];
    await f.app.unuse("x-route-search"); expect(fetch.mock.calls[2][1].signal.aborted).toBe(true);
    releases[2](response()); old.click(); await settle(); expect(f.app.entries.list()).toHaveLength(0); expect(line()).toBeUndefined(); expect(fetch).toHaveBeenCalledTimes(3);
    expect(byClass(f.map.container, "tilia-route-search-content")).toHaveLength(0);
  });
  function withPreparation(prepare) {
    return builtinPluginCatalog.map(item => item.id !== "tilia-gpx-domain" ? item : { ...item, load: async () => ({ default: {
      ...gpxPlugin, setup(context) { gpxPlugin.setup({ ...context, domains: { ...context.domains, provide(key, provider) {
        context.domains.provide(key, { ...provider, prepareCreate: input => prepare(input, provider.prepareCreate) });
      } } }); }
    } }) });
  }

  it("locks competing edits and double-clicks, and completes import while closed", async () => {
    let release;
    const prepare = vi.fn((input, create) => new Promise(resolve => { release = () => resolve(create(input)); }));
    const fetch = vi.fn(async () => response(2));
    vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search"], { builtins: withPreparation(prepare) });
    form(); search(); await settle();
    const button = control("import");
    button.click(); button.click(); await settle();
    expect(prepare).toHaveBeenCalledOnce();
    for (const name of ["search", "clear", "cancel", "import", "candidate", "language", "type-tracks"]) {
      expect(control(name).disabled).toBe(true);
    }
    control("clear").click();
    search();
    expect(fetch).toHaveBeenCalledOnce();
    expect([...f.map.layers].some(layer => layer.options.draggable)).toBe(false);
    f.click("Route search"); await settle();
    expect(line()).toBeUndefined();
    release(); await settle();
    expect(f.app.entries.list()).toHaveLength(1);
    f.click("Route search"); await settle();
    expect(control("import").disabled).toBe(true);
    expect(control("point-input").value).toBe("35.68,139.76");
  });

  it.each([true, false])("retains the result for retry only for confirmed pre-commit failure (%s)", async known => {
    let attempts = 0;
    const builtins = withPreparation((input, create) => {
      if (++attempts > 1) return create(input);
      throw known
        ? semanticError(semanticErrorCodes.inputInvalid, "controlled validation failure")
        : new Error("unclassified creation failure");
    });
    const fetch = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search"], { builtins });
    form(); search(); await settle();
    const visiblePreview = line();
    control("import").click(); await settle();
    expect(f.app.entries.list()).toHaveLength(0);
    expect(control("import").disabled).toBe(!known);
    expect(line()).toBe(known ? visiblePreview : undefined);
    expect(control("error").textContent).toContain(known ? "controlled validation failure" : "Check Layers");
    control("import").click(); await settle();
    expect(attempts).toBe(known ? 2 : 1);
    expect(f.app.entries.list()).toHaveLength(known ? 1 : 0);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("consumes a committed import when subsequent preview cleanup throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    f = await uiFixture(["x-route-search"]); form(); search(); await settle();
    const drawn = line();
    vi.spyOn(drawn, "remove").mockImplementationOnce(() => { throw new Error("preview cleanup failed"); });
    control("import").click(); await settle();
    expect(f.app.entries.list()).toHaveLength(1);
    expect(control("import").disabled).toBe(true);
    control("import").click(); await settle();
    expect(f.app.entries.list()).toHaveLength(1);
  });

  it("retains partial warnings as text and restores preferences across clear, cancel, and reopening", async () => {
    const warning = "一部の案内 <img src=fake>";
    const fetch = vi.fn(async () => new Response(JSON.stringify({ route: { ...partial.response.route, warnings: [warning] } })));
    vi.stubGlobal("fetch", fetch);
    f = await uiFixture(["x-route-search"]); form();
    change("language", "ja");
    change("type-routes", true);
    search(); await settle();
    expect(JSON.parse(fetch.mock.calls[0][1].body).options.locale).toBe("ja");
    expect(control("warnings").children[0].textContent).toBe(warning);
    expect(instructions()).toHaveLength(1);
    control("cancel").click();
    expect(control("warnings")).toBeUndefined();
    expect(line()).toBeUndefined();
    expect(control("point-input").value).toBe("35.68,139.76");
    control("clear").click();
    expect(control("point-input").value).toBe("");
    f.click("Route search"); await settle(); f.click("Route search"); await settle();
    expect(control("language").value).toBe("ja");
    expect(control("type-routes").checked).toBe(true);
    await f.app.unuse("x-route-search"); await f.app.use("x-route-search");
    f.click("Route search"); await settle();
    expect(control("language").value).toBe("");
    expect(control("type-routes").checked).toBe(false);
  });

  it.each(["coordinate", "profile", "language", "via-add", "via-remove", "clear", "cancel", "drag"])(
    "invalidates a pending search after %s and ignores the late response", async action => {
      let release;
      const fetch = vi.fn(() => new Promise(resolve => { release = resolve; }));
      vi.stubGlobal("fetch", fetch);
      f = await uiFixture(["x-route-search"]); form();
      if (action === "via-remove") {
        control("add-via").click();
        const via = byClass(f.map.container, "tilia-route-search-point-input")[1];
        via.value = "35.685,139.765"; via.dispatchEvent(new Event("input"));
      }
      search(); await settle();
      if (action === "coordinate") {
        const input = control("point-input"); input.value = "35.7,139.76"; input.dispatchEvent(new Event("input"));
      } else if (action === "language") change("language", "en");
      else if (action === "via-add") control("add-via").click();
      else if (action === "via-remove") byClass(f.map.container, "tilia-route-search-point-action")[1].click();
      else if (action === "profile") {
        const radio = control("profile-list").children[1].children[0];
        radio.checked = true; radio.dispatchEvent(new Event("change"));
      } else if (action === "drag") {
        const marker = [...f.map.layers].find(layer => layer.options.draggable);
        marker.point = [35.7, 139.76]; marker.fire("dragend");
      } else control(action).click();
      expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
      release(response()); await settle();
      expect(line()).toBeUndefined();
      expect(control("import").disabled).toBe(true);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it("pre-abort performs no fetch and caller cancellation stays distinct from timeout", async () => {
    const controller = new AbortController(); controller.abort("caller"); const fetchImpl = vi.fn();
    const args = { endpoint: "/route", profile: "car", points: [{ lat: 0, lon: 0 }, { lat: 1, lon: 1 }], fetchImpl, signal: controller.signal };
    await expect(requestPhloemRoutes(args)).rejects.toMatchObject({ code: "route_cancelled", cause: "caller" }); expect(fetchImpl).not.toHaveBeenCalled();
    const live = new AbortController(); let release;
    const result = requestPhloemRoutes({ ...args, signal: live.signal, fetchImpl: () => new Promise(resolve => { release = resolve; }) });
    live.abort("uninstall"); release(response()); await expect(result).rejects.toMatchObject({ code: "route_cancelled", cause: "uninstall" });
  });
});
