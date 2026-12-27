// What the Games tab view takes (V2-17): rows and cards ready to draw. The
// controller (`lib/controllers/games-home.ts`) makes them from the rooms the
// api lists, and `live-games.ts` adds what only a game knows.
import type { MsgRef, PlayerView, RunClockState, UserText } from "@jetlag/ui";

/** An upcoming or past game: one row of a grouped list. */
export interface HomeRow {
  /** The room's id, the key of the row. */
  readonly id: string;
  /** Where the row goes when it is pressed. */
  readonly href: string;
  readonly title: UserText;
  /** Two letters for the badge at the start of the row. */
  readonly badge: string;
  /** "Sat, Jan 16, 9:00 AM · Medium · 3 players". */
  readonly subtitle: MsgRef;
  /** At most three. */
  readonly players: readonly PlayerView[];
  /** Players beyond the ones drawn. */
  readonly more: number;
}

/** A game that is running. */
export interface LiveCard {
  readonly id: string;
  readonly href: string;
  readonly name: UserText;
}

/** What only the game itself knows about a live card. */
export interface LiveFacts {
  readonly role: "hider" | "seeker" | "spectator";
  readonly phase:
    | "hidingPeriod"
    | "betweenRuns"
    | "seeking"
    | "endGame"
    | "paused"
    | "move";
  /** The hiding period's end, while it runs. */
  readonly hiding?: {
    readonly deadline: Temporal.Instant;
    /** Set while the game clock is stopped: what is left. */
    readonly remainingAtPause?: Temporal.Duration | undefined;
  } | undefined;
  readonly next?: {
    readonly deadline: Temporal.Instant;
    /** Set while the game clock is stopped: what is left. */
    readonly remainingAtPause?: Temporal.Duration | undefined;
  } | undefined;
  /** The Move window's end, while one is open: the hider is moving, the seekers frozen. */
  readonly move?: {
    readonly deadline: Temporal.Instant;
    /** Set while the game clock is stopped: what is left. */
    readonly remainingAtPause?: Temporal.Duration | undefined;
  } | undefined;
  /** The hider's running time, once seeking has started. */
  readonly clock?: {
    readonly state: RunClockState;
    readonly elapsed: Temporal.Duration;
    readonly runningSince?: Temporal.Instant | undefined;
  } | undefined;
}

export interface HomeView {
  readonly live: readonly LiveCard[];
  readonly upcoming: readonly HomeRow[];
  readonly past: readonly HomeRow[];
  /**
   * Creating a room needs the base game: `open` when it is unlocked, `locked`
   * when it is known not to be, `hidden` while that is not known (reading, or
   * offline with nothing kept): the action is neither offered nor locked.
   */
  readonly create: "open" | "locked" | "hidden";
  /** The rooms could not be read: say so in place of the list. */
  readonly failed?: boolean;
}
