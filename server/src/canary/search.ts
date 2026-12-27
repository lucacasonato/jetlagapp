// The search: every observation against every canary, with the reveal rules
// as the only way a canary may be seen outside the hider team.
import {
  ANNOTATION_CANARIES,
  CANARIES,
  type Canary,
  HIDERS_OF_RUN,
  REVEAL_RULES,
  type RevealRule,
  SEEKERS_OF_RUN,
} from "./canaries.ts";
import type { Observation } from "./world.ts";

export interface Leak {
  canary: string;
  needle: string;
  user: string;
  channel: string;
  stream: string;
  label: string;
  /** A short excerpt around the match. */
  around: string;
}

function ruleApplies(
  rule: RevealRule,
  canary: Canary,
  needle: string,
  observation: Observation,
): boolean {
  if (!observation.facts.has(rule.from)) return false;
  if (rule.stream !== undefined && observation.stream !== rule.stream) {
    return false;
  }
  if (
    rule.revealedBy !== undefined &&
    !(observation.view === "revealed" &&
      observation.revealedBy === rule.revealedBy)
  ) return false;
  if (rule.canary === "*") {
    // `X#<run>` opens the canaries of that run only.
    const run = /#(\d+)$/.exec(rule.from)?.[1];
    if (run === undefined || Number(run) !== canary.run) return false;
  } else if (rule.canary !== canary.id) return false;
  return rule.only === undefined || rule.only.includes(needle);
}

/** Whether `observation` may hold `needle` of `canary`. */
export function allowed(
  observation: Observation,
  canary: Canary,
  needle: string,
  rules: readonly RevealRule[] = REVEAL_RULES,
  hiders: readonly (readonly string[])[] = HIDERS_OF_RUN,
): boolean {
  if (canary.owner !== undefined && canary.owner === observation.user) {
    return true;
  }
  // The hider stream holds the run's secrets for the team that hides the run.
  // A push or an HTTP refusal is not that stream, whoever it went to.
  if (
    observation.stream === "hider_team" &&
    hiders[canary.run]?.includes(observation.user)
  ) {
    return true;
  }
  return rules.some((rule) => ruleApplies(rule, canary, needle, observation));
}

export function findLeaks(
  observations: readonly Observation[],
  canaries: readonly Canary[] = CANARIES,
): Leak[] {
  const leaks: Leak[] = [];
  for (const observation of observations) {
    for (const canary of canaries) {
      for (const needle of canary.needles) {
        const at = observation.text.indexOf(needle);
        if (at < 0 || allowed(observation, canary, needle)) continue;
        leaks.push({
          canary: canary.id,
          needle,
          user: observation.user,
          channel: observation.channel,
          stream: observation.stream,
          label: observation.label,
          around: observation.text.slice(Math.max(0, at - 60), at + 80),
        });
      }
    }
  }
  return leaks;
}

/**
 * Seekers' annotations (SRV-22): a canary of run `r` may reach the seekers of
 * run `r` and no one else, over any channel and at any time.
 */
export function findSeekerLeaks(
  observations: readonly Observation[],
  canaries: readonly Canary[] = ANNOTATION_CANARIES,
  seekers: readonly (readonly string[])[] = SEEKERS_OF_RUN,
): Leak[] {
  const leaks: Leak[] = [];
  for (const observation of observations) {
    for (const canary of canaries) {
      if (seekers[canary.run]?.includes(observation.user)) continue;
      for (const needle of canary.needles) {
        const at = observation.text.indexOf(needle);
        if (at < 0) continue;
        leaks.push({
          canary: canary.id,
          needle,
          user: observation.user,
          channel: observation.channel,
          stream: observation.stream,
          label: observation.label,
          around: observation.text.slice(Math.max(0, at - 60), at + 80),
        });
      }
    }
  }
  return leaks;
}

/** The canaries that show up at all in the observations that `of` selects. */
export function seen(
  observations: readonly Observation[],
  of: (o: Observation) => boolean,
  canaries: readonly Canary[] = CANARIES,
): Set<string> {
  const out = new Set<string>();
  for (const o of observations) {
    if (!of(o)) continue;
    for (const canary of canaries) {
      if (canary.needles.some((n) => o.text.includes(n))) out.add(canary.id);
    }
  }
  return out;
}
