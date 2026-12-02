import { expect, test } from "@playwright/test";
import { instrumentPointerListeners, pointerBaseline } from "../helpers/pointer-listeners.js";
const vertex = '.leaflet-partially-editable-polyline-point';
const midpoint = '.leaflet-partially-editable-polyline-new-point';
async function point(page, lat, lon) {
  return page.evaluate(([lat, lon]) => {
    const m = window.editorHarness.map, r = m.getContainer().getBoundingClientRect();
    const p = m.latLngToContainerPoint([lat, lon]);
    return { x: r.x + p.x, y: r.y + p.y };
  }, [lat, lon]);
}
async function click(page, lat, lon) {
  const p = await point(page, lat, lon); await page.mouse.click(p.x, p.y);
}
async function circles(page) {
  return page.evaluate(() => {
    const result = [];
    window.editorHarness.map.eachLayer(l => {
      if (l.options?.className === 'tilia-track-editor-single-point') result.push([l.getLatLng().lat, l.getLatLng().lng]);
    });
    return result;
  });
}
async function setup(page, canvas, tracks, attributes = {}) {
  await page.goto(`/tests/fixtures/editor.html?renderer=${canvas ? 'canvas' : 'svg'}`);
  await page.waitForFunction(() => !!window.editorHarness);
  await page.evaluate(async document => {
    const { app, map } = window.editorHarness;
    await app.domains.gpx.create(document);
    map.setView([35.68,139.76],16,{animate:false});
  }, { ...attributes, tracks });
  await page.getByRole('button',{name:'Track editor',exact:true}).click();
  await page.getByRole('button',{name:'Start Edit',exact:true}).click();
  await page.getByRole("tab", { name: "Tracks" }).click();
}
const p = (lat, lon) => ({ lat, lon });
for (const canvas of [false,true]) {
  const name = canvas ? 'Canvas' : 'SVG';
  test(`native draft clicks, singleton identity and handle replacement (${name})`, async ({page}) => {
    await setup(page,canvas,[
      {segments:[{points:[p(35.68,139.76)]}]},
      {segments:[{points:[p(35.68,139.758),p(35.68,139.762)]}]},
    ]);
    try {
      await expect.poll(()=>circles(page)).toEqual([[35.68,139.76]]);
      await page.evaluate(() => {
        window.nativeEditingStarts = 0;
        window.editorHarness.map.eachLayer(layer => {
          if (layer.getEditablePointRange) layer.on('editingstart', () => window.nativeEditingStarts++);
        });
      });
      const hover=await point(page,35.68,139.76);
      await page.mouse.move(hover.x,hover.y);
      await expect.poll(()=>page.evaluate(p=>getComputedStyle(document.elementFromPoint(p.x,p.y)).cursor,hover)).toBe('pointer');
      await click(page,35.68,139.76);
      await expect(page.locator(vertex)).toHaveCount(1);
      expect(await page.evaluate(() => window.nativeEditingStarts)).toBe(1);
      await expect(page.locator(midpoint)).toHaveCount(0);
      expect(await circles(page)).toEqual([]);
      await expect(page.locator('.leaflet-popup')).toHaveCount(0);
      expect(await page.evaluate(()=>window.editorHarness.app.selection.getCurrent())).toBeNull();
      const box=await page.locator(vertex).boundingBox();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2-30,{steps:5}); await page.mouse.up();
      await click(page,35.678,139.765);
      await expect(page.locator(vertex)).toHaveCount(0);
      await expect.poll(async()=> (await circles(page)).length).toBe(1);
      expect((await circles(page))[0][0]).toBeGreaterThan(35.68);
      // Ordinary line is native-interactive, and switching back restores the circle.
      const line=await point(page,35.68,139.759);
      // Poll real pointer movement until the browser presents the updated cursor.
      await expect.poll(async () => {
        await page.mouse.move(line.x + 1, line.y);
        await page.mouse.move(line.x, line.y);
        return page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x,p.y)).cursor, line);
      }).toBe('pointer');
      await expect.poll(()=>page.evaluate(p=>getComputedStyle(document.elementFromPoint(p.x,p.y)).cursor,line)).toBe('pointer');
      await click(page,35.68,139.759);
      await expect(page.locator(vertex)).toHaveCount(2);
      await expect(page.locator(midpoint)).toHaveCount(1);
      const middle = await page.locator(midpoint).boundingBox();
      await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
      await page.mouse.down();
      await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2 + 20, { steps: 5 });
      await page.mouse.up();
      await expect(page.locator(vertex)).toHaveCount(3);
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(page.locator(vertex)).toHaveCount(2);
      await page.getByRole('button', { name: 'Select area', exact: true }).click();
      const first = await page.locator(vertex).first().boundingBox();
      await page.mouse.move(first.x - 3, first.y - 3); await page.mouse.down();
      await page.mouse.move(first.x + first.width + 3, first.y + first.height + 3, { steps: 4 });
      await page.mouse.up();
      await expect(page.locator('.tilia-track-editor-selection-shield')).toHaveCount(0);
      await expect(page.locator('.tilia-track-editor-selection-ring')).toHaveCount(1);
      await page.getByRole('button', { name: 'Select area', exact: true }).click();
      await page.keyboard.press('Escape');
      await expect(page.locator('.tilia-track-editor-selection-shield')).toHaveCount(0);
      const moved=(await circles(page))[0]; await click(page,...moved);
      await expect(page.locator(vertex)).toHaveCount(1);
      await click(page,35.678,139.765);
      const empty=await point(page,35.678,139.765);
      // Retry real pointer movement while waiting for the background cursor.
      await expect.poll(async () => {
        await page.mouse.move(empty.x + 1, empty.y);
        await page.mouse.move(empty.x, empty.y);
        return page.evaluate(p => getComputedStyle(document.elementFromPoint(p.x,p.y)).cursor, empty);
      }).toBe('grab');
      await page.getByRole('button',{name:'Cancel',exact:true}).click();
      expect(await circles(page)).toEqual([]);
      await page.getByRole('button',{name:'Start Edit',exact:true}).click();
      await expect.poll(()=>circles(page)).toEqual([[35.68,139.76]]);
      await click(page,35.68,139.76); await expect(page.locator(vertex)).toHaveCount(1);
      await page.evaluate(() => {
        window.editorHarness.map.eachLayer(layer => {
          if (layer.getEditablePointRange && layer.getLatLngs().length === 1) layer.remove();
        });
      });
      expect(await circles(page)).toEqual([]);
      await expect(page.locator(vertex)).toHaveCount(0);
    } finally { await page.evaluate(()=>window.editorHarness.destroy()); }
    expect(await circles(page)).toEqual([]);
    await expect(page.locator(vertex)).toHaveCount(0);
  });
  test(`native point-count transitions, Undo/Redo and save (${name})`, async ({page}) => {
    await setup(page,canvas,[{segments:[{points:[p(35.68,139.758),p(35.68,139.762)]}]}]);
    try {
      await click(page,35.68,139.76);
      await expect(page.locator(vertex)).toHaveCount(2);
      await page.locator(vertex).first().click({button:'right'});
      await expect(page.locator(vertex)).toHaveCount(1);
      await expect(page.locator(midpoint)).toHaveCount(0);
      expect(await circles(page)).toEqual([]);
      await click(page,35.678,139.765);
      await expect.poll(()=>circles(page)).toEqual([[35.68,139.762]]);
      await page.getByRole('button',{name:'Undo',exact:true}).click();
      await expect.poll(()=>circles(page)).toEqual([]);
      await page.getByRole('button',{name:'Redo',exact:true}).click();
      await expect.poll(()=>circles(page)).toEqual([[35.68,139.762]]);
      await click(page,35.68,139.762);
      await page.locator(vertex).click({button:'right'});
      await expect(page.locator(vertex)).toHaveCount(0);
      expect(await circles(page)).toEqual([]);
      await page.getByRole('button',{name:'Undo',exact:true}).click();
      await expect.poll(()=>circles(page)).toEqual([[35.68,139.762]]);
      await page.getByRole('button',{name:'Save Copy',exact:true}).click();
      await expect(page.getByRole('button',{name:'Start Edit',exact:true})).toBeEnabled();
      expect(await circles(page)).toEqual([]);
      expect(await page.evaluate(()=>window.editorHarness.app.entries.list().length)).toBe(2);
    } finally { await page.evaluate(()=>window.editorHarness.destroy()); }
  });
}

for (const canvas of [false, true]) {
  const name = canvas ? 'Canvas' : 'SVG';
  test(`same singleton layer re-add restores one current, clickable marker (${name})`, async ({ page }) => {
    await setup(page, canvas, [{ segments: [{ points: [p(35.68,139.76)] }] }]);
    try {
      await expect.poll(() => circles(page)).toEqual([[35.68,139.76]]);
      await page.evaluate(() => {
        window.readdStarts = 0;
        window.editorHarness.map.eachLayer(layer => {
          if (layer.getEditablePointRange) {
            window.readdLayer = layer;
            layer.on('editingstart', () => window.readdStarts++);
          }
          if (layer.options?.className === 'tilia-track-editor-single-point') window.readdMarker = layer;
        });
      });
      let coordinate = [35.68,139.76];
      for (let cycle = 0; cycle < 3; cycle++) {
        await page.evaluate(() => window.readdLayer.remove());
        expect(await circles(page)).toEqual([]);
        await page.evaluate(() => window.readdLayer.addTo(window.editorHarness.map));
        await expect.poll(() => circles(page)).toEqual([coordinate]);
        await click(page, ...coordinate);
        await expect(page.locator(vertex)).toHaveCount(1);
        await expect(page.locator(midpoint)).toHaveCount(0);
        expect(await circles(page)).toEqual([]);
        expect(await page.evaluate(() => window.readdStarts)).toBe(cycle + 1);
        if (cycle === 0) {
          const box = await page.locator(vertex).boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 20, { steps: 4 });
          await page.mouse.up();
        }
        await click(page,35.678,139.765);
        await expect.poll(async () => (await circles(page)).length).toBe(1);
        coordinate = (await circles(page))[0];
        expect(coordinate[0]).toBeGreaterThan(35.68);
      }
      await page.evaluate(() => window.editorHarness.app.unuse('x-track-editor'));
      expect(await circles(page)).toEqual([]);
      await expect(page.locator(vertex)).toHaveCount(0);
      expect(await page.evaluate(() => ({
        layerClick: window.readdLayer.listens('click'),
        markerClick: window.readdMarker.listens('click'),
        layerAttached: window.editorHarness.map.hasLayer(window.readdLayer),
        markerAttached: window.editorHarness.map.hasLayer(window.readdMarker),
      }))).toEqual({ layerClick:false, markerClick:false, layerAttached:false, markerAttached:false });
    } finally { await page.evaluate(() => window.editorHarness.destroy()); }
  });

  test(`cross-track singleton priority survives internal deletion rebuild and history (${name})`, async ({ page }) => {
    await setup(page, canvas, [
      { segments:[{ points:[p(35.68,139.76)] }] },
      { segments:[
        { points:[p(35.68,139.758),p(35.68,139.762)] },
        { points:[p(35.682,139.763)] },
      ] },
    ]);
    const activateA = async () => {
      await click(page,35.68,139.76);
      await expect(page.locator(vertex)).toHaveCount(1);
      await expect(page.locator(midpoint)).toHaveCount(0);
      expect(await page.locator(vertex).evaluate(element => {
        const r = element.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2,r.y + r.height / 2) === element;
      })).toBe(true);
      expect(await page.evaluate(() => window.editorHarness.app.selection.getCurrent())).toBeNull();
      await expect(page.locator('.leaflet-popup')).toHaveCount(0);
    };
    try {
      await expect.poll(async () => (await circles(page)).length).toBe(2);
      await activateA();
      await click(page,35.682,139.763);
      await expect(page.locator(vertex)).toHaveCount(1);
      await page.locator(vertex).click({button:'right'});
      await expect.poll(() => circles(page)).toEqual([[35.68,139.76]]);
      await activateA();
      for (const action of ['Undo','Redo']) {
        await page.getByRole('button',{name:action,exact:true}).click();
        await click(page,35.678,139.765);
        await expect.poll(async () => (await circles(page)).length).toBe(action === 'Undo' ? 2 : 1);
        await activateA();
      }
      await click(page,35.678,139.765);
      // Re-adding another track's ordinary line must not cover A either.
      await page.evaluate(() => {
        const map = window.editorHarness.map;
        let line;
        map.eachLayer(layer => { if (layer.getEditablePointRange && layer.getLatLngs().length === 2) line = layer; });
        line.remove(); line.addTo(map);
      });
      await activateA();
    } finally { await page.evaluate(() => window.editorHarness.destroy()); }
    expect(await circles(page)).toEqual([]);
  });
}

async function draftPresentation(page) {
  return page.evaluate(() => {
    const result = [];
    window.editorHarness.map.eachLayer(layer => {
      if (!["tilia-track-editor-draft", "tilia-track-editor-single-point"].includes(layer.options?.className)) return;
      const coordinates = layer.getLatLngs?.() ?? [layer.getLatLng()];
      result.push({ interactive: layer.options.interactive, points: coordinates.map(({ lat, lng }) => [lat, lng]) });
    });
    return result;
  });
}

for (const canvas of [false, true]) {
  test(`editor tabs share the draft, history and save controls (${canvas ? "Canvas" : "SVG"})`, async ({ page }) => {
    const start = [35.68, 139.758];
    const end = [35.68, 139.762];
    const singleton = [35.679, 139.76];
    await setup(page, canvas, [{ segments: [{ points: [p(...start), p(...end)] }, { points: [p(...singleton)] }] }], {
      metadata: { description: "Shared GPX metadata" },
      waypoints: [p(35.683, 139.758)],
      routes: [{ points: [p(35.682, 139.758), p(35.682, 139.762)] }],
    });
    const tracks = page.getByRole("tab", { name: "Tracks" });
    const waypoints = page.getByRole("tab", { name: "Waypoints" });
    const tracksPanel = page.getByRole("tabpanel", { name: "Tracks" });
    const waypointPanel = page.getByRole("tabpanel", { name: "Waypoints" });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    const save = page.getByRole("button", { name: "Save Copy" });
    const cancel = page.getByRole("button", { name: "Cancel", exact: true });
    const create = page.getByRole("button", { name: "Create new GPX", exact: true });
    const source = page.getByRole("combobox", { name: "GPX" });
    const handles = page.locator(`${vertex}, ${midpoint}, .tilia-track-editor-selection-ring`);
    const latInput = page.getByRole("spinbutton", { name: "Lat value" });

    try {
      const original = await page.evaluate(() => {
        const { app } = window.editorHarness;
        return app.domains.gpx.getDocument(app.entries.list()[0].id).document;
      });
      const originalPresentation = await draftPresentation(page);
      const editedPresentation = structuredClone(originalPresentation);
      editedPresentation.find(({ points }) => points.length === 2).points[0][0] = 35.6802;
      const asPassive = layers => layers.map(layer => ({ ...layer, interactive: false }));

      await expect(tracks).toHaveAttribute("aria-selected", "true");
      await expect(waypointPanel).toHaveCount(0);
      for (const control of [save, cancel, undo, redo]) {
        await expect(control).toBeVisible();
        expect(await control.evaluate(node => node.closest('[role="tabpanel"]'))).toBeNull();
      }
      await expect(create).toHaveCount(0);
      await click(page, ...start);
      await expect(page.locator(vertex)).toHaveCount(2);
      await page.getByRole("button", { name: /Edit Lat:/ }).click();
      await latInput.fill("");
      await waypoints.click();
      await expect(tracksPanel).toBeVisible();
      await expect(latInput).toBeFocused();
      await expect(latInput).toHaveAttribute("aria-invalid", "true");
      await expect(undo).toBeDisabled();
      await latInput.press("Escape");

      await page.getByRole("button", { name: /Edit Ele:/ }).click();
      const elevation = page.getByRole("spinbutton", { name: "Ele value" });
      await elevation.pressSequentially("-");
      expect(await elevation.evaluate(input => input.validity.badInput)).toBe(true);
      await waypoints.click();
      await expect(elevation).toBeFocused();
      await expect(elevation).toHaveAttribute("aria-invalid", "true");
      expect(await elevation.evaluate(input => input.validity.badInput)).toBe(true);
      await elevation.press("Escape");

      await page.getByRole("button", { name: /Edit Lat:/ }).click();
      await latInput.fill("35.6802");
      await waypoints.click();
      await expect(waypointPanel).toBeVisible();
      await expect(waypoints).toBeFocused();
      await expect(tracksPanel).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Select area" })).toHaveCount(0);
      await expect(create).toHaveCount(0);
      await expect(source).toHaveCount(0);
      await expect(handles).toHaveCount(0);
      await expect.poll(() => draftPresentation(page)).toEqual(asPassive(editedPresentation));

      await click(page, 35.6801, 139.76);
      await click(page, ...singleton);
      await expect(handles).toHaveCount(0);
      await undo.click();
      await expect(undo).toBeDisabled();
      await expect.poll(() => draftPresentation(page)).toEqual(asPassive(originalPresentation));
      await redo.click();
      await expect.poll(() => draftPresentation(page)).toEqual(asPassive(editedPresentation));
      await expect(waypointPanel).toBeVisible();
      await expect(handles).toHaveCount(0);

      await page.getByRole("button", { name: "Track editor", exact: true }).click();
      await expect(page.getByRole("tablist")).toHaveCount(0);
      await page.getByRole("button", { name: "Track editor", exact: true }).click();
      await expect(waypointPanel).toBeVisible();
      await waypoints.focus();
      await waypoints.press("ArrowLeft");
      await expect(tracks).toBeFocused();
      await expect(waypointPanel).toBeVisible();
      await tracks.press("Enter");
      await expect(tracksPanel).toBeVisible();
      await expect.poll(() => draftPresentation(page)).toEqual(editedPresentation);

      await click(page, ...singleton);
      await expect(page.locator(vertex)).toHaveCount(1);
      await page.getByRole("button", { name: "Select area" }).click();
      await expect(page.locator(".tilia-track-editor-selection-shield")).toHaveCount(1);
      const areaStart = await point(page, ...singleton);
      await page.mouse.move(areaStart.x - 15, areaStart.y - 15);
      await page.mouse.down();
      await page.mouse.move(areaStart.x + 15, areaStart.y + 15, { steps: 4 });
      await expect(page.locator(".tilia-track-editor-selection-rectangle")).toBeVisible();
      await waypoints.press("Enter");
      await page.mouse.up();
      await expect(page.locator(".tilia-track-editor-selection-shield")).toHaveCount(0);
      expect(await page.evaluate(() => window.editorHarness.map.dragging.enabled())).toBe(true);
      await expect(handles).toHaveCount(0);
      await tracks.click();
      await click(page, 35.6802, 139.758);
      await expect(page.locator(vertex)).toHaveCount(2);
      await expect(page.getByRole("button", { name: /Edit Lat: 35\.6802/ })).toBeVisible();
      await waypoints.click();
      await expect(page.getByRole("tab")).toHaveCount(3);
      await save.click();
      await expect.poll(() => draftPresentation(page)).toEqual([]);
      const documents = await page.evaluate(() => {
        const { app } = window.editorHarness;
        return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
      });
      expect(documents).toHaveLength(2);
      expect(documents[0]).toEqual(original);
      expect(documents[1].metadata).toEqual(original.metadata);
      expect(documents[1].routes).toEqual(original.routes);
      expect(documents[1].waypoints).toEqual(original.waypoints);
      expect(documents[1].tracks[0].segments[0].points[0].lat).toBe(35.6802);

      await page.getByRole("button", { name: "Start Edit" }).click();
      await expect(waypointPanel).toBeVisible();
      await cancel.click();
      await expect.poll(() => draftPresentation(page)).toEqual([]);
      expect(await page.evaluate(() => window.editorHarness.app.entries.list().length)).toBe(2);
    } finally {
      await page.evaluate(() => window.editorHarness.destroy());
    }
  });
}

for (const canvas of [false, true]) {
  test(`switching tabs during a vertex drag discards the unfinished gesture (${canvas ? "Canvas" : "SVG"})`, async ({ page }) => {
    const start = [35.68, 139.758];
    await setup(page, canvas, [{ segments: [{ points: [p(...start), p(35.68, 139.762)] }] }]);
    const waypoints = page.getByRole("tab", { name: "Waypoints" });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    try {
      await click(page, ...start);
      const original = await draftPresentation(page);
      await expect(page.locator(vertex)).toHaveCount(2);
      const box = await page.locator(vertex).first().boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 30, { steps: 5 });
      await expect(page.locator(vertex)).toHaveCount(1);
      await waypoints.press("Enter");
      await page.mouse.up();

      await expect(waypoints).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(`${vertex}, ${midpoint}, .tilia-track-editor-selection-ring`)).toHaveCount(0);
      await expect(undo).toBeDisabled();
      await expect.poll(() => draftPresentation(page)).toEqual(original.map(layer => ({ ...layer, interactive: false })));
      await page.getByRole("tab", { name: "Tracks" }).click();
      await click(page, ...start);
      await expect(page.locator(vertex)).toHaveCount(2);
      await page.getByRole("button", { name: /Edit Lat:/ }).click();
      await page.getByRole("spinbutton", { name: "Lat value" }).fill("35.6802");
      await page.getByRole("button", { name: "Save Copy", exact: true }).click();
      await expect.poll(() => page.evaluate(() => {
        const { app } = window.editorHarness;
        return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document.tracks[0].segments[0].points[0].lat);
      })).toEqual([35.68, 35.6802]);
    } finally {
      await page.evaluate(() => window.editorHarness.destroy());
    }
  });
}

for (const action of ["delete", "open another cell"]) {
  test(`invalid inspector input blocks ${action} and allows correction`, async ({ page }) => {
    const start = [35.68, 139.758];
    await setup(page, false, [{ segments: [{ points: [p(...start), p(35.68, 139.762)] }] }]);
    const latitude = page.getByRole("spinbutton", { name: "Lat value" });
    const longitude = page.getByRole("button", { name: /Edit Lon:/ });
    const deletePoint = page.getByRole("button", { name: "Delete 1 point", exact: true });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    const ring = page.locator(".tilia-track-editor-selection-ring");

    try {
      await click(page, ...start);
      const original = await draftPresentation(page);
      const target = action === "delete" ? deletePoint : longitude;
      await page.getByRole("button", { name: /Edit Lat:/ }).click();
      await latitude.fill("");
      await target.click();

      await expect(latitude).toBeFocused({ timeout: 1500 });
      await expect(latitude).toHaveValue("");
      await expect(latitude).toHaveAttribute("aria-invalid", "true");
      await expect(ring).toHaveCount(1);
      await expect(undo).toBeDisabled();
      await expect(redo).toBeDisabled();
      await expect.poll(() => draftPresentation(page)).toEqual(original);

      await latitude.fill("35.6802");
      await target.click();
      if (action === "delete") {
        await expect(page.locator(vertex)).toHaveCount(1);
        await undo.click();
      } else {
        const lonInput = page.getByRole("spinbutton", { name: "Lon value" });
        await expect(lonInput).toBeFocused();
        await lonInput.press("Escape");
      }

      const corrected = structuredClone(original);
      corrected[0].points[0][0] = 35.6802;
      await expect.poll(() => draftPresentation(page)).toEqual(corrected);
      await undo.click();
      await expect.poll(() => draftPresentation(page)).toEqual(original);
      await expect(undo).toBeDisabled();
      await expect(redo).toBeEnabled();

      await click(page, ...start);
      await page.getByRole("button", { name: /Edit Lat:/ }).click();
      await latitude.fill("");
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(latitude).toHaveCount(0);
      await expect.poll(() => draftPresentation(page)).toEqual([]);
      expect(await page.evaluate(() => window.editorHarness.app.entries.list().length)).toBe(1);
    } finally {
      await page.evaluate(() => window.editorHarness.destroy());
    }
  });
}

test("invalid inspector input preserves the draft during other track operations", async ({ page }) => {
  const start = [35.68, 139.758];
  await setup(page, false, [{ segments: [{ points: [p(...start), p(35.68, 139.762)] }] }]);
  const latitude = page.getByRole("spinbutton", { name: "Lat value" });
  const editLat = page.getByRole("button", { name: /Edit Lat:/ });
  const markers = page.locator(vertex);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });

  try {
    await click(page, ...start);
    await editLat.click();
    await latitude.fill("35.6802");
    await latitude.press("Enter");
    const edited = await draftPresentation(page);
    await editLat.click();
    await latitude.fill("");

    await page.getByRole("button", { name: "Select area", exact: true }).click();
    await expect(page.locator(".tilia-track-editor-selection-shield")).toHaveCount(0);
    await undo.click();
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();
    await markers.last().click();
    await markers.last().click({ button: "right" });
    await click(page, 35.679, 139.76);
    await expect(markers).toHaveCount(2);

    const marker = await point(page, 35.68, 139.762);
    await page.mouse.move(marker.x, marker.y);
    await page.mouse.down();
    await page.mouse.move(marker.x, marker.y - 30, { steps: 5 });
    await expect(markers).toHaveCount(2);
    await page.mouse.up();

    await expect(latitude).toBeFocused();
    await expect(latitude).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: /Edit Lon: 139\.758/ })).toBeVisible();
    await expect.poll(() => draftPresentation(page)).toEqual(edited);
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();

    await latitude.press("Escape");
    await page.getByRole("button", { name: "Select area", exact: true }).click();
    await editLat.click();
    await latitude.fill("");
    await page.mouse.move(marker.x - 15, marker.y - 15);
    await page.mouse.down();
    await page.mouse.move(marker.x + 15, marker.y + 15, { steps: 4 });
    await expect(page.locator(".tilia-track-editor-selection-rectangle")).toBeVisible();
    await page.mouse.up();
    await expect(page.locator(".tilia-track-editor-selection-rectangle")).toHaveCount(0);
    await expect(page.locator(".tilia-track-editor-selection-shield")).toHaveCount(1);
    await expect(latitude).toBeFocused();
    await expect(latitude).toHaveValue("");
    await expect(latitude).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: /Edit Lon: 139\.758/ })).toBeVisible();
    await expect.poll(() => draftPresentation(page)).toEqual(edited);
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();
  } finally {
    await page.evaluate(() => window.editorHarness.destroy());
  }
});

for (const backwards of [false, true]) {
  test(`manual tab activation lets ${backwards ? "Shift+Tab" : "Tab"} leave the tablist`, async ({ page }) => {
    await setup(page, false, [{ segments: [{ points: [p(35.68, 139.758), p(35.68, 139.762)] }] }]);
    const tracks = page.getByRole("tab", { name: "Tracks" });
    const waypoints = page.getByRole("tab", { name: "Waypoints" });
    const routes = page.getByRole("tab", { name: "Routes" });
    const tracksPanel = page.getByRole("tabpanel", { name: "Tracks" });
    const waypointPanel = page.getByRole("tabpanel", { name: "Waypoints" });
    const routesPanel = page.getByRole("tabpanel", { name: "Routes" });
    const selected = backwards ? tracks : waypoints;
    const unselected = backwards ? waypoints : tracks;

    try {
      if (!backwards) await waypoints.click();
      await selected.focus();
      await page.keyboard.press(backwards ? "ArrowRight" : "ArrowLeft");
      await expect(unselected).toBeFocused();
      await expect(selected).toHaveAttribute("aria-selected", "true");
      await expect(unselected).toHaveAttribute("aria-selected", "false");
      await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
      await expect(backwards ? page.getByRole("button", { name: "Save Copy", exact: true }) : waypointPanel).toBeFocused({ timeout: 1500 });
      await page.keyboard.press(backwards ? "Tab" : "Shift+Tab");
      await expect(selected).toBeFocused();

      await page.keyboard.press(backwards ? "Home" : "End");
      await expect(backwards ? waypoints : tracks).toBeFocused();
      if (backwards) await page.keyboard.press("ArrowRight");
      const edgeTab = backwards ? routes : tracks;
      await expect(edgeTab).toBeFocused();
      await expect(selected).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press(backwards ? "Space" : "Enter");
      await expect(edgeTab).toBeFocused();
      await expect(edgeTab).toHaveAttribute("aria-selected", "true");
      await expect(backwards ? routesPanel : tracksPanel).toBeVisible();

      if (!backwards) {
        await click(page, 35.68, 139.758);
        await page.getByRole("button", { name: /Edit Lat:/ }).click();
        const latitude = page.getByRole("spinbutton", { name: "Lat value" });
        await latitude.fill("");
        await waypoints.click();
        await expect(latitude).toBeFocused();
        await expect(latitude).toHaveAttribute("aria-invalid", "true");
        await expect(tracks).toHaveAttribute("aria-selected", "true");
        await expect(waypoints).toHaveAttribute("aria-selected", "false");
        await expect(tracks).toHaveAttribute("tabindex", "0");
        await expect(waypoints).toHaveAttribute("tabindex", "-1");
      }
    } finally {
      await page.evaluate(() => window.editorHarness.destroy());
    }
  });
}

for (const canvas of [false, true]) {
  test(`editor handles stay in the keyboard tab order without arrow-key dragging (${canvas ? "Canvas" : "SVG"})`, async ({ page }) => {
    const start = [35.68, 139.758];
    await setup(page, canvas, [{ segments: [{ points: [p(...start), p(35.68, 139.762)] }] }]);
    const map = page.locator("#map");
    const panel = page.getByRole("dialog", { name: "Track Editor", exact: true });
    const launcher = page.getByRole("button", { name: "Track editor", exact: true });
    const latitude = page.getByRole("spinbutton", { name: "Lat value" });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    const handles = page.locator(`${vertex}, ${midpoint}`);

    try {
      await click(page, ...start);
      const original = await draftPresentation(page);
      await page.getByRole("button", { name: /Edit Lat:/ }).click();
      await latitude.fill("");
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(panel).toHaveCount(0);
      await expect(handles).toHaveCount(3);

      await map.focus();
      for (const handle of await handles.all()) {
        await page.keyboard.press("Tab");
        await expect(handle).toBeFocused();
        const position = await handle.boundingBox();
        await page.keyboard.press("ArrowRight");
        await expect.poll(() => draftPresentation(page), { timeout: 1500 }).toEqual(original);
        expect(await handle.boundingBox()).toEqual(position);
        await expect(handle).toBeFocused();
      }

      await launcher.click();
      await expect(latitude).toBeFocused();
      await expect(latitude).toHaveValue("");
      await expect(latitude).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("button", { name: /Edit Lon: 139\.758/ })).toBeVisible();
      await expect(undo).toBeDisabled();
      await expect(redo).toBeDisabled();

      await latitude.fill("35.6802");
      await latitude.press("Enter");
      const corrected = structuredClone(original);
      corrected[0].points[0][0] = 35.6802;
      await expect.poll(() => draftPresentation(page)).toEqual(corrected);
      const vertexHandle = page.locator(vertex).first();
      await vertexHandle.press("Shift+ArrowLeft");
      await expect.poll(() => draftPresentation(page)).toEqual(corrected);
      await expect(vertexHandle).toBeFocused();
      await page.locator(vertex).last().press("Enter");
      await expect(page.getByRole("button", { name: /Edit Lon: 139\.762/ })).toBeVisible();
      await vertexHandle.press("Space");
      await expect(page.getByRole("button", { name: /Edit Lon: 139\.758/ })).toBeVisible();

      const box = await vertexHandle.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 30, { steps: 5 });
      await page.mouse.up();
      await expect.poll(async () => (await draftPresentation(page))[0].points[0][0]).toBeGreaterThan(35.6802);
      await undo.click();
      await expect.poll(() => draftPresentation(page)).toEqual(corrected);
      await undo.click();
      await expect.poll(() => draftPresentation(page)).toEqual(original);
      await expect(undo).toBeDisabled();
      await expect(redo).toBeEnabled();

      await page.getByRole("button", { name: /Edit Lat:/ }).click();
      await latitude.fill("");
      await redo.click();
      await expect(latitude).toBeFocused();
      await expect(latitude).toHaveAttribute("aria-invalid", "true");
      await expect.poll(() => draftPresentation(page)).toEqual(original);
      await expect(undo).toBeDisabled();
      await expect(redo).toBeEnabled();

      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect.poll(() => draftPresentation(page)).toEqual([]);
      await expect(handles).toHaveCount(0);
      expect(await page.evaluate(() => window.editorHarness.app.entries.list().length)).toBe(1);

      await map.focus();
      const center = () => page.evaluate(() => window.editorHarness.map.getCenter().lng);
      const beforePan = await center();
      await page.keyboard.press("ArrowRight");
      await expect.poll(center).toBeGreaterThan(beforePan);
    } finally {
      await page.evaluate(() => window.editorHarness.destroy());
    }
  });
}

for (const canvas of [false, true]) {
  test(`mixed draft drawing stays independent from the source and renderer (${canvas ? "Canvas" : "SVG"})`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`/tests/fixtures/editor.html?renderer=${canvas ? "canvas" : "svg"}`);
    await page.waitForFunction(() => !!window.editorHarness);
    const ids = await page.evaluate(async () => {
      const { app, map } = window.editorHarness;
      const p = (lat, lon) => ({ lat, lon });
      const source = await app.domains.gpx.create({
        data: {
          name: "Mixed.gpx",
          tracks: [
            { segments: [
              { points: [p(35.68, 139.758), p(35.68, 139.762)] },
              { points: [p(35.678, 139.758)] },
              { points: [] },
              { points: [p(35.676, 139.758), p(35.676, 139.762)] },
            ] },
            { segments: [] },
          ],
          routes: [
            { points: [p(35.684, 139.758), p(35.684, 139.762)] },
            { points: [p(35.685, 139.758)] },
            { points: [] },
          ],
          waypoints: [{ ...p(35.682, 139.758), name: "Source waypoint" }],
        },
        preferences: { routesVisible: false, trackVisibility: { 0: false } },
      });
      const other = await app.domains.gpx.create({ name: "Other.gpx", waypoints: [{ ...p(35.68, 139.752), name: "Other waypoint" }] });
      map.setView([35.68, 139.76], 16, { animate: false });
      return { source: source.id, other: other.id };
    });
    const select = id => page.evaluate(id => {
      const { app } = window.editorHarness;
      return app.selection.request(app.domains.gpx.selection.createCandidate(id, { kind: "waypoint", waypointIndex: 0 }));
    }, id);
    const inspect = () => page.evaluate(() => {
      const { app, map } = window.editorHarness;
      const result = { tracks: [], singletons: 0, routes: [], routePoints: [], waypoints: 0, interactiveWaypoints: 0, interactiveRoutes: 0, originals: [], leases: app.rendering.getSuppressionSnapshot().map(lease => ({ entryId: lease.entryId, ref: lease.ref })) };
      map.eachLayer(layer => {
        if (!layer.getLatLngs && !layer.getLatLng) return;
        const options = layer.options;
        if (options.pane?.includes("editor-draft")) {
          if (options.className === "tilia-track-editor-draft") result.tracks.push(layer.getLatLngs().length);
          else if (options.className === "tilia-track-editor-single-point") result.singletons++;
          else {
            const interactive = options.interactive !== false || (layer.getIcon && options.keyboard !== false);
            if (layer.getElement?.()?.classList.contains("tilia-waypoint-marker")) {
              result.waypoints++;
              if (interactive) result.interactiveWaypoints++;
            } else {
              if (interactive) result.interactiveRoutes++;
              if (options.className === "tilia-track-editor-draft-route") result.routes.push([layer.getLatLngs().length, options.dashArray]);
              else if (options.icon?.options.className === "tilia-route-point-marker") result.routePoints.push(options.icon.options.html);
            }
          }
        } else if (layer.options.title) result.originals.push(layer.options.title);
      });
      return result;
    });

    await select(ids.source);
    await expect(page.locator(".leaflet-popup")).toContainText("Source waypoint");
    await expect(page.locator(".tilia-selection-crosshair")).toHaveCount(1);
    const editor = page.getByRole("button", { name: "Track editor", exact: true });
    const save = page.getByRole("button", { name: "Save Copy", exact: true });
    await editor.click();
    await page.getByRole("button", { name: "Start Edit", exact: true }).click();
    await expect(save).toBeEnabled();
    await expect(page.locator(".leaflet-popup, .tilia-selection-crosshair")).toHaveCount(0);
    expect(await page.evaluate(() => window.editorHarness.app.selection.getCurrent().ref.kind)).toBe("waypoint");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.locator(".leaflet-popup")).toContainText("Source waypoint");
    await expect(page.locator(".tilia-selection-crosshair")).toHaveCount(1);
    await page.getByRole("button", { name: "Start Edit", exact: true }).click();
    await expect(page.locator(".leaflet-popup, .tilia-selection-crosshair")).toHaveCount(0);

    await page.getByRole("tab", { name: "Tracks" }).click();
    const draft = {
      tracks: [2, 1, 2], singletons: 1, routes: [[2, "8 6"]], routePoints: ["1", "2", "1"],
      waypoints: 1, interactiveWaypoints: 0, interactiveRoutes: 0, originals: ["Other waypoint"],
      leases: [{ entryId: ids.source, ref: { kind: "document" } }],
    };
    expect(await inspect()).toEqual(draft);
    await click(page, 35.684, 139.758);
    await expect(page.locator(".leaflet-popup, .tilia-selection-crosshair")).toHaveCount(0);
    await click(page, 35.68, 139.758);
    await expect(page.locator(vertex)).toHaveCount(2);
    await page.getByRole("button", { name: /Edit Lat:/ }).click();
    await page.getByRole("spinbutton", { name: "Lat value" }).fill("35.6801");
    await page.getByRole("tab", { name: "Waypoints" }).click();
    await expect(page.locator(vertex)).toHaveCount(0);
    expect(await inspect()).toEqual({ ...draft, interactiveWaypoints: 1 });
    await click(page, 35.68, 139.76);
    await expect(page.locator(vertex)).toHaveCount(0);

    await select(ids.other);
    await expect(page.locator(".leaflet-popup")).toContainText("Other waypoint");
    const layers = page.getByRole("button", { name: "Layers", exact: true });
    await layers.click();
    await expect(page.getByRole("button", { name: "Mixed.gpx", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Fit Mixed.gpx", exact: true })).toBeEnabled();
    await page.getByRole("checkbox", { name: "Mixed.gpx waypoints" }).uncheck();
    await page.evaluate(async id => {
      const { app } = window.editorHarness;
      const gpx = app.domains.gpx;
      await gpx.replaceData(id, { name: "Mixed.gpx", waypoints: [{ lat: 35.682, lon: 139.754, name: "Latest waypoint" }] },
        { expectedRevision: gpx.get(id).revision });
      await app.unuse("tilia-gpx-renderer");
    }, ids.source);
    expect(await inspect()).toEqual({ ...draft, originals: [] });
    await page.evaluate(() => window.editorHarness.app.use("tilia-gpx-renderer"));
    await expect.poll(inspect).toEqual(draft);
    await editor.click();
    await expect(page.getByRole("tabpanel", { name: "Waypoints" })).toBeVisible();
    expect(await inspect()).toEqual({ ...draft, interactiveWaypoints: 1 });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.poll(inspect).toEqual({ ...draft, tracks: [], singletons: 0, routes: [], routePoints: [], waypoints: 0, leases: [] });
    await layers.click();
    await page.getByRole("checkbox", { name: "Mixed.gpx waypoints" }).check();
    await expect.poll(async () => (await inspect()).originals.sort()).toEqual(["Latest waypoint", "Other waypoint"]);
    expect(errors).toEqual([]);
    await page.evaluate(() => window.editorHarness.destroy());
  });
}

test("document suppression withdraws both distance overlays and the elevation map hover", async ({ page }) => {
  await page.goto("/tests/fixtures/phase-4j/");
  await expect(page.locator("body")).toHaveAttribute("data-phase4j-ready", "true");
  await page.evaluate(async () => {
    const { app, map } = window.phase4j;
    const { default: distanceMarkers } = await import("/plugins/x-distance-markers/loader.js");
    await app.use(distanceMarkers);
    await app.use("tilia-elevation");
    map.setMaxZoom(20);
    map.setView([35.68, 139.761], 20, { animate: false });
    const entry = await app.domains.gpx.create({ name: "Profile.gpx", tracks: [{ segments: [{ points: [
      { lat: 35.68, lon: 139.76, elevation: 20 },
      { lat: 35.68, lon: 139.761, elevation: 30 },
      { lat: 35.68, lon: 139.762, elevation: 40 },
    ] }] }] });
    await app.selection.request(app.domains.gpx.selection.createCandidate(entry.id, { kind: "track", trackIndex: 0 }));
  });
  const milestone = page.locator(".tilia-milestone");
  const distance = page.locator(".x-distance-marker");
  await expect.poll(() => milestone.count()).toBeGreaterThan(0);
  await expect.poll(() => distance.count()).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Elevation", exact: true }).click();
  const chart = page.locator(".tilia-elevation-chart");
  const counts = () => page.evaluate(() => {
    let markers = 0;
    window.phase4j.map.eachLayer(layer => { if (layer.options.radius === 7 && layer.options.color === "#0f766e") markers++; });
    return markers;
  });
  await chart.focus();
  await chart.press("ArrowRight");
  await expect.poll(counts).toBe(1);
  await page.evaluate(() => {
    const { app, context } = window.phase4j;
    const entry = app.entries.list()[0];
    window.profileSuppression = context.rendering.suppress({ entryId: entry.id, domain: entry.domain,
      target: { kind: "document" }, expectedRevision: app.domains.gpx.get(entry.id).revision, scope: context.scope });
  });
  await expect(milestone).toHaveCount(0);
  await expect(distance).toHaveCount(0);
  await expect.poll(counts).toBe(0);
  await expect(chart).toBeVisible();
  await chart.focus();
  await chart.press("ArrowRight");
  await expect(page.locator(".tilia-elevation-guide-marker")).toBeVisible();
  expect(await counts()).toBe(0);

  await page.evaluate(() => window.profileSuppression.dispose());
  await expect.poll(() => milestone.count()).toBeGreaterThan(0);
  await expect.poll(() => distance.count()).toBeGreaterThan(0);
  await chart.focus();
  await chart.press("ArrowLeft");
  await expect.poll(counts).toBe(1);

  await page.getByRole("button", { name: "Track editor", exact: true }).click();
  await page.getByRole("button", { name: "Start Edit", exact: true }).click();
  await expect(milestone).toHaveCount(0);
  await expect(distance).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(() => milestone.count()).toBeGreaterThan(0);
  await expect.poll(() => distance.count()).toBeGreaterThan(0);
});

test("large hidden mixed GPX uses one lease and reuses passive layers through edits and restarts", async ({ page }, testInfo) => {
  await instrumentPointerListeners(page);
  await page.goto("/tests/fixtures/editor.html?renderer=canvas");
  await page.waitForFunction(() => !!window.editorHarness);
  await page.evaluate(async () => {
    const { app, map } = window.editorHarness;
    const p = (row, col) => ({ lat: 35.68 + row * 0.00005, lon: 139.752 + col * 0.00003 });
    await app.domains.gpx.create({
      name: "Large hidden.gpx",
      tracks: Array.from({ length: 20 }, (_, row) =>
        ({ segments: [{ points: Array.from({ length: 400 }, (_, col) => p(row, col)) }] })),
      routes: Array.from({ length: 12 }, (_, row) => ({ points: Array.from({ length: 14 }, (_, col) => p(row + 40, col * 7)) })),
      waypoints: Array.from({ length: 150 }, (_, index) => p(60 + index % 15, Math.floor(index / 15) * 12)),
    }, { visible: false });
    map.setView([35.68, 139.758], 15, { animate: false });
    const geometry = layer => layer.options.pane?.includes("editor-draft") && (layer.getLatLng || layer.getLatLngs);
    const track = layer => layer.options.className === "tilia-track-editor-draft";
    const isPassive = layer => geometry(layer) && !track(layer);
    const draftLayers = () => {
      const layers = [];
      map.eachLayer(layer => { if (geometry(layer)) layers.push(layer); });
      return layers;
    };
    window.largeDraft = {
      passiveAdds: 0,
      times: [],
      snapshot: () => ({
        tracks: draftLayers().filter(track).length,
        passive: draftLayers().filter(isPassive).length,
        leases: app.rendering.getSuppressionSnapshot().length,
      }),
      edit() {
        const line = draftLayers().find(track);
        line.fire("click", { latlng: line.getLatLngs()[0] });
        line.fire("pointchange", { index: 0, latlng: { lat: 35.681, lng: 139.752 } });
      },
    };
    map.on("layeradd", ({ layer }) => {
      if (isPassive(layer)) window.largeDraft.passiveAdds++;
    });
  });
  const snapshot = () => page.evaluate(() => window.largeDraft.snapshot());
  await page.getByRole("button", { name: "Track editor", exact: true }).click();
  const start = page.getByRole("button", { name: "Start Edit", exact: true });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  const baseline = await pointerBaseline(page);
  await page.getByRole("tab", { name: "Tracks" }).click();
  for (let attempt = 0; attempt < 3; attempt++) {
    const timing = await start.evaluate(async button => {
      const begin = performance.now();
      button.click();
      await Promise.resolve();
      return performance.now() - begin;
    });
    await expect.poll(snapshot).toEqual({ tracks: 20, passive: 330, leases: 1 });
    await page.evaluate(() => window.largeDraft.edit());
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    expect(await page.evaluate(() => window.largeDraft.passiveAdds)).toBe(330 * (attempt + 1));
    await cancel.click();
    await expect.poll(snapshot).toEqual({ tracks: 0, passive: 0, leases: 0 });
    expect(await page.evaluate(() => window.nativePointerCount())).toBe(baseline);
    await page.evaluate(timing => window.largeDraft.times.push(timing), timing);
  }
  const times = await page.evaluate(() => window.largeDraft.times);
  await testInfo.attach("draft-start-ms", { body: JSON.stringify(times), contentType: "application/json" });
});

for (const canvas of [false, true]) {
  for (const fault of ["none", "reentrant lease release", "transient withdrawal failure"]) {
    test(`editor unuse withdraws draft before restoring source (${canvas ? "Canvas" : "SVG"}, ${fault})`, async ({ page }) => {
      await setup(page, canvas, [{ segments: [{ points: [p(35.68, 139.758), p(35.68, 139.762)] }] }], {
        waypoints: [{ ...p(35.681, 139.76), name: "Original waypoint" }],
      });
      await expect(page.getByRole("button", { name: "Save Copy", exact: true })).toBeEnabled();
      const result = await page.evaluate(async fault => {
        const { app, map } = window.editorHarness;
        const draftLayers = () => {
          const layers = [];
          map.eachLayer(layer => {
            if (layer.options.pane?.includes("editor-draft") && (layer.getLatLng || layer.getLatLngs)) layers.push(layer);
          });
          return layers;
        };
        const before = draftLayers();
        const marker = before.find(layer => !layer.getLatLngs);
        const editorPanes = [...map.getContainer().querySelectorAll(".leaflet-pane")]
          .filter(pane => pane.className.includes("editor-draft") || pane.className.includes("editor-handles"));
        let triggered = false;
        let lease;
        const onRemove = ({ layer }) => {
          if (layer !== marker) return;
          triggered = true;
          void lease.dispose();
        };
        if (fault === "reentrant lease release") {
          await app.use({ id: "x-other-suppression", setup(context) {
            const entry = context.entries.list()[0];
            lease = context.rendering.suppress({ entryId: entry.id, domain: entry.domain,
              target: { kind: "track", trackIndex: 0 }, expectedRevision: 1, scope: context.scope });
          } });
          map.on("layerremove", onRemove);
        } else if (fault === "transient withdrawal failure") {
          const remove = marker.remove;
          marker.remove = function () {
            marker.remove = remove;
            triggered = true;
            throw new Error("injected transient draft withdrawal failure");
          };
        }
        const during = [];
        const onAdd = ({ layer }) => {
          const band = map.getPane(layer.options.pane)?.dataset.tiliaMapBand;
          if (["geometry", "markers"].includes(band) && (layer.getLatLng || layer.getLatLngs)) during.push(draftLayers().length);
        };
        map.on("layeradd", onAdd);
        await app.unuse("x-track-editor");
        map.off("layeradd", onAdd);
        map.off("layerremove", onRemove);
        return {
          before: before.length, during, after: draftLayers().length,
          leases: app.rendering.getSuppressionSnapshot().length,
          remainingPanes: editorPanes.filter(pane => pane.isConnected).length,
          triggered,
        };
      }, fault);
      expect(result).toEqual({
        before: 2, during: [0, 0], after: 0, leases: 0, remainingPanes: 0, triggered: fault !== "none",
      });
    });
  }
}

for (const canvas of [false, true]) {
  test(`presentation abort retry withdraws the source before draft publication (${canvas ? "Canvas" : "SVG"})`, async ({ page }) => {
    await page.goto(`/tests/fixtures/editor.html?renderer=${canvas ? "canvas" : "svg"}`);
    await page.waitForFunction(() => !!window.editorHarness);
    await page.evaluate(async () => {
      const { app, map } = window.editorHarness;
      const { createGpxRenderer } = await import("/src/gpx/renderer.js");
      const { gpxDomainKey } = await import("/src/domains/keys.js");
      await app.unuse("tilia-gpx-renderer");
      let observer;
      let builds = 0;
      const renderer = createGpxRenderer();
      const probe = window.withdrawalProbe = { overlaps: [], additions: 0 };
      await app.use({ id: "x-withdrawal-probe", setup(context) {
        observer = context;
        context.renderers.register(gpxDomainKey, { build(input) {
          const descriptor = renderer.build(input);
          if (++builds === 1) return descriptor;
          return new Promise(resolve => { probe.finishBuild = () => resolve(descriptor); });
        } });
      } });
      const { id } = await app.domains.gpx.create({
        name: "Source.gpx", waypoints: [{ name: "Original waypoint", lat: 35.68, lon: 139.76 }],
      });
      probe.arm = () => {
        const handle = observer.presentation.resolve(id, { kind: "document" });
        if (!handle?.anchor) return false;
        probe.original = null;
        map.eachLayer(layer => { if (layer.options.title === "Original waypoint") probe.original = layer; });
        handle.signal.addEventListener("abort", () => { probe.retry = app.rendering.retry(id); }, { once: true });
        map.on("layeradd", ({ layer }) => {
          if (!layer.options.pane?.includes("editor-draft") || !layer.getLatLng) return;
          probe.additions++;
          probe.overlaps.push(map.hasLayer(probe.original));
        });
        return !!probe.original;
      };
      probe.read = () => {
        const status = app.rendering.getStatus(id);
        let currentWaypoint;
        map.eachLayer(layer => { if (layer.options.title === "Original waypoint") currentWaypoint = layer; });
        return {
          overlaps: probe.overlaps, additions: probe.additions, held: !!probe.finishBuild,
          pendingPreserved: !!probe.retry && status.pendingToken === probe.retry.pendingToken,
          retryPublished: !!probe.retry && status.currentToken === probe.retry.pendingToken,
          oldMounted: map.hasLayer(probe.original), latestMounted: !!currentWaypoint && currentWaypoint !== probe.original,
        };
      };
    });
    await expect.poll(() => page.evaluate(() => window.withdrawalProbe.arm())).toBe(true);
    await page.getByRole("button", { name: "Track editor", exact: true }).click();
    await page.getByRole("button", { name: "Start Edit", exact: true }).click();
    const read = () => page.evaluate(() => window.withdrawalProbe.read());
    await expect.poll(read).toMatchObject({ held: true, pendingPreserved: true, additions: 1, overlaps: [false], oldMounted: false });
    await page.evaluate(() => window.withdrawalProbe.finishBuild());
    await expect.poll(read).toMatchObject({ retryPublished: true, latestMounted: false });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.poll(read).toMatchObject({ retryPublished: true, latestMounted: true, overlaps: [false] });
  });
}

for (const failWithdrawal of [false, true]) {
  test(`same-turn editor start and application shutdown (${failWithdrawal ? "withdrawal error" : "normal"})`, async ({ page }) => {
    await page.goto("/tests/fixtures/editor.html");
    await page.waitForFunction(() => !!window.editorHarness);
    await page.evaluate(async () => {
      const { app } = window.editorHarness;
      await app.unuse("x-track-editor");
      const leases = window.shutdownProbeLeases = [];
      await app.use({ id: "x-shutdown-probe", setup(context) {
        context.rendering.subscribeSuppression(records => leases.push(records.length));
      } });
      await app.use("x-track-editor");
      await app.domains.gpx.create({
        name: "Shutdown source.gpx", waypoints: [{ name: "Original waypoint", lat: 35.68, lon: 139.76 }],
      });
    });
    await expect(page.locator('img[title="Original waypoint"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Track editor", exact: true }).click();
    const result = await page.getByRole("button", { name: "Start Edit", exact: true }).evaluate(async (button, failWithdrawal) => {
      const { app, map } = window.editorHarness;
      if (failWithdrawal) {
        map.eachLayer(layer => {
          if (layer.options.title !== "Original waypoint") return;
          const remove = layer.remove;
          layer.remove = function () {
            layer.remove = remove;
            throw new Error("injected source withdrawal failure");
          };
        });
      }
      let draftAdds = 0;
      const isDraft = layer => layer.options.pane?.includes("editor-draft") && (layer.getLatLng || layer.getLatLngs);
      map.on("layeradd", ({ layer }) => { if (isDraft(layer)) draftAdds++; });
      button.click();
      const panes = [...map.getContainer().querySelectorAll(".leaflet-pane")]
        .filter(pane => pane.className.includes("editor-draft") || pane.className.includes("editor-handles"));
      let failure = null;
      try {
        await app.destroy();
      } catch (error) {
        failure = {
          code: error.code,
          diagnostics: error.details?.failures.map(({ cause }) => cause.code ?? cause.message),
        };
      }
      let remainingDrafts = 0;
      map.eachLayer(layer => { if (isDraft(layer)) remainingDrafts++; });
      return {
        failure, draftAdds, remainingDrafts, leases: window.shutdownProbeLeases,
        openedPanes: panes.length, remainingPanes: panes.filter(pane => pane.isConnected).length,
      };
    }, failWithdrawal);
    expect(result).toMatchObject({ draftAdds: 0, remainingDrafts: 0, leases: [0, 1, 0], openedPanes: 2, remainingPanes: 0 });
    if (failWithdrawal) {
      expect(result.failure).toEqual({ code: "APP_CLEANUP_FAILED", diagnostics: ["injected source withdrawal failure"] });
    } else {
      expect(result.failure).toBeNull();
    }
  });
}

for (const canvas of [false, true]) {
  const renderer = canvas ? "Canvas" : "SVG";

  test(`creates, edits and saves a track from an empty GPX (${renderer})`, async ({ page }) => {
    await page.goto(`/tests/fixtures/editor.html?renderer=${canvas ? "canvas" : "svg"}`);
    await page.waitForFunction(() => !!window.editorHarness);
    await page.evaluate(() => window.editorHarness.map.setView([35.68, 139.76], 16, { animate: false }));
    await page.getByRole("button", { name: "Track editor", exact: true }).click();
    const create = page.getByRole("button", { name: "Create new GPX", exact: true });
    const add = page.getByRole("button", { name: "Add Track", exact: true });
    const remove = page.getByRole("button", { name: "Delete Track", exact: true });
    const picker = page.getByRole("combobox", { name: "Draft track" });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    const save = page.getByRole("button", { name: "Save Copy", exact: true });
    const countEntries = () => page.evaluate(() => window.editorHarness.app.entries.list().length);

    await expect(add).toHaveCount(0);
    await page.getByRole("tab", { name: "Tracks" }).click();
    await create.click();
    await expect(remove).toBeDisabled();
    await add.focus();
    await add.press("Enter");
    await expect(add).toBeFocused();
    await expect(picker.locator("option:checked")).toHaveText("Track #1");
    const trackId = await picker.inputValue();
    expect(await countEntries()).toBe(0);
    const original = await draftPresentation(page);
    expect(original).toHaveLength(1);
    const [first, last] = original[0].points;
    expect(first[0]).toBeLessThan(last[0]);
    expect(first[1]).toBeLessThan(last[1]);

    await undo.click();
    await expect.poll(() => draftPresentation(page)).toEqual([]);
    await expect(save).toBeEnabled();
    await page.evaluate(() => window.editorHarness.map.setView([45, 5], 10, { animate: false }));
    await redo.click();
    await expect.poll(() => draftPresentation(page)).toEqual(original);
    await expect(picker.getByRole("option", { name: "Track #1" })).toHaveAttribute("value", trackId);
    await page.evaluate(() => window.editorHarness.map.setView([35.68, 139.76], 16, { animate: false }));

    await click(page, ...first);
    await expect(page.locator(vertex)).toHaveCount(2);
    await expect(picker).toHaveValue(trackId);
    await page.getByRole("button", { name: /Edit Lat:/ }).click();
    const latitude = page.getByRole("spinbutton", { name: "Lat value" });
    await latitude.fill("");
    for (const action of [add, remove]) {
      await action.click();
      await expect(latitude).toBeFocused();
      await expect(latitude).toHaveAttribute("aria-invalid", "true");
      expect(await draftPresentation(page)).toEqual(original);
    }
    await latitude.fill("35.6801");
    await latitude.press("Enter");
    const edited = structuredClone(original);
    edited[0].points[0][0] = 35.6801;
    await expect.poll(() => draftPresentation(page)).toEqual(edited);

    await remove.click();
    await expect(add).toBeFocused();
    await expect(page.locator(vertex)).toHaveCount(0);
    await expect.poll(() => draftPresentation(page)).toEqual([]);
    await expect(save).toBeEnabled();
    expect(await countEntries()).toBe(0);
    await undo.click();
    await expect.poll(() => draftPresentation(page)).toEqual(edited);
    await undo.click();
    await expect.poll(() => draftPresentation(page)).toEqual(original);
    await redo.click();
    await expect.poll(() => draftPresentation(page)).toEqual(edited);

    await save.click();
    await expect.poll(countEntries).toBe(1);
    const saved = await page.evaluate(() => {
      const { app } = window.editorHarness;
      return app.domains.gpx.getDocument(app.entries.list()[0].id).document;
    });
    expect(saved).toEqual({
      name: "Untitled.gpx", metadata: { timestamp: null }, routes: [], waypoints: [],
      tracks: [{ name: "Track #1", segments: [{ points: edited[0].points.map(([lat, lon]) => ({
        lat, lon, elevation: null, timestamp: null,
      })) }] }],
    });
    await create.click();
    await page.getByRole("tab", { name: "Tracks" }).click();
    await add.click();
    await page.evaluate(() => window.editorHarness.destroy());
    expect(await draftPresentation(page)).toEqual([]);
  });

  test(`replaces only the affected track controllers and preserves the mixed draft (${renderer})`, async ({ page }) => {
    await instrumentPointerListeners(page);
    await setup(page, canvas, [
      { name: "Keep", segments: [{ points: [p(35.686, 139.758), p(35.686, 139.762)] }] },
      { name: "Delete me", segments: [
        { points: [p(35.68, 139.758), p(35.68, 139.762)] },
        { points: [p(35.678, 139.758), p(35.678, 139.762)] },
        { points: [] },
      ] },
      { name: "Empty track", segments: [] },
    ], {
      name: "Mixed.gpx", metadata: { name: "Field notes" },
      waypoints: [p(35.683, 139.759)],
      routes: [{ points: [p(35.683, 139.758), p(35.683, 139.762)] }],
    });
    const picker = page.getByRole("combobox", { name: "Draft track" });
    const remove = page.getByRole("button", { name: "Delete Track", exact: true });
    const add = page.getByRole("button", { name: "Add Track", exact: true });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    const editor = page.getByRole("button", { name: "Track editor", exact: true });
    const baseline = await pointerBaseline(page);
    const original = await page.evaluate(() => {
      const { app, map } = window.editorHarness;
      const unchanged = [];
      map.eachLayer(layer => {
        if (!layer.options.pane?.includes("editor-draft") || !(layer.getLatLng || layer.getLatLngs)) return;
        if (layer.options.className !== "tilia-track-editor-draft" || layer.getLatLngs()[0].lat === 35.686) unchanged.push(layer);
      });
      window.unchangedDraftLayers = unchanged;
      return app.domains.gpx.getDocument(app.entries.list()[0].id).document;
    });

    await click(page, 35.68, 139.758);
    await expect(page.locator(vertex)).toHaveCount(2);
    await expect(picker.locator("option:checked")).toHaveText("Delete me");
    const trackId = await picker.inputValue();
    await remove.click();
    await expect(page.locator(vertex)).toHaveCount(0);
    await expect.poll(async () => (await draftPresentation(page)).length).toBe(1);
    await expect(picker.getByRole("option", { name: "Delete me" })).toHaveCount(0);
    for (let i = 0; i < 2; i++) {
      await undo.click();
      await expect(picker.getByRole("option", { name: "Delete me" })).toHaveAttribute("value", trackId);
      await expect.poll(async () => (await draftPresentation(page)).length).toBe(3);
      await redo.click();
      await expect.poll(async () => (await draftPresentation(page)).length).toBe(1);
    }
    expect(await page.evaluate(() => window.unchangedDraftLayers.map(layer => window.editorHarness.map.hasLayer(layer)))).toEqual([true, true, true, true, true]);
    expect(await page.evaluate(() => window.nativePointerCount())).toBe(baseline);

    await picker.selectOption({ label: "Empty track" });
    await remove.click();
    await add.click();
    await expect(picker.locator("option:checked")).toHaveText("Track #2");
    await page.getByRole("tab", { name: "Waypoints" }).click();
    await expect(add).toHaveCount(0);
    await expect.poll(async () => (await draftPresentation(page)).map(layer => layer.interactive)).toEqual([false, false]);
    await editor.click();
    await editor.click();
    await expect(page.getByRole("tabpanel", { name: "Waypoints" })).toBeVisible();
    await page.getByRole("tab", { name: "Tracks" }).click();
    await expect(picker.locator("option:checked")).toHaveText("Track #2");

    const created = (await draftPresentation(page))[1];
    await page.getByRole("button", { name: "Save Copy", exact: true }).click();
    const documents = () => page.evaluate(() => {
      const { app } = window.editorHarness;
      return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
    });
    await expect.poll(documents).toEqual([original, {
      ...original, name: "Mixed (edited).gpx", tracks: [original.tracks[0], {
        name: "Track #2", segments: [{ points: created.points.map(([lat, lon]) => ({ lat, lon, elevation: null, timestamp: null })) }],
      }],
    }]);
    await page.getByRole("button", { name: "Start Edit", exact: true }).click();
    await add.click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await documents()).toHaveLength(2);
    expect((await documents())[0]).toEqual(original);
    await page.getByRole("button", { name: "Start Edit", exact: true }).click();
    await add.click();
    await page.evaluate(() => window.editorHarness.app.unuse("x-track-editor"));
    expect(await draftPresentation(page)).toEqual([]);
    expect(await page.evaluate(() => window.editorHarness.app.rendering.getSuppressionSnapshot())).toEqual([]);
  });
}

test("places a short diagonal track at the dateline on a narrow map", async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 570 });
  await page.goto("/tests/fixtures/editor.html");
  await page.waitForFunction(() => !!window.editorHarness);
  await page.getByRole("button", { name: "Track editor", exact: true }).click();
  const create = page.getByRole("button", { name: "Create new GPX", exact: true });
  const add = page.getByRole("button", { name: "Add Track", exact: true });
  for (const view of [[85.05, 179.999, 10], [-85.05, -179.999, 10], [-85.05, 540.001, 17]]) {
    await page.evaluate(([lat, lon, zoom]) => window.editorHarness.map.setView([lat, lon], zoom, { animate: false }), view);
    await create.click();
    await page.getByRole("tab", { name: "Tracks" }).click();
    await add.click();
    const { width, height, points } = await page.evaluate(() => {
      const { map } = window.editorHarness;
      let layer;
      map.eachLayer(candidate => { if (candidate.options.className === "tilia-track-editor-draft") layer = candidate; });
      const { x: width, y: height } = map.getSize();
      return {
        width, height, points: layer.getLatLngs().map(({ lat, lng }) => {
          const { x, y } = map.latLngToContainerPoint([lat, lng]);
          return { lat, lng, x, y };
        }),
      };
    });
    expect(points).toHaveLength(2);
    for (const p of points) {
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(90);
      expect(p.lng).toBeGreaterThanOrEqual(-180);
      expect(p.lng).toBeLessThan(180);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(width);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(height);
    }
    expect(points[1].x - points[0].x).toBeCloseTo(64, 0);
    expect(points[0].y - points[1].y).toBeCloseTo(36, 0);
    expect(Math.abs(points[1].lng - points[0].lng)).toBeLessThan(1);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
  }
});

for (const canvas of [false, true]) {
  const renderer = canvas ? "Canvas" : "SVG";
  test(`Add Track serializes GPX 1.1 longitude at zoom 2 (${renderer})`, async ({ page }) => {
    await page.goto(`/tests/fixtures/editor.html?renderer=${canvas ? "canvas" : "svg"}`);
    await page.waitForFunction(() => !!window.editorHarness);
    await page.evaluate(() => window.editorHarness.map.setView([0, 170], 2, { animate: false }));
    await page.getByRole("button", { name: "Track editor", exact: true }).click();
    await page.getByRole("button", { name: "Create new GPX", exact: true }).click();
    await page.getByRole("tab", { name: "Tracks" }).click();
    await page.getByRole("button", { name: "Add Track", exact: true }).click();
    const initial = await draftPresentation(page);
    expect(initial).toHaveLength(1);
    expect(initial[0].points).toHaveLength(2);
    expect(initial[0].points[0]).not.toEqual(initial[0].points[1]);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => draftPresentation(page)).toEqual([]);
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect.poll(() => draftPresentation(page)).toEqual(initial);
    await page.getByRole("button", { name: "Save Copy", exact: true }).click();
    const serialized = await page.evaluate(async () => {
      const { serializeGpxSource } = await import("/src/gpx/serialize.js");
      const { app, map } = window.editorHarness;
      const saved = app.domains.gpx.getDocument(app.entries.list()[0].id).document;
      const points = saved.tracks[0].segments[0].points.map(({ lat, lon }) => [lat, lon]);
      const xml = new DOMParser().parseFromString(serializeGpxSource(saved), "application/xml");
      const longitudes = [...xml.querySelectorAll("trkpt")].map(point => Number(point.getAttribute("lon")));
      const pixels = points.map(point => map.latLngToContainerPoint(point));
      return { points, longitudes, dx: pixels[1].x - pixels[0].x, dy: pixels[0].y - pixels[1].y };
    });
    expect(serialized.longitudes).toHaveLength(2);
    for (const lon of serialized.longitudes) {
      expect(lon).toBeGreaterThanOrEqual(-180);
      expect(lon).toBeLessThan(180);
    }
    expect(serialized.points).toEqual(initial[0].points);
    expect(serialized.longitudes).toEqual(initial[0].points.map(([, lon]) => lon));
    for (const [lat] of serialized.points) expect(Math.abs(lat)).toBeLessThanOrEqual(90);
    expect(serialized.dx).toBeCloseTo(64, 0);
    expect(serialized.dy).toBeCloseTo(36, 0);
  });

  test(`Add Track keeps an overlapping world view and wraps only when needed (${renderer})`, async ({ page }) => {
    await page.goto(`/tests/fixtures/editor.html?renderer=${canvas ? "canvas" : "svg"}`);
    await page.waitForFunction(() => !!window.editorHarness);
    const setView = lon => page.evaluate(lon => window.editorHarness.map.setView([0, lon], 4, { animate: false }), lon);
    await setView(170);
    await page.getByRole("button", { name: "Track editor", exact: true }).click();
    await page.getByRole("button", { name: "Create new GPX", exact: true }).click();
    await page.getByRole("tab", { name: "Tracks" }).click();
    const add = page.getByRole("button", { name: "Add Track", exact: true });
    await add.click();
    await setView(196.52);
    const view = () => page.evaluate(() => {
      const { map } = window.editorHarness;
      const visibleTracks = [];
      map.eachLayer(layer => {
        if (layer.options.className !== "tilia-track-editor-draft") return;
        visibleTracks.push(layer.getLatLngs().every(point => map.getBounds().contains(point)));
      });
      return { center: map.getCenter().lng, visibleTracks };
    });
    const before = await view();
    expect(before.visibleTracks).toEqual([true]);
    await add.click();
    expect(await view()).toEqual({ center: before.center, visibleTracks: [true, true] });
    await setView(530);
    expect((await view()).visibleTracks).toEqual([false, false]);
    await add.click();
    const wrapped = await view();
    expect(wrapped.center).toBeCloseTo(170);
    expect(wrapped.visibleTracks.at(-1)).toBe(true);
  });
}

test("clicking Draft track keeps the native picker focused after committing an inspector edit", async ({ page }) => {
  const first = [35.68, 139.758];
  await setup(page, false, [
    { name: "First", segments: [{ points: [p(...first), p(35.68, 139.762)] }] },
    { name: "Second", segments: [{ points: [p(35.682, 139.758), p(35.682, 139.762)] }] },
  ]);
  const picker = page.getByRole("combobox", { name: "Draft track" });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  const latitude = page.getByRole("spinbutton", { name: "Lat value" });
  const geometry = async () => (await draftPresentation(page)).sort((a, b) => a.points[0][0] - b.points[0][0]);

  await click(page, ...first);
  const original = await geometry();
  const edited = structuredClone(original);
  edited[0].points[0][0] = 35.6801;
  await page.getByRole("button", { name: /Edit Lat:/ }).click();
  await latitude.fill("35.6801");
  await picker.evaluate(node => { window.draftTrackPicker = node; });
  await picker.click();
  await expect(picker).toBeFocused();
  expect(await picker.evaluate(node => node === window.draftTrackPicker)).toBe(true);
  await page.keyboard.press("s");
  await page.keyboard.press("Enter");
  await expect(picker.locator("option:checked")).toHaveText("Second");
  await expect(picker).toBeFocused();
  await expect.poll(geometry).toEqual(edited);
  await undo.click();
  await expect.poll(geometry).toEqual(original);
  await expect(undo).toBeDisabled();
  await redo.click();

  await click(page, 35.6801, first[1]);
  await page.getByRole("button", { name: /Edit Lat:/ }).click();
  await latitude.fill("");
  await picker.click();
  await expect(latitude).toBeFocused();
  await expect(latitude).toHaveAttribute("aria-invalid", "true");
  await expect(picker.locator("option:checked")).toHaveText("First");
  await expect.poll(geometry).toEqual(edited);
});
