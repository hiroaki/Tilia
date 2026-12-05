import { expect, test } from "@playwright/test";

// Exercise the real upstream editor with both pane arrangements. Tilia's editor
// session/history/save integration is covered separately by editor*.spec.js.
for (const canvas of [false, true]) for (const custom of [false, true]) {
  test(`upstream editor: geometry, propagation and dragging (${canvas ? 'Canvas' : 'SVG'}, ${custom ? 'custom' : 'standard'} panes)`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/tests/fixtures/application-lifecycle.html');
    await page.waitForFunction(() => window.fixtureReady);
    await page.evaluate(async ({ canvas, custom }) => {
      const L = await import('leaflet');
      const { PartiallyEditablePolyline } = await import('/plugins/x-track-editor/vendor/leaflet-partially-editable-polyline.js');
      const style = document.createElement('link'); style.rel = 'stylesheet';
      style.href = '/plugins/x-track-editor/vendor/leaflet-partially-editable-polyline.css'; document.head.append(style);
      await new Promise((resolve, reject) => { style.onload = resolve; style.onerror = reject; });
      const app = window.lifecycle.create({ plugins: [], baseMapOptions: { tileUrl: '/tiles/{z}/{x}/{y}.png', center: [35.68,139.76], zoom: 16, mapOptions: { renderer: canvas ? new L.Canvas() : new L.SVG() } } });
      await app.ready;
      const map = app.map, options = {};
      if (custom) {
        // Same z-index: upper Canvas must win by DOM order, not creation ID.
        for (const name of ['lower', 'draft', 'handles']) map.createPane(name).style.zIndex = '660';
        options.pane = 'draft'; options.handlePane = 'handles';
      }
      const source = [new L.LatLng(35.68,139.758,123),new L.LatLng(35.68,139.762,456)];
      const layer = new PartiallyEditablePolyline(source, options).addTo(map);
      const state = window.vendorCheck = { app, map, layer, source, clicks: 0, lowerClicks: 0, mapClicks: 0, ends: 0, moves: 0 };
      // Add the lower pane's renderer after the upper one to catch ordering regressions.
      if (custom) new L.Polyline(source, { pane:'lower', weight:20 }).on('click', () => state.lowerClicks++).addTo(map);
      layer.on('click', e => { state.clicks++; layer.startEditing(e.latlng); });
      layer.on('pointclick', () => state.pointClicked = true);
      layer.on('editingend', () => state.ends++);
      layer.on('pointchange', () => state.moves++);
      map.on('click', () => state.mapClicks++);
      state.initial = map.getCenter();
    }, { canvas, custom });
    try {
      const position = await page.evaluate(() => {
        const { map } = window.vendorCheck, p = map.latLngToContainerPoint([35.68,139.76]), r = map.getContainer().getBoundingClientRect();
        return { x:r.x+p.x, y:r.y+p.y };
      });
      await page.mouse.click(position.x, position.y);
      const vertices = page.locator('.leaflet-partially-editable-polyline-point');
      await expect(vertices).toHaveCount(2);
      expect(await page.evaluate(async () => {
        const { Canvas } = await import("leaflet");
        const s = window.vendorCheck;
        return { clicks:s.clicks, lower:s.lowerClicks, map:s.mapClicks, isolated:s.layer.getLatLngs()[0] !== s.source[0], alt:s.layer.getLatLngs()[0].alt, renderer:s.map.getRenderer(s.layer) instanceof Canvas ? 'canvas' : 'svg', handles:document.querySelector('.leaflet-partially-editable-polyline-point').parentElement === s.map.getPane(s.layer.options.handlePane ?? 'markerPane') };
      })).toEqual({ clicks:1, lower:0, map:0, isolated:true, alt:undefined, renderer:canvas ? 'canvas' : 'svg', handles:true });
      await vertices.first().click();
      expect(await page.evaluate(() => window.vendorCheck.pointClicked)).toBe(true);
      // Rejected replacement must preserve active handles, geometry and session.
      expect(await page.evaluate(() => {
        const s = window.vendorCheck, before = JSON.stringify(s.layer.getLatLngs());
        const failures = [];
        for (const invalid of [[[null,139]], [[[35,139],[36,140]]]]) {
          try { s.layer.setLatLngs(invalid); failures.push(false); } catch { failures.push(true); }
        }
        return { failures, unchanged:before===JSON.stringify(s.layer.getLatLngs()), ends:s.ends, range:s.layer.getEditablePointRange() };
      })).toEqual({ failures:[true,true], unchanged:true, ends:0, range:{ startIndex:0, endIndex:1 } });
      const box = await vertices.first().boundingBox();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2-35,{steps:6}); await page.mouse.up();
      expect(await page.evaluate(() => {
        const s=window.vendorCheck;
        return { moved:s.layer.getLatLngs()[0].lat>35.68, source:s.source.map(p=>[p.lat,p.lng,p.alt]), center:s.map.getCenter().equals(s.initial), clicks:s.mapClicks, moves:s.moves };
      })).toEqual({ moved:true, source:[[35.68,139.758,123],[35.68,139.762,456]], center:true, clicks:0, moves:1 });
      const midpoint = page.locator(".leaflet-partially-editable-polyline-new-point");
      const middle = await midpoint.boundingBox();
      await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
      await page.mouse.down();
      await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2 + 24, { steps: 5 });
      await page.mouse.up();
      await expect(vertices).toHaveCount(3);
      await expect(midpoint).toHaveCount(2);
      await vertices.nth(1).click({ button: "right" });
      await expect(vertices).toHaveCount(2);
      await expect(midpoint).toHaveCount(1);
      await page.evaluate(() => window.vendorCheck.layer.endEditing());
      await expect(vertices).toHaveCount(0);
      await expect(midpoint).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally { await page.evaluate(() => window.vendorCheck.app.destroy()); }
  });
}

async function openVendorMap(page, canvas) {
  await page.goto("/tests/fixtures/application-lifecycle.html");
  await page.waitForFunction(() => window.fixtureReady);
  await page.evaluate(async canvas => {
    const { Canvas, SVG, LatLng } = await import("leaflet");
    const { PartiallyEditablePolyline } = await import("/plugins/x-track-editor/vendor/leaflet-partially-editable-polyline.js");
    const app = window.lifecycle.create({ plugins: [], baseMapOptions: {
      tileUrl: "/tiles/{z}/{x}/{y}.png", center: [35.68, 139.76], zoom: 16,
      mapOptions: { renderer: canvas ? new Canvas() : new SVG() },
    } });
    await app.ready;
    const points = Array.from({ length: 5 }, (_, i) => new LatLng(35.68, 139.756 + 0.002 * i));
    const handleKind = layer => {
      const icon = layer.options?.icon?.options?.className;
      if (icon === "leaflet-partially-editable-polyline-point") return "vertex";
      if (icon === "leaflet-partially-editable-polyline-new-point") return "midpoint";
    };
    window.vendor = { app, map: app.map, PartiallyEditablePolyline, points, handleKind };
  }, canvas);
}

for (const canvas of [false, true]) {
  const renderer = canvas ? "Canvas" : "SVG";

  for (const kind of ["vertex", "midpoint"]) {
    test(`vendor stops at synchronous ${kind} termination (${renderer})`, async ({ page }) => {
      await openVendorMap(page, canvas);
      try {
        const outcome = await page.evaluate(kind => {
          const { map, PartiallyEditablePolyline, points, handleKind } = window.vendor;
          const layer = new PartiallyEditablePolyline(points).addTo(map);
          const handles = [], events = [];
          layer.on("editingstart editingend", event => events.push(event.type));
          function observe({ layer: marker }) {
            const type = handleKind(marker);
            if (!type) return;
            handles.push(marker);
            if (type === kind && handles.filter(handle => handleKind(handle) === kind).length === 1) {
              layer.endEditing();
            }
          }
          map.on("layeradd", observe);
          try {
            layer.startEditing(points[2], { editablePointRadius: 2 });
          } catch (error) {
            return { error: error.message };
          } finally {
            map.off("layeradd", observe);
          }
          return {
            observed: handles.map(handleKind),
            events,
            range: layer.getEditablePointRange(),
            registered: handles.filter(marker => map.hasLayer(marker)).length,
            attached: handles.filter(marker => marker.getElement()?.isConnected).length,
            subscribed: handles.filter(marker =>
              marker.listens("dragend") || marker.listens("contextmenu") ||
              map.listens("zoom", marker.update, marker) || map.listens("viewreset", marker.update, marker)).length,
          };
        }, kind);
        expect(outcome).toEqual({
          observed: kind === "vertex" ? ["vertex"] : ["vertex", "vertex", "midpoint"],
          events: ["editingend"], range: null, registered: 0, attached: 0, subscribed: 0,
        });
        const restarted = await page.evaluate(() => {
          const { map, points, PartiallyEditablePolyline, handleKind } = window.vendor;
          let layer;
          map.eachLayer(candidate => { if (candidate instanceof PartiallyEditablePolyline) layer = candidate; });
          layer.startEditing(points[2], { editablePointRadius: 1 });
          let count = 0;
          map.eachLayer(candidate => { if (handleKind(candidate)) count++; });
          layer.endEditing();
          return count;
        });
        expect(restarted).toBe(5);
      } finally {
        await page.evaluate(() => window.vendor.app.destroy());
      }
    });
  }
}

for (const canvas of [false, true]) {
  const renderer = canvas ? "Canvas" : "SVG";

  test(`vendor opens an exact vertex by index (${renderer})`, async ({ page }) => {
    await openVendorMap(page, canvas);
    try {
      const result = await page.evaluate(() => {
        const { map, PartiallyEditablePolyline, points, handleKind } = window.vendor;
        const layer = new PartiallyEditablePolyline(points, { editablePointRadius: 1 }).addTo(map);
        const starts = [], clicks = [];
        let ends = 0;
        layer.on("editingstart", ({ index }) => starts.push(index));
        layer.on("editingend", () => ends++);
        layer.on("pointclick", ({ index }) => clicks.push(index));
        const markers = kind => {
          const found = [];
          map.eachLayer(marker => { if (handleKind(marker) === kind) found.push(marker); });
          return found;
        };
        const range = () => Object.values(layer.getEditablePointRange() ?? {});
        const replies = [];
        for (const [center, options] of [[0], [2, { editablePointRadius: 2 }], [points[2], { editablePointRadius: 2 }],
          [4, { editablePointRadius: Infinity }], [4]]) {
          const chain = layer.startEditing(center, options) === layer;
          replies.push([chain, range(), markers("vertex").length, markers("midpoint").length]);
        }
        const active = markers("vertex");
        const errorName = fn => {
          try { fn(); } catch (error) { return error.name; }
          return null;
        };
        const invalid = [-1, 1.5, points.length, 105, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "1"]
          .map(center => errorName(() => layer.startEditing(center)));
        invalid.push(errorName(() => layer.startEditing(0, { editablePointRadius: -1 })));
        const unchanged = active.every((marker, i) => marker === markers("vertex")[i]) && ends === 4 && starts.length === 5;

        const duplicates = [...points];
        duplicates[3] = duplicates[1];
        const replaced = layer.setLatLngs(duplicates) === layer && layer.getEditablePointRange() === null;
        layer.startEditing(3, { editablePointRadius: 0 });
        markers("vertex")[0].fire("click");
        const duplicateRange = range();
        layer.startEditing(duplicates[3], { editablePointRadius: 0 });
        markers("vertex")[0].fire("click");
        const nearestRange = range();
        const ended = layer.endEditing().endEditing() === layer && layer.getEditablePointRange() === null;

        const single = new PartiallyEditablePolyline([points[0]]);
        const detached = single.startEditing(0) === single && single.getEditablePointRange() === null;
        single.addTo(map).startEditing(0);
        const singleRange = single.getEditablePointRange();
        single.remove();
        const empty = new PartiallyEditablePolyline([]).addTo(map);
        const emptyError = errorName(() => empty.startEditing(0));
        const emptyNoop = empty.startEditing(points[0]) === empty && empty.getEditablePointRange() === null;
        layer.disableEditing();
        const disabled = errorName(() => layer.startEditing(0));
        return { replies, invalid, unchanged, replaced, duplicateRange, nearestRange, starts, clicks, ends,
          ended, detached, singleRange, emptyError, emptyNoop, disabled };
      });
      expect(result).toEqual({
        replies: [
          [true, [0, 1], 2, 1], [true, [0, 4], 5, 4], [true, [0, 4], 5, 4],
          [true, [0, 4], 5, 4], [true, [3, 4], 2, 1],
        ],
        invalid: [...Array(8).fill("RangeError"), "TypeError", "RangeError"],
        unchanged: true, replaced: true, duplicateRange: [3, 3], nearestRange: [1, 1],
        starts: [0, 2, 2, 4, 4, 3, 1], clicks: [3, 1], ends: 7, ended: true,
        detached: true, singleRange: { startIndex: 0, endIndex: 0 },
        emptyError: "RangeError", emptyNoop: true, disabled: "EditingDisabledError",
      });
    } finally {
      await page.evaluate(() => window.vendor.app.destroy());
    }
  });

  test(`vendor cancels stale handle builds on edits, teardown and restart (${renderer})`, async ({ page }) => {
    await openVendorMap(page, canvas);
    try {
      const outcomes = await page.evaluate(() => {
        const { map, PartiallyEditablePolyline, points, handleKind } = window.vendor;
        return ["drag", "insert", "delete", "remove", "replace", "restart"].map(action => {
          const layer = new PartiallyEditablePolyline(points).addTo(map);
          const handles = () => {
            const found = [];
            map.eachLayer(marker => { if (handleKind(marker)) found.push(marker); });
            return found;
          };
          const isReleased = marker => !map.hasLayer(marker) && !marker.getElement()?.isConnected &&
            !marker.listens("dragend") && !map.listens("zoom", marker.update, marker);
          const starts = [], operations = [], abandoned = [];
          layer.on("editingstart", ({ index }) => starts.push(index));
          layer.on("pointchange pointinsert pointdelete", ({ type, index }) => {
            operations.push([type, index, layer.getLatLngs().length, abandoned.length]);
          });
          function interrupt({ layer: marker }) {
            if (!handleKind(marker)) return;
            abandoned.push(marker);
            map.off("layeradd", interrupt);
            if (action === "remove") layer.remove();
            else if (action === "replace") layer.setLatLngs([points[0]]);
            else {
              layer.endEditing();
              if (action === "restart") layer.startEditing(4, { editablePointRadius: 0 });
            }
          }
          let old = [];
          if (["drag", "insert", "delete"].includes(action)) {
            layer.startEditing(2, { editablePointRadius: 1 });
            old = handles();
            const marker = old.find(marker => handleKind(marker) === (action === "insert" ? "midpoint" : "vertex"));
            if (action === "delete") {
              map.on("layeradd", interrupt);
              marker.fire("contextmenu");
            } else {
              marker.fire("dragstart");
              marker.setLatLng([35.681, marker.getLatLng().lng]);
              marker.fire("drag");
              map.on("layeradd", interrupt);
              marker.fire("dragend");
            }
          } else {
            map.on("layeradd", interrupt);
            layer.startEditing(2, { editablePointRadius: 1 });
          }
          const beforeRestart = action === "restart" ? {
            starts: [...starts], range: layer.getEditablePointRange(), count: handles().length,
          } : null;
          if (action === "restart") layer.startEditing(4, { editablePointRadius: 0 });
          const observed = {
            action, beforeRestart, starts, operations, count: handles().length, attempts: abandoned.length,
            range: layer.getEditablePointRange(), allReleased: [...old, ...abandoned].every(isReleased),
            length: layer.getLatLngs().length, attached: map.hasLayer(layer),
          };
          layer.remove();
          return observed;
        });
      });
      const expected = [
        ["drag", [2], [["pointchange", 1, 5, 0]], 0, null, 5, true],
        ["insert", [2], [["pointinsert", 2, 6, 0]], 0, null, 6, true],
        ["delete", [2], [["pointdelete", 1, 4, 0]], 0, null, 4, true],
        ["remove", [], [], 0, null, 5, false],
        ["replace", [], [], 0, null, 1, true],
        ["restart", [4], [], 1, { startIndex: 4, endIndex: 4 }, 5, true],
      ];
      expect(outcomes).toEqual(expected.map(([action, starts, operations, count, range, length, attached]) =>
        ({
          action, starts, operations, count, range, length, attached, attempts: 1, allReleased: true,
          beforeRestart: action === "restart" ? { starts: [], range: null, count: 0 } : null,
        })));
    } finally {
      await page.evaluate(() => window.vendor.app.destroy());
    }
  });
}
