// Who a seeker-wide requirement applies to (01 §5.5, E-18, E-20).
//
// "Every seeker" counts the human seekers, and the egg while an Egg Partner
// curse is live (Lemon Phylactery: a lemon each; Water Weight: 2 L each). The
// egg has no fix, so computed distance conditions only look at the humans, and
// `minSeekers` counts humans only (E-19).
import type { PlayState } from "../../run/state.ts";
import { seekerCount } from "../cast.ts";
import { liveCurses } from "../rules.ts";

export const EGG_PARTNER = "curse_egg_partner";

/** The egg is a team member from the cast until it is abandoned or killed. */
export function eggInPlay(state: PlayState): boolean {
  return liveCurses(state).some((c) =>
    c.defId === EGG_PARTNER && c.watch?.status !== "triggered"
  );
}

export function requirementSubjects(state: PlayState): number {
  return seekerCount(state) + (eggInPlay(state) ? 1 : 0);
}
