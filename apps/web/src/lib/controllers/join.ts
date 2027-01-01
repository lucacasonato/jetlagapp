// Joining a room with an invite link or a join code (03 §2.2 H2 and H3,
// §4.3). Pure mapping from the api's answers to what the views show.
import type { Api } from "@jetlag/client";
import type { SizeName } from "@jetlag/ui";
import type { LandingView } from "../../views/join.ts";
import { problemCode, problemText } from "./problem-text.ts";
import { userText } from "./user-text.ts";

export type InvitePreview = Awaited<ReturnType<Api["invites"]["preview"]>>;

const SIZES: Readonly<Record<InvitePreview["size"], SizeName>> = {
  S: "small",
  M: "medium",
  L: "large",
};

/** A preview as the landing page shows it. */
export function landingOf(preview: InvitePreview): LandingView {
  if (!preview.joinable) {
    return preview.memberCount >= preview.maxPlayers
      ? { kind: "full" }
      : { kind: "started" };
  }
  return {
    kind: "ready",
    name: userText(preview.roomName),
    host: userText(preview.hostDisplayName),
    count: preview.memberCount,
    max: preview.maxPlayers,
    size: SIZES[preview.size],
    ...(preview.mapTitle === null
      ? {}
      : { mapTitle: userText(preview.mapTitle) }),
    ...(preview.startsAt === null
      ? {}
      : { startsAt: Temporal.ZonedDateTime.from(preview.startsAt) }),
    joining: false,
  };
}

/** What a failed preview means for the page. */
export function landingOfError(error: unknown): LandingView {
  switch (problemCode(error)) {
    case "invite.invalid":
      return { kind: "invalid" };
    case "room.deleted":
      return { kind: "deleted" };
    default:
      return { kind: "failed", error: problemText(error) };
  }
}

/** What a failed join means for a landing page that showed a room. */
export function landingAfterFailedJoin(
  landing: Extract<LandingView, { kind: "ready" }>,
  error: unknown,
): LandingView {
  switch (problemCode(error)) {
    case "room.full":
      return { kind: "full" };
    case "room.already_started":
      return { kind: "started" };
    case "invite.invalid":
      return { kind: "invalid" };
    case "room.deleted":
      return { kind: "deleted" };
    default:
      return { ...landing, joining: false, error: problemText(error) };
  }
}

/** The six characters of a join code, from what was typed or put in a link. */
export function codeFrom(raw: string | null): string {
  return (raw ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6);
}
