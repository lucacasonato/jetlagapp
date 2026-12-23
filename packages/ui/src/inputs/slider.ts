// Number handling shared by Slider, Stepper and DurationInput (04 §5.2).

/** Snaps to the step grid that starts at `min`, then keeps within the range. */
export function snap(
  value: number,
  min: number,
  max: number,
  step: number,
): number {
  if (!Number.isFinite(value)) return min;
  const safeStep = step > 0 ? step : 1;
  const snapped = min + Math.round((value - min) / safeStep) * safeStep;
  // Steps like 0.1 leave float dust: 0.30000000000000004.
  const decimals = Math.max(decimalsOf(min), decimalsOf(safeStep));
  const clean = Number(snapped.toFixed(decimals));
  return Math.min(max, Math.max(min, clean));
}

/** One step up or down from `value`, kept in range. */
export function stepBy(
  value: number,
  direction: 1 | -1,
  min: number,
  max: number,
  step: number,
): number {
  return snap(value + direction * (step > 0 ? step : 1), min, max, step);
}

/** Where `value` is in the range, as a percentage from 0 to 100. */
export function percent(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

function decimalsOf(n: number): number {
  const text = String(n);
  const dot = text.indexOf(".");
  return dot < 0 ? 0 : text.length - dot - 1;
}
