// Fixture shapes for users, teams, memberships and rooms. They follow
// 01 §1.2. Until the API schema exists (SRV-03) they are defined here.
// TODO(SRV-03): derive these from the API types so a schema change fails to
// compile.
import type {
  DeckConfig,
  Id,
  ScheduledGameDay,
  Size,
  UnitSystem,
} from "@jetlag/rules";

export type NameScript =
  | "latin"
  | "arabic"
  | "cjk"
  | "cyrillic"
  | "devanagari"
  | "mixed";

/** A generated abstract avatar. Rendered by `avatarSvg`. No faces. */
export type AvatarSpec = {
  readonly seed: string;
  /** Hue in degrees, 0..359. */
  readonly hue: number;
  readonly pattern: "rings" | "stripes" | "dots" | "diamonds" | "waves";
};

export type FixtureUser = {
  readonly id: Id<"User">;
  /** User-entered text, so it is data and not a UI message. */
  readonly displayName: string;
  readonly script: NameScript;
  readonly avatar: AvatarSpec;
  /** When each deck was unlocked, or null (D10). */
  readonly unlocks: {
    readonly base: Temporal.Instant | null;
    readonly expansion1: Temporal.Instant | null;
  };
};

/** Palette slots until the design system names team colour tokens. */
export type TeamColorSlot =
  | "team.1"
  | "team.2"
  | "team.3"
  | "team.4"
  | "team.5"
  | "team.6";

export const TEAM_COLOR_SLOTS: readonly TeamColorSlot[] = [
  "team.1",
  "team.2",
  "team.3",
  "team.4",
  "team.5",
  "team.6",
];

export type FixtureTeam = {
  readonly id: Id<"Team">;
  readonly roomId: Id<"Room">;
  /** User-entered text. */
  readonly name: string;
  readonly color: TeamColorSlot;
};

export type FixtureMembership = {
  readonly id: Id<"Membership">;
  readonly roomId: Id<"Room">;
  readonly userId: Id<"User">;
  readonly role: "player" | "spectator";
  readonly teamId: Id<"Team"> | null;
  readonly isHost: boolean;
  readonly isLocationAnchor: boolean;
  readonly joinedAt: Temporal.Instant;
  readonly leftAt: Temporal.Instant | null;
  readonly spectatorScope?: "seeker_view" | "omniscient";
};

export type RoomSettings = {
  readonly size: Size;
  readonly units: UnitSystem;
  readonly rotations: number;
  readonly mode: "transit" | "street_terminus";
  readonly seekerMode: "single_side";
  readonly expansion1Enabled: boolean;
  readonly curseLock: "strict" | "gating_only";
  readonly announceEndGameToSeekers: boolean;
  readonly diceMode: "server" | "physical" | "either";
  readonly randomizeIncludesCustomRadar: boolean;
  readonly hardOutRunPolicy: "score_as_found" | "void_run";
  readonly revealHiderPathAfterRun: boolean;
  readonly showHiderHandCountToSeekers: boolean;
  readonly planningAutoStart: boolean;
};

export type FixtureRoom = {
  readonly id: Id<"Room">;
  /** User-entered text. */
  readonly name: string;
  readonly createdBy: Id<"User">;
  readonly map: { readonly mapId: Id<"PlayerMap">; readonly version: number };
  readonly timeZone: string;
  readonly settings: RoomSettings;
  readonly deck: DeckConfig;
  readonly schedule: readonly ScheduledGameDay[];
  readonly hardOutAt: Temporal.ZonedDateTime | null;
  readonly status: "lobby" | "started" | "archived";
  readonly inviteTokenHash: string;
  readonly gameId: Id<"Game"> | null;
};

/** A room with the people in it. */
export type RoomFixture = {
  readonly room: FixtureRoom;
  readonly teams: readonly FixtureTeam[];
  readonly memberships: readonly FixtureMembership[];
  readonly users: readonly FixtureUser[];
};
