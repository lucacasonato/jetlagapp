// How seekers choose what to ask. The catalog is the rules' own, so the ids
// are the ones the server accepts; questions the bots cannot ask by
// themselves (photos, thermometers with two pins, custom distances, rides on
// transit) are left out, and so are those that need a layer the map lacks.
import { QUESTIONS } from "@jetlag/rules";
import type { Rng } from "./rng.ts";

export const STRATEGIES = ["spread", "radar"] as const;
export type Strategy = (typeof STRATEGIES)[number];

/**
 * Ids of the questions of size S that a bot can ask with one tap, on a map
 * without the layers in `missing`.
 */
export function simpleQuestions(
  missing: ReadonlySet<string> = new Set(),
): string[] {
  return QUESTIONS.filter((q) =>
    q.sizes.includes("S") &&
    q.answerSource === "computed" &&
    q.category !== "thermometer" &&
    q.category !== "tentacle" &&
    !(q.param !== undefined && "kind" in q.param) &&
    q.seekerInputs.every((input) => input.kind === "ask_fix") &&
    q.preconditions.every((p) => p.kind === "map_layers_available") &&
    q.requiredLayers.every((layer) => !missing.has(layer))
  ).map((q) => q.id);
}

/**
 * The order in which a seeker team tries questions. `spread` takes one of each
 * category in turn; `radar` asks the radars first, the large ones before the
 * small, and then the rest.
 */
export function askOrder(
  strategy: Strategy,
  rng: Rng,
  missing: ReadonlySet<string> = new Set(),
): string[] {
  const ids = simpleQuestions(missing);
  const byCategory = new Map<string, string[]>();
  for (const id of ids) {
    const category = id.split(".")[0]!;
    byCategory.set(category, [...(byCategory.get(category) ?? []), id]);
  }
  if (strategy === "radar") {
    const radars = (byCategory.get("radar") ?? []).toReversed();
    const rest = rng.shuffle(ids.filter((id) => !id.startsWith("radar.")));
    return [...radars, ...rest];
  }
  const lists = rng.shuffle([...byCategory.keys()]).map((c) =>
    rng.shuffle(byCategory.get(c)!)
  );
  const out: string[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) {
    for (const list of lists) if (i < list.length) out.push(list[i]!);
  }
  return out;
}
