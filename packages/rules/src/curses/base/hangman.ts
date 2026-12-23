// Curse of the Hidden Hangman (01 §5.5 #4, §3.5).
//
// The game is played outside the app and its outcomes are logged (01 §5.5:
// "manual outcome logging"). The in-app word, guesses and 30 s reply window
// are the optional v1.x mini-game (03, open question 19).
// TODO(hangman-in-app): HangmanGuess / Reply, the server-only word and the
// dictionary check, when the mini-game is built.
//
// - A win is an ordinary clear claim that the hider confirms.
// - A lost game is logged by either side and starts the cooldown between
//   challenges (the gate's attempt cooldown, 10 minutes).
// - The last allowed loss (S1/M2/L3) starts the final wait instead. The curse
//   clears when it runs out.
// - The hider admitting a missed reply clears the curse at once.
import type { CardDef } from "../../catalog/card-schema.ts";
import type { Rejection } from "../../harness.ts";
import type { PlayState } from "../../run/state.ts";
import type { BySize, Size } from "../../units.ts";
import { cooldownRunning, timerEnd } from "../rules.ts";
import type { CurseInstance, HangmanState } from "../state.ts";

const no = (code: string, params?: Rejection["params"]): Rejection =>
  params === undefined ? { code } : { code, params };

/** Cooldown key of the wait after the last allowed loss. */
export const FINAL_WAIT = "final_wait";

export function initialHangman(def: CardDef, size: Size): HangmanState | null {
  if (!def.effects.some((e) => e.type === "subgame" && e.kind === "hangman")) {
    return null;
  }
  const p = def.params;
  return {
    kind: "hangman",
    losses: 0,
    limit: (p?.["lossesToClear"] as BySize<number>)[size],
    finalWait: p?.["finalWait"] as Temporal.Duration,
  };
}

export const isHangman = (c: CurseInstance): boolean =>
  c.subgame?.kind === "hangman";

export type HangmanPlan =
  | {
    kind: "loss";
    /** Total losses after this one. */
    losses: number;
    cooldown: { key: string; duration: Temporal.Duration };
  }
  | { kind: "clear" };

/** What a logged result does. The caller turns the plan into events. */
export function planHangmanResult(
  state: PlayState,
  c: CurseInstance,
  side: "hider_team" | "seeker_side",
  result: "seekers_lost" | "hider_missed_reply",
  now: Temporal.Instant,
): HangmanPlan | Rejection {
  const h = c.subgame;
  const g = c.gate;
  if (h?.kind !== "hangman" || g === null) return no("error.curse_not_hangman");
  if (g.status === "cleared") return no("error.curse_gate_cleared");
  if (result === "hider_missed_reply") {
    return side === "hider_team"
      ? { kind: "clear" }
      : no("error.not_hider_team");
  }
  if (g.status === "claimed") return no("error.curse_claim_open");
  if (cooldownRunning(state, c, FINAL_WAIT, now)) {
    return no("error.curse_hangman_final_wait");
  }
  if (cooldownRunning(state, c, "attempt", now)) {
    return no("error.curse_cooldown_active", { key: "attempt" });
  }
  const losses = h.losses + 1;
  return losses >= h.limit
    ? {
      kind: "loss",
      losses,
      cooldown: { key: FINAL_WAIT, duration: h.finalWait },
    }
    : {
      kind: "loss",
      losses,
      cooldown: {
        key: "attempt",
        duration: g.attemptCooldown ?? Temporal.Duration.from("PT0S"),
      },
    };
}

/** When the final wait ends and clears the curse, if one is running. */
export function finalWaitEnd(
  state: PlayState,
  c: CurseInstance,
): Temporal.Instant | null {
  if (c.subgame?.kind !== "hangman") return null;
  if (c.gate === null || c.gate.status === "cleared") return null;
  const k = c.cooldowns.find((x) => x.key === FINAL_WAIT);
  return k === undefined ? null : timerEnd(state, "curse_cooldown", k.timer);
}
