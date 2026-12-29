// The Game tab's Players section (03 §2.7 G19, G34): every team with its
// members, who is you and who hosts, which side each team plays this run,
// and how fresh each player's location is, as far as the viewer may see it
// (the hider sees the seekers'; seekers see their own side only, so the
// hider team's locations are never on a seeker's device). For a hider team
// of several, who the location anchor is and whether the viewer can take it
// over (01 E-17). Pure: the screen passes the game and the map's players.
import type {
  MapPlayer,
  RosterLocation,
  RosterPlayer,
  RosterTeam,
  RosterView,
} from "@jetlag/ui";
import type { RoomFacts } from "./room-facts.ts";
import { TEAM_SLOTS } from "./user-text.ts";

export type PlayerLocation = RosterLocation;
export type PlayerEntry = RosterPlayer;
export type TeamEntry = RosterTeam;
export type PlayersView = RosterView;

export interface PlayersInput {
  readonly facts: Pick<RoomFacts, "teams" | "members" | "viewer">;
  /** The current run, while one is on. */
  readonly run:
    | {
      readonly hiderTeamId: string;
      readonly phase: string;
      readonly anchor: string | null;
    }
    | undefined;
  /** The players the viewer's map has a fix for. */
  readonly located: readonly Pick<MapPlayer, "id" | "fixAt">[];
  readonly now: Temporal.Instant;
}

/** Phases in which the hider team has an anchor. */
const ANCHORED = new Set(["hiding_period", "seeking"]);

export function playersOf(input: PlayersInput): PlayersView {
  const { facts, run, located, now } = input;
  const viewer = facts.members.find((m) => m.membershipId === facts.viewer);
  const viewerHides = run !== undefined && viewer?.teamId === run.hiderTeamId;
  const fixes = new Map(located.map((p) => [p.id, p.fixAt]));
  const anchored = run !== undefined && ANCHORED.has(run.phase);

  const teams = facts.teams.map((team, index): TeamEntry => {
    const hiding = run !== undefined && run.hiderTeamId === team.id;
    const members = facts.members
      .filter((m) => m.teamId === team.id)
      .map((m): PlayerEntry => {
        const fix = fixes.get(m.membershipId);
        // A seeker never sees the hider team's locations (D6).
        const visible = !hiding || viewerHides;
        const location: PlayerLocation = fix !== undefined
          ? { kind: "seen", age: now.since(fix, { largestUnit: "hour" }) }
          : visible
          ? { kind: "none" }
          : { kind: "private" };
        return {
          id: m.membershipId,
          name: m.displayName,
          you: m.membershipId === facts.viewer,
          host: m.isHost,
          anchor: anchored && hiding && viewerHides &&
            run?.anchor === m.membershipId,
          location,
        };
      })
      .sort((a, b) =>
        Number(b.you) - Number(a.you) || a.name.localeCompare(b.name)
      );
    return {
      id: team.id,
      name: team.name,
      slot: TEAM_SLOTS[index % TEAM_SLOTS.length]!,
      role: run === undefined ? undefined : hiding ? "hiding" : "seeking",
      members,
    };
  });

  const hiderTeam = teams.find((t) => t.role === "hiding");
  const canTakeAnchor = anchored && viewerHides && hiderTeam !== undefined &&
    hiderTeam.members.length > 1 && run?.anchor !== facts.viewer;
  return { teams, canTakeAnchor };
}
