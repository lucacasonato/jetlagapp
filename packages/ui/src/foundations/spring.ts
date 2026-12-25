// A spring as a CSS easing (04 §3.2). The Web Animations API has no spring
// timing function, so the spring is sampled into `linear()`. The parameters
// are the motion tokens (`--wp-motion-spring-*`).

export interface SpringParams {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}

export interface Spring {
  /** Time until the spring is at rest, in milliseconds. */
  readonly durationMs: number;
  /** A `linear()` easing that follows the spring from 0 to 1. */
  readonly easing: string;
}

/** Position of a spring released from 0 towards 1, at time `t` seconds. */
export function springPosition(params: SpringParams, t: number): number {
  const { stiffness, damping, mass } = params;
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 -
      Math.exp(-zeta * w0 * t) *
        (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t));
  }
  if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const root = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - root);
  const r2 = -w0 * (zeta + root);
  return 1 + (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r1 - r2);
}

const SETTLED = 0.002;
const MAX_SECONDS = 3;
const FRAME_SECONDS = 1 / 60;

/** Samples the spring until it stays within a small distance of 1. */
export function sampleSpring(params: SpringParams): Spring {
  const step = 0.004;
  let settledAt = 0;
  for (let t = 0; t <= MAX_SECONDS; t += step) {
    if (Math.abs(1 - springPosition(params, t)) > SETTLED) settledAt = t + step;
  }
  const seconds = Math.max(settledAt, FRAME_SECONDS * 2);
  const count = Math.max(2, Math.ceil(seconds / FRAME_SECONDS));
  const points: string[] = [];
  for (let i = 0; i <= count; i++) {
    const value = i === count ? 1 : springPosition(params, seconds * i / count);
    points.push(String(Math.round(value * 10000) / 10000));
  }
  return {
    durationMs: Math.round(seconds * 1000),
    easing: `linear(${points.join(", ")})`,
  };
}

/** Reads a spring from the motion tokens in the scope of `element`. */
export function readSpring(
  element: Element,
  name: "default" | "bouncy" | "gentle" = "default",
): Spring {
  const style = getComputedStyle(element);
  const read = (part: string, fallback: number): number => {
    const value = Number.parseFloat(
      style.getPropertyValue(`--wp-motion-spring-${name}-${part}`),
    );
    return Number.isNaN(value) ? fallback : value;
  };
  return sampleSpring({
    stiffness: read("stiffness", 380),
    damping: read("damping", 30),
    mass: read("mass", 1),
  });
}
