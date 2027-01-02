import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  covers,
  filterSha256,
  MIRROR_FILTER,
  parseExpression,
} from "./filter.ts";
import { TRANSIT_FILTER } from "../tools.ts";
import { FEATURE_CATEGORY_KEYS, osmFilters } from "../features/categories.ts";
import { ADMIN_FILTER } from "../features/step.ts";
import { BORDER_FILTER, STREET_FILTER, WATER_FILTER } from "../physical/mod.ts";

/** Every expression a layer hands `osmium tags-filter`. */
const LAYER_EXPRESSIONS = [
  ...TRANSIT_FILTER,
  ...osmFilters(FEATURE_CATEGORY_KEYS),
  ...ADMIN_FILTER,
  ...WATER_FILTER,
  ...BORDER_FILTER,
  ...STREET_FILTER,
];

Deno.test("the mirror filter keeps every object a layer reads", () => {
  const missing = LAYER_EXPRESSIONS.filter((e) => !covers(MIRROR_FILTER, e));
  assertEquals(missing, []);
});

Deno.test("every tags-filter expression in the pipeline's source is covered", async () => {
  // A layer that adds an expression inline, not through one of the constants
  // above, is caught here.
  const src = new URL("../", import.meta.url).pathname;
  const found = new Set<string>();
  const walk = async (dir: string) => {
    for await (const entry of Deno.readDir(dir)) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory) await walk(path);
      else if (
        entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") &&
        !path.includes("/mirror/")
      ) {
        // Comments name example expressions (`nwr/key=value`).
        const text = (await Deno.readTextFile(path)).split("\n")
          .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line)).join("\n");
        for (
          const m of text.matchAll(
            /["'`]((?:n|w|r|a|nw|nr|wr|nwr)\/[A-Za-z_:]+(?:=[A-Za-z_,]+)?)["'`]/g,
          )
        ) found.add(m[1]!);
      }
    }
  };
  await walk(src.replace(/\/$/, ""));
  assert(found.size > 10, `found only ${found.size} expressions`);
  const missing = [...found].filter((e) => !covers(MIRROR_FILTER, e));
  assertEquals(missing, []);
});

Deno.test("covers: key, types and values", () => {
  assert(covers(["nwr/amenity=a,b"], "n/amenity=a"));
  assert(covers(["w/highway"], "w/highway=primary"));
  assert(covers(["wr/natural=water"], "a/natural=water"));
  assert(covers(["w/x", "r/x"], "a/x"));
  assert(!covers(["w/natural=water"], "a/natural=water"));
  assert(!covers(["nwr/amenity=a"], "n/amenity=a,b"));
  assert(!covers(["nwr/amenity=a"], "n/amenity"));
  assert(!covers(["nwr/shop"], "n/amenity"));
  assertThrows(() => parseExpression("n/amenity!=a"));
});

Deno.test("the filter's hash names it", () => {
  assertEquals(filterSha256(), filterSha256([...MIRROR_FILTER]));
  assert(filterSha256() !== filterSha256(["w/highway"]));
});
