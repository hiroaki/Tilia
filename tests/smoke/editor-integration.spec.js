import { instrumentPointerListeners, pointerBaseline as recordPointerBaseline } from "../helpers/pointer-listeners.js";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function clickDraft(page) {
  const p = await page.evaluate(() => {
    const { map } = window.phase4j;
    map.setView([35.682, 139.765], 15, { animate: false });
    const p = map.latLngToContainerPoint([35.68, 139.76]);
    const r = map.getContainer().getBoundingClientRect();
    return { x: r.x + p.x, y: r.y + p.y };
  });
  await page.mouse.click(p.x, p.y);
}
async function editorSession(page, { overlap = false } = {}) {
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/"); await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready","true");
  const id = await page.evaluate(async overlap => {
    const track = { segments: [{ points: [{lat:35.68,lon:139.76,elevation:0},{lat:35.682,lon:139.765},{lat:35.684,lon:139.77}] }] };
    const entry = await window.phase4j.app.domains.gpx.create({name:"initial.gpx",tracks:overlap?[track,track]:[track],routes:[{points:[{lat:35.67,lon:139.75}]}],waypoints:[{lat:35.67,lon:139.75}]});
    return entry.id;
  }, overlap);
  await page.getByRole("button",{name:"GPX Editor",exact:true}).click();
  await page.getByRole("button",{name:"Start Edit",exact:true}).click();
  await page.getByRole("tab", { name: "Tracks" }).click();
  await clickDraft(page);
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(3);
  return id;
}
async function dragMarker(page, selector, dx, dy, { release = true } = {}) {
  const box = await page.locator(selector).first().boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+dx,box.y+box.height/2+dy,{steps:5});
  if (release) await page.mouse.up();
}
test("5-B1 Route Search and legacy Tracks import preserve a different active Editor draft", async ({ page }) => {
  const { request, response } = JSON.parse(await readFile(new URL("../fixtures/route-search/phloem/legacy.json", import.meta.url)));
  let requests = 0;
  await page.route("http://127.0.0.1:3000/route", async interception => {
    requests++;
    await interception.fulfill({ json: response, headers: { "access-control-allow-origin": "*" } });
  });
  const sourceId = await editorSession(page);
  const readDocuments = () => page.evaluate(id => {
    const { app } = window.phase4j;
    return {
      source: app.domains.gpx.getDocument(id).document,
      others: app.entries.list().filter(entry => entry.id !== id)
        .map(entry => app.domains.gpx.getDocument(entry.id).document),
    };
  }, sourceId);
  const original = (await readDocuments()).source;
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  await dragMarker(page, ".leaflet-partially-editable-polyline-point", 20, 10);
  await expect(undo).toBeEnabled();
  const draft = page.locator(".tilia-gpx-editor-draft").first();
  await draft.evaluate(layer => { window.phase5DraftLayer = layer; });

  await page.getByRole("button", { name: "Route search", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Route Search" });
  for (const [i, label] of ["Start", "Goal"].entries()) {
    const { lat, lon } = request.points[i];
    await panel.getByRole("textbox", { name: `${label} coordinates` }).fill(`${lat}, ${lon}`);
  }
  const tracks = panel.getByRole("checkbox", { name: "Tracks", exact: true });
  await expect(tracks).toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "Waypoints", exact: true })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "Routes", exact: true })).not.toBeChecked();
  await tracks.uncheck();
  await panel.getByRole("button", { name: "Search Routes" }).click();
  await expect(page.locator(".tilia-route-preview-line")).toHaveCount(1);
  expect(await draft.evaluate(layer => layer === window.phase5DraftLayer)).toBe(true);
  const importButton = panel.getByRole("button", { name: "Import", exact: true });
  await expect(importButton).toBeDisabled();
  expect(await page.evaluate(() => window.phase4j.app.entries.list().length)).toBe(1);
  await tracks.check();
  await importButton.click();
  await expect(panel.getByText("GPX imported.", { exact: true })).toBeVisible();
  expect(await draft.evaluate(layer => layer === window.phase5DraftLayer)).toBe(true);
  expect(requests).toBe(1);
  const { source, others } = await readDocuments();
  expect(source).toEqual(original);
  expect(others).toHaveLength(1);
  expect(others[0]).toMatchObject({
    routes: [], waypoints: [],
    tracks: [{ segments: [{ points: response.route.geometry.coordinates.map(([lon, lat]) => ({
      lat, lon, elevation: null, timestamp: null,
    })) }] }],
  });

  await page.getByRole("button", { name: "GPX Editor", exact: true }).click();
  await undo.click();
  await expect(redo).toBeEnabled();
  await redo.click();
  await page.getByRole("button", { name: "Save Copy", exact: true }).click();
  await expect.poll(async () => (await readDocuments()).others.length).toBe(2);
  const saved = await readDocuments();
  expect(saved.source).toEqual(source);
  expect(saved.others[1].name).toBe("initial (edited).gpx");
  expect(saved.others[1].tracks[0].segments[0].points[0].lat).not.toBe(source.tracks[0].segments[0].points[0].lat);
});

test("4J-C continues initialized editing, Undo/Redo and Save Copy after source deletion and renderer removal",async({page})=>{
  const id=await editorSession(page);
  const original = await page.evaluate(id => window.phase4j.app.domains.gpx.getDocument(id).document, id);
  await page.evaluate(async id=>{const {app}=window.phase4j;await app.domains.gpx.replaceData(id,{name:"external",tracks:[]},{expectedRevision:1});await app.entries.remove(id);await app.unuse("tilia-gpx-renderer");},id);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",20,10);
  await page.getByRole("button",{name:"Undo",exact:true}).click(); await page.getByRole("button",{name:"Redo",exact:true}).click();
  await page.getByRole("button",{name:"Save Copy",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.phase4j.app.entries.list().length)).toBe(1);
  const result=await page.evaluate(()=>{const {app}=window.phase4j;return app.domains.gpx.getDocument(app.entries.list()[0].id).document;});
  expect(result.name).toBe("initial (edited).gpx"); expect(result.tracks[0].segments[0].points[0].lat).not.toBe(35.68); expect(result.routes).toEqual(original.routes); expect(result.waypoints).toEqual(original.waypoints);
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0);
});
test("4J-C editor-owned modal panes stack handles above overlapping draft geometry and clean real drag gestures",async({page})=>{
  await instrumentPointerListeners(page);
  await editorSession(page,{overlap:true});
  const pointerBaseline = await recordPointerBaseline(page);
  const placement = await page.evaluate(() => {
    const { map } = window.phase4j;
    const vertex = document.querySelector(".leaflet-partially-editable-polyline-point");
    const midpoint = document.querySelector(".leaflet-partially-editable-polyline-new-point");
    const draft = document.querySelector(".tilia-gpx-editor-draft");
    const draftPane = draft.closest(".leaflet-pane");
    const handlesPane = vertex.closest(".leaflet-pane");
    const siblings = [...draftPane.parentElement.children];
    const hitHandles = element => {
      const box = element.getBoundingClientRect();
      const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !!target && handlesPane.contains(target);
    };
    return {
      separateEditorPanes: handlesPane !== draftPane && handlesPane !== map.getPane("markerPane"),
      bothHandleTypesSharePane: midpoint.closest(".leaflet-pane") === handlesPane,
      bands: [draftPane.dataset.tiliaMapBand, handlesPane.dataset.tiliaMapBand],
      z: [getComputedStyle(draftPane).zIndex, getComputedStyle(handlesPane).zIndex],
      // Equal band z-index: later-created sibling panes paint above earlier ones.
      handlesAfterDraft: handlesPane.parentElement === draftPane.parentElement &&
        siblings.indexOf(handlesPane) > siblings.indexOf(draftPane),
      vertexHit: hitHandles(vertex),
      midpointHit: hitHandles(midpoint),
      pointer: getComputedStyle(draft).pointerEvents,
    };
  });
  expect(placement).toEqual({
    separateEditorPanes: true, bothHandleTypesSharePane: true,
    bands: ["modal", "modal"], z: ["660", "660"], handlesAfterDraft: true,
    vertexHit: true, midpointHit: true, pointer: "auto",
  });
  await page.locator(".leaflet-partially-editable-polyline-point").first().click();
  await expect(page.locator(".tilia-gpx-editor-selection-ring")).toHaveCount(1);
  // Selection indicators keep their separate, noninteractive selection band.
  expect(await page.locator(".tilia-gpx-editor-selection-ring").evaluate(ring => ({
    band: ring.closest(".leaflet-pane").dataset.tiliaMapBand,
    z: getComputedStyle(ring.closest(".leaflet-pane")).zIndex,
    pointer: getComputedStyle(ring).pointerEvents,
  }))).toEqual({ band: "selection", z: "640", pointer: "none" });
  await dragMarker(page,".leaflet-partially-editable-polyline-point",20,10);
  await expect(page.getByRole("button",{name:"Undo",exact:true})).toBeEnabled();
  await dragMarker(page,".leaflet-partially-editable-polyline-new-point",15,-10);
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(4);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",10,15,{release:false});
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).not.toHaveCount(0);
  expect(await page.evaluate(() => window.nativePointerCount())).toBeGreaterThan(pointerBaseline);
  const overlapImage = test.info().outputPath("vendor-overlap-active-drag.png");
  await page.screenshot({ path: overlapImage });
  await test.info().attach("vendor-overlap-active-drag", { path: overlapImage, contentType: "image/png" });
  // End editing during the native pointer gesture without fabricating pointerup first.
  await page.evaluate(()=>document.querySelectorAll(".tilia-gpx-editor-action").forEach(button=>{if(button.textContent==="Cancel")button.click();}));
  await page.mouse.up();
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0);
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).toHaveCount(0);
  await expect(page.locator(".leaflet-container")).not.toHaveClass(/leaflet-dragging/);
  expect(await page.evaluate(() => window.nativePointerCount())).toBe(pointerBaseline);
  await page.getByRole("button",{name:"Start Edit",exact:true}).click();
  await clickDraft(page);
  await dragMarker(page,".leaflet-partially-editable-polyline-new-point",10,-10,{release:false});
  await page.evaluate(()=>window.phase4j.app.unuse("x-gpx-editor")); await page.mouse.up();
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0); await expect(page.locator(".tilia-gpx-editor-draft")).toHaveCount(0);
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).toHaveCount(0);
  expect(await page.evaluate(() => window.nativePointerCount())).toBe(pointerBaseline);
  await page.evaluate(()=>window.phase4j.app.use("x-gpx-editor")); await expect(page.getByRole("button",{name:"GPX Editor",exact:true})).toBeVisible();
});
test("4J-C unresolved vendor helper residue quarantines uninstall and prohibits successful reinstall",async({page})=>{
  await editorSession(page); await dragMarker(page,".leaflet-partially-editable-polyline-point",10,10,{release:false});
  const result=await page.evaluate(async()=>{
    const {app,map}=window.phase4j, original=map.removeLayer;
    let attempts=0;
    // Test-only fault injection at Leaflet's public removal API; no vendor internals.
    map.removeLayer=function(layer){if(layer.options?.dashArray==="5,1"){attempts++;throw new Error("injected helper removal failure");}return original.call(this,layer);};
    let cleanup,reinstall,retry;
    try{await app.unuse("x-gpx-editor");}catch(error){cleanup=error.code;}
    try{await app.use("x-gpx-editor");}catch(error){reinstall=error.code;}
    const first=attempts; try{await app.unuse("x-gpx-editor");}catch(error){retry=error.code;}
    map.removeLayer=original;
    return {cleanup,reinstall,retry,first,attempts,discoverable:app.listPlugins().includes("x-gpx-editor"),residual:document.querySelectorAll(".leaflet-overlay-pane path[stroke-dasharray='5,1']").length};
  }); await page.mouse.up();
  expect(result).toMatchObject({cleanup:"PLUGIN_TEARDOWN_FAILED",reinstall:"PLUGIN_QUARANTINED",retry:"PLUGIN_TEARDOWN_FAILED",discoverable:false}); expect(result.first).toBe(result.attempts); expect(result.residual).toBeGreaterThan(0);
});

test("4J-C overlapping draft geometry preserves popup and shell-control interaction", async ({ page }) => {
  await editorSession(page, { overlap: true });
  const before = await page.evaluate(async () => {
    const { Popup } = await import("leaflet");
    const { map } = window.phase4j;
    const button = document.createElement("button");
    button.textContent = "Popup probe";
    window.popupClicks = 0;
    button.addEventListener("click", () => window.popupClicks++);
    new Popup({ autoPan: false, closeOnClick: false }).setLatLng([35.681, 139.761]).setContent(button).openOn(map);
    return map.getZoom();
  });
  await page.getByRole("button", { name: "Popup probe", exact: true }).click();
  expect(await page.evaluate(() => window.popupClicks)).toBe(1);
  await page.locator(".leaflet-control-zoom-in").click();
  await expect.poll(() => page.evaluate(() => window.phase4j.map.getZoom())).toBe(before + 1);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Popup probe", exact: true })).toBeVisible();
});

test("4J-C vendor point dragging remains usable under an unrelated noninteractive Milestone overlay", async ({ page }) => {
  await editorSession(page);
  await page.evaluate(async () => {
    const { app, map } = window.phase4j;
    map.setView([35.68, 139.76], 18);
    await app.domains.gpx.create({ tracks: [{ segments: [{ points: [{ lat:35.66,lon:139.74 },{ lat:35.68,lon:139.76 }] }] }] });
  });
  await expect(page.locator(".tilia-milestone")).not.toHaveCount(0);
  const overlayImage = test.info().outputPath("vendor-unrelated-overlay.png");
  await page.screenshot({ path: overlayImage });
  await test.info().attach("vendor-unrelated-overlay", { path: overlayImage, contentType: "image/png" });
  await page.locator(".leaflet-partially-editable-polyline-point").first().click();
  await expect(page.locator(".tilia-gpx-editor-selection-ring")).toHaveCount(1);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",15,12);
  await expect(page.getByRole("button",{name:"Undo",exact:true})).toBeEnabled();
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(page.locator(".tilia-milestone")).not.toHaveCount(0);
});


test("4J-C public outer-layer removal terminates an active gesture and releases native pointer handlers", async ({ page }) => {
  await instrumentPointerListeners(page);await editorSession(page);
  const baseline=await recordPointerBaseline(page);
  await dragMarker(page,".leaflet-partially-editable-polyline-point",15,12,{release:false});
  expect(await page.evaluate(()=>window.nativePointerCount())).toBeGreaterThan(baseline);
  await page.evaluate(()=>{
    // Test-only public Leaflet inventory identifies the directly owned draft path.
    window.phase4j.map.eachLayer(layer=>{if(layer.options?.className==="tilia-gpx-editor-draft")layer.remove();});
  });
  await page.mouse.up();
  await expect(page.locator(".leaflet-partially-editable-polyline-point")).toHaveCount(0);
  await expect(page.locator(".leaflet-overlay-pane path[stroke-dasharray='5,1']")).toHaveCount(0);
  expect(await page.evaluate(()=>window.nativePointerCount())).toBe(baseline);
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  expect(await page.evaluate(()=>window.nativePointerCount())).toBe(baseline);
});
