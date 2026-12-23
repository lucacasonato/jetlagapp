// Curse of the Sniper (RULES-11c; 01 §5.5.2, §2.4).
//
// The hider sends a photo of the seekers at the cast. The seekers then have
// the card's window (60 s of game clock) to photograph the hider. The hider
// confirms or rejects the photo. A confirmed photo ends the run as sniped,
// with the hider clock stopped when the photo was taken. A rejected photo, or
// no photo in time, gives the hider five cards and an unlimited hand.
import { cardDef } from "../catalog/all-cards.ts";
import type { Deadline, Rejection } from "../harness.ts";
import type { MembershipId } from "../game/state.ts";
import { CLAIM_AUTO_CONFIRM } from "../run/constants.ts";
import type { PlayState } from "../run/state.ts";
import type { Emit } from "./expansion.ts";
import { liveCurses, timerEnd } from "./rules.ts";
import { type SniperOutcome, specialOfKind } from "./special.ts";
import type { CurseEvidence, CurseId, CurseInstance } from "./state.ts";

const cmp = Temporal.Instant.compare;

const no = (code: string): Rejection => ({ code });

type SniperState = NonNullable<ReturnType<typeof sniperOf>>;

function sniperOf(c: CurseInstance) {
  return specialOfKind(c, "sniper");
}

function find(acc: Emit, id: CurseId): CurseInstance | undefined {
  return acc.run.curses.instances.find((x) => x.id === id);
}

/** When the photo window runs out, or `null` while the game clock is stopped. */
export const photoWindowEnd = (
  state: PlayState,
  s: SniperState,
): Temporal.Instant | null =>
  timerEnd(state, "reply_window", {
    startedAt: s.window.startedAt,
    duration: s.window.duration.add(s.extension),
  });

/** When an unanswered photo counts as confirmed, or `null` while the clock is stopped. */
export const verdictEnd = (
  state: PlayState,
  s: SniperState,
): Temporal.Instant | null =>
  s.photo === null ? null : timerEnd(state, "claim_auto_confirm", {
    startedAt: s.photo.receivedAt,
    duration: CLAIM_AUTO_CONFIRM.add(s.photo.graceExtension),
  });

/** A seeker uploaded the photo of the hider. */
export function submitSniperPhoto(
  acc: Emit,
  who: MembershipId,
  payload: {
    curseId: CurseId;
    capturedAt: Temporal.Instant;
    evidence: readonly CurseEvidence[];
  },
): Rejection | null {
  const c = find(acc, payload.curseId);
  if (c === undefined || c.status !== "active") {
    return no("error.unknown_curse");
  }
  const s = sniperOf(c);
  if (s === undefined) return no("error.curse_not_sniper");
  if (s.outcome !== null) return no("error.sniper_resolved");
  if (s.photo !== null) return no("error.sniper_photo_sent");
  const end = photoWindowEnd(acc.state, s);
  if (end !== null && cmp(end, acc.ctx.now) <= 0) {
    return no("error.sniper_window_closed");
  }
  if (!payload.evidence.some((e) => e.kind === "photo")) {
    return no("error.sniper_photo_required");
  }
  // The clock stops when the photo was taken, not when it arrived. A device
  // clock that is off cannot put it before the curse or in the future.
  const from = s.window.startedAt;
  const to = acc.ctx.now;
  const at = cmp(payload.capturedAt, from) < 0
    ? from
    : cmp(payload.capturedAt, to) > 0
    ? to
    : payload.capturedAt;
  acc.curse("SniperPhotoSubmitted", {
    curseId: c.id,
    by: who,
    capturedAt: at,
    evidence: payload.evidence,
  } as never);
  return null;
}

/** The hider's verdict on the photo. */
export function judgeSniperPhoto(
  acc: Emit,
  who: MembershipId,
  curseId: CurseId,
  confirm: boolean,
): Rejection | null {
  const c = find(acc, curseId);
  if (c === undefined || c.status !== "active") {
    return no("error.unknown_curse");
  }
  const s = sniperOf(c);
  if (s === undefined) return no("error.curse_not_sniper");
  if (s.outcome !== null) return no("error.sniper_resolved");
  if (s.photo === null) return no("error.sniper_no_photo");
  resolve(acc, c, confirm ? "caught" : "rejected", who);
  return null;
}

/** The photo window ran out with no photo. */
export function sniperTimeout(acc: Emit, c: CurseInstance): void {
  const s = sniperOf(c);
  if (s === undefined || s.outcome !== null || s.photo !== null) return;
  resolve(acc, c, "timeout", null);
}

/** The hider did not answer: the photo stands, as a found claim would. */
export function sniperAutoConfirm(acc: Emit, c: CurseInstance): void {
  const s = sniperOf(c);
  if (s === undefined || s.outcome !== null || s.photo === null) return;
  resolve(acc, c, "caught", null);
}

function resolve(
  acc: Emit,
  c: CurseInstance,
  outcome: SniperOutcome,
  by: MembershipId | null,
): void {
  const photo = sniperOf(c)?.photo ?? null;
  acc.curse("SniperResolved", { curseId: c.id, outcome, by } as never);
  if (outcome === "caught") {
    acc.runEvent("RunSniped", {
      curseId: c.id,
      by: photo!.by,
      stoppedAt: photo!.capturedAt,
    });
    acc.settle(c.id, "cleared");
    return;
  }
  // The failure reward: the card's draw and its unlimited hand.
  const def = cardDef(c.defId);
  for (const e of def?.effects ?? []) {
    if (e.type === "hand_limit" && e.unlimited === true) {
      acc.deck(
        "ChangeHandLimit",
        { unlimited: true, cause: c.defId },
        "system",
      );
    }
  }
  for (const e of def?.effects ?? []) {
    // Empty Mind's cost stops this draw as it stops every other (01 §6.4).
    if (e.type === "draw" && !acc.run.deck.modifiers.noMoreDraws) {
      acc.deck("GrantDraw", {
        source: { kind: "sniper_fail", curseId: c.id },
        draw: e.draw,
        keep: e.keep,
      }, "system");
    }
  }
  acc.settle(c.id, "applied");
}

// ---------------------------------------------------------------------------
// Timers

export interface SniperDeadline extends Deadline {
  curseId: CurseId;
  kind: "sniper_photo_expiry" | "sniper_verdict_expiry";
}

export function sniperDeadlines(state: PlayState): SniperDeadline[] {
  const out: SniperDeadline[] = [];
  for (const c of liveCurses(state)) {
    const s = sniperOf(c);
    if (s === undefined || s.outcome !== null) continue;
    if (s.photo === null) {
      const at = photoWindowEnd(state, s);
      if (at !== null) {
        out.push({ at, kind: "sniper_photo_expiry", curseId: c.id });
      }
    } else {
      const at = verdictEnd(state, s);
      if (at !== null) {
        out.push({ at, kind: "sniper_verdict_expiry", curseId: c.id });
      }
    }
  }
  return out;
}

/**
 * Outage grace (PLAN R15): the photo is uploaded and judged in the app, so
 * both deadlines move.
 */
export function sniperGrace(
  state: PlayState,
  outage: { from: Temporal.Instant; to: Temporal.Instant },
): {
  curseId: CurseId;
  target: "photo" | "verdict";
  extendBy: Temporal.Duration;
}[] {
  const out: {
    curseId: CurseId;
    target: "photo" | "verdict";
    extendBy: Temporal.Duration;
  }[] = [];
  for (const d of sniperDeadlines(state)) {
    if (cmp(d.at, outage.from) >= 0 && cmp(d.at, outage.to) <= 0) {
      out.push({
        curseId: d.curseId,
        target: d.kind === "sniper_photo_expiry" ? "photo" : "verdict",
        extendBy: outage.from.until(outage.to),
      });
    }
  }
  return out;
}
