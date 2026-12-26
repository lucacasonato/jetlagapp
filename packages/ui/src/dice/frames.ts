/**
 * Calls `step` once per animation frame with the seconds since the start,
 * until it returns `false` or the returned stop function is called.
 */
export function runFrames(step: (t: number) => boolean): () => void {
  let frame = 0;
  let start: number | undefined;
  const tick = (now: number): void => {
    start ??= now;
    if (step((now - start) / 1000)) frame = requestAnimationFrame(tick);
    else frame = 0;
  };
  frame = requestAnimationFrame(tick);
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
  };
}
