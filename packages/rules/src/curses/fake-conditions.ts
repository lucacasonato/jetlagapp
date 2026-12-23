// A fake `CurseConditionPort` for rules tests. Results are set per condition
// id; a condition without a result comes back computed and passing.
import type {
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
