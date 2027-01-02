// What the cast sheet asks for and when it can move on (03 §2.9.6). Pure:
// the plan of the chosen curse and the sheet's state go in, the cost the
// wizard shows and whether the details are done come out. The server judges
// the payment and the conditions; this keeps a plainly incomplete cast from
// being sent.
import type {
  CastCost,
  EvidenceItem,
  EvidenceSource,
  TextContent,
} from "@jetlag/ui";
import { ref } from "../lib/screens.ts";
import type { CastFlowState } from "../lib/controllers/curse-desk.ts";
import type { CastPlanView } from "../lib/controllers/curse-model.ts";

/** What the cost step does to the sheet's state. */
export interface CostHandlers {
  set(patch: Partial<Omit<CastFlowState, "open" | "offline">>): void;
  onRequest(source: EvidenceSource): void;
  onRemove(id: string): void;
  onRetry(id: string): void;
  onStart(): void;
}

/** The questions Drained Brain can ban, with their category. */
export interface BanOption {
  readonly id: string;
  readonly category: string;
  readonly text: TextContent;
}

export const BANS = 3;

const NUMERIC = new Set([
  "count",
  "duration",
  "distance",
  "percent",
  "century",
]);

/** Whether the curse records a number (a count, a time) and not a word. */
export function recordIsNumber(plan: CastPlanView): boolean {
  const kind = plan.physical?.record;
  return kind !== undefined && NUMERIC.has(kind);
}

/** The cost step of the chosen curse. */
export function costOf(
  plan: CastPlanView,
  flow: CastFlowState,
  items: readonly EvidenceItem[],
  handlers: CostHandlers,
  sending: boolean,
): CastCost {
  if (plan.discard !== undefined) {
    return {
      type: "discard",
      constraint: plan.discard.constraint,
      cards: plan.discard.cards,
      ineligible: plan.discard.ineligible,
      discardMe: plan.discard.discardMe,
    };
  }
  if (plan.dice !== undefined) {
    const physical = flow.dice.mode === "physical";
    return {
      type: "dice",
      result: physical ? flow.dice.face : null,
      source: physical ? "physical" : undefined,
      noEffectOn: plan.dice.noEffectOn,
      deferred: flow.dice.mode === "app",
      onRoll: () => handlers.set({ dice: { mode: "app", face: null } }),
      onEnter: (face) => handlers.set({ dice: { mode: "physical", face } }),
      onReset: () => handlers.set({ dice: { mode: undefined, face: null } }),
    };
  }
  const physical = plan.physical;
  if (physical !== undefined && physical.evidence.length > 0) {
    return {
      type: "physical",
      instruction: physical.instruction,
      requirements: [],
      items,
      sources: physical.evidence.includes("video")
        ? ["camera", "video", "library"]
        : ["camera", "library"],
      offline: flow.offline,
      onRequest: handlers.onRequest,
      onRemove: handlers.onRemove,
      onRetry: handlers.onRetry,
      ...(physical.timer === undefined && !physical.immediate ? {} : {
        timer: {
          label: ref("game.cast.timer.label"),
          duration: physical.timer ?? Temporal.Duration.from({ minutes: 0 }),
          startedAt: plan.startedAt,
          immediate: physical.immediate,
          starting: sending,
          onStart: handlers.onStart,
        },
      }),
    };
  }
  const lines: TextContent[] = [
    ...plan.info,
    ...plan.conditions.map((c) => c.label),
  ];
  return lines.length === 0 ? { type: "none" } : { type: "note", lines };
}

/** Whether the curse needs anything besides its cost: the details step. */
export function needsDetails(
  plan: CastPlanView,
  flow: CastFlowState,
): boolean {
  return plan.params.length > 0 || plan.physical?.record !== undefined ||
    plan.homeAddress ||
    plan.conditions.some((c) => c.level === "asserted") ||
    flow.asserting.length > 0;
}

/** Whether the details are filled in. */
export function detailsValid(
  plan: CastPlanView,
  flow: CastFlowState,
): boolean {
  if (plan.physical?.record !== undefined) {
    const record = flow.record;
    if (record === null) return false;
    if (typeof record === "string" && record.trim() === "") return false;
    if (typeof record === "number" && !(record >= 0)) return false;
  }
  if (plan.params.includes("country") && flow.country.trim() === "") {
    return false;
  }
  if (plan.params.includes("banned") && flow.banned.length !== BANS) {
    return false;
  }
  if (plan.params.includes("destination") && flow.destination === undefined) {
    return false;
  }
  if (plan.params.includes("secret") && flow.secret === undefined) return false;
  if (plan.params.includes("member") && flow.member === undefined) return false;
  if (plan.homeAddress && flow.homeAddress.trim() === "") return false;
  const asserted = [
    ...plan.conditions.filter((c) => c.level === "asserted").map((c) => c.id),
    ...flow.asserting,
  ];
  return asserted.every((id) => flow.assertions.includes(id));
}
