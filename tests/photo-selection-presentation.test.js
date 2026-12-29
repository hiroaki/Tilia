import { fixture, photo, click } from "./helpers/photo-panel-fixture.js";
import { describe, expect, it, vi } from "vitest";
import { byClass, settle } from "./helpers/scoped-dom.js";
import { Marker, Popup } from "leaflet";
import { photoDomainKey } from "../src/domains/keys.js";

describe("Phase 4G actual production plugins", () => {
  it("renders owned geographic marker, canonical click selection and independent popup/highlight", async () => {
    const f = await fixture(); const entry = await photo(f);
    const marker = [...f.map.layers].find((l) => l.options.title === "photo.jpg");
    expect(marker.point).toEqual({ lat: 35, lng: 135 });
    marker.fire("click"); await settle();
    expect(f.app.selection.getCurrent()).toMatchObject({ entryId: entry.id, ref: { kind: "photo" } });
    const popup = [...f.map.layers].find((l) => l instanceof Popup);
    expect(byClass(popup.content, "tilia-popup-value").some((n) => n.textContent.includes("1970"))).toBe(true);
    popup.remove(); await settle();
    expect([...f.map.layers].filter((l) => l.options.radius === 18)).toHaveLength(1);
    expect([...f.map.layers].filter((l) => l instanceof Popup)).toHaveLength(0);
    expect(f.app.selection.getCurrent()).not.toBeNull();
  });

  it("toggles a Photo title after preview and semantic updates, including a dismissed popup", async () => {
    const f = await fixture(), domain = f.app.domains.photo;
    const data = { name: "Late image", coordinate: { lat: 35, lon: 135 } };
    const entry = await domain.create({ data });
    click(f, "Layers"); await settle();
    const [title] = byClass(f.map.container, "tilia-layer-name");
    const [row] = byClass(f.map.container, "tilia-layer-item");
    const popup = () => [...f.map.layers].find((layer) => layer instanceof Popup);
    const ring = () => [...f.map.layers].find((layer) => layer.options.radius === 18);
    const current = () => f.app.selection.getCurrent();

    title.click(); await settle();
    const selected = current();
    expect(selected).toMatchObject({ entryId: entry.id, domain: photoDomainKey, ref: { kind: "photo" } });
    expect(title.attributes["aria-pressed"]).toBe("true");
    expect(row.classList.contains("tilia-layer-selected")).toBe(true);
    expect(ring()).toBeDefined();
    const originalPopup = popup();

    await domain.replaceData(entry.id, { ...data, blob: new Blob(["image"]) }, { expectedRevision: 1 });
    expect(domain.get(entry.id).revision).toBe(1);
    expect(current()).toBe(selected);
    expect(popup()).toBe(originalPopup);
    expect(byClass(originalPopup.content, "tilia-popup-thumbnail")[0].src).toBe("blob:1");
    expect(byClass(row, "tilia-layer-thumbnail")[0].src).toBe("blob:1");
    title.click(); await settle();
    expect(current()).toBeNull();
    expect(title.attributes["aria-pressed"]).toBe("false");
    expect(row.classList.contains("tilia-layer-selected")).toBe(false);
    expect(popup()).toBeUndefined();
    expect(ring()).toBeUndefined();

    const marker = () => [...f.map.layers].find((layer) => layer.options.title === "Late image");
    marker().fire("click"); await settle();
    expect(current()?.entryId).toBe(entry.id);
    await domain.replaceData(entry.id, { ...data, make: "Camera" }, { expectedRevision: 1 });
    expect(domain.get(entry.id).revision).toBe(2);
    expect(current()?.ref).toEqual({ kind: "photo" });
    popup().remove(); await settle();
    expect(current()?.entryId).toBe(entry.id);
    expect(ring()).toBeDefined();
    title.click(); await settle();
    expect(current()).toBeNull();
    expect(popup()).toBeUndefined();
    expect(ring()).toBeUndefined();
  });

  it("switches between Photo and GPX selections and toggles a hidden Photo without a renderer", async () => {
    const f = await fixture(["tilia-photo-ui", "tilia-layers", "tilia-gpx-ui"]);
    const first = await photo(f, null);
    const second = await f.app.domains.photo.create({ data: { name: "Hidden photo" } });
    await f.app.entries.setVisible(second.id, false);
    const gpx = await f.app.domains.gpx.create({ name: "Route data", waypoints: [{ name: "Waypoint", lat: 35, lon: 135 }] });
    click(f, "Layers"); await settle();
    click(f, "Toggle Waypoints");
    const titles = byClass(f.map.container, "tilia-layer-name");
    const firstTitle = titles.find((node) => node.textContent === "photo.jpg");
    const secondTitle = titles.find((node) => node.textContent === "Hidden photo");
    const [waypoint] = byClass(f.map.container, "tilia-gpx-node");

    firstTitle.click(); await settle();
    expect(f.app.selection.getCurrent()?.entryId).toBe(first.id);
    secondTitle.click(); await settle();
    expect(f.app.selection.getCurrent()?.entryId).toBe(second.id);
    expect(firstTitle.attributes["aria-pressed"]).toBe("false");
    waypoint.click(); await settle();
    expect(f.app.selection.getCurrent()).toMatchObject({ entryId: gpx.id, ref: { kind: "waypoint" } });
    expect(secondTitle.attributes["aria-pressed"]).toBe("false");
    secondTitle.click(); await settle();
    expect(f.app.selection.getCurrent()?.entryId).toBe(second.id);
    expect(waypoint.attributes["aria-pressed"]).toBe("false");
    secondTitle.click(); await settle();
    expect(f.app.selection.getCurrent()).toBeNull();
    expect(f.app.entries.get(second.id).visible).toBe(false);
    expect([...f.map.layers].some((layer) => layer instanceof Popup)).toBe(false);
  });

  it("removes popup adapter independently from highlight and closes both on rendering termination", async () => {
    const f = await fixture(); const entry = await photo(f);
    f.app.selection.request(f.app.domains.photo.selection.createCandidate(entry.id)); await settle();
    await f.app.unuse("tilia-photo-ui"); await settle();
    expect([...f.map.layers].filter((l) => l instanceof Popup)).toHaveLength(0);
    expect([...f.map.layers].filter((l) => l.options.radius === 18)).toHaveLength(1);
    await f.app.use("tilia-photo-ui"); await settle();
    expect([...f.map.layers].filter((l) => l instanceof Popup)).toHaveLength(1);
    const handle = f.context.presentation.resolve(entry.id, { kind: "photo" });
    const status = vi.fn(); f.context.rendering.subscribe(status, { emitCurrent: false });
    await f.foundations.rendering.close();
    expect(handle.signal.aborted).toBe(true); expect(handle.isCurrent()).toBe(false);
    expect(status).not.toHaveBeenCalled();
    expect([...f.map.layers].filter((l) => l instanceof Popup || l.options.radius === 18)).toHaveLength(0);
    expect(f.app.selection.getCurrent()).not.toBeNull(); expect(f.revoke).not.toHaveBeenCalled();
  });

  it("provides generic fallback rows and keeps visibility/deletion controls without a domain adapter", async () => {
    const f = await fixture(["tilia-photo-domain", "tilia-layers"]); const entry = await photo(f);
    click(f, "Layers"); await settle();
    expect(byClass(f.map.container, "tilia-layer-name")[0].textContent).toBe(`photo ${entry.id}`);
    expect(byClass(f.map.container, "tilia-layer-bulk-disclosure").every(button => button.disabled)).toBe(true);
    const toggle = byClass(f.map.container, "tilia-layer-visible")[0]; toggle.checked = false; toggle.dispatchEvent(new Event("change")); await settle();
    expect(f.app.entries.get(entry.id).visible).toBe(false);
    byClass(f.map.container, "tilia-layer-delete-button")[0].click(); await settle();
    expect(f.app.entries.get(entry.id)).toBeNull(); expect(byClass(f.map.container, "tilia-layer-item")).toHaveLength(0);
  });

  it("edits time interpretation in Layers for timestamp-only Photos without inference or a marker", async () => {
    const f = await fixture(); const entry = await photo(f, null);
    expect(f.app.rendering.getStatus(entry.id).state).toBe("active");
    click(f, "Layers"); await settle(); byClass(f.map.container, "tilia-layer-name")[0].click(); await settle();
    expect(f.app.selection.getCurrent()?.entryId).toBe(entry.id);
    expect([...f.map.layers].filter((l) => l.options.title === "photo.jpg")).toHaveLength(0);
    const select = byClass(f.map.container, "tilia-photo-time-mode-select")[0];
    expect(select.children.map((n) => n.value)).toEqual(["auto", "local", "utc", "custom"]);
    select.value = "utc"; select.dispatchEvent(new Event("change")); await settle();
    expect(f.app.domains.photo.get(entry.id)).toMatchObject({ revision: 2, snapshot: { preferences: { requestedTimeMode: "utc" }, derived: { inferredLocation: null } } });
  });

  it("definitive replacement failure retires stale marker while selection/semantic entry survive", async () => {
    const f = await fixture(); const entry = await photo(f);
    const marker = [...f.map.layers].find((l) => l.options.title === "photo.jpg");
    marker.fire("click"); await settle();
    vi.spyOn(Marker.prototype, "addTo").mockImplementation(() => { throw new Error("renderer attach failed"); });
    await f.app.domains.photo.setRequestedTimeMode(entry.id, "local", { expectedRevision: 1 }); await settle();
    expect(f.app.rendering.getStatus(entry.id).state).toBe("failed");
    expect(f.map.layers.has(marker)).toBe(false);
    expect(f.app.entries.get(entry.id)).not.toBeNull(); expect(f.app.selection.getCurrent()?.entryId).toBe(entry.id);
    expect(f.revoke).not.toHaveBeenCalled();
  });

  it("popup adapter failure leaves semantic selection and independently owned highlight intact", async () => {
    const f = await fixture(); const entry = await photo(f);
    await f.app.unuse("tilia-photo-ui");
    await f.app.use({ id: "x-broken-popup", setup(context) {
      context.contributions.popup.register(photoDomainKey, { mount() { throw new Error("popup mount failed"); } });
    } });
    f.app.selection.request(f.app.domains.photo.selection.createCandidate(entry.id)); await settle();
    expect(f.app.selection.getCurrent()?.entryId).toBe(entry.id);
    expect(f.app.rendering.getStatus(entry.id).state).toBe("active");
    expect([...f.map.layers].filter((l) => l instanceof Popup)).toHaveLength(0);
    expect([...f.map.layers].filter((l) => l.options.radius === 18)).toHaveLength(1);
  });

  it("retries owned popup removal without blocking highlight withdrawal during invalidation", async () => {
    const f = await fixture(); const entry = await photo(f);
    f.app.selection.request(f.app.domains.photo.selection.createCandidate(entry.id)); await settle();
    const popup = [...f.map.layers].find((l) => l instanceof Popup);
    vi.spyOn(popup, "remove").mockImplementationOnce(() => { throw new Error("popup removal failed once"); });
    await f.foundations.rendering.close(); await settle();
    expect([...f.map.layers].filter((l) => l instanceof Popup || l.options.radius === 18)).toHaveLength(0);
    expect(f.app.selection.getCurrent()?.entryId).toBe(entry.id);
  });

  it("withdraws selection/rendering/presenter before physical URL revocation on deletion", async () => {
    let f;
    const ordering = vi.fn(() => {
      expect(f.app.selection.getCurrent()).toBeNull();
      expect([...f.map.layers].filter((l) => l.options.title === "photo.jpg" || l instanceof Popup || l.options.radius === 18)).toHaveLength(0);
    });
    f = await fixture(undefined, { revokeObjectURL: ordering }); const entry = await photo(f);
    f.app.selection.request(f.app.domains.photo.selection.createCandidate(entry.id)); await settle();
    await f.app.entries.remove(entry.id); expect(ordering).toHaveBeenCalledOnce();
  });
});
