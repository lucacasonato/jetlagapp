// A fake `CurseConditionPort` for rules tests. Results are set per condition
// id; a condition without a result comes back computed and passing.
import type { GeoPoint } from "../run/state.ts";
import type {
  AskConstraintOutcome,
  AskConstraintRequest,
  CurseConditionOutcome,
  CurseConditionPort,
  CurseConditionRequest,
  CurseConditionResult,
} from "./ports.ts";

export const PASS: CurseConditionOutcome = {
  check: "computed",
  pass: true,
  seekers: [],
  facts: {},
};

export const FAIL: CurseConditionOutcome = {
  check: "computed",
  pass: false,
  seekers: [],
  facts: {},
};

export class FakeConditions implements CurseConditionPort {
  readonly results = new Map<string, CurseConditionOutcome>();
  readonly requests: CurseConditionRequest[] = [];
  /**
   * By constraint id. Without one a computed constraint passes and a
   * classified one is not on transit.
   */
  readonly constraints = new Map<string, AskConstraintOutcome>();
  readonly constraintRequests: AskConstraintRequest[] = [];
  centroid: GeoPoint | null = { lat: 47, lon: 8 };

  constraint(request: AskConstraintRequest): AskConstraintOutcome {
    this.constraintRequests.push(request);
    const set = this.constraints.get(request.constraint);
    if (set !== undefined) return set;
    const classified = request.card.effects.some((e) =>
      e.type === "next_question_constraint" &&
      e.constraint === request.constraint && e.check === "classifier"
    );
    return classified
      ? { check: "classifier", hint: "off_transit" }
      : { check: "computed", pass: true, facts: {} };
  }

  seekerCentroid(): GeoPoint | null {
    return this.centroid;
  }

  evaluate(request: CurseConditionRequest): readonly CurseConditionResult[] {
    this.requests.push(request);
    const out: CurseConditionResult[] = [];
    for (const cost of request.card.costs) {
      const id = cost.type === "condition"
        ? cost.id
        : cost.type === "zone_radius" && cost.mustBeInsideNewZone
        ? "zone_radius"
        : null;
      if (id === null) continue;
      out.push({ id, outcome: this.results.get(id) ?? PASS });
    }
    return out;
  }
}
