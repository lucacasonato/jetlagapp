// Invariants the simulator checks after every step (and a few at the end).
// A violation is a string; the runner collects them with the seed and step.
import { getQuestion } from "../catalog/questions.ts";
import { type GameEvent, gameVisibility } from "../events.ts";
import { tinyHomeBonus } from "../score/score.ts";
import { refold } from "../corrections/refold.ts";
import { deckVisibility, handLimit, handOverflow } from "../deck/state.ts";
import { clockStateOf } from "../game/state.ts";
import type { Id } from "../harness.ts";
import { runHiderClock } from "../run/machine.ts";
import {
  currentRun,
  isFinal,
  type PlayEvent,
  type PlayState,
  type RunPhase,
  type RunRecord,
} from "../run/state.ts";
import { NO_REVEALS, type RevealState, type Viewer } from "../visibility.ts";
import { hiderPoint } from "./generate.ts";
import type { World } from "./world.ts";

const cmp = Temporal.Instant.compare;

const NEXT_PHASES: Readonly<Record<RunPhase, readonly RunPhase[]>> = {
  planning: ["planning", "hiding_period", "aborted"],
  hiding_period: ["hiding_period", "seeking", "aborted"],
  seeking: ["seeking", "found_pending", "settlement", "aborted"],
  found_pending: ["found_pending", "seeking", "settlement", "aborted"],
  settlement: ["settlement", "scored"],
  scored: ["scored"],
  aborted: ["aborted"],
};

/** Allowed while the game clock is stopped. Everything else must wait. */
/** One step can fire several ticks, so any later phase is reachable. */
function reachable(
  from: RunPhase,
  to: RunPhase,
  seen = new Set<RunPhase>(),
): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return NEXT_PHASES[from].some((n) => reachable(n, to, seen));
}

const STOPPED_OK: ReadonlySet<string> = new Set([
  "hard_out",
  "game_day_end",
  "game_day_start_check",
  "score_finalize",
]);

/** Events no seeker-side viewer sees before the run is revealed (01 §9). */
const HIDDEN_FROM_SEEKERS: ReadonlySet<string> = new Set([
  "QuestionAnswerProvenance",
  "AnswerComputed",
  "TricksterLieUsed",
  "CurseSecretChosen",
  "SoothsayerPredicted",
  "SoothsayerResolved",
  "DeckReorderOpened",
  "DeckReordered",
  "DeckSearchOpened",
  "DuplicateAssigned",
]);

/** Strings that only a Trickster lie or a hider-only result carries. */
const LIE_MARKERS: readonly string[] = [
  "trickster_override",
  "tricksterInstance",
  "computedAnswer",
  "clientAnswerDiffered",
];

/** Public events that name a question of the catalog by design. */
const CATALOG_CARRIERS: ReadonlySet<string> = new Set([
  "QuestionAsked",
  "ThermometerStarted",
  "QuestionAutoResolved",
  "QuestionRandomized",
  "CurseTrapTriggered",
  "CurseCast",
]);

const ANSWERED_KEYS = [
  "answer",
  "late",
  "overdueSince",
  "publicProvenance",
  "questionId",
  "receivedAt",
].join();

const SEEKER_VIEWERS: readonly Viewer[] = [
  { class: "seeker_side" },
  { class: "spectator" },
];

export class Checker {
  readonly violations: string[] = [];
  #lastSeq = 0;
  #lastAt: Temporal.Instant | null = null;
  #phases = new Map<string, RunPhase>();
  #clocks = new Map<string, Temporal.Duration>();
  readonly #revealed = new Set<Id<"Run">>();
  #gameEnded = false;
  /** Per run: strings that must not reach a seeker view before the reveal. */
  readonly #secrets = new Map<string, Set<string>>();
  readonly #publicStations = new Map<string, Set<string>>();
  /** Per run: catalog ids the hider keeps secret (Gilded, Soothsayer). */
  readonly #catalogSecrets = new Map<string, Set<string>>();
  /** Addresses sent to the seekers (Post Office). */
  readonly #addresses = new Set<string>();
  /** Per question: the public provenance and the instance of a lie. */
  readonly #answered = new Map<string, string>();
  readonly #lies = new Map<string, string>();
  readonly #liesPerCurse = new Map<string, number>();
  /** Runs where Empty Mind has stopped the draws. */
  readonly #noDraws = new Set<string>();
  /** A correction was applied: it can undo what the rules refused. */
  #corrected = false;
  #step = 0;

  readonly w: World;

  constructor(w: World) {
    this.w = w;
  }

  #fail(what: string): void {
    if (this.violations.length < 20) {
      this.violations.push(`step ${this.#step}: ${what}`);
    }
  }

  afterStep(newEvents: readonly PlayEvent[]): void {
    this.#step++;
    const { w } = this;
    const state = w.sim.state;
    const now = w.clock.now();
    this.#events(newEvents, state);
    this.#runs(state, newEvents, now);
    this.#deadlines(state, now);
  }

  #events(events: readonly PlayEvent[], state: PlayState): void {
    const run = currentRun(state);
    if (run !== undefined) {
      const set = this.#secrets.get(run.id) ?? new Set<string>();
      set.add(`"lat":${hiderPoint(this.w, run).lat},`);
      this.#secrets.set(run.id, set);
    }
    for (const e of events) {
      if (e.seq !== this.#lastSeq + 1) {
        this.#fail(`seq ${e.seq} after ${this.#lastSeq}`);
      }
      this.#lastSeq = e.seq;
      if (this.#lastAt !== null && cmp(e.at, this.#lastAt) < 0) {
        this.#fail(`event ${e.seq} ${e.type} goes back in time`);
      }
      this.#lastAt = e.at;
      if (cmp(e.at, this.w.clock.now()) > 0) {
        this.#fail(`event ${e.seq} ${e.type} is in the future`);
      }
      this.#visibility(e);
      this.#expansion(e, state);
      if (e.type === "RunRevealed" && e.runId !== undefined) {
        this.#revealed.add(e.runId);
      }
      if (e.type === "GameEnded") this.#gameEnded = true;
    }
  }

  #visibility(e: PlayEvent): void {
    let stamped;
    try {
      stamped = gameVisibility.visibilityOf(
        e.type as GameEvent["type"],
        e.payload as never,
      );
    } catch {
      this.#fail(`no visibility rule for ${e.type}`);
      return;
    }
    if (stamped !== e.visibility) {
      this.#fail(`${e.type} stamped ${e.visibility}, rule says ${stamped}`);
    }
    if (e.type === "MoveStarted" && e.runId !== undefined) {
      const set = this.#publicStations.get(e.runId) ?? new Set<string>();
      set.add((e.payload as { originalStation: string }).originalStation);
      this.#publicStations.set(e.runId, set);
    }
    if (e.type === "TimeTrapPlaced" && e.runId !== undefined) {
      // The trapped station is public, and may be the hider's own (E-30).
      const set = this.#publicStations.get(e.runId) ?? new Set<string>();
      set.add((e.payload as { stationId: string }).stationId);
      this.#publicStations.set(e.runId, set);
    }
    if (e.type === "HiderStationDeclared" && e.runId !== undefined) {
      const id = (e.payload as { stationId: string }).stationId;
      const set = this.#secrets.get(e.runId) ?? new Set<string>();
      set.add(`"${id}"`);
      this.#secrets.set(e.runId, set);
    }
    const reveals: RevealState = {
      ...NO_REVEALS,
      revealedRuns: new Set(this.#revealed),
      gameEnded: this.#gameEnded,
    };
    const runRevealed = e.runId !== undefined && this.#revealed.has(e.runId);
    for (const viewer of SEEKER_VIEWERS) {
      const p = gameVisibility.project(e as GameEvent, viewer, reveals);
      if (p === null) continue;
      const mayBeFull = stamped === "public" ||
        (stamped === "seeker_side" && viewer.class === "seeker_side");
      if (!mayBeFull && p.view === "full") {
        this.#fail(`${e.type} (${stamped}) shown in full to ${viewer.class}`);
      }
      if (p.view === "revealed" && !runRevealed && !this.#gameEnded) {
        // Only the D6 exceptions that need no reveal state.
        if (p.revealedBy === "end_of_run" || p.revealedBy === "end_of_game") {
          this.#fail(`${e.type} revealed before the end`);
        }
        continue;
      }
      if (p.view === "revealed") continue;
      // The seekers' own wrong guess is theirs. `#expansion` checks that it
      // is not the hider's station.
      const text = e.type === "LongShotResolved"
        ? JSON.stringify({ ...(p.payload as object), guess: null })
        : JSON.stringify(p.payload) ?? "";
      if (Object.hasOwn(deckVisibility, e.type) && stamped !== "public") {
        const keys = Object.keys((p.payload ?? {}) as object);
        if (
          keys.some((k) =>
            k !== "handSize" && k !== "drawPileSize" &&
            !(e.type === "CardsRemovedFromRun" && k === "count")
          )
        ) {
          this.#fail(`${e.type} leaks ${keys.join(",")} to ${viewer.class}`);
        }
      }
      const secrets = e.runId === undefined
        ? undefined
        : this.#secrets.get(e.runId);
      const open = e.runId === undefined
        ? undefined
        : this.#publicStations.get(e.runId);
      for (const s of secrets ?? []) {
        if (open?.has(s.replaceAll('"', ""))) continue;
        if (text.includes(s) || text.includes(s.replace(/,$/, "}"))) {
          this.#fail(`${e.type} leaks ${s} to ${viewer.class}`);
        }
      }
    }
    if (e.type === "ResumePositionPinned") {
      const owner = (e.payload as { membershipId: Id<"Membership"> })
        .membershipId;
      for (
        const viewer of [
          { class: "hider_team" },
          { class: "seeker_side" },
          { class: "spectator" },
          { class: "user_private", membership: "nobody" as Id<"Membership"> },
        ] as Viewer[]
      ) {
        if (gameVisibility.project(e as GameEvent, viewer) !== null) {
          this.#fail(`resume position of ${owner} shown to ${viewer.class}`);
        }
      }
    }
  }

  /** Privacy and rules of the expansion cards, per event. */
  #expansion(e: PlayEvent, state: PlayState): void {
    const runId = e.runId;
    const revealedRun = runId !== undefined && this.#revealed.has(runId);
    const payload = e.payload as Record<string, unknown>;

    // What the hider keeps secret, from the moment it is chosen.
    if (runId !== undefined && !revealedRun) {
      let secret: string | null = null;
      if (e.type === "CurseSecretChosen" || e.type === "SoothsayerPredicted") {
        secret = String(payload["catalogId"]);
      }
      if (secret !== null) {
        const set = this.#catalogSecrets.get(runId) ?? new Set<string>();
        set.add(secret);
        this.#catalogSecrets.set(runId, set);
      }
    }
    if (e.type === "CurseHomeAddressShared") {
      this.#addresses.add(String(payload["address"]));
    }

    // Who may never see what, in every viewer class but the owner's.
    const hiderOnly = HIDDEN_FROM_SEEKERS.has(e.type);
    const reveals: RevealState = {
      ...NO_REVEALS,
      revealedRuns: new Set(this.#revealed),
      gameEnded: this.#gameEnded,
    };
    for (const viewer of SEEKER_VIEWERS) {
      const p = gameVisibility.project(e as GameEvent, viewer, reveals);
      if (p === null) continue;
      if (hiderOnly && p.view !== "revealed") {
        this.#fail(`${e.type} reaches ${viewer.class} before the reveal`);
      }
      if (p.view === "revealed") continue;
      const text = JSON.stringify(p.payload) ?? "";
      for (const marker of LIE_MARKERS) {
        if (text.includes(marker)) {
          this.#fail(`${e.type} shows ${marker} to ${viewer.class}`);
        }
      }
      if (
        e.type === "CurseCast" &&
        (text.includes('"secret":"') || text.includes('"predicted":"'))
      ) {
        this.#fail(`CurseCast shows a secret to ${viewer.class}`);
      }
      if (
        runId !== undefined && !CATALOG_CARRIERS.has(e.type) &&
        !this.#gameEnded
      ) {
        for (const id of this.#catalogSecrets.get(runId) ?? []) {
          if (text.includes(`"${id}"`)) {
            this.#fail(`${e.type} shows secret ${id} to ${viewer.class}`);
          }
        }
      }
      if (e.type === "QuestionRewardEarned") {
        const keys = Object.keys((p.payload ?? {}) as object);
        if (keys.some((k) => k !== "questionId")) {
          this.#fail(`QuestionRewardEarned shows ${keys} to ${viewer.class}`);
        }
      }
      if (e.type === "QuestionAnswered") {
        const keys = Object.keys((p.payload ?? {}) as object).sort().join();
        if (keys !== ANSWERED_KEYS) {
          this.#fail(`QuestionAnswered has the keys ${keys}`);
        }
      }
    }

    // The address goes to the seeker side and nowhere else.
    for (
      const viewer of [
        { class: "hider_team" },
        { class: "spectator" },
        { class: "user_private", membership: "nobody" as Id<"Membership"> },
      ] as Viewer[]
    ) {
      const p = gameVisibility.project(e as GameEvent, viewer, {
        ...NO_REVEALS,
        revealedRuns: new Set(this.#revealed),
        gameEnded: this.#gameEnded,
      });
      if (p === null) continue;
      const text = JSON.stringify(p.payload) ?? "";
      for (const address of this.#addresses) {
        if (text.includes(address)) {
          this.#fail(`${e.type} shows the home address to ${viewer.class}`);
        }
      }
    }

    // Trickster: a lie looks like the truth, and there is one.
    if (e.type === "QuestionAnswered") {
      this.#answered.set(
        String(payload["questionId"]),
        String(payload["publicProvenance"]),
      );
    }
    if (e.type === "QuestionAnswerProvenance") {
      const id = String(payload["questionId"]);
      if (payload["provenance"] === "trickster_override") {
        const curse = String(payload["tricksterInstance"]);
        this.#lies.set(id, curse);
        const n = (this.#liesPerCurse.get(curse) ?? 0) + 1;
        this.#liesPerCurse.set(curse, n);
        if (n > 1) this.#fail(`${curse} lied ${n} times`);
      }
    }
    if (
      e.type === "QuestionAnswered" || e.type === "QuestionAnswerProvenance"
    ) {
      const id = String(payload["questionId"]);
      if (this.#lies.has(id) && this.#answered.has(id)) {
        const run = state.runs.find((r) => r.id === runId);
        const q = run?.questions.find((x) => x.id === id);
        const shown = this.#answered.get(id);
        const expected = q === undefined
          ? shown
          : getQuestion(q.catalogId).answerSource === "human"
          ? "human"
          : "computed";
        if (shown !== expected) {
          this.#fail(`a lie shows ${shown}, the truth would show ${expected}`);
        }
      }
    }
    if (e.type === "QuestionAsked" && runId !== undefined) {
      // The marker is the same for every question of the window.
      const run = state.runs.find((r) => r.id === runId);
      // A randomized-away question and its replacement are one (§4.8).
      let id = String(payload["questionId"]);
      for (
        let up = payload["replacedQuestionId"];
        typeof up === "string";
        up = run?.questions.find((q) => q.id === up)?.replacedQuestionId
      ) {
        id = up;
      }
      const inWindow = (run?.curses.instances ?? []).some((c) =>
        c.special?.kind === "lie_allowance" && c.special.covered.includes(id)
      );
      const marked = payload["tricksterWindow"] != null;
      if (inWindow !== marked) {
        this.#fail(`question ${id} marker ${marked}, window ${inWindow}`);
      }
    }

    if (e.type === "CorrectionApplied") this.#corrected = true;

    // Empty Mind: from its cost on nothing is drawn, not even the next
    // step of a reward that was already planned (E-21).
    if (runId !== undefined) {
      if (
        e.type === "RewardModifierChanged" &&
        payload["modifier"] === "no_more_draws"
      ) {
        this.#noDraws.add(runId);
      }
      if (
        (e.type === "DrawOfferCreated" || e.type === "CardsDrawnDirect") &&
        this.#noDraws.has(runId)
      ) {
        this.#fail(`${e.type} after Empty Mind stopped the draws`);
      }
    }

    // A Duplicate that copied a curse spent itself: the copied card is not
    // the one in play (E-35).
    if (e.type === "DuplicatePlayed") {
      const copied = String(payload["copiedCardId"]);
      const run = state.runs.find((r) => r.id === runId);
      if (run?.deck.inPlay.some((c) => c.id === copied) === true) {
        this.#fail(`${copied} was copied and is in play`);
      }
    }

    // Long Shot: only a right guess shows the station.
    if (e.type === "LongShotResolved" && payload["outcome"] === "wrong") {
      const run = state.runs.find((r) => r.id === runId);
      if (run !== undefined && payload["guess"] === run.station) {
        this.#fail(`a wrong Long Shot guess is the station ${run.station}`);
      }
    }

    // Time traps: the value grows in whole steps and is paid once.
    if (e.type === "TimeTrapTriggered") {
      const value = payload["value"] as Temporal.Duration;
      if (value.sign < 0) this.#fail("a time trap paid less than nothing");
      const run = state.runs.find((r) => r.id === runId);
      const trap = run?.timeTraps.find((t) => t.id === payload["trapId"]);
      if (trap === undefined) {
        this.#fail(`trap ${String(payload["trapId"])} is not in the run`);
      } else {
        const n = value.total("second") / trap.step.total("second");
        if (Math.abs(n - Math.round(n)) > 1e-9) {
          this.#fail(`trap value ${value.toString()} is not whole steps`);
        }
      }
    }
  }

  #runs(
    state: PlayState,
    events: readonly PlayEvent[],
    now: Temporal.Instant,
  ): void {
    const corrected = events.some((e) =>
      e.type === "CorrectionApplied" || e.type === "ClockAdjusted" ||
      e.type === "RunScored" ||
      // A sniped run stops at the photo, which is before the verdict (E-32).
      e.type === "RunSniped"
    );
    for (const run of state.runs) {
      const before = this.#phases.get(run.id);
      if (before !== undefined && !reachable(before, run.phase)) {
        this.#fail(`${run.id} went ${before} -> ${run.phase}`);
      }
      this.#phases.set(run.id, run.phase);
      this.#deck(run, events);
      if (run.id !== currentRun(state)?.id && isFinal(run)) continue;
      const clock = runHiderClock(state, run, now);
      const last = this.#clocks.get(run.id);
      if (
        last !== undefined && !corrected &&
        Temporal.Duration.compare(clock, last) < 0
      ) {
        this.#fail(
          `hider clock of ${run.id} went back ${last.toString()} -> ${clock.toString()}`,
        );
      }
      this.#clocks.set(run.id, clock);
      if (run.phase === "scored" && handOverflow(run.deck) > 0) {
        this.#fail(`${run.id} scored with a hand over the limit`);
      }
    }
    for (const run of state.runs) {
      // Freewheeler and Urban Explorer are never live together (E-27), unless
      // a correction made it so; the Freewheeler then stops asking.
      const live = run.curses.instances.filter((c) => c.status === "active");
      const explorer = live.some((c) => c.rest?.kind === "no_ask_on_transit");
      const wheeler = live.some((c) =>
        c.constraint?.constraintId === "ask_on_moving_transit" &&
        c.constraint.remaining > 0
      );
      if (explorer && wheeler && !this.#corrected) {
        this.#fail(`${run.id} has Freewheeler and Urban Explorer together`);
      }
    }
    const open = state.runs.filter((r) => !isFinal(r)).length;
    if (open > 1) this.#fail(`${open} runs are open`);
  }

  #deck(run: RunRecord, events: readonly PlayEvent[]): void {
    const d = run.deck;
    const all = [
      ...d.drawPile,
      ...d.discardPile,
      ...d.removedFromRun,
      ...d.inPlay,
      ...d.hand,
      ...d.castNow,
      ...(d.offer?.revealed ?? []),
    ];
    if (all.length === 0 && run.phase === "planning") return;
    const expected = this.w.deck.entries.reduce((n, e) => n + e.count, 0);
    if (all.length !== expected) {
      this.#fail(`${run.id} holds ${all.length} cards, deck has ${expected}`);
    }
    if (new Set(all.map((c) => c.id)).size !== all.length) {
      this.#fail(`${run.id} has a duplicated card id`);
    }
    // A new offer opens only on a legal hand. A restored card (a correction)
    // may push the hand over the limit while an offer is open; the hider then
    // owes both, and picking or discarding settles it.
    if (
      d.offer !== null && handOverflow(d) > 0 &&
      events.some((e) => e.type === "DrawOfferCreated" && e.runId === run.id)
    ) {
      this.#fail(`${run.id} has an open offer with the hand over the limit`);
    }
    const limit = handLimit(d);
    if (limit !== "unlimited" && limit < 1) this.#fail("hand limit below 1");
  }

  #deadlines(state: PlayState, now: Temporal.Instant): void {
    const stopped = state.game.status === "in_progress" &&
      clockStateOf(state.game) !== "active";
    const deadlines = this.w.machine.nextDeadlines(state);
    for (const d of deadlines) {
      if (cmp(d.at, now) < 0) {
        this.#fail(`deadline ${d.kind} is in the past (${d.at.toString()})`);
      }
      if (stopped && !STOPPED_OK.has(d.kind)) {
        this.#fail(`deadline ${d.kind} runs while the game clock is stopped`);
      }
    }
    if (state.game.status !== "in_progress") {
      const live = deadlines.filter((d) =>
        !STOPPED_OK.has(d.kind) && d.kind !== "settlement_auto"
      );
      if (live.length > 0) {
        this.#fail(`deadline ${live[0]!.kind} after the game ended`);
      }
    }
  }

  /** Scoring of the expansion cards, and how a run ended. */
  #expansionScores(live: PlayState, events: readonly PlayEvent[]): void {
    const fail = (what: string) => this.#fail(what);
    const corrected = events.some((e) =>
      e.type === "CorrectionApplied" || e.type === "ClockAdjusted"
    );
    for (const run of live.runs) {
      // Tiny Home and Prosperous Home: the factors multiply, in order.
      let factor = 1;
      for (const [i, zone] of run.zones.entries()) {
        const step = ZONE_FACTOR[zone.cause];
        if (step !== undefined) factor *= step;
        if (zone.cause === "hiding_period_end") factor = 1;
        if (zone.cause === "correction") continue;
        if (Math.abs(zone.radiusFactor - factor) > 1e-9) {
          fail(
            `${run.id} zone ${i} (${zone.cause}) has factor ${zone.radiusFactor}, expected ${factor}`,
          );
        }
      }
      const casts = (defId: string) =>
        events.filter((e) =>
          e.runId === run.id && e.type === "CurseCast" &&
          (e.payload as { defId: string }).defId === defId
        ).length;
      for (
        const [defId, cause] of [
          ["x_curse_tiny_home", "tiny_home"],
          ["x_curse_prosperous_home", "prosperous_home"],
        ] as const
      ) {
        const zones = run.zones.filter((z) => z.cause === cause).length;
        if (!corrected && zones !== casts(defId)) {
          fail(
            `${run.id} has ${zones} ${cause} zones for ${casts(defId)} casts`,
          );
        }
      }

      // Seventh Seal: one award per cast, each the hider clock of its cast.
      const seals = ofRun(events, run.id, "BonusAwarded").filter((e) =>
        (e.payload as { source: { kind: string } }).source.kind ===
          "seventh_seal"
      );
      if (!corrected && seals.length !== casts("x_curse_seventh_seal")) {
        fail(
          `${run.id} has ${seals.length} seal awards for ${
            casts("x_curse_seventh_seal")
          } casts`,
        );
      }
      let last = Temporal.Duration.from("PT0S");
      for (const e of seals) {
        const amount = (e.payload as { amount: Temporal.Duration }).amount;
        if (!corrected && Temporal.Duration.compare(amount, last) < 0) {
          fail(
            `${run.id} seal award ${amount.toString()} < ${last.toString()}`,
          );
        }
        last = amount;
      }

      // The hand bonus is the cards times the Tiny Home factor.
      const score = run.scoring.score;
      if (run.phase === "scored" && score !== null) {
        const tinies = run.zones.filter((z) => z.cause === "tiny_home").length;
        const want = 1 + tinyHomeBonus() * tinies;
        if (Math.abs(score.tinyMultiplier - want) > 1e-9) {
          fail(
            `${run.id} multiplier ${score.tinyMultiplier}, expected ${want}`,
          );
        }
        const cards = score.handFixed.add(score.handPct).add(score.duplicate);
        const gap = Math.abs(
          cards.total("second") * score.tinyMultiplier -
            score.handBonus.total("second"),
        );
        if (gap >= 1) fail(`${run.id} hand bonus is off by ${gap}s`);
        if (
          !corrected &&
          Temporal.Duration.compare(last, score.hiderClock) > 0
        ) {
          fail(`${run.id} seal award is more than the hider clock`);
        }
      }

      // Time traps: paid once, at the value the event froze.
      const paid = ofRun(events, run.id, "BonusAwarded").filter((e) =>
        (e.payload as { source: { kind: string } }).source.kind === "time_trap"
      );
      const triggered = ofRun(events, run.id, "TimeTrapTriggered");
      if (!corrected && paid.length > triggered.length) {
        fail(`${run.id} paid ${paid.length} traps, ${triggered.length} fired`);
      }
      const ids = triggered.map((e) =>
        (e.payload as { trapId: string }).trapId
      );
      if (new Set(ids).size !== ids.length) {
        fail(`${run.id} a trap fired twice`);
      }

      // A sniped run: the photo, the verdict, then the end, with no claim.
      if (run.endReason === "sniped") {
        const sniped = ofRun(events, run.id, "RunSniped");
        const confirmed = ofRun(events, run.id, "HiderFoundConfirmed");
        if (sniped.length !== 1) {
          fail(`${run.id} sniped ${sniped.length} times`);
        }
        const [hit] = sniped;
        if (hit !== undefined) {
          const curseId = (hit.payload as { curseId: string }).curseId;
          const caught = ofRun(events, run.id, "SniperResolved").some((e) =>
            (e.payload as { curseId: string; outcome: string }).curseId ===
              curseId &&
            (e.payload as { outcome: string }).outcome === "caught"
          );
          if (!caught) fail(`${run.id} sniped with no caught verdict`);
          const photo = ofRun(events, run.id, "SniperPhotoSubmitted").find((
            e,
          ) => (e.payload as { curseId: string }).curseId === curseId);
          if (photo === undefined) fail(`${run.id} sniped with no photo`);
          const stoppedAt = (hit.payload as { stoppedAt: Temporal.Instant })
            .stoppedAt;
          if (Temporal.Instant.compare(stoppedAt, hit.at) > 0) {
            fail(`${run.id} sniped clock stops after the verdict`);
          }
          if (
            !corrected && run.stoppedAt !== null &&
            Temporal.Instant.compare(run.stoppedAt, stoppedAt) !== 0
          ) {
            fail(`${run.id} stopped at ${run.stoppedAt.toString()}`);
          }
          const later = events.filter((e) =>
            e.runId === run.id && e.seq > hit.seq &&
            (e.type === "QuestionAsked" || e.type === "CurseCast")
          );
          if (later.length > 0) fail(`${run.id} plays on after being sniped`);
        }
        if (confirmed.length > 0 && sniped.length > 0) {
          // A claim before the snipe is allowed; one after it is not.
          const after = confirmed.filter((e) => e.seq > sniped[0]!.seq);
          if (after.length > 0) fail(`${run.id} is found after being sniped`);
        }
      }
    }
  }

  /** Checks that need the whole stream. */
  finish(): void {
    const { w } = this;
    const live = w.sim.state;
    const events = w.sim.events;
    const replayed = refold(w.machine, w.initial, events);
    const a = JSON.stringify(live);
    const b = JSON.stringify(replayed);
    if (a !== b) this.#fail(`replay differs at ${firstDiff(live, replayed)}`);

    for (const run of live.runs) {
      const score = run.scoring.score;
      if (run.phase !== "scored") continue;
      if (score === null) {
        this.#fail(`${run.id} is scored without a score`);
        continue;
      }
      const scored = events.filter((e) =>
        e.type === "RunScored" && e.runId === run.id
      ) as Extract<PlayEvent, { type: "RunScored" }>[];
      const last = scored.at(-1);
      const sameScore = last !== undefined &&
        JSON.stringify({ ...last.payload.score, finalizedAt: null }) ===
          JSON.stringify({ ...score, finalizedAt: null });
      if (!sameScore) {
        this.#fail(`${run.id} score differs from its last RunScored`);
      }
      const base = score.hiderClock.add(score.seventhSeal);
      if (Temporal.Duration.compare(base, score.base) !== 0) {
        this.#fail(`${run.id} base is not H + S`);
      }
      const sum = score.base.add(score.handBonus).add(score.awards);
      const gap = Math.abs(
        sum.total("second") - score.total.total("second"),
      );
      if (gap >= 1) this.#fail(`${run.id} total is off by ${gap}s`);
      if (score.total.sign < 0) this.#fail(`${run.id} total is negative`);
      const clock = runHiderClock(live, run, w.clock.now());
      if (Temporal.Duration.compare(clock, score.hiderClock) !== 0) {
        this.#fail(
          `${run.id} scored clock ${score.hiderClock.toString()} differs from ${clock.toString()}`,
        );
      }
    }
    this.#expansionScores(live, events);
    if (
      live.game.status === "completed" &&
      live.game.endReason === "all_runs_complete"
    ) {
      const total = live.game.hidingOrder.length * live.settings.rotations;
      if (live.runs.length !== total || !live.runs.every(isFinal)) {
        this.#fail(`completed with ${live.runs.length}/${total} runs`);
      }
    }
    for (const [seq, id] of Object.entries(live.corrections.superseded)) {
      const target = events.find((e) => e.seq === Number(seq));
      if (target === undefined) this.#fail(`${id} supersedes missing ${seq}`);
    }
  }
}

const ZONE_FACTOR: Readonly<Record<string, number>> = {
  tiny_home: 0.5,
  prosperous_home: 1.5,
};

/** The same run's events of a type. */
const ofRun = (events: readonly PlayEvent[], runId: string, type: string) =>
  events.filter((e) => e.runId === runId && e.type === type);

function firstDiff(a: unknown, b: unknown, path = "$"): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return "";
  if (
    typeof a !== "object" || typeof b !== "object" || a === null || b === null
  ) {
    return path;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = firstDiff(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
      `${path}.${k}`,
    );
    if (d !== "") return d;
  }
  return path;
}
