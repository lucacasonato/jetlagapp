// The audit log of a game (03 §5.13, 01 §8.3), from the stream items the viewer
// holds. The server already sends each viewer only what they may see, so this
// reads items as they are: a redacted item stays a notice. An event a
// correction took out of the game is marked with the correction that did it,
// where the viewer may match them (`logSeq`, only set where the viewer may
// know the position). Nothing is dropped, so nothing is silently edited.
import type { StreamItem } from "@jetlag/api/realtime";
import { reviveWire } from "@jetlag/client";
import { FEED_EVENT_TYPES, gameVisibility } from "@jetlag/rules";
import type { MsgRef } from "@jetlag/i18n";
import type { AuditEntryView, TextContent } from "@jetlag/ui";
import { ref } from "../screens.ts";
import { answerWords } from "./correction-model.ts";
import type { RoomFacts } from "./room-facts.ts";
import { userText } from "./user-text.ts";

const CORRECTION_TYPES: ReadonlySet<string> = new Set([
  "CorrectionProposed",
  "CorrectionApproved",
  "CorrectionRejected",
  "CorrectionExpired",
  "CorrectionApplied",
  "ClockAdjusted",
  "DisputeOpened",
  "DisputeResolved",
  "HiderFoundDisputed",
  "CurseClearDisputed",
]);

/** What the test tools write (local and staging only). */
const TESTING_TYPES: ReadonlySet<string> = new Set(["TestHidingSkipped"]);

/** Every game event has a title in the catalog; the chat has none and is left out. */
const KNOWN: ReadonlySet<string> = new Set(
  Object.keys(gameVisibility.rules).filter((type) =>
    !FEED_EVENT_TYPES.has(type)
  ),
);

const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const objectOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? value as Record<string, unknown>
    : {};

/** One line of what the event says, for the events that say something short. */
function detailOf(
  type: string,
  data: Record<string, unknown>,
  resolve: (ref: MsgRef) => string,
): TextContent | undefined {
  switch (type) {
    case "QuestionAnswered":
    case "AnswerComputed": {
      const kind = text(objectOf(data["answer"])["kind"]);
      return kind === undefined ? undefined : ref(
        type === "QuestionAnswered"
          ? "game.audit.detail.answer"
          : "game.audit.detail.computed",
        { answer: resolve(answerWords(kind)) },
      );
    }
    case "ClockAdjusted": {
      const delta = data["delta"];
      return delta instanceof Temporal.Duration
        ? delta.sign < 0
          ? ref("game.corrections.change.debit", { amount: delta.abs() })
          : ref("game.corrections.change.credit", { amount: delta })
        : undefined;
    }
    case "CorrectionProposed": {
      const reason = text(data["reason"]);
      return reason === undefined ? undefined : userText(reason);
    }
    default:
      return undefined;
  }
}

/** "correction-4" is the fourth: players say "correction 4". */
const numberOf = (id: string): string => id.replace(/^correction-/, "");

export interface AuditContext {
  readonly facts: RoomFacts;
  readonly resolve: (ref: MsgRef) => string;
}

/** The viewer's events, oldest first, without the chat. */
export function auditEntries(
  items: readonly StreamItem[],
  ctx: AuditContext,
): AuditEntryView[] {
  // The same public event can reach both side streams: once is enough, and a
  // full copy beats a notice of the same event.
  const seen = new Set<string>();
  const full = new Set<string>();
  const sameAs = (item: StreamItem) =>
    `${item.type}|${item.at}|${item.runId ?? ""}`;
  for (const item of items) {
    if (item.view !== "redacted") full.add(sameAs(item));
  }
  const kept = items.filter((item) => {
    if (FEED_EVENT_TYPES.has(item.type)) return false;
    if (item.view === "redacted" && full.has(sameAs(item))) return false;
    const key = `${sameAs(item)}|${JSON.stringify(item.data)}|${item.view}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const replaced = new Map<number, string>();
  for (const item of kept) {
    if (item.type !== "CorrectionApplied") continue;
    const data = objectOf(item.data);
    const id = text(data["correctionId"]);
    const targets = data["targetSeqs"];
    if (id === undefined || !Array.isArray(targets)) continue;
    for (const seq of targets) {
      if (typeof seq === "number") replaced.set(seq, numberOf(id));
    }
  }

  return kept.map((item, index): AuditEntryView => {
    const data = objectOf(reviveWire(item.data));
    // A redacted item carries only what the viewer may read: use it.
    const detail = detailOf(item.type, data, ctx.resolve);
    return {
      id: `${item.type}-${item.at}-${index}`,
      at: Temporal.Instant.from(item.at),
      label: KNOWN.has(item.type)
        ? ref(
          `game.audit.event.${item.type.charAt(0).toLowerCase()}${
            item.type.slice(1)
          }`,
        )
        : ref("game.audit.event.other"),
      type: item.type,
      actor: actorOf(ctx, item.actor),
      detail,
      group: CORRECTION_TYPES.has(item.type)
        ? "correction"
        : TESTING_TYPES.has(item.type)
        ? "testing"
        : "play",
      supersededBy: item.logSeq === undefined
        ? undefined
        : replaced.get(item.logSeq),
      redacted: item.view === "redacted" && detail === undefined,
    };
  }).sort((a, b) => Temporal.Instant.compare(a.at, b.at));
}

function actorOf(
  ctx: AuditContext,
  id: string | undefined,
): TextContent | undefined {
  if (id === undefined) return undefined;
  const found = ctx.facts.members.find((m) => m.membershipId === id);
  return found === undefined || found.displayName.trim() === ""
    ? undefined
    : userText(found.displayName);
}
