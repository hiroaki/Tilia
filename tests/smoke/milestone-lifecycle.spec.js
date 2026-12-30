import { expect, test } from "@playwright/test";

async function milestoneSource(page) {
  await page.goto("/tests/fixtures/gpx-editor-export-route-search/");
  await page.waitForFunction(()=>document.body.dataset.phase4jReady==="true");
  return page.evaluate(async()=>{
    const {app,map}=window.phase4j;map.setMaxZoom(20);map.setView([35.68,139.761],20);
    const entry=await app.domains.gpx.create({tracks:[
      {segments:[{points:[{lat:35.68,lon:139.76},{lat:35.68,lon:139.762}]}]},
      {segments:[{points:[{lat:35.681,lon:139.76},{lat:35.681,lon:139.763}]}]},
    ]});return entry.id;
  });
}
test("4J-D uses overlays-band Milestone without renderer, observes overlapping suppression and current preferences",async({page})=>{
  const id=await milestoneSource(page), markers=page.locator(".tilia-milestone");
  await expect(markers).toHaveCount(3);
  expect(await markers.first().evaluate(node=>node.closest(".leaflet-pane").dataset.tiliaMapBand)).toBe("overlays");
  await page.evaluate(()=>window.phase4j.app.unuse("tilia-gpx-renderer"));await expect(markers).toHaveCount(3);
  await page.evaluate(async id=>{
    const {app,context}=window.phase4j, {gpxDomainKey}=await import("/src/domains/index.js");
    window.milestoneLeases=[context.scope.child(),context.scope.child()].map(scope=>context.rendering.suppress({entryId:id,domain:gpxDomainKey,target:{kind:"track",trackIndex:0},expectedRevision:1,scope}));
  },id);await expect(markers).toHaveCount(2);
  await page.evaluate(()=>window.milestoneLeases[0].dispose());await expect(markers).toHaveCount(2);
  await page.evaluate(id=>window.phase4j.app.domains.gpx.setTrackVisibility(id,{trackIndex:0,visible:false},{expectedRevision:1}),id);
  await page.evaluate(()=>window.milestoneLeases[1].dispose());await expect(markers).toHaveCount(2);
  await page.evaluate(()=>window.phase4j.app.use("tilia-gpx-renderer"));await expect(markers).toHaveCount(2);
  await page.evaluate(id=>window.phase4j.app.domains.gpx.setTrackVisibility(id,{trackIndex:0,visible:true},{expectedRevision:2}),id);await expect(markers).toHaveCount(3);
  await page.evaluate(()=>window.phase4j.map.setZoom(14));await expect(markers).toHaveCount(0);
  await page.evaluate(()=>window.phase4j.map.setZoom(20));await expect(markers).toHaveCount(3);
  await page.evaluate(()=>window.phase4j.app.unuse("x-milestone"));await expect(markers).toHaveCount(0);
  await page.evaluate(()=>window.phase4j.app.use("x-milestone"));await expect(markers).toHaveCount(3);
  await page.evaluate(id=>window.phase4j.app.entries.remove(id),id);await expect(markers).toHaveCount(0);
});
test("4J-D editing suppression and source deletion withdraw Milestone while the detached draft remains usable",async({page})=>{
  const id=await milestoneSource(page), markers=page.locator(".tilia-milestone");await expect(markers).toHaveCount(3);
  await page.getByRole("button",{name:"GPX Editor",exact:true}).click();await page.getByRole("button",{name:"Start Edit",exact:true}).click();await expect(markers).toHaveCount(0);
  await page.evaluate(id=>window.phase4j.app.entries.remove(id),id);
  await expect(page.locator(".tilia-gpx-editor-draft")).toHaveCount(2);
  await page.getByRole("button",{name:"Save Copy",exact:true}).click();await expect(markers).toHaveCount(3);
  await page.evaluate(()=>window.phase4j.app.entries.clear());await expect(markers).toHaveCount(0);
});
test("4J-D entry deletion withdraws real markers before held remaining entry cleanup and final removed",async({page})=>{
  const id=await milestoneSource(page);await expect(page.locator(".tilia-milestone")).toHaveCount(3);
  await page.evaluate(async id=>{
    const {app,context}=window.phase4j;window.removalOrder=[];
    const scope=context.scope.child();scope.defer(()=>new Promise(resolve=>window.finishPresentationCleanup=resolve));
    context.entries.bindPresentationLifetime(id,{scope});
    context.entries.subscribe(event=>{if(event.type==="removed")window.removalOrder.push("removed");},{emitCurrent:false});
    window.deleting=app.entries.remove(id);
  },id);
  await expect(page.locator(".tilia-milestone")).toHaveCount(0);
  await page.waitForFunction(()=>typeof window.finishPresentationCleanup==="function");
  expect(await page.evaluate(()=>window.removalOrder)).toEqual([]);
  await page.evaluate(async()=>{window.finishPresentationCleanup();await window.deleting;});
  expect(await page.evaluate(()=>window.removalOrder)).toEqual(["removed"]);
  await page.evaluate(()=>window.phase4j.app.unuse("x-milestone"));await page.evaluate(()=>window.phase4j.app.use("x-milestone"));await expect(page.locator(".tilia-milestone")).toHaveCount(0);
});
