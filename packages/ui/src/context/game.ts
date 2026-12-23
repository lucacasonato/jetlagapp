import { getContext, setContext } from "svelte";
import type { Size, UnitSystem } from "@jetlag/rules";
import type { TimeZoneId } from "@jetlag/time";

// Game-scoped settings every game component reads (04 §5.1). The unit system
// (V2-2) and the time zone (V2-4) are game settings: no component takes a
// per-user unit or zone inside a game. Outside a game the context is absent
// and the locale and the device zone apply.

export type ViewerRole = "hider" | "seeker" | "spectator";

export interface GameContext {
  readonly units: UnitSystem;
  /** The room's IANA time zone. */
  readonly timeZone: TimeZoneId;
  readonly size: Size;
  /** Whether the expansion pack is on in this game. */
  readonly expansion: boolean;
  /** The pinned player-map version. */
  readonly mapVersion: string;
  readonly viewerRole: ViewerRole;
}

const KEY = Symbol("jetlag.game");

export function setGameContext(value: GameContext): void {
  setContext(KEY, value);
}

/** The game context, or `undefined` outside a game. */
export function getGameContext(): GameContext | undefined {
  return getContext<GameContext | undefined>(KEY);
}

/** For game components: throws when there is no game. */
export function requireGameContext(): GameContext {
  const value = getGameContext();
  if (value === undefined) {
    throw new Error(
      "No game context: wrap the component in a GameContextProvider.",
    );
  }
  return value;
}
