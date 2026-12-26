// `userText` and the team slots of `@jetlag/ui`, for controllers. Importing
// the package's values loads every component, which the controller tests (no
// Svelte compiler there) cannot do, so these are the same two things written
// out. `userText` builds the branded object the components read; the slots
// are typed against the components' own, so a renamed slot fails the check.
import type { TeamSlot, UserText } from "@jetlag/ui";

/** Marks a string as written by a user (a name, a map title). */
export function userText(text: string): UserText {
  return { userText: text } as UserText;
}

export const TEAM_SLOTS: readonly TeamSlot[] = [
  "team.1",
  "team.2",
  "team.3",
  "team.4",
  "team.5",
  "team.6",
];
