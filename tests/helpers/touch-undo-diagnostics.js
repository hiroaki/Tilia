export function observeTouchUndo(marker) {
  return marker.evaluate(element => {
    const undo = document.querySelector('button[aria-label="Undo"]');
    const redo = document.querySelector('button[aria-label="Redo"]');
    const events = [];
    let dropped = 0;
    const capture = { capture: true, passive: true };
    function record(event, atUndoButton = false) {
      if (events.length >= 64) {
        dropped++;
        return;
      }
      const path = event.composedPath();
      const target = path.includes(undo) ? "undo" : path.includes(element) ? "drag" : "other";
      events.push({ type: event.type, target, atUndoButton, ms: performance.now() });
    }
    for (const type of ["pointerdown", "pointerup", "pointercancel", "touchstart", "touchmove", "touchend", "touchcancel", "click"]) {
      document.addEventListener(type, event => record(event), capture);
    }
    undo?.addEventListener("click", event => record(event, true), capture);
    window.readTouchUndoOnFailure = () => ({
      events, dropped, observedUntil: performance.now(),
      undoDisabled: undo?.disabled ?? null,
      redoDisabled: redo?.disabled ?? null,
    });
  });
}

export async function logTouchUndoFailure({ page }, testInfo) {
  if (testInfo.status === testInfo.expectedStatus || page.isClosed()) return;
  let observation;
  try {
    observation = await page.evaluate(() => window.readTouchUndoOnFailure?.());
  } catch (error) {
    observation = { error: String(error).slice(0, 200) };
  }
  if (observation) {
    console.log("TOUCH_UNDO_FAILURE", JSON.stringify({
      test: testInfo.title, repeat: testInfo.repeatEachIndex, ...observation,
    }));
  }
}
