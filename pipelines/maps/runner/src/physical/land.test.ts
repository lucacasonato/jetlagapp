import { assert, assertEquals, assertRejects } from "@std/assert";
import { BuildFailure } from "../errors.ts";
import { MemoryStore } from "../store.ts";
import { fakeFetch, TEST_LAND_URL } from "../testing.ts";
import { fetchLandZip, landCacheKey } from "./land.ts";

const SETTINGS = {
  landBase: "https://osmdata.test",
  limits: { maxExtractBytes: 1_000 },
};
const NOW = () => Temporal.Instant.from("2026-12-23T12:00:00Z");

Deno.test("land polygons are cached per month of the extract", () => {
  assertEquals(
    landCacheKey("2026-12-22"),
    "sources/land/2026-12/land-polygons-split-4326.zip",
  );
});

Deno.test("the zip is downloaded once a month and then comes from S3", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const store = new MemoryStore();
    const fetchFn = fakeFetch({
      [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
    });
    const options = {
      store,
      settings: SETTINGS,
      extractDate: "2026-12-22",
      path: `${dir}/land.zip`,
      now: NOW,
      fetchFn,
    };
    assertEquals(await fetchLandZip(options), false);
    assertEquals(await Deno.readTextFile(`${dir}/land.zip`), "land polygons");
    assertEquals(fetchFn.calls, [`GET ${TEST_LAND_URL}`]);
    const sidecar = JSON.parse(
      new TextDecoder().decode(
        store.objects.get(`${landCacheKey("2026-12-22")}.json`)!,
      ),
    );
    assertEquals(sidecar.bytes, 13);
    assertEquals(sidecar.month, "2026-12");

    await Deno.remove(`${dir}/land.zip`);
    // Another extract of the same month: from the cache.
    assertEquals(
      await fetchLandZip({ ...options, extractDate: "2026-12-30" }),
      true,
    );
    assertEquals(await Deno.readTextFile(`${dir}/land.zip`), "land polygons");
    assertEquals(fetchFn.calls.length, 1);

    // The next month downloads again.
    await fetchLandZip({ ...options, extractDate: "2027-01-02" });
    assertEquals(fetchFn.calls.length, 2);
    assert(store.objects.has(landCacheKey("2027-01-02")));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a missing or oversized file is a source failure", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const base = {
      store: new MemoryStore(),
      settings: SETTINGS,
      extractDate: "2026-12-22",
      path: `${dir}/land.zip`,
      now: NOW,
    };
    const missing = await assertRejects(
      () => fetchLandZip({ ...base, fetchFn: fakeFetch({}) }),
      BuildFailure,
    );
    assertEquals(missing.code, "source.unavailable");
    assertEquals(missing.params.source, "land");
    const big = await assertRejects(
      () =>
        fetchLandZip({
          ...base,
          fetchFn: fakeFetch({ [TEST_LAND_URL]: new Uint8Array(2_000) }),
        }),
      BuildFailure,
    );
    assertEquals(big.code, "map.too_large");
    assertEquals(big.params.what, "land");
    // Nothing was cached.
    assertEquals(base.store.writes, []);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
