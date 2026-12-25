import { assert, assertEquals } from "@std/assert";
import { getQuestion } from "@jetlag/rules";
import { Rng } from "./rng.ts";
import { monacoMissingLayers } from "./places.ts";
import { askOrder, simpleQuestions } from "./strategy.ts";

Deno.test("bots only ask questions that need nothing more than a position", () => {
  const ids = simpleQuestions();
  assert(ids.length > 10);
  for (const id of ids) {
    const q = getQuestion(id);
    assertEquals(q.answerSource, "computed");
    assert(q.sizes.includes("S"));
    assert(!["photo", "thermometer", "tentacle"].includes(q.category));
  }
});

Deno.test("the order is a permutation of the questions and repeats for a seed", () => {
  for (const strategy of ["spread", "radar"] as const) {
    const a = askOrder(strategy, new Rng(9));
    assertEquals(a, askOrder(strategy, new Rng(9)));
    assertEquals([...a].sort(), [...simpleQuestions()].sort());
  }
});

Deno.test("radar asks the large radars first, spread mixes the categories", () => {
  const radar = askOrder("radar", new Rng(1));
  assert(radar[0]!.startsWith("radar."));
  const first = radar.filter((id) => id.startsWith("radar."));
  assertEquals(radar.slice(0, first.length), first);
  const spread = askOrder("spread", new Rng(1)).slice(0, 3);
  assertEquals(new Set(spread.map((id) => id.split(".")[0])).size, 3);
});

Deno.test("questions that need a layer the map lacks are not asked", async () => {
  const missing = await monacoMissingLayers();
  // The Monaco fixture has no fourth-level divisions and no metro lines.
  assert(missing.has("admin_division_4"));
  assert(simpleQuestions().includes("matching.admin_4"));
  assert(!simpleQuestions(missing).includes("matching.admin_4"));
  assert(!askOrder("spread", new Rng(1), missing).includes("matching.admin_4"));
});
