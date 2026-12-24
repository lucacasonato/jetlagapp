// How the outbox treats an intent (05 §4.6.3, 03 §9.2, 01 §8.6).
//
// The rules package owns the table that says which class an intent type has
// (RULES-13: `intentClass(type)` returning `Q`, `R`, `O` or `system`). The
// client only needs its answer, so the outbox takes a classifier function and
// does not import the table.
//
//   Q  optimistic    applied to the pending overlay at once, rolled back if rejected
//   R  queued        kept and shown as "not yet delivered"; no state change until acknowledged
//   O  online only   refused while offline, with a reason from the catalog
//
// TODO(RULES-13): once the delivery module is on main, the app passes
// `classifierFromRules(intentClass)` and `DEFAULT_REASONS` shrinks to what
// 03 §9.2 says for the actions the rules package does not describe.

export type IntentClass = "optimistic" | "queued" | "online_only";

/** The letters of `INTENT_CLASSES` in `@jetlag/rules` (RULES-13). */
export type RulesClass = "Q" | "R" | "O" | "system";

/** Why an online-only intent needs a connection. Each has a catalog message. */
export type OnlineOnlyReason =
  | "needs_connection"
  | "server_draw"
  | "curse_conditions";

/** `error.offline.<reason>` in `messages/en/error.json`. */
export function offlineMessageKey(reason: OnlineOnlyReason): string {
  return `error.offline.${reason}`;
}

export interface IntentInfo {
  class: IntentClass;
  /** Online-only intents: what the refusal says. */
  reason?: OnlineOnlyReason;
  /**
   * Deadline-critical intents (answers, pause): retried more often and handed
   * to the courier when the app goes to the background (05 §4.6.4).
   */
  critical?: boolean;
  /** False for intents the user may not cancel while queued (a pause, 03 §9.3). */
  cancelable?: boolean;
}

export type IntentClassifier = (type: string) => IntentInfo;

/** What 03 §9.2 says for the online-only actions that need more than "needs a connection". */
export const DEFAULT_REASONS: Readonly<Record<string, OnlineOnlyReason>> = {
  CastCurse: "curse_conditions",
  PlayDiscardXDrawY: "server_draw",
  PlayDrawExpand: "server_draw",
  PlayDrawPowerup: "server_draw",
  PlayMove: "needs_connection",
  PlayDuplicate: "needs_connection",
};

/** The intents that carry a deadline, or whose delay changes the game (03 §9.2). */
const CRITICAL = new Set([
  "SendAnswer",
  "PlayVeto",
  "PlayRandomize",
  "Pause",
  "ClaimFound",
  "ConfirmFound",
]);

const UNCANCELABLE = new Set(["Pause"]);

/** Builds a classifier from the rules package's `intentClass`. */
export function classifierFromRules(
  intentClass: (type: string) => RulesClass,
  reasons: Readonly<Record<string, OnlineOnlyReason>> = DEFAULT_REASONS,
): IntentClassifier {
  return (type) => {
    const critical = CRITICAL.has(type);
    const cancelable = !UNCANCELABLE.has(type);
    switch (intentClass(type)) {
      case "Q":
        return { class: "optimistic", cancelable };
      case "R":
        return { class: "queued", critical, cancelable };
      // `system` intents are never sent by a client; the safe answer is the
      // same as for an unknown type.
      default:
        return {
          class: "online_only",
          reason: reasons[type] ?? "needs_connection",
        };
    }
  };
}

/** Unknown types are online-only: the safe class (RULES-13). */
export const onlineOnlyClassifier: IntentClassifier = (type) => ({
  class: "online_only",
  reason: DEFAULT_REASONS[type] ?? "needs_connection",
});

/** An online-only intent was refused because there is no connection. */
export class OfflineRefusal extends Error {
  readonly reason: OnlineOnlyReason;
  readonly intentType: string;

  constructor(intentType: string, reason: OnlineOnlyReason) {
    super(offlineMessageKey(reason));
    this.name = "OfflineRefusal";
    this.reason = reason;
    this.intentType = intentType;
  }

  /** The catalog key the UI renders. */
  get messageKey(): string {
    return offlineMessageKey(this.reason);
  }
}
