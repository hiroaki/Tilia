import { setTimeout as waitForInputInterval } from "node:timers/promises";

// Pace moves and pause before release as an empirical workaround for missing
// subsequent tap clicks on Chromium 158 under Linux. The mechanism is unconfirmed.
export async function dragTouch(cdp, from, to, {
  steps = 3,
  moveIntervalMs = 30,
  releasePauseMs = 100,
  id,
  beforeRelease,
} = {}) {
  if (!Number.isInteger(steps) || steps < 1) throw new RangeError("steps must be a positive integer");

  const contact = point => id === undefined ? point : { ...point, id };
  const dispatch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  await dispatch("touchStart", [contact(from)]);
  for (let step = 1; step < steps; step++) {
    const position = {
      x: Math.round(from.x + (to.x - from.x) * step / steps),
      y: Math.round(from.y + (to.y - from.y) * step / steps),
    };
    await dispatch("touchMove", [contact(position)]);
    if (moveIntervalMs > 0) await waitForInputInterval(moveIntervalMs);
  }
  await dispatch("touchMove", [contact(to)]);
  if (beforeRelease) await beforeRelease();
  if (releasePauseMs > 0) await waitForInputInterval(releasePauseMs);
  await dispatch("touchEnd", []);
}
