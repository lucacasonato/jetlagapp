import { assertEquals, assertThrows } from "@std/assert";
import {
  assignShards,
  parseShard,
  readTimings,
  specFiles,
  takeShard,
} from "./shards.ts";

Deno.test("parseShard and takeShard", () => {
  assertEquals(parseShard("2/3"), { index: 2, count: 3 });
  assertThrows(() => parseShard("4/3"), Error, "shard must look like");
  assertThrows(() => parseShard("x"), Error, "shard must look like");
  assertEquals(takeShard(["--project=webkit", "--shard=1/3", "-g", "x"]), {
    args: ["--project=webkit", "-g", "x"],
    shard: { index: 1, count: 3 },
  });
  assertEquals(takeShard(["--shard", "3/3"]).shard, { index: 3, count: 3 });
  assertEquals(takeShard(["-g", "x"]), { args: ["-g", "x"], shard: undefined });
});

Deno.test("assignShards deals the longest files to the lightest shard", () => {
  const timings = { a: 60, b: 50, c: 40, d: 30, e: 20, f: 10 };
  const shards = assignShards(Object.keys(timings), timings, 2);
  assertEquals(shards, [["a", "d", "e"], ["b", "c", "f"]]);
});

Deno.test("assignShards gives a new spec the median weight", () => {
  const timings = { a: 10, b: 10, c: 10 };
  const shards = assignShards(["a", "b", "c", "new"], timings, 2);
  assertEquals(shards.flat().sort(), ["a", "b", "c", "new"]);
  assertEquals(shards.map((s) => s.length), [2, 2]);
});

Deno.test("every web spec is in exactly one shard, and none is stale", () => {
  const files = specFiles();
  const timings = readTimings();
  assertEquals(
    Object.keys(timings).filter((f) => !files.includes(f)),
    [],
    "shard-timings.json names a spec that is gone: deno task e2e:timings",
  );
  for (const count of [2, 3, 4]) {
    const shards = assignShards(files, timings, count);
    assertEquals(shards.flat().sort(), files);
  }
});
