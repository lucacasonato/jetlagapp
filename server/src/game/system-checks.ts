// The system intents that follow a position (05 §2.5, 01 §2.4, §4.7). A fix
// is no event, so the actor cannot ask for these itself: the location
// pipeline calls `onFix` after it kept a batch, and this decides whether the
// rules are owed one of
//   - `DetectEndGame`, when a seeker has been inside the hiding zone and off
//     transit long enough (the rules own the debounce), and
//   - `CheckAssertedAnswer`, when the hider's anchor sends the first fresh fix
//     after an answer that was asserted for want of one.
//
// An intent the machine refuses writes nothing, but the actor records the
// refusal under the intent id. So an id names the attempt (the fix it is
// made from), and an intent is only sent when its conditions look met.
import {
  activeRun,
  ASSERTED_CHECK_WINDOW,
  currentZone,
  type GeoFix,
  isFixUsable,
  type MembershipId,
  type PlayIntent,
  type PlayState,
  sideOf,
} from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import type { Logger } from "../log.ts";
import type { PlayGameDirectory } from "./api.ts";

/** What the geo engine says about the seekers' tracks. */
export interface EndGameReading {
  seekerId: string;
  offTransitFor: Temporal.Duration;
  /** The streak is long enough for the rules. */
  ready: boolean;
}

export interface SystemChecksOptions {
  games: PlayGameDirectory;
  clock: Clock;
  logger?: Logger | undefined;
  /** The geo engine's reading for a game at `now`, or `undefined` without a map. */
  endGame(
    gameId: string,
    state: PlayState,
    now: Temporal.Instant,
  ): EndGameReading | undefined;
  /** The hider anchor's latest fix, whatever its age. */
  hiderFix(gameId: string, state: PlayState): GeoFix | null;
  /** How often the seekers' tracks are read for a game. Default 5 s. */
  endGameEvery?: Temporal.Duration;
}

const DEFAULT_EVERY = Temporal.Duration.from({ seconds: 5 });

export class SystemChecks {
  readonly #o: SystemChecksOptions;
  readonly #chain = new Map<string, Promise<void>>();
  readonly #lastReading = new Map<string, Temporal.Instant>();

  constructor(options: SystemChecksOptions) {
    this.#o = options;
  }

  /**
   * A batch of `membership` was kept. Never throws and does not wait: a check
   * that fails is logged, and the next fix tries again. Checks of one game run
   * one after the other.
   */
  onFix(gameId: string, membership: string): void {
    const before = this.#chain.get(gameId) ?? Promise.resolve();
    const next = before.then(() => this.#check(gameId, membership)).catch(
      (error) => {
        this.#o.logger?.warn("game.system_check_failed", {
          gameId,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      },
    ).finally(() => {
      if (this.#chain.get(gameId) === next) this.#chain.delete(gameId);
    });
    this.#chain.set(gameId, next);
  }

  /** Resolves when the checks started so far are done. For tests. */
  async settled(): Promise<void> {
    while (this.#chain.size > 0) await Promise.all([...this.#chain.values()]);
  }

  async #check(gameId: string, membership: string): Promise<void> {
    const game = await this.#o.games.game(gameId);
    if (game === undefined) return;
    const state = game.state();
    const run = activeRun(state);
    if (run === undefined) return;
    const member = state.game.config.roster.members.find((m) =>
      m.id === membership
    );
    if (member === undefined || member.role !== "player") return;

    if (member.id === run.anchor) {
      await this.#assertedAnswers(gameId, game, state);
    } else if (sideOf(state.game, member) === "seeker_side") {
      await this.#endGame(gameId, game, state);
    }
  }

  async #endGame(
    gameId: string,
    game: NonNullable<Awaited<ReturnType<PlayGameDirectory["game"]>>>,
    state: PlayState,
  ): Promise<void> {
    const run = activeRun(state);
    if (
      run === undefined || run.phase !== "seeking" || run.endGame !== null ||
      currentZone(run) === undefined
    ) return;
    const now = this.#o.clock.now();
    const last = this.#lastReading.get(gameId);
    const every = this.#o.endGameEvery ?? DEFAULT_EVERY;
    if (
      last !== undefined &&
      Temporal.Duration.compare(now.since(last), every) < 0
    ) return;
    this.#lastReading.set(gameId, now);

    const reading = this.#o.endGame(gameId, state, now);
    if (reading === undefined || !reading.ready) return;
    // The spot is the anchor's position now, for the hider to correct later.
    const fix = this.#o.hiderFix(gameId, state);
    const spot = fix !== null && isFixUsable(fix, now)
      ? { lat: fix.lat, lon: fix.lon }
      : null;
    const result = await game.submit({
      intent: {
        type: "DetectEndGame",
        payload: {
          seekerId: reading.seekerId as MembershipId,
          offTransitFor: reading.offTransitFor,
          hidingSpot: spot,
        },
        intentId: `system:end_game:${run.id}:${now.toString()}`,
      } as PlayIntent,
      userId: null,
      actor: "system",
      receivedAt: now,
    });
    if (result.ok) {
      this.#o.logger?.info("game.end_game_detected", { gameId });
    }
  }

  async #assertedAnswers(
    gameId: string,
    game: NonNullable<Awaited<ReturnType<PlayGameDirectory["game"]>>>,
    state: PlayState,
  ): Promise<void> {
    const run = activeRun(state);
    if (run === undefined) return;
    const now = this.#o.clock.now();
    const fix = this.#o.hiderFix(gameId, state);
    if (fix === null || !isFixUsable(fix, now)) return;
    for (const q of run.questions) {
      const sent = q.answer;
      if (
        sent === null || sent.provenance !== "asserted_location_unavailable" ||
        q.assertedChecked
      ) continue;
      if (
        Temporal.Duration.compare(
          now.since(sent.receivedAt),
          ASSERTED_CHECK_WINDOW,
        ) > 0
      ) continue;
      // The next fresh fix after the answer, not one from before it.
      if (Temporal.Instant.compare(fix.fixAt, sent.receivedAt) < 0) continue;
      await game.submit({
        intent: {
          type: "CheckAssertedAnswer",
          payload: { questionId: q.id, hiderFix: fix },
          intentId: `system:asserted:${q.id}:${fix.fixAt.toString()}`,
        } as PlayIntent,
        userId: null,
        actor: "system",
        receivedAt: now,
      });
    }
  }
}
