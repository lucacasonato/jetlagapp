// Re-applies the author's feature decisions to the candidates of a build
// (02 §1.10). Decisions are keyed by candidate id (the primary source ref), so
// a rebuild with fresher data finds the same objects. They apply in order. A
// decision whose target is not in the build is returned as an orphan and has
// no effect.
import type { ClipArea } from "@jetlag/geo";
import { degToE6, e6ToDeg } from "@jetlag/geo/format";
import type {
  BBoxDeg,
  CurationDecision,
  OrphanedDecision,
} from "@jetlag/maps-protocol";
import type { BuiltCandidate, CategoryResult } from "./candidates.ts";
import type { FeatureCategoryKey } from "./categories.ts";
import { distanceToBorderM } from "./geometry.ts";
import type { CandidateStatus, SourceRef } from "./types.ts";

/** Refs the author wants kept out of every pipeline merge, per category. */
export function detachedRefs(
  decisions: readonly CurationDecision[],
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const d of decisions) {
    if (d.action !== "split") continue;
    const set = out.get(d.category) ?? new Set<string>();
    set.add(d.target);
    out.set(d.category, set);
  }
  return out;
}

export interface DecisionContext {
  bbox: BBoxDeg;
  area?: ClipArea;
  /** The status the rules alone give a candidate inside the border. */
  ruleStatus: (key: FeatureCategoryKey, c: BuiltCandidate) => CandidateStatus;
}

type Verdict = "accept" | "reject";

function mergeSources(into: SourceRef[], from: readonly SourceRef[]): void {
  const have = new Set(into.map((s) => s.ref));
  for (const s of from) {
    if (!have.has(s.ref)) {
      into.push(s);
      have.add(s.ref);
    }
  }
}

function withoutSignal<T extends string>(list: T[], signal: T): T[] {
  return list.filter((s) => s !== signal);
}

/**
 * Applies `decisions` to `results` in place and returns the orphans.
 * Decisions of a category that is disabled, or that has no candidates (line
 * and area layers other than the high-speed lines), wait: the author may
 * enable the category again.
 */
export function applyDecisions(
  results: Map<FeatureCategoryKey, CategoryResult>,
  decisions: readonly CurationDecision[],
  ctx: DecisionContext,
): OrphanedDecision[] {
  const orphans: OrphanedDecision[] = [];
  const byId = new Map<FeatureCategoryKey, Map<string, BuiltCandidate>>();
  for (const [key, r] of results) {
    if (r.enabled) byId.set(key, new Map(r.candidates.map((c) => [c.id, c])));
  }
  const verdicts = new Map<BuiltCandidate, Verdict>();
  const keyOf = (c: BuiltCandidate) => c.category as FeatureCategoryKey;

  /** Border, then the author's verdict, then the rules. */
  const settle = (c: BuiltCandidate) => {
    const outside = distanceToBorderM(
      [e6ToDeg(c.lonE6), e6ToDeg(c.latE6)],
      ctx.bbox,
      ctx.area,
    ) > 0;
    c.signals = outside
      ? [...new Set([...c.signals, "outside_border_near" as const])]
      : withoutSignal(c.signals, "outside_border_near");
    const verdict = verdicts.get(c);
    c.status = outside
      ? "outside_border"
      : verdict === "accept"
      ? "included"
      : verdict === "reject"
      ? "rejected"
      : ctx.ruleStatus(keyOf(c), c);
    if (c.status !== "included") delete c.selectedBy;
  };
  const record = (c: BuiltCandidate, d: CurationDecision) => {
    c.decisions = [...(c.decisions ?? []), d];
  };

  for (const d of decisions) {
    const cat = d.category as FeatureCategoryKey;
    const table = byId.get(cat);
    if (table === undefined) continue;
    const orphan = (missing?: string[]) => {
      if (d.action === "add") return;
      orphans.push({
        decisionId: d.id,
        action: d.action,
        category: d.category,
        target: d.target,
        ...(missing === undefined || missing.length === 0 ? {} : { missing }),
      });
    };

    if (d.action === "add") {
      const c: BuiltCandidate = {
        id: d.target,
        category: d.category,
        name: d.name,
        lonE6: degToE6(d.lon),
        latE6: degToE6(d.lat),
        confidence: "high",
        signals: [],
        suggestReject: false,
        status: "included",
        sources: [{ kind: "manual", ref: d.target }],
        selectedBy: { decisionId: d.id },
        decisions: [d],
      };
      verdicts.set(c, "accept");
      table.set(c.id, c);
      settle(c);
      if (c.status === "included") c.selectedBy = { decisionId: d.id };
      continue;
    }

    const c = table.get(d.target);
    if (c === undefined) {
      orphan();
      continue;
    }

    switch (d.action) {
      case "accept":
      case "reject":
        verdicts.set(c, d.action);
        record(c, d);
        settle(c);
        if (c.status === "included") c.selectedBy = { decisionId: d.id };
        break;
      case "restore":
        verdicts.delete(c);
        record(c, d);
        settle(c);
        break;
      case "rename":
        c.name = d.name;
        record(c, d);
        break;
      case "move":
        // The path of a line is its geometry: only points have an icon to move.
        if (c.path !== undefined) {
          orphan();
          break;
        }
        c.lonE6 = degToE6(d.lon);
        c.latE6 = degToE6(d.lat);
        record(c, d);
        settle(c);
        break;
      case "recategorize": {
        const to = d.to as FeatureCategoryKey;
        const target = byId.get(to);
        if (target === undefined) {
          orphan();
          break;
        }
        table.delete(c.id);
        c.category = d.to;
        delete c.mergeWith;
        c.signals = withoutSignal(c.signals, "duplicate_cluster");
        verdicts.set(c, "accept");
        record(c, d);
        target.set(c.id, c);
        settle(c);
        if (c.status === "included") c.selectedBy = { decisionId: d.id };
        break;
      }
      case "merge": {
        const absorbed: BuiltCandidate[] = [];
        const missing: string[] = [];
        for (const id of d.members) {
          if (id === c.id) continue;
          const m = table.get(id);
          if (m === undefined) missing.push(id);
          else absorbed.push(m);
        }
        if (missing.length > 0 && absorbed.length === 0) {
          orphan(missing);
          break;
        }
        if (missing.length > 0) orphan(missing);
        const gone = new Set(absorbed.map((m) => m.id));
        for (const m of absorbed) {
          mergeSources(c.sources, m.sources);
          if (c.name === undefined && m.name !== undefined) c.name = m.name;
          if (m.areaHa !== undefined && (c.areaHa ?? 0) < m.areaHa) {
            c.areaHa = m.areaHa;
          }
          table.delete(m.id);
          verdicts.delete(m);
        }
        c.mergedFrom = [
          ...new Set([
            ...(c.mergedFrom ?? []),
            ...gone,
            ...(
              absorbed.flatMap((m) => m.mergedFrom ?? [])
            ),
          ]),
        ].sort();
        // Duplicate clusters no longer point at what is gone.
        for (const other of table.values()) {
          if (other.mergeWith === undefined) continue;
          const left = other.mergeWith.filter((id) => !gone.has(id));
          if (left.length === other.mergeWith.length) continue;
          if (left.length === 0) {
            delete other.mergeWith;
            other.signals = withoutSignal(other.signals, "duplicate_cluster");
          } else other.mergeWith = left;
        }
        if (d.name !== undefined) c.name = d.name;
        if (d.point !== undefined) {
          c.lonE6 = degToE6(d.point.lon);
          c.latE6 = degToE6(d.point.lat);
        }
        verdicts.set(c, "accept");
        record(c, d);
        settle(c);
        if (c.status === "included") c.selectedBy = { decisionId: d.id };
        break;
      }
      case "split":
        // The merge itself was prevented before the duplicate clusters formed.
        record(c, d);
        break;
    }
  }

  for (const [key, table] of byId) {
    results.get(key)!.candidates = [...table.values()];
  }
  return orphans;
}
