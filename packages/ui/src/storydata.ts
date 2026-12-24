// Shared data for the DS-04b stories: people with abstract avatars, from the
// fixtures. Call these from a story's render, not at module load, because the
// fixtures use Temporal.

import { avatarSvg, fixtureUsers } from "@jetlag/fixtures";
import { type UserText, userText } from "./msg.ts";

export interface StoryPerson {
  readonly name: UserText;
  /** A data URI of the generated avatar picture. */
  readonly src: string;
}

/** The first `count` generated users (several scripts, no real faces). */
export function storyPeople(count: number): StoryPerson[] {
  return fixtureUsers().slice(0, count).map((user) => ({
    name: userText(user.displayName),
    src: `data:image/svg+xml,${encodeURIComponent(avatarSvg(user.avatar))}`,
  }));
}

/** The edge-case names: very long, one letter, mixed scripts. */
export function storyEdgeNames(): UserText[] {
  return fixtureUsers().slice(20).map((user) => userText(user.displayName));
}
