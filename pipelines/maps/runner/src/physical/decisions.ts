// The author's decisions on the doubtful items of the physical layers (02
// §1.9, §1.10): stretches of coast and bodies of water. They are accept,
// reject and restore, keyed like the other decisions: the target of a
// `coastline` decision is the id of the stretch, the target of a
// `body_of_water` decision is the OSM ref of the water. Later decisions win.
import type { CurationDecision, OrphanedDecision } from "@jetlag/maps-protocol";

export type AreaCategory = "coastline" | "body_of_water";

type AreaDecision =
  & Extract<
    CurationDecision,
    { action: "accept" | "reject" | "restore" }
  >
  & { category: AreaCategory };

const isAreaDecision = (d: CurationDecision): d is AreaDecision =>
  (d.category === "coastline" || d.category === "body_of_water") &&
  (d.action === "accept" || d.action === "reject" || d.action === "restore");

/** What the layer scripts take: which review items the author turned around. */
export interface AreaVerdicts {
  /** Doubtful shore the author wants in the coastline. Review ids. */
  coastAccepted: string[];
  /** Shore the rules include and the author wants out. Review ids. */
  coastRejected: string[];
  /** Water the author wants in the body of water layer. Area ids (`a246`). */
  waterAccepted: string[];
}

/** The id `osmium export` gives the area of an OSM ref: ways 2n, relations 2n + 1. Null for any other ref. */
export function areaIdOfOsmRef(ref: string): string | null {
  const match = /^osm:([wr])([1-9][0-9]{0,15})$/.exec(ref);
  if (match === null) return null;
  const n = Number(match[2]);
  if (!Number.isSafeInteger(n * 2 + 1)) return null;
  return `a${match[1] === "w" ? n * 2 : n * 2 + 1}`;
}

/** The verdict that stands for each target after all decisions: the newest accept or reject, unless a restore came after it. */
function standing(
  decisions: readonly CurationDecision[],
): Map<string, { category: AreaCategory; target: string; verdict: string }> {
  const out = new Map<
    string,
    { category: AreaCategory; target: string; verdict: string }
  >();
  for (const d of decisions) {
    if (!isAreaDecision(d)) continue;
    const key = `${d.category}\0${d.target}`;
    if (d.action === "restore") out.delete(key);
    else {
      out.set(key, {
        category: d.category,
        target: d.target,
        verdict: d.action,
      });
    }
  }
  return out;
}

export function areaVerdicts(
  decisions: readonly CurationDecision[],
): AreaVerdicts {
  const coastAccepted: string[] = [];
  const coastRejected: string[] = [];
  const waterAccepted: string[] = [];
  for (const v of standing(decisions).values()) {
    if (v.category === "coastline") {
      (v.verdict === "accept" ? coastAccepted : coastRejected).push(v.target);
    } else if (v.verdict === "accept") {
      const id = areaIdOfOsmRef(v.target);
      if (id !== null) waterAccepted.push(id);
    }
  }
  return {
    coastAccepted: coastAccepted.sort(),
    coastRejected: coastRejected.sort(),
    waterAccepted: waterAccepted.sort(),
  };
}

export const hasVerdicts = (v: AreaVerdicts | undefined): v is AreaVerdicts =>
  v !== undefined &&
  (v.coastAccepted.length > 0 || v.coastRejected.length > 0 ||
    v.waterAccepted.length > 0);

interface Reviewed {
  coastline: { id: string; decisions?: CurationDecision[] }[];
  bodyOfWater: { ref: string; decisions?: CurationDecision[] }[];
}

/**
 * Records on every review item the decisions that name it, and returns the
 * decisions that name no review item of this build.
 */
export function attachDecisions(
  review: Reviewed,
  decisions: readonly CurationDecision[],
): OrphanedDecision[] {
  const mine = decisions.filter(isAreaDecision);
  const used = new Set<CurationDecision>();
  const take = (category: AreaCategory, target: string) => {
    const found = mine.filter((d) =>
      d.category === category && d.target === target
    );
    for (const d of found) used.add(d);
    return found;
  };
  for (const item of review.coastline) {
    const found = take("coastline", item.id);
    if (found.length > 0) item.decisions = found;
  }
  for (const item of review.bodyOfWater) {
    const found = take("body_of_water", item.ref);
    if (found.length > 0) item.decisions = found;
  }
  return mine.filter((d) => !used.has(d)).map((d) => ({
    decisionId: d.id,
    action: d.action,
    category: d.category,
    target: d.target,
  }));
}

/** True while the author has not accepted or rejected the item (a restore puts it back). */
export function unresolved(item: { decisions?: CurationDecision[] }): boolean {
  const last = item.decisions?.at(-1);
  return last === undefined || last.action === "restore";
}
