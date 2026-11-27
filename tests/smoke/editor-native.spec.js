import { expect, test } from "@playwright/test";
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
    const tracksOnly = page.getByRole("checkbox", { name: "Save tracks only" });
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
      for (const control of [source, save, cancel, tracksOnly, undo, redo]) {
        await expect(control).toBeVisible();
        expect(await control.evaluate(node => node.closest('[role="tabpanel"]'))).toBeNull();
      }
      await tracksOnly.check();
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
      await expect(tracksOnly).toBeChecked();
      await expect(source).toBeDisabled();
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
      await expect(page.getByRole("tab")).toHaveCount(2);
      if (canvas) await tracksOnly.uncheck();
      await save.click();
      await expect.poll(() => draftPresentation(page)).toEqual([]);
      const documents = await page.evaluate(() => {
        const { app } = window.editorHarness;
        return app.entries.list().map(({ id }) => app.domains.gpx.getDocument(id).document);
      });
      expect(documents).toHaveLength(2);
      expect(documents[0]).toEqual(original);
      expect(documents[1].metadata).toEqual(original.metadata);
      expect(documents[1].routes).toEqual(canvas ? original.routes : []);
      expect(documents[1].waypoints).toEqual(canvas ? original.waypoints : []);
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
    const tracksPanel = page.getByRole("tabpanel", { name: "Tracks" });
    const waypointPanel = page.getByRole("tabpanel", { name: "Waypoints" });
    const tracksOnly = page.getByRole("checkbox", { name: "Save tracks only" });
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
      await expect(backwards ? tracksOnly : waypointPanel).toBeFocused({ timeout: 1500 });
      await page.keyboard.press(backwards ? "Tab" : "Shift+Tab");
      await expect(selected).toBeFocused();

      await page.keyboard.press(backwards ? "End" : "Home");
      await expect(unselected).toBeFocused();
      await expect(selected).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press(backwards ? "Space" : "Enter");
      await expect(unselected).toBeFocused();
      await expect(unselected).toHaveAttribute("aria-selected", "true");
      await expect(backwards ? waypointPanel : tracksPanel).toBeVisible();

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
