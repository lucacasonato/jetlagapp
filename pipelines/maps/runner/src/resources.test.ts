import { assertEquals } from "@std/assert";
import {
  canRunLayersInParallel,
  duckdbSettings,
  parseDuckdbSize,
  resourcesFromDuckdb,
} from "./resources.ts";

const GIB = 1024 ** 3;

Deno.test("DuckDB's sizes are read as bytes", () => {
  assertEquals(parseDuckdbSize("9.4 GiB"), 9.4 * GIB);
  assertEquals(parseDuckdbSize("512.0 MiB"), 512 * 1024 ** 2);
  assertEquals(parseDuckdbSize("3 GB"), 3e9);
  assertEquals(parseDuckdbSize("lots"), null);
});

Deno.test("DuckDB's defaults give the container's CPUs and memory", () => {
  // DuckDB's default limit is 80% of what it sees: 12.8 GiB is 16 GiB.
  assertEquals(resourcesFromDuckdb(8, "12.8 GiB"), {
    cpus: 8,
    memoryBytes: 16 * GIB,
  });
  assertEquals(resourcesFromDuckdb(2, "?"), { cpus: 2, memoryBytes: null });
});

Deno.test("DuckDB gets every CPU and a third of the memory", () => {
  assertEquals(
    duckdbSettings({ cpus: 8, memoryBytes: 12 * GIB }),
    "SET threads = 8;\nSET memory_limit = '4096MiB';\n",
  );
  assertEquals(
    duckdbSettings({ cpus: 2, memoryBytes: null }),
    "SET threads = 2;\n",
  );
});

Deno.test("the layers run in parallel only when two osmium runs fit", () => {
  const can = (cpus: number, gib: number | null) =>
    canRunLayersInParallel({
      cpus,
      memoryBytes: gib === null ? null : gib * GIB,
    });
  assertEquals(can(2, 4), false);
  assertEquals(can(8, 8), false);
  assertEquals(can(8, 16), true);
  assertEquals(can(1, 16), false);
  assertEquals(can(8, null), false);
});
