// What the lobby and join views take. Controllers build these from the api's
// room (`#lib/controllers/rooms.ts`); the views never see api types (V2-17).
import type {
  BoardTeam,
  Destination,
  HidingRunView,
  PlayerView,
  RoomSettingsView,
  SizeName,
  TextContent,
  UnitsName,
  UserText,
} from "@jetlag/ui";

export type { BoardTeam, Destination, HidingRunView, PlayerView };

/** One row of the readiness list. A player's problem names the player. */
export interface ReadinessItem {
  readonly id: string;
  readonly status: "ok" | "warn" | "blocked";
  readonly title: TextContent;
  /** What is wrong, or what is fine. */
  readonly detail?: TextContent | undefined;
  /** The player a row is about, for rows that are about one. */
  readonly player?: TextContent | undefined;
}

export type InviteView =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | {
    readonly kind: "ready";
    readonly url: string;
    /** Shown as `K7P-2QM`. */
    readonly code: string;
    readonly expiresAt: Temporal.Instant;
  }
  | { readonly kind: "failed"; readonly message: TextContent };

export interface PackView {
  readonly state: "none" | "downloading" | "ready";
  /** 0 to 1, while downloading. */
  readonly progress?: number | undefined;
  readonly mapName: UserText;
  readonly version: number;
  /** The web keeps packs in the browser, which may delete them. */
  readonly webLimited: boolean;
}

/** A line of the "Before you start" card. It links to a rules page. */
export interface BeforeLine {
  readonly id: string;
  readonly text: TextContent;
  readonly href: string;
}

/** A team in the hiding order, for the start sequence. */
export interface SequenceView {
  /** `count` is the number on screen in the countdown. */
  readonly phase: "countdown" | "reveal";
  readonly count: number;
  readonly runs: readonly HidingRunView[];
  readonly headline: TextContent;
  readonly body: TextContent;
}

export interface LobbyData {
  readonly name: UserText;
  readonly settings: RoomSettingsView;
  readonly size: SizeName;
  readonly units: UnitsName;
  readonly players: readonly PlayerView[];
  readonly maxPlayers: number;
  readonly teams: readonly BoardTeam[];
  readonly unassigned: readonly PlayerView[];
  readonly hostId: string;
  readonly viewerId: string;
  readonly viewerTeamId: string | null;
  readonly viewerReady: boolean;
  readonly isHost: boolean;
  readonly readiness: readonly ReadinessItem[];
  readonly canStart: boolean;
  /** More than four players and most of them alone. */
  readonly soloWarning: boolean;
  readonly pack: PackView;
  readonly before: readonly BeforeLine[];
}
