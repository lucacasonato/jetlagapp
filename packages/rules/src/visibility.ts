// Visibility rules and per-viewer projections (01 §9, 05 §4.5, D6).
//
// Every event type declares a `VisibilityRule` next to its definition. The
// rule says who sees the full payload, what everyone else sees instead, and
// which of the D6 reveal exceptions apply. A projection is a pure function of
// (event, viewer, reveal state), so a field that is not projected cannot
// leak.
//
// Compile-time exhaustiveness: `VisibilityRules<E>` is a mapped type with one
// required key per `E["type"]`. Adding an event to a union without a rule, or
// adding a rule for an unknown type, fails the type check.
//
// Fail closed: no rule at runtime, no matching audience and no redaction all
// mean the viewer gets nothing (`null`).

import type { DomainEvent, EventActor, Id, Visibility } from "./harness.ts";

// ---------------------------------------------------------------------------
// Viewers

/**
 * Who a projected stream is for (05 §4.4). `spectator` is reserved: it gets the
 * public view only. `user_private` is the per-user stream for items that are
 * private to one member (resume positions and the like).
 */
export type ViewerClass =
  | "hider_team"
  | "seeker_side"
  | "spectator"
  | "user_private";

export type Viewer =
  | { class: "hider_team" }
  | { class: "seeker_side" }
  | { class: "spectator" }
  | { class: "user_private"; membership: Id<"Membership"> };

// ---------------------------------------------------------------------------
// Rules

/** `"full"` is the payload unchanged. A function must build a fresh value. */
export type Projection<P> = "full" | ((payload: P) => unknown);

/**
 * The D6 reveal exceptions. A reveal replaces what viewers outside the event's
 * audience see, once its trigger holds.
 *
 * - `move_original_station`, `time_trap`: the event itself is the trigger.
 * - `long_shot_correct_guess`: the trigger is `correct(payload)`.
 * - `untethered_spirit`: the event's run is in `RevealState.trackerReversedRuns`.
 * - `end_of_run`: the event's run is in `RevealState.revealedRuns`.
 * - `end_of_game`: `RevealState.gameEnded`.
 *
 * If several reveals trigger, the first in the array wins.
 */
export type Reveal<P> =
  | { kind: "move_original_station"; project: Projection<P> }
  | { kind: "time_trap"; project: Projection<P> }
  | {
    kind: "long_shot_correct_guess";
    correct: (payload: P) => boolean;
    project: Projection<P>;
  }
  | { kind: "untethered_spirit"; project: Projection<P> }
  | { kind: "end_of_run"; project: Projection<P> }
  | { kind: "end_of_game"; project: Projection<P> };

export type RevealKind = Reveal<never>["kind"];

export interface VisibilityRule<P> {
  /** Audience of the full payload. The declared default for the type. */
  visibility: Visibility;
  /** Overrides `visibility` when it depends on the payload (e.g. silent powerups). */
  visibilityWhen?: (payload: P) => Visibility;
  /**
   * For `actor_only`: the members whose `user_private` stream gets the full
   * payload. Defaults to the event's actor when that is a member.
   */
  recipients?: (payload: P, actor: EventActor) => readonly Id<"Membership">[];
  /**
   * What viewers outside the audience see instead. Build it by picking fields
   * (`pick`), never by deleting them, so new fields stay hidden. Omitted means
   * they see nothing, not even that the event exists.
   */
  redact?: (payload: P) => unknown;
  /** Required, even if empty, so every rule states its exceptions. */
  reveals: readonly Reveal<P>[];
}

/** The payload type of event type `K` in union `E`. */
export type PayloadOf<E extends DomainEvent, K extends E["type"]> = Extract<
  E,
  { type: K }
>["payload"];

/** One rule per event type, exhaustive over the union. */
export type VisibilityRules<E extends DomainEvent> = {
  readonly [K in E["type"]]: VisibilityRule<PayloadOf<E, K>>;
};

/**
 * Declares the rules of one event module. `E` is the module's event union:
 * a type without a rule, or a rule for a type not in `E`, does not compile.
 */
export function defineVisibility<E extends DomainEvent>(
  rules: VisibilityRules<E>,
): VisibilityRules<E> {
  return rules;
}

type AnyRules = { readonly [type: string]: VisibilityRule<never> };
type UnionToIntersection<U> =
  (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I
    : never;

/**
 * Combines the rules of several modules. Throws if two modules declare the
 * same event type.
 */
export function mergeRules<const M extends readonly AnyRules[]>(
  ...modules: M
): UnionToIntersection<M[number]> {
  const merged: Record<string, VisibilityRule<never>> = {};
  for (const rules of modules) {
    for (const [type, rule] of Object.entries(rules)) {
      if (Object.hasOwn(merged, type)) {
        throw new Error(`duplicate visibility rule for event type ${type}`);
      }
      merged[type] = rule;
    }
  }
  return merged as UnionToIntersection<M[number]>;
}

/** Copies only the listed keys. The safe way to write a `redact` function. */
export function pick<T extends object, const K extends keyof T>(
  value: T,
  keys: readonly K[],
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) {
    if (Object.hasOwn(value, key)) out[key] = value[key];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reveal state

/**
 * Facts that trigger state-based reveals. The gateway derives them from the
 * stream (`RunRevealed`, `TrackerReversed`, `GameEnded`). Pass the state as of
 * the moment the event is fanned out, so a stream stays deterministic.
 */
export interface RevealState {
  /** Runs after `RunRevealed`. */
  revealedRuns: ReadonlySet<Id<"Run">>;
  /** Runs where Untethered Spirit has reversed the tracker. */
  trackerReversedRuns: ReadonlySet<Id<"Run">>;
  /** After `GameEnded` (the RNG seed is revealed). */
  gameEnded: boolean;
}

export const NO_REVEALS: RevealState = {
  revealedRuns: new Set(),
  trackerReversedRuns: new Set(),
  gameEnded: false,
};

// ---------------------------------------------------------------------------
// Projection

export type ProjectedView = "full" | "redacted" | "revealed";

/** An event as one viewer class sees it. Never carries hidden fields. */
export interface ProjectedEvent<T extends string = string> {
  seq: number;
  gameId: Id<"Game">;
  runId?: Id<"Run">;
  type: T;
  at: Temporal.Instant;
  /** Only present in a full view; a redacted view hides who caused it. */
  actor?: EventActor;
  view: ProjectedView;
  /** The exception that opened this view, when `view` is `revealed`. */
  revealedBy?: RevealKind;
  payload: unknown;
}

export interface EventVisibility<E extends DomainEvent> {
  readonly rules: VisibilityRules<E>;
  /** The visibility to stamp on a new event (`DomainEvent.visibility`). */
  visibilityOf<K extends E["type"]>(
    type: K,
    payload: PayloadOf<E, K>,
  ): Visibility;
  /** The declared default per event type. */
  table(): Record<E["type"], Visibility>;
  /**
   * What `viewer` sees of `event`, or `null` if nothing. Uses only the rule,
   * not the `visibility` or `publicRedaction` stored on the event, so a wrong
   * stamp cannot leak. The caller assigns dense per-stream sequence numbers to
   * the events that are not `null` (05 §4.4).
   */
  project(
    event: E,
    viewer: Viewer,
    state?: RevealState,
  ): ProjectedEvent<E["type"]> | null;
}

/** Builds the registry. `E` is the central event union. */
export function createVisibility<E extends DomainEvent>(
  rules: VisibilityRules<E>,
): EventVisibility<E> {
  type Rule = VisibilityRule<unknown>;
  const ruleOf = (type: string): Rule | undefined =>
    Object.hasOwn(rules, type)
      ? (rules as unknown as Record<string, Rule>)[type]
      : undefined;

  const effective = (rule: Rule, payload: unknown): Visibility =>
    rule.visibilityWhen?.(payload) ?? rule.visibility;

  return {
    rules,
    visibilityOf(type, payload) {
      const rule = ruleOf(type);
      if (rule === undefined) throw new Error(`no visibility rule for ${type}`);
      return effective(rule, payload);
    },
    table() {
      const out: Record<string, Visibility> = {};
      for (const [type, rule] of Object.entries(rules)) {
        out[type] = (rule as Rule).visibility;
      }
      return out as Record<E["type"], Visibility>;
    },
    project(event, viewer, state = NO_REVEALS) {
      const rule = ruleOf(event.type);
      if (rule === undefined) return null;
      const payload: unknown = event.payload;
      const base = {
        seq: event.seq,
        gameId: event.gameId,
        ...(event.runId === undefined ? {} : { runId: event.runId }),
        type: event.type,
        at: event.at,
      };

      if (inAudience(effective(rule, payload), rule, event, viewer)) {
        return { ...base, actor: event.actor, view: "full", payload };
      }
      // The per-user stream only carries items private to that user.
      if (viewer.class === "user_private") return null;

      for (const reveal of rule.reveals) {
        if (!revealApplies(reveal, event, state)) continue;
        return {
          ...base,
          view: "revealed",
          revealedBy: reveal.kind,
          payload: apply(reveal.project, payload),
        };
      }
      if (rule.redact === undefined) return null;
      return { ...base, view: "redacted", payload: rule.redact(payload) };
    },
  };
}

function apply(projection: Projection<unknown>, payload: unknown): unknown {
  return projection === "full" ? payload : projection(payload);
}

function inAudience(
  visibility: Visibility,
  rule: VisibilityRule<unknown>,
  event: DomainEvent,
  viewer: Viewer,
): boolean {
  switch (visibility) {
    case "public":
      // Members read public events from their team stream, not the user one.
      return viewer.class !== "user_private";
    case "hider_team":
      return viewer.class === "hider_team";
    case "seeker_side":
      return viewer.class === "seeker_side";
    case "server_only":
      return false;
    case "actor_only": {
      if (viewer.class !== "user_private") return false;
      const recipients = rule.recipients !== undefined
        ? rule.recipients(event.payload, event.actor)
        : isMember(event.actor)
        ? [event.actor]
        : [];
      return recipients.includes(viewer.membership);
    }
  }
}

function isMember(actor: EventActor): actor is Id<"Membership"> {
  return actor !== "system" && actor !== "timer";
}

function revealApplies(
  reveal: Reveal<unknown>,
  event: DomainEvent,
  state: RevealState,
): boolean {
  switch (reveal.kind) {
    case "move_original_station":
    case "time_trap":
      return true;
    case "long_shot_correct_guess":
      return reveal.correct(event.payload);
    case "untethered_spirit":
      return event.runId !== undefined &&
        state.trackerReversedRuns.has(event.runId);
    case "end_of_run":
      return event.runId !== undefined && state.revealedRuns.has(event.runId);
    case "end_of_game":
      return state.gameEnded;
  }
}
