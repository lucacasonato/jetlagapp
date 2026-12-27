// What the question page shows for the hider, derived from the hider team's
// folded state and the rules (03 §2.9.4, §5.6, §9.4). Pure functions: a state,
// a fix and a server time go in, plain data comes out. The hider's state holds
// the server's computation and the true provenance; the seekers' state holds
// neither, and nothing in here is called for a seeker.
import {
  activeRun,
  cardDef,
  type CardInstance,
  type ComputedAnswer,
  curseHooks,
  type GeoAnswerResult,
  type GeoFix,
  type GeoPort,
  isFixUsable,
  type PlayState,
  type QuestionAnswer,
  type QuestionCategory,
  type QuestionDef,
  type QuestionRecord,
  type RunRecord,
  type UnitSystem,
} from "@jetlag/rules";
import type { OutboxRecord } from "@jetlag/client";
import type {
  AnswerView,
  ComputedProposal,
  HiderQuestion,
  LocationState,
  SeekerQuestion,
} from "@jetlag/ui";
import type { DeviceFix } from "./ask-location.ts";
import { userText } from "./user-text.ts";

/** A place the hider may name for a tentacle question. */
export interface PlaceChoice {
  readonly id: string;
  readonly name: string;
}

/** The places the seekers' side facts list as in reach (tentacle). */
export function candidatesOf(record: QuestionRecord): readonly PlaceChoice[] {
  const list = record.seekerSideFacts["candidates"];
  if (!Array.isArray(list)) return [];
  return list.flatMap((item): PlaceChoice[] => {
    const entry = item as { id?: unknown; name?: unknown } | null;
    return typeof entry?.id === "string"
      ? [{
        id: entry.id,
        name: typeof entry.name === "string" ? entry.name : entry.id,
      }]
      : [];
  });
}

/** The answer as the components draw it. A place is named from the map. */
export function answerViewOf(
  answer: ComputedAnswer,
  nameOf: (featureId: string) => string | undefined,
): AnswerView {
  return answer.kind === "place"
    ? {
      kind: "place",
      name: userText(nameOf(answer.featureId) ?? answer.featureId),
    }
    : { kind: answer.kind };
}

/** What a tentacle hider may assert: the places in reach, or none of them. */
export function placeChoices(
  candidates: readonly PlaceChoice[],
): readonly AnswerView[] {
  return [
    ...candidates.map((c): AnswerView => ({
      kind: "place",
      name: userText(c.name),
    })),
    { kind: "not_within_reach" },
  ];
}

/** What may be answered, when the answer cannot be worked out. */
export function assertChoices(
  category: QuestionCategory,
  candidates: readonly PlaceChoice[],
): readonly AnswerView[] {
  switch (category) {
    case "matching":
    case "radar":
      return [{ kind: "yes" }, { kind: "no" }];
    case "measuring":
      return [{ kind: "closer" }, { kind: "further" }];
    case "thermometer":
      return [{ kind: "hotter" }, { kind: "colder" }];
    case "tentacle":
      return placeChoices(candidates);
    default:
      return [];
  }
}

/** How many Veto and Randomize cards the hider holds. */
export function countCards(
  run: RunRecord | undefined,
): { readonly veto: number; readonly randomize: number } {
  const hand = run?.deck.hand ?? [];
  const count = (type: "veto" | "randomize") =>
    hand.filter((card) =>
      cardDef(card.defId)?.effects.some((e) => e.type === type) === true
    ).length;
  return { veto: count("veto"), randomize: count("randomize") };
}

/** An answer the hider picked, as the rules take it. */
export function answerOf(
  view: AnswerView,
  candidates: readonly PlaceChoice[],
): QuestionAnswer | undefined {
  switch (view.kind) {
    case "place": {
      const found = candidates.find((c) => c.name === view.name.userText);
      return found === undefined
        ? undefined
        : { kind: "place", featureId: found.id };
    }
    case "photo":
    case "cannot_answer":
      return undefined;
    default:
      return { kind: view.kind };
  }
}

/**
 * A fix is never younger than the answer computed from it: the device's idea
 * of server time can run a little ahead, and "-2 s old" tells nobody anything.
 */
function earlier(a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.compare(a, b) > 0 ? b : a;
}

/** The answer as the answer panel proposes it. */
export interface Proposed {
  readonly view: ComputedProposal;
  /** What the rules take on send: the same answer, as data. */
  readonly answer: ComputedAnswer;
}

/**
 * The geo engine's answer for this question from a position. On this phone
 * the answer is a preview: the server computes again from the fix the intent
 * carries and its answer is the one that counts.
 */
export function computeFor(
  geo: GeoPort,
  record: QuestionRecord,
  units: UnitSystem,
  fix: GeoFix,
  now: Temporal.Instant,
): GeoAnswerResult {
  return geo.computeAnswer({
    question: record.catalogId,
    units,
    now,
    hider: fix,
    anchor: record.askLocation,
    ...(record.thermometer === null ? {} : {
      thermometer: {
        start: record.thermometer.startFix,
        end: record.thermometer.endFix,
      },
    }),
    ...(record.customRadius === null
      ? {}
      : { customRadius: record.customRadius }),
    ...(record.routePattern === null
      ? {}
      : { routePattern: record.routePattern }),
  });
}

/** A proposal the panel can show, from the engine's answer. */
export function proposalOf(
  result: Extract<GeoAnswerResult, { status: "answer" }>,
  fix: GeoFix,
  mapVersion: string,
  now: Temporal.Instant,
  nameOf: (featureId: string) => string | undefined,
): Proposed {
  return {
    answer: result.answer,
    view: {
      answer: answerViewOf(result.answer, nameOf),
      mapVersion,
      computedAt: now,
      fix: { at: earlier(fix.fixAt, now), accuracyM: fix.accuracyM },
      borderline: result.borderline,
    },
  };
}

/** The server's computation, kept in the hider's state as an event. */
export function serverProposalOf(
  record: QuestionRecord,
  mapVersion: string,
  nameOf: (featureId: string) => string | undefined,
): Proposed | undefined {
  const c = record.computation;
  if (c === null || c.status !== "ok" || c.answer === null) return undefined;
  const at = earlier(c.hiderFix?.fixAt ?? c.computedAt, c.computedAt);
  return {
    answer: c.answer,
    view: {
      answer: answerViewOf(c.answer, nameOf),
      mapVersion,
      computedAt: c.computedAt,
      fix: { at, accuracyM: c.hiderFix?.accuracyM ?? 0 },
      borderline: c.borderline,
    },
  };
}

/**
 * How the hider's own position stands for answering (R11). A fix taken before
 * the question was asked cannot answer it, however young it is.
 */
export function locationStateOf(
  fix: DeviceFix | undefined,
  now: Temporal.Instant,
  askedAt?: Temporal.Instant,
): LocationState {
  if (fix === undefined) return "missing";
  if (
    askedAt !== undefined && Temporal.Instant.compare(fix.fixAt, askedAt) < 0
  ) return "stale";
  return isFixUsable(fix, now) ? "fresh" : "stale";
}

/** The Veto and Randomize cards in the hider's hand, if any. */
export function playableCards(run: RunRecord | undefined): {
  readonly veto: CardInstance | undefined;
  readonly randomize: CardInstance | undefined;
} {
  const hand = run?.deck.hand ?? [];
  const has = (type: "veto" | "randomize") =>
    hand.find((card) =>
      cardDef(card.defId)?.effects.some((e) => e.type === type) === true
    );
  return { veto: has("veto"), randomize: has("randomize") };
}

/** Curse of the Trickster: a lie is still open for this question. */
export function tricksterOf(
  state: PlayState,
  record: QuestionRecord,
): { readonly usesLeft: number; readonly total: number } | undefined {
  const instance = curseHooks().tricksterAllowance?.(state, record.id) ?? null;
  return instance === null ? undefined : { usesLeft: 1, total: 1 };
}

/** The question's rule for a photo, as the content says it. */
export function photoRuleOf(def: QuestionDef): { key: string } {
  return { key: `question.${def.id}.clarification` };
}

/** The pending SendAnswer of a question in this device's outbox. */
export function sendingAnswer(
  records: readonly OutboxRecord[],
  questionId: string,
): OutboxRecord | undefined {
  return records.findLast((r) =>
    r.type === "SendAnswer" && r.subject === questionId &&
    r.status !== "delivered"
  );
}

/** What the answer was, from an outbox record of `SendAnswer`. */
export function queuedAnswerOf(
  record: OutboxRecord,
  nameOf: (featureId: string) => string | undefined,
): AnswerView | undefined {
  const p = record.payload as {
    how?: string;
    answer?: { kind?: string; featureId?: string };
    clientAnswer?: { kind?: string; featureId?: string };
  } | null;
  const shown = p?.answer ?? p?.clientAnswer;
  if (shown?.kind === undefined) return undefined;
  if (shown.kind === "place") {
    return {
      kind: "place",
      name: userText(nameOf(shown.featureId ?? "") ?? shown.featureId ?? ""),
    };
  }
  if (shown.kind === "photo") return { kind: "photo", photos: [] };
  return { kind: shown.kind as Exclude<AnswerView["kind"], "place" | "photo"> };
}

/**
 * The hider's card for a question: the seekers' fields, and what only the
 * hider's team knows. `answerQueued`: the answer waits in the outbox.
 */
export function hiderViewOf(
  base: SeekerQuestion,
  record: QuestionRecord,
  answerQueued: boolean,
): HiderQuestion {
  const { viewer: _viewer, ...shared } = base;
  const sent = record.answer;
  const c = record.computation;
  const missing = c === null || c.status !== "ok";
  return {
    ...shared,
    viewer: "hider",
    state: answerQueued &&
        (base.state === "pending" || base.state === "overdue")
      ? "answerQueued"
      : base.state,
    private: {
      tricksterUsed: sent?.provenance === "trickster_override",
      ...(sent?.provenance === "asserted_location_unavailable"
        ? {
          asserted: { reason: missing ? "missing" as const : "stale" as const },
        }
        : {}),
    },
  };
}

/** The record of the active run that has this id. */
export function questionIn(
  state: PlayState,
  id: string,
): { run: RunRecord; record: QuestionRecord } | undefined {
  const run = activeRun(state);
  const found = run?.questions.find((q) => q.id === id);
  if (run !== undefined && found !== undefined) return { run, record: found };
  // A closed run keeps its questions.
  for (const r of state.runs) {
    const q = r.questions.find((x) => x.id === id);
    if (q !== undefined) return { run: r, record: q };
  }
  return undefined;
}
