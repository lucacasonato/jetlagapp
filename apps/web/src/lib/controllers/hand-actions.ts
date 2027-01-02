// The hider's card intents (03 §5.7, §5.8) and what became of them. Keeping a
// draw and discarding go through the outbox as queued intents: the screen
// shows them as sent until the server's events arrive. Playing a card is
// online only (RULES-13): it is refused offline, and the server's refusal is
// said in the rules' own words.
import {
  ApiProblemError,
  IntentRejectedError,
  OfflineRefusal,
  type OutboxRecord,
} from "@jetlag/client";
import type { Outbox } from "@jetlag/client";
import type { MsgRef } from "@jetlag/i18n";
import type { CardView } from "@jetlag/ui";
import { ref } from "../screens.ts";
import type { PlayPlan } from "./hand-model.ts";

/** What a card play is doing. */
export type PlayStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "failed"; readonly reason: MsgRef };

/** The server took the keep, or has not yet, or refused it. */
export type KeepStatus = "idle" | "sending" | "error";

/** Cards drawn straight into the hand (a draw powerup), shown once. */
export interface RevealView {
  readonly id: string;
  readonly cards: readonly CardView[];
  readonly handCount: number;
}

export interface HandState {
  readonly keep: KeepStatus;
  readonly discard: "idle" | "sending";
  readonly play: PlayStatus;
  readonly reveal?: RevealView | undefined;
}

export const IDLE_HAND: HandState = {
  keep: "idle",
  discard: "idle",
  play: { kind: "idle" },
};

const pending = (r: OutboxRecord) =>
  r.status === "queued" || r.status === "sending" || r.status === "courier" ||
  r.status === "delivered";

/** The keep of an offer, as the outbox has it. */
export function keepStatus(
  records: readonly OutboxRecord[],
  offerId: string | undefined,
): KeepStatus {
  if (offerId === undefined) return "idle";
  const mine = records.filter((r) =>
    r.type === "ResolveDrawOffer" && r.subject === offerId
  );
  const last = mine.at(-1);
  if (last === undefined) return "idle";
  return last.status === "rejected"
    ? "error"
    : pending(last)
    ? "sending"
    : "idle";
}

/** A discard is on its way when one is queued or sent. */
export function discardStatus(
  records: readonly OutboxRecord[],
): "idle" | "sending" {
  return records.some((r) =>
      r.type === "DiscardCards" &&
      (r.status === "queued" || r.status === "sending" ||
        r.status === "courier")
    )
    ? "sending"
    : "idle";
}

/** The words for a card play that did not go through. */
export function playFailure(error: unknown): MsgRef {
  if (error instanceof OfflineRefusal) return ref(error.messageKey);
  if (error instanceof IntentRejectedError) {
    const rule = error.problem.params["rule"];
    return ref("error.game.rule_violation", {
      rule: typeof rule === "string" ? rule : error.problem.code,
    });
  }
  if (error instanceof ApiProblemError) {
    return ref("error.game.rule_violation", { rule: error.code });
  }
  return ref("game.hand.error.generic");
}

export interface HandActionsOptions {
  gameId: string;
  outbox(): Outbox | undefined;
  runId(): string | undefined;
}

export class HandActions {
  readonly #o: HandActionsOptions;

  constructor(options: HandActionsOptions) {
    this.#o = options;
  }

  /** Keeps cards of the open draw offer. */
  async keep(offerId: string, cardIds: readonly string[]): Promise<void> {
    await this.#o.outbox()?.submit({
      game: this.#o.gameId,
      type: "ResolveDrawOffer",
      payload: { offerId, keep: [...cardIds] },
      subject: offerId,
    });
  }

  /** Tries a refused keep again. */
  async retryKeep(offerId: string): Promise<void> {
    const outbox = this.#o.outbox();
    if (outbox === undefined) return;
    const last = outbox.records(this.#o.gameId).filter((r) =>
      r.type === "ResolveDrawOffer" && r.subject === offerId
    ).at(-1);
    if (last === undefined) return;
    await outbox.submit({
      game: this.#o.gameId,
      type: "ResolveDrawOffer",
      payload: last.payload,
      subject: offerId,
    });
  }

  /** Either side says the seekers passed through a trapped station. */
  async triggerTrap(trapId: string): Promise<void> {
    await this.#o.outbox()?.submit({
      game: this.#o.gameId,
      type: "TriggerTimeTrap",
      payload: { trapId },
      subject: trapId,
    });
  }

  async discard(cardIds: readonly string[]): Promise<void> {
    await this.#o.outbox()?.submit({
      game: this.#o.gameId,
      type: "DiscardCards",
      payload: { cardIds: [...cardIds] },
      ...(this.#o.runId() === undefined ? {} : { subject: this.#o.runId()! }),
    });
  }

  /**
   * Plays a card. `chosen` is what the play sheet collected: the cards to
   * discard, the card to copy, or the station of a Time Trap. A copy that needs its own discards passes
   * them in `discardIds`. Throws what `playFailure` reads.
   */
  async play(
    plan: PlayPlan,
    chosen: readonly string[],
    discardIds: readonly string[] = [],
  ): Promise<void> {
    const outbox = this.#o.outbox();
    if (outbox === undefined) {
      throw new OfflineRefusal("Play", "needs_connection");
    }
    const game = this.#o.gameId;
    const runId = this.#o.runId();
    const subject = runId === undefined ? {} : { subject: runId };
    switch (plan.effect) {
      case "draw":
      case "discardDraw":
        await outbox.submit({
          game,
          type: "PlayDrawPowerup",
          payload: { cardId: plan.cardId, discardIds: [...chosen] },
          ...subject,
        });
        return;
      case "move":
        await outbox.submit({
          game,
          type: "PlayMove",
          payload: { cardId: plan.cardId },
          ...subject,
        });
        return;
      case "timeTrap":
        await outbox.submit({
          game,
          type: "PlaceTimeTrap",
          payload: { cardId: plan.cardId, stationId: chosen[0] ?? "" },
          ...subject,
        });
        return;
      case "duplicate": {
        // A copy of a Time Trap takes its station in the copy's own list.
        const placing = plan.copies?.[chosen[0] ?? ""]?.effect === "timeTrap";
        await outbox.submit({
          game,
          type: "PlayDuplicate",
          payload: {
            cardId: plan.cardId,
            targetCardId: chosen[0] ?? "",
            ...(placing
              ? { stationId: discardIds[0] ?? "" }
              : discardIds.length === 0
              ? {}
              : { discardIds: [...discardIds] }),
          },
          ...subject,
        });
        return;
      }
      default:
        // Veto and Randomize are played from the answer sheet (SCR-10).
        throw new Error(`not played from the hand: ${plan.effect}`);
    }
  }
}
