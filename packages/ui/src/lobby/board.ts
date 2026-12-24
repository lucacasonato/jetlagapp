// What the lobby board needs besides drawing (04 §5.4): the order the teams
// show in, and where a player can go. Pure; the board reports every change
// through callbacks, it never changes the lists itself.

import type { PlayerView, TeamView } from "../game/game.ts";

export interface BoardTeam {
  readonly team: TeamView;
  readonly players: readonly PlayerView[];
}

/** Teams in hiding order. Teams missing from `order` follow, in list order. */
export function inHidingOrder(
  teams: readonly BoardTeam[],
  order: readonly string[] | undefined,
): BoardTeam[] {
  if (order === undefined) return [...teams];
  const rank = new Map(order.map((id, index) => [id, index]));
  const last = order.length;
  return teams
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const ra = rank.get(a.entry.team.id) ?? last;
      const rb = rank.get(b.entry.team.id) ?? last;
      return ra - rb || a.index - b.index;
    })
    .map(({ entry }) => entry);
}

/** The order after moving one team one place up or down. */
export function moveInOrder(
  ids: readonly string[],
  id: string,
  by: -1 | 1,
): string[] {
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** `null` is the unassigned list. */
export type Destination = string | null;

/** Where a player can be moved: every place except the one they are in. */
export function destinations(
  teams: readonly BoardTeam[],
  from: Destination,
): Destination[] {
  const places: Destination[] = teams.map((entry) => entry.team.id);
  places.push(null);
  return places.filter((place) => place !== from);
}
