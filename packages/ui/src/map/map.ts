// Types and small helpers of the map components (04 §5.7). The renderer and
// the data builders are in `@jetlag/map`; this is what the components share.

import type {
  BenchmarkResult,
  CameraState,
  CameraTarget,
  MapLayerId,
  MapTheme,
  PlayerGroup,
  PlayerRole,
  Position,
} from "@jetlag/map";
import type { ThemeName } from "../context/theme.ts";

/** Where the basemap comes from. */
export const MAP_SOURCES = ["online", "offlinePack", "offlineNoPack"] as const;
export type MapSource = (typeof MAP_SOURCES)[number];

/** The loading state of a map view. */
export const MAP_STATES = ["loading", "ready", "error"] as const;
export type MapState = (typeof MAP_STATES)[number];

/**
 * One player on the map. The list is already filtered for the viewer: the map
 * never decides who may see whom (D6).
 */
export interface MapPlayer {
  readonly id: string;
  /** The player's name, user text. */
  readonly name: string;
  readonly role: PlayerRole;
  /** Which toggle the player belongs to. */
  readonly group: PlayerGroup;
  readonly position: Position;
  /** Degrees clockwise from north. */
  readonly heading?: number | undefined;
  /** Horizontal accuracy in metres. */
  readonly accuracyM?: number | undefined;
  /** When the fix was taken (device time corrected to server time). */
  readonly fixAt: Temporal.Instant;
}

/** What a screen can ask of a map view. */
export interface MapHandle {
  zoomIn(): void;
  zoomOut(): void;
  resetNorth(): void;
  /** Frames the whole game area. */
  fit(): void;
  moveTo(target: CameraTarget, animate?: boolean): void;
  camera(): CameraState;
  /** Resolves when the map has drawn everything it has loaded. */
  idle(): Promise<void>;
  /** Pans and zooms for a while and reports the frame rate (spike S1). */
  benchmark(durationMs: number): Promise<BenchmarkResult>;
}

/** The controls a map can offer (04 §5.7 `MapControls`). */
export const MAP_CONTROLS = [
  "zoom",
  "locate",
  "compass",
  "fit",
  "layers",
  "legend",
  /** Opens the seekers' drawing tools. Never in a look's defaults: a screen adds it. */
  "annotate",
] as const;
export type MapControl = (typeof MAP_CONTROLS)[number];

export type { MapLayerId };

/** The first letter shown on a marker: one grapheme, upper case. */
export function playerInitial(name: string): string {
  const first = [...new Intl.Segmenter(undefined, { granularity: "grapheme" })
    .segment(name.trim())][0]?.segment;
  return (first ?? "").toLocaleUpperCase();
}

/** The theme a map draws in. `system` follows the operating system. */
export function mapTheme(theme: ThemeName, systemDark: boolean): MapTheme {
  if (theme === "system") return systemDark ? "dark" : "light";
  return theme;
}

/** The controls each look offers by default (the platform's own habits). */
export function defaultControls(
  look: "ios" | "android" | "web",
): readonly MapControl[] {
  switch (look) {
    // iOS maps have no zoom buttons: pinch and double-tap.
    case "ios":
      return ["layers", "legend", "locate", "compass", "fit"];
    case "android":
      return ["layers", "legend", "compass", "fit", "locate"];
    case "web":
      return ["zoom", "compass", "fit", "locate", "layers", "legend"];
  }
}

/**
 * The time ages are measured against: `now` when given, else the clock's.
 * Without either, the newest fix counts as now, so nothing shows as old.
 */
export function measuredAt(
  now: Temporal.Instant | undefined,
  clock: Temporal.Instant | undefined,
  players: readonly MapPlayer[],
): Temporal.Instant | undefined {
  if (now !== undefined) return now;
  if (clock !== undefined) return clock;
  return players.reduce<Temporal.Instant | undefined>(
    (latest, p) =>
      latest === undefined || Temporal.Instant.compare(p.fixAt, latest) > 0
        ? p.fixAt
        : latest,
    undefined,
  );
}

/** One entry of the credits, as the map bundle carries it (data, not translated). */
export interface MapAttributionEntry {
  readonly id: string;
  readonly kind: "osm" | "basemap" | "feed" | "dem" | "other";
  readonly text: string;
  readonly url?: string | undefined;
  readonly license?: string | undefined;
}
