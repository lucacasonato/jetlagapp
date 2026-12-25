// What a bot reads out of its own view: the events of the streams it may
// read. A bot never asks for more than the app would show a player.
import type { GameView } from "./bot.ts";
import type { StreamItem } from "@jetlag/api/realtime";

/** Every event in the view, stream by stream, in order. */
export function eventsOf(view: GameView): StreamItem[] {
  return view.streams.flatMap((stream) => stream.items);
}

type Data = Record<string, unknown>;

const dataOf = (item: StreamItem): Data => (item.data ?? {}) as Data;

/** Events of one type that belong to a run. */
export function ofRun(
  view: GameView,
  runId: string,
  type: string,
): StreamItem[] {
  return eventsOf(view).filter((e) => e.type === type && e.runId === runId);
}

export interface AskedQuestion {
  questionId: string;
  catalogId: string;
  answerSource: string;
  askedAt: Temporal.Instant;
  /** Closed by an answer, a veto, a randomize or the system. */
  closed: boolean;
}

/** The questions of a run, in the order they were asked. */
export function questionsOf(view: GameView, runId: string): AskedQuestion[] {
  const out = new Map<string, AskedQuestion>();
  const closing = new Set([
    "QuestionAnswered",
    "QuestionVetoed",
    "QuestionRandomized",
    "QuestionAutoResolved",
  ]);
  const closed = new Set<string>();
  for (const e of eventsOf(view)) {
    if (e.runId !== runId) continue;
    const data = dataOf(e);
    if (e.type === "QuestionAsked") {
      const id = String(data["questionId"]);
      out.set(id, {
        questionId: id,
        catalogId: String(data["catalogId"]),
        answerSource: String(data["answerSource"]),
        askedAt: Temporal.Instant.from(e.at),
        closed: false,
      });
    } else if (closing.has(e.type)) {
      closed.add(String(data["questionId"]));
    }
  }
  return [...out.values()].map((q) => ({
    ...q,
    closed: closed.has(q.questionId),
  }));
}

export interface Card {
  id: string;
  defId: string;
}

export interface OpenOffer {
  offerId: string;
  revealed: Card[];
  keep: number;
}

const idsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : [];

/** The hider team's hand in a run, and the offer waiting for a pick, if any. */
export function deckOf(
  view: GameView,
  runId: string,
): { hand: Card[]; offer: OpenOffer | null } {
  const known = new Map<string, Card>();
  const offers = new Map<string, OpenOffer>();
  const hand = new Set<string>();
  for (const e of eventsOf(view)) {
    if (e.runId !== runId) continue;
    const data = dataOf(e);
    if (e.type === "DrawOfferCreated") {
      const revealed = (data["revealed"] as Card[] | undefined) ?? [];
      for (const card of revealed) known.set(card.id, card);
      offers.set(String(data["offerId"]), {
        offerId: String(data["offerId"]),
        revealed,
        keep: Number(data["keep"]),
      });
    } else if (e.type === "DrawOfferResolved") {
      offers.delete(String(data["offerId"]));
      for (const id of idsOf(data["kept"])) hand.add(id);
    } else if (e.type === "CardsDiscarded") {
      for (const id of idsOf(data["cardIds"])) hand.delete(id);
    } else if (e.type === "CurseCast") {
      hand.delete(String(data["cardId"]));
    }
  }
  return {
    hand: [...hand].map((id) => known.get(id)).filter((c) => c !== undefined),
    offer: [...offers.values()].at(-1) ?? null,
  };
}
