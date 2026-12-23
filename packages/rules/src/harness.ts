// The generic event-sourcing harness (01 §2.1). No game rules live here.
//
// A game is a pure fold over its event stream plus "now":
//   decide(state, intent, ctx) -> events or a rejection
//   evolve(state, event)       -> state
//   nextDeadlines(state)       -> when the next timer must fire
// Time comes in through `ctx.now` and event fields, never from a global clock.

/** An id of one entity kind. The kind only exists in the type. */
export type Id<K extends string> = string & { readonly __kind: K };

export type Visibility =
  | "public"
  | "hider_team"
  | "seeker_side"
  | "server_only"
  | "actor_only";

/** Who caused an event: a member, or the system, or a fired timer. */
export type EventActor = Id<"Membership"> | "system" | "timer";

export interface DomainEvent<T extends string = string, P = unknown> {
  /** Monotonic position in the game's stream, starting at 1. */
  seq: number;
  gameId: Id<"Game">;
  runId?: Id<"Run">;
  type: T;
  /** Server receipt or timer time. */
  at: Temporal.Instant;
  actor: EventActor;
  payload: P;
  /** Idempotency key of the intent that produced it (01 §8.6). */
  intentId?: string;
  visibility: Visibility;
  /** What non-privileged viewers see instead. Omitted means nothing. */
  publicRedaction?: unknown;
  supersededBy?: Id<"Correction">;
}

/** What `decide` returns for one event. The harness fills in the rest. */
export type EventDraft<E extends DomainEvent> = E extends DomainEvent ?
    & Omit<
      E,
      "seq" | "gameId" | "at" | "actor" | "intentId" | "supersededBy"
    >
    & { actor?: E["actor"] }
  : never;

/** A client request. `intentId` is the idempotency key. */
export interface Intent<T extends string = string, P = unknown> {
  type: T;
  payload: P;
  intentId: string;
}

/** Fired by the scheduler when a deadline from `nextDeadlines` is due. */
export interface ClockTick {
  type: "ClockTick";
  /** The deadline that was scheduled, not the time the timer fired. */
  at: Temporal.Instant;
}

export interface DecideContext {
  /** Server receipt time of the intent, or the time the timer fired. */
  now: Temporal.Instant;
  actor: EventActor;
}

/** A refusal. Codes and params only; text comes from message catalogs. */
export interface Rejection {
  code: string;
  params?: Readonly<Record<string, string | number | boolean>>;
}

export type Decision<E extends DomainEvent> =
  | { ok: true; events: readonly EventDraft<E>[] }
  | { ok: false; error: Rejection };

export interface Deadline {
  at: Temporal.Instant;
  /** Names the deadline for logs and tests, e.g. `question_deadline`. */
  kind: string;
}

/** One game's rules: a pure function triple. */
export interface Machine<
  S,
  I extends Intent,
  E extends DomainEvent,
> {
  decide(state: S, intent: I | ClockTick, ctx: DecideContext): Decision<E>;
  evolve(state: S, event: E): S;
  /** Instants at which the actor must send a `ClockTick`. Any order. */
  nextDeadlines(state: S): readonly Deadline[];
}

export const accept = <E extends DomainEvent>(
  ...events: EventDraft<E>[]
): Decision<E> => ({ ok: true, events });

export const reject = <E extends DomainEvent>(
  code: string,
  params?: Rejection["params"],
): Decision<E> => ({
  ok: false,
  error: params === undefined ? { code } : { code, params },
});

/** Rebuilds state from a stream. Superseded events are the caller's concern (§8.3). */
export function replay<S, I extends Intent, E extends DomainEvent>(
  machine: Pick<Machine<S, I, E>, "evolve">,
  initial: S,
  events: Iterable<E>,
): S {
  let state = initial;
  for (const event of events) state = machine.evolve(state, event);
  return state;
}

/** The earliest deadline, or `undefined` if there is none. */
export function earliestDeadline(
  deadlines: readonly Deadline[],
): Deadline | undefined {
  let best: Deadline | undefined;
  for (const d of deadlines) {
    if (best === undefined || Temporal.Instant.compare(d.at, best.at) < 0) {
      best = d;
    }
  }
  return best;
}

export type StepResult<S, E extends DomainEvent> =
  | { ok: true; state: S; events: E[] }
  | { ok: false; error: Rejection };

/**
 * Runs `decide`, stamps the drafts into full events (seq, game, time, actor,
 * intent id) and folds them into the state. The caller persists the events and
 * passes `nextSeq` = last seq + 1.
 */
export function step<S, I extends Intent, E extends DomainEvent>(
  machine: Machine<S, I, E>,
  state: S,
  intent: I | ClockTick,
  ctx: DecideContext,
  stream: { gameId: Id<"Game">; nextSeq: number },
): StepResult<S, E> {
  const decision = machine.decide(state, intent, ctx);
  if (!decision.ok) return decision;
  const intentId = "intentId" in intent ? intent.intentId : undefined;
  let next = state;
  const events: E[] = decision.events.map((draft, i) => {
    const event = {
      ...draft,
      seq: stream.nextSeq + i,
      gameId: stream.gameId,
      at: ctx.now,
      actor: draft.actor ?? ctx.actor,
      ...(intentId === undefined ? {} : { intentId }),
    } as unknown as E;
    next = machine.evolve(next, event);
    return event;
  });
  return { ok: true, state: next, events };
}
