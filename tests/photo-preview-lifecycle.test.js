import { fixture, photo, click } from "./helpers/photo-panel-fixture.js";
import { describe, expect, it, vi } from "vitest";
import { byClass, settle } from "./helpers/scoped-dom.js";
import { Popup } from "leaflet";
import { photoPreviewAvailabilityKey } from "../src/plugins/contracts/photo-preview.js";
import { panelServiceKey } from "../src/plugins/contracts/panel.js";

describe("Phase 4G actual production plugins", () => {
  it("preview consumers lose access on closure/logical deletion, while resource-only replacement preserves rendering", async () => {
    const f = await fixture(); const entry = await photo(f);
    const scope = f.context.scope.child();
    const preview = f.context.domains.photo.getPreview(entry.id, { scope });
    expect(preview.readUrl()).toBe("blob:1"); await scope.dispose();
    expect(preview.signal.aborted).toBe(true); expect(() => preview.readUrl()).toThrow(); expect(f.revoke).not.toHaveBeenCalled();
    const original = f.app.domains.photo.getPreview(entry.id);
    const oldStatus = f.app.rendering.getStatus(entry.id);
    await f.app.domains.photo.replaceData(entry.id, { ...f.app.domains.photo.get(entry.id).snapshot.data, blob: new Blob(["next"]) }, { expectedRevision: 1 });
    expect(original.signal.aborted).toBe(true); expect(() => original.readUrl()).toThrow();
    expect(f.app.domains.photo.get(entry.id).revision).toBe(1);
    expect(f.app.rendering.getStatus(entry.id).currentToken).toBe(oldStatus.currentToken);
    const current = f.app.domains.photo.getPreview(entry.id);
    f.app.selection.request(f.app.domains.photo.selection.createCandidate(entry.id));
    let checkedLogicalDeletion = false;
    f.app.selection.subscribe((event) => {
      if (event.current === null) {
        checkedLogicalDeletion = true;
        expect(current.isCurrent()).toBe(false); expect(() => current.readUrl()).toThrow();
        expect(f.revoke).toHaveBeenCalledTimes(1); // old Blob only; current cleanup still pending
      }
    });
    await f.app.entries.remove(entry.id);
    expect(checkedLogicalDeletion).toBe(true); expect(f.revoke).toHaveBeenCalledTimes(2);
  });

  it("resource replacement clears mounted image before URL revoke and reacquires without revision", async () => {
    const imagesAtRevoke = [];
    const f = await fixture(undefined, { revokeObjectURL(url) {
      imagesAtRevoke.push(byClass(f.map.container, "tilia-layer-thumbnail").map((n) => n.src));
    } });
    const entry = await photo(f); click(f, "Layers"); await settle();
    expect(byClass(f.map.container, "tilia-layer-thumbnail")[0].src).toBe("blob:1");
    await f.app.domains.photo.replaceData(entry.id, { ...f.app.domains.photo.get(entry.id).snapshot.data, blob: new Blob(["next"]) }, { expectedRevision: 1 }); await settle();
    expect(imagesAtRevoke[0]).toEqual([""]);
    expect(byClass(f.map.container, "tilia-layer-thumbnail")[0].src).toBe("blob:2");
  });

  it("wakes preview waiters only after commit, isolating failed and cancelled preparations", async () => {
    let finishPreparation;
    const mutationGate = new Promise((resolve) => { finishPreparation = resolve; });
    const createObjectURL = vi.fn()
      .mockImplementationOnce(() => { throw new Error("URL creation failed"); })
      .mockReturnValueOnce("blob:cancelled")
      .mockReturnValueOnce("blob:committed");
    const f = await fixture(undefined, { createObjectURL, mutationGate });
    const domain = f.app.domains.photo;
    const entry = await domain.create({ data: { name: "Pending photo" } });
    const availability = f.context.services.require(photoPreviewAvailabilityKey);
    const scope = f.context.scope.child();
    const observed = [];
    const refresh = vi.fn(() => {
      const preview = domain.getPreview(entry.id);
      observed.push(preview?.readUrl());
      preview?.release();
    });
    const withdrawn = vi.fn();
    const obsolete = f.context.scope.child();
    availability.subscribe(entry.id, obsolete.signal, withdrawn);
    availability.subscribe(entry.id, scope.signal, () => { throw new Error("notification listener failed"); });
    availability.subscribe(entry.id, scope.signal, refresh);
    await obsolete.dispose();

    const data = { ...domain.get(entry.id).snapshot.data, blob: new Blob(["image"]) };
    await expect(domain.replaceData(entry.id, data, { expectedRevision: 1 })).rejects.toThrow("URL creation failed");
    let requester;
    await f.app.use({ id: "x-preview-requester", setup(context) { requester = context.domains.photo; } });
    const replacement = requester.replaceData(entry.id, data, { expectedRevision: 1 });
    const cancelled = expect(replacement).rejects.toMatchObject({ code: "SCOPE_NOT_ACTIVE" });
    try {
      await vi.waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(2));
      expect(domain.getPreview(entry.id)).toBeNull();
      expect(refresh).not.toHaveBeenCalled();
      await f.app.unuse("x-preview-requester");
    } finally {
      finishPreparation();
    }
    await cancelled;
    expect(f.revoke.mock.calls).toEqual([["blob:cancelled"]]);
    expect(refresh).not.toHaveBeenCalled();

    await domain.replaceData(entry.id, { ...data, blob: undefined }, { expectedRevision: 1 });
    expect(refresh).not.toHaveBeenCalled();
    await domain.replaceData(entry.id, data, { expectedRevision: 1 });
    expect(refresh).toHaveBeenCalledOnce();
    expect(observed).toEqual(["blob:committed"]);
    expect(withdrawn).not.toHaveBeenCalled();
  });

  it("adds the first preview to the mounted heading-only row without revising the entry", async () => {
    const f = await fixture();
    const domain = f.app.domains.photo;
    const data = { name: "Late image", coordinate: { lat: 35, lon: 135 } };
    const entry = await domain.create({ data });
    const other = await photo(f);
    click(f, "Layers"); await settle();
    const [image, otherImage] = byClass(f.map.container, "tilia-layer-thumbnail");
    const [disclosure] = byClass(f.map.container, "tilia-layer-disclosure");
    const [title] = byClass(f.map.container, "tilia-layer-name");
    const events = vi.fn();
    f.app.entries.subscribe(events, { emitCurrent: false });
    const token = f.app.rendering.getStatus(entry.id).currentToken;
    click(f, "Collapse all");
    expect(disclosure.hidden).toBe(true);
    title.focus();
    const blob = new Blob(["late"]);
    await domain.replaceData(entry.id, { ...data, blob }, { expectedRevision: 1 });
    await settle();

    expect(image.src).toBe("blob:2");
    expect(byClass(f.map.container, "tilia-layer-thumbnail")).toEqual([image, otherImage]);
    expect(otherImage.src).toBe("blob:1");
    expect(disclosure.hidden).toBe(false);
    expect(disclosure.attributes["aria-expanded"]).toBe("true");
    expect(f.doc.activeElement).toBe(title);
    expect(domain.get(entry.id).revision).toBe(1);
    expect(f.app.rendering.getStatus(entry.id).currentToken).toBe(token);
    expect(events).not.toHaveBeenCalled();
    await domain.replaceData(entry.id, { ...data, blob }, { expectedRevision: 1 });
    expect(image.src).toBe("blob:2");
    expect(f.revoke).not.toHaveBeenCalled();

    await f.app.entries.remove(other.id);
    click(f, "Collapse all");
    expect(disclosure.attributes["aria-expanded"]).toBe("false");
    await domain.replaceData(entry.id, { ...data, blob: null }, { expectedRevision: 1 });
    expect(disclosure.hidden).toBe(true);
    expect(byClass(f.map.container, "tilia-layer-bulk-disclosure").every((button) => button.disabled)).toBe(true);
    await f.context.services.require(panelServiceKey).close("layers");
    await domain.replaceData(entry.id, { ...data, blob }, { expectedRevision: 1 });
    click(f, "Layers"); await settle();
    const [reopened] = byClass(f.map.container, "tilia-layer-disclosure");
    expect(reopened.hidden).toBe(false);
    expect(reopened.attributes["aria-expanded"]).toBe("false");
  });

  it("re-adds an image to the same row and restores its previous disclosure state", async () => {
    const f = await fixture(), entry = await photo(f);
    const domain = f.app.domains.photo;
    const data = { ...domain.get(entry.id).snapshot.data, capturedAt: null };
    click(f, "Layers"); await settle();
    const [image] = byClass(f.map.container, "tilia-layer-thumbnail");
    const [disclosure] = byClass(f.map.container, "tilia-layer-disclosure");
    click(f, "Toggle photo.jpg");
    await domain.replaceData(entry.id, { ...data, blob: null }, { expectedRevision: 1 });
    expect(image.src).toBe("");
    expect(disclosure.hidden).toBe(true);

    await domain.replaceData(entry.id, { ...data, blob: new Blob(["again"]) }, { expectedRevision: 2 });
    await settle();
    expect(image.src).toBe("blob:2");
    expect(disclosure.hidden).toBe(false);
    expect(disclosure.attributes["aria-expanded"]).toBe("false");
    disclosure.focus();
    await domain.replaceData(entry.id, { ...data, blob: new Blob(["replacement"]) }, { expectedRevision: 2 });
    expect(image.src).toBe("blob:3");
    expect(f.doc.activeElement).toBe(disclosure);
  });

  it.each([
    { label: "expanded", expanded: true, clearTimestamp: true, addImage: true },
    { label: "collapsed", expanded: false, clearTimestamp: true, addImage: true },
    { label: "timestamp retained", expanded: true, clearTimestamp: false, addImage: true },
    { label: "last detail removed", expanded: true, clearTimestamp: true, addImage: false },
  ])("projects Photo disclosure and focus after an update ($label)", async ({ expanded, clearTimestamp, addImage }) => {
    const f = await fixture(), domain = f.app.domains.photo;
    const data = { name: "Timestamp only", capturedAt: 0 };
    const entry = await domain.create({ data });
    click(f, "Layers"); await settle();
    const get = (name) => byClass(f.map.container, name)[0];
    const disclosure = get("tilia-layer-disclosure"), title = get("tilia-layer-name");
    if (!expanded) click(f, "Toggle Timestamp only");
    disclosure.focus();

    await domain.replaceData(entry.id, {
      ...data,
      capturedAt: clearTimestamp ? null : data.capturedAt,
      ...(addImage && { blob: new Blob(["first image"]) }),
    }, { expectedRevision: 1 });

    const hasDetails = addImage || !clearTimestamp;
    expect(get("tilia-layer-disclosure")).toBe(disclosure);
    expect(disclosure.hidden).toBe(!hasDetails);
    expect(f.doc.activeElement).toBe(hasDetails ? disclosure : title);
    expect(get("tilia-photo-layer-content").hidden).toBe(!hasDetails || !expanded);
    expect(get("tilia-layer-bulk-disclosure").disabled).toBe(!hasDetails);
    expect(get("tilia-layer-thumbnail").src).toBe(addImage ? "blob:1" : "");
    if (hasDetails) expect(disclosure.attributes["aria-expanded"]).toBe(String(expanded));
  });

  it("retains a timestamp-only row and draft through semantic updates and late images", async () => {
    const f = await fixture(), domain = f.app.domains.photo;
    const entry = await domain.create({ data: { name: "Timestamp only", capturedAt: 0 } });
    click(f, "Layers"); await settle();
    const get = (name) => byClass(f.map.container, name)[0];
    const image = get("tilia-layer-thumbnail"), form = get("tilia-photo-time-offset");
    const mode = get("tilia-photo-time-mode-select"), meta = get("tilia-layer-meta");
    const captured = meta.textContent;
    mode.value = "custom"; mode.dispatchEvent(new Event("change"));
    form.value = "08:30"; form.dispatchEvent(new Event("input"));
    expect(f.doc.activeElement).toBe(form);
    const data = domain.get(entry.id).snapshot.data;
    await domain.replaceData(entry.id, { ...data, name: "Renamed while waiting" }, { expectedRevision: 1 });
    await domain.replaceData(entry.id, { ...data, name: "Renamed with image", blob: new Blob(["late"]) }, { expectedRevision: 2 });
    expect(get("tilia-layer-name").textContent).toBe("Renamed with image");
    expect(meta.textContent).toBe(captured);
    expect(image.src).toBe("blob:1");
    expect(get("tilia-photo-time-offset")).toBe(form);
    expect(form.value).toBe("08:30");
    expect(f.doc.activeElement).toBe(form);

    click(f, "Collapse all");
    const update = (blob) => domain.replaceData(entry.id, { ...domain.get(entry.id).snapshot.data, blob }, { expectedRevision: 3 });
    await update(null);
    await Promise.all([update(new Blob(["first"])), update(new Blob(["middle"])), update(new Blob(["latest"]))]);
    expect(image.src).toBe("blob:4");
    expect(f.revoke.mock.calls).toEqual([["blob:1"], ["blob:2"], ["blob:3"]]);
    expect(get("tilia-photo-layer-content").hidden).toBe(true);
    expect(get("tilia-layer-disclosure").attributes["aria-expanded"]).toBe("false");
    click(f, "Expand all");
    expect(get("tilia-photo-time-offset")).toBe(form);
  });

  it("updates the open Photo popup and Layers row from one shared image resource", async () => {
    const f = await fixture();
    const domain = f.app.domains.photo;
    const data = { name: "Popup photo", coordinate: { lat: 35, lon: 135 } };
    const entry = await domain.create({ data });
    click(f, "Layers");
    await f.app.selection.request(domain.selection.createCandidate(entry.id)); await settle();
    const selected = f.app.selection.getCurrent();
    const popup = [...f.map.layers].find((layer) => layer instanceof Popup);
    const [thumbnail] = byClass(popup.content, "tilia-popup-thumbnail");
    const [image] = byClass(f.map.container, "tilia-layer-thumbnail");
    for (const [blob, expected] of [[new Blob(["first"]), "blob:1"], [new Blob(["next"]), "blob:2"], [null, ""], [new Blob(["again"]), "blob:3"]]) {
      await domain.replaceData(entry.id, { ...data, blob }, { expectedRevision: 1 });
      await settle();
      expect(thumbnail.src).toBe(expected);
      expect(image.src).toBe(expected);
      expect([...f.map.layers].find((layer) => layer instanceof Popup)).toBe(popup);
      expect(f.app.selection.getCurrent()).toBe(selected);
      expect(f.app.entries.get(entry.id).visible).toBe(true);
    }
    await domain.replaceData(entry.id, { ...data, blob: null }, { expectedRevision: 1 });
    popup.remove();
    await settle();
    await domain.replaceData(entry.id, { ...data, blob: new Blob(["closed"]) }, { expectedRevision: 1 });
    expect([...f.map.layers].some((layer) => layer instanceof Popup)).toBe(false);
    expect(image.src).toBe("blob:4");
    expect(thumbnail.src).toBe("");
    expect(f.revoke.mock.calls).toEqual([["blob:1"], ["blob:2"], ["blob:3"]]);
  });

  it("retires waiting Photo mounts on adapter removal, entry removal and Delete all", async () => {
    const f = await fixture(), domain = f.app.domains.photo;
    const data = { name: "Waiting" };
    const entry = await domain.create({ data });
    click(f, "Layers"); await settle();
    const getImages = () => byClass(f.map.container, "tilia-layer-thumbnail");
    const [old] = getImages();
    await f.app.unuse("tilia-photo-ui"); await settle();
    expect(getImages()).toEqual([]);
    const replace = (id, blob) => domain.replaceData(id, { ...data, blob }, { expectedRevision: 1 });
    await replace(entry.id, new Blob(["while unmounted"]));
    expect(old.src).toBe("");

    await f.app.use("tilia-photo-ui"); await settle();
    expect(getImages()[0].src).toBe("blob:1");
    await replace(entry.id, null);
    await f.app.entries.remove(entry.id);
    expect(getImages()).toEqual([]);

    const waiting = await domain.create({ data }); await settle();
    const [beforeClear] = getImages();
    byClass(f.map.container, "tilia-layer-clear-button")[0].click(); await settle();
    expect(f.app.entries.list()).toEqual([]);
    const afterClear = await domain.create({ data }); await settle();
    await replace(afterClear.id, new Blob(["after Delete all"]));
    expect(getImages()[0].src).toBe("blob:2");
    expect(beforeClear.src).toBe("");
  });

  it("detaches outstanding waiters when the Photo provider closes", async () => {
    const f = await fixture([]);
    const availability = f.context.services.require(photoPreviewAvailabilityKey);
    const entry = await f.app.domains.photo.create({ data: { name: "No preview" } });
    const mount = f.context.scope.child();
    const removeListener = vi.spyOn(mount.signal, "removeEventListener");
    const refresh = vi.fn();
    availability.subscribe(entry.id, mount.signal, refresh);
    await f.app.entries.remove(entry.id);
    await f.app.unuse("tilia-photo-domain");
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(refresh).not.toHaveBeenCalled();
    expect(mount.alive).toBe(true);
    expect(() => availability.subscribe(entry.id, mount.signal, refresh)).toThrow();
  });

  it("keeps a collapsed Photo's preview and time form mounted, and resets disclosure with the adapter", async () => {
    const f = await fixture();
    const entry = await photo(f, null), panel = f.context.services.require(panelServiceKey);
    const get = (name) => byClass(f.map.container, name)[0];
    click(f, "Layers"); await settle();
    const details = get("tilia-photo-layer-content"), image = get("tilia-layer-thumbnail");
    const mode = get("tilia-photo-time-mode-select");
    expect(get("tilia-layer-disclosure").attributes["aria-expanded"]).toBe("true");
    mode.focus();
    click(f, "Toggle photo.jpg");
    expect(f.doc.activeElement).toBe(get("tilia-layer-disclosure"));
    expect(details.hidden).toBe(true);
    expect(image.src).toBe("blob:1");
    expect(get("tilia-layer-thumbnail")).toBe(image);
    expect(get("tilia-photo-time-mode-select")).toBe(mode);
    await f.app.selection.request(f.app.domains.photo.selection.createCandidate(entry.id));
    expect(details.hidden).toBe(true);
    click(f, "Toggle photo.jpg");
    expect(details.hidden).toBe(false);
    expect(get("tilia-layer-thumbnail")).toBe(image);
    expect(f.revoke).not.toHaveBeenCalled();
    click(f, "Collapse all");
    await panel.close("layers"); await settle();
    expect(image.src).toBe("");
    click(f, "Layers"); await settle();
    expect(get("tilia-layer-disclosure").attributes["aria-expanded"]).toBe("false");
    expect(get("tilia-layer-thumbnail").src).toBe("blob:1");
    await f.app.unuse("tilia-photo-ui"); await settle();
    expect(get("tilia-layer-bulk-disclosure").disabled).toBe(true);
    expect(get("tilia-layer-disclosure")).toBeUndefined();
    await f.app.use("tilia-photo-ui"); await settle();
    expect(get("tilia-layer-disclosure").attributes["aria-expanded"]).toBe("true");
    click(f, "Collapse all");
    get("tilia-layer-delete-button").click(); await settle();
    expect(f.doc.defaultView.confirm).not.toHaveBeenCalled();
    expect(f.app.entries.get(entry.id)).toBeNull();
    expect(get("tilia-layer-bulk-disclosure").disabled).toBe(true);
    const next = await photo(f, null);
    expect(get("tilia-layer-disclosure").attributes["aria-expanded"]).toBe("true");
    click(f, "Collapse all");
    get("tilia-layer-clear-button").click(); await settle();
    expect(f.doc.defaultView.confirm).toHaveBeenCalledExactlyOnceWith("Remove all layers from the map?");
    expect(f.app.entries.get(next.id)).toBeNull();
    expect(get("tilia-layer-bulk-disclosure").disabled).toBe(true);
  });

  it("enables bulk disclosure only while a Photo has details or a preview", async () => {
    const f = await fixture();
    const data = { name: "Empty photo.jpg" };
    const entry = await f.app.domains.photo.create({ data });
    const get = (name) => byClass(f.map.container, name)[0];
    click(f, "Layers"); await settle();
    expect(get("tilia-layer-disclosure").hidden).toBe(true);
    expect(get("tilia-layer-bulk-disclosure").disabled).toBe(true);
    await f.app.domains.photo.replaceData(entry.id, { ...data, capturedAt: 0 }, { expectedRevision: 1 });
    await settle();
    expect(get("tilia-layer-disclosure").hidden).toBe(false);
    expect(get("tilia-layer-bulk-disclosure").disabled).toBe(false);
    click(f, "Collapse all");
    expect(get("tilia-photo-layer-content").hidden).toBe(true);
    await f.app.entries.remove(entry.id);
    await f.app.domains.photo.create({ data, blob: new Blob(["preview"]) }); await settle();
    expect(get("tilia-layer-disclosure").attributes["aria-expanded"]).toBe("true");
    expect(get("tilia-layer-bulk-disclosure").disabled).toBe(false);
  });
});
