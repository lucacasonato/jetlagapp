import { assert, assertEquals, assertRejects } from "@std/assert";
import { canonicalJson, sha256Hex } from "@jetlag/geo/format";
import type { FeedSelection } from "@jetlag/maps-protocol";
import { BuildFailure } from "../errors.ts";
import { MemoryStore } from "../store.ts";
import { fakeFetch, MINI_GTFS, TEST_FEED_URL } from "../testing.ts";
import {
  type CatalogSnapshot,
  loadCatalog,
  regionsFromTar,
  tarFiles,
} from "./catalog.ts";
import { type FeedDeps, loadFeeds } from "./feeds.ts";

const enc = new TextEncoder();
const NOW = Temporal.Instant.from("2026-12-23T12:00:00Z");
const COMMIT = "a".repeat(40);

/** A ustar archive of regular files. */
function tar(files: Record<string, string>): Uint8Array {
  const blocks: Uint8Array[] = [];
  const header = (name: string, size: number, type = "0") => {
    const h = new Uint8Array(512);
    h.set(enc.encode(name), 0);
    h.set(enc.encode(`${size.toString(8).padStart(11, "0")}\0`), 124);
    h[156] = type.charCodeAt(0);
    return h;
  };
  blocks.push(header("pax_global_header", 0, "g"));
  for (const [name, text] of Object.entries(files)) {
    const data = enc.encode(text);
    blocks.push(header(name, data.length));
    const padded = new Uint8Array(Math.ceil(data.length / 512) * 512);
    padded.set(data);
    blocks.push(padded);
  }
  blocks.push(new Uint8Array(1024));
  return new Uint8Array(blocks.flatMap((b) => [...b]));
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const REGION_FX = {
  maintainers: [{ name: "x" }],
  sources: [
    {
      name: "mini",
      type: "http",
      url: TEST_FEED_URL,
      "drop-shapes": true,
      "use-gtfsclean": true,
      license: {
        "spdx-identifier": "CC-BY-4.0",
        url: "https://example.invalid/licence",
        publisher: "Fixture Transit Co",
        "attribution-text": "Data by Fixture Transit Co",
      },
    },
    { name: "rt", type: "url", spec: "gtfs-rt", url: "https://feeds.test/rt" },
    { name: "old", type: "http", url: TEST_FEED_URL, skip: true },
    { name: "ftp", type: "ftp", url: "ftp://feeds.test/x.zip" },
    { name: "plain", type: "http", url: "ftp://feeds.test/x.zip" },
    { name: "mdb", type: "mobility-database", "mdb-id": "tdg-1" },
    {
      name: "lux",
      type: "http",
      url: "https://data.test/api/dataset/",
      function: "data_public_lu_latest_resource",
    },
    {
      name: "weird",
      type: "http",
      url: "https://data.test/x",
      function: "mvo_keycloak_token",
    },
  ],
};

function seededStore(): MemoryStore {
  const store = new MemoryStore();
  const snapshot: CatalogSnapshot = {
    commit: COMMIT,
    fetchedAt: NOW.toString(),
    regions: { fx: REGION_FX },
  };
  store.objects.set(
    `sources/transitous/${COMMIT}.json`,
    enc.encode(canonicalJson(snapshot)),
  );
  store.objects.set(
    "sources/transitous/latest.json",
    enc.encode(JSON.stringify({ commit: COMMIT })),
  );
  return store;
}

const MDB_CSV = [
  "id,data_type,provider,urls.direct_download,urls.license",
  "tdg-0,gtfs,Other,https://other.test/x.zip,",
  `tdg-1,gtfs,Compagnie Test,${TEST_FEED_URL},https://example.invalid/etalab`,
].join("\n");

const LUX_API = JSON.stringify({
  resources: [
    {
      last_modified: "2026-12-10T08:00:00+00:00",
      latest: "https://data.test/old.zip",
    },
    { last_modified: "2026-12-17T05:00:00+00:00", latest: TEST_FEED_URL },
  ],
});

async function setup(
  options: {
    store?: MemoryStore;
    fetchFn?: typeof fetch & { calls: string[] };
  } = {},
) {
  const store = options.store ?? seededStore();
  const zip = await Deno.readFile(MINI_GTFS);
  const fetchFn = options.fetchFn ?? fakeFetch({
    [TEST_FEED_URL]: zip,
    "https://files.mobilitydatabase.org/feeds_v2.csv": enc.encode(MDB_CSV),
    "https://data.test/api/dataset/": enc.encode(LUX_API),
  });
  const workDir = await Deno.makeTempDir({ prefix: "feeds-test-" });
  const progress: string[] = [];
  const deps: FeedDeps = {
    store,
    now: () => NOW,
    fetchFn,
    maxBytes: 1_000_000,
    workDir,
    catalogCommit: undefined,
    progress: (code) => progress.push(code),
  };
  return {
    store,
    fetchFn: fetchFn as typeof fetch & { calls: string[] },
    deps,
    progress,
    zip,
    cleanup: () => Deno.remove(workDir, { recursive: true }),
  };
}

const sel = (
  patch: Partial<FeedSelection> & { feedId: string },
): FeedSelection => ({
  catalog: "transitous",
  excludeRoutes: [],
  ...patch,
});

Deno.test("catalog: a tarball becomes region files; broken ones and other paths are left out", () => {
  const archive = tar({
    "transitous-abc/feeds/lu.json": JSON.stringify({
      sources: [{ name: "a", type: "http" }],
    }),
    "transitous-abc/feeds/us-ca.json": JSON.stringify({ sources: [] }),
    "transitous-abc/feeds/bad.json": "{not json",
    "transitous-abc/scripts/lu.lua": "x",
    "transitous-abc/feeds/readme.txt": "x",
  });
  assertEquals([...tarFiles(archive)].length, 5);
  assertEquals(Object.keys(regionsFromTar(archive)).sort(), ["lu", "us-ca"]);
});

Deno.test("catalog: the newest commit is synced once, then read from the store", async () => {
  const archive = await gzip(tar({
    [`transitous-${COMMIT}/feeds/fx.json`]: JSON.stringify(REGION_FX),
  }));
  const fetchFn = fakeFetch({
    "https://api.github.com/repos/public-transport/transitous/commits/main": enc
      .encode(JSON.stringify({ sha: COMMIT })),
    [`https://codeload.github.com/public-transport/transitous/tar.gz/${COMMIT}`]:
      archive,
  });
  const store = new MemoryStore();
  const first = await loadCatalog(store, () => NOW, { fetchFn });
  assertEquals(first.commit, COMMIT);
  assertEquals(Object.keys(first.regions), ["fx"]);
  assertEquals(fetchFn.calls.length, 2);
  const again = await loadCatalog(store, () => NOW, { fetchFn });
  assertEquals(again, first);
  assertEquals(fetchFn.calls.length, 2);
  // A commit that is pinned and stored needs no network either.
  assertEquals(
    (await loadCatalog(store, () => NOW, { commit: COMMIT, fetchFn })).commit,
    COMMIT,
  );
  assertEquals(fetchFn.calls.length, 2);
});

Deno.test("catalog: an unreachable repository is a source failure", async () => {
  const error = await assertRejects(() =>
    loadCatalog(new MemoryStore(), () => NOW, { fetchFn: fakeFetch({}) })
  );
  assert(error instanceof BuildFailure);
  assertEquals([error.code, error.params], ["source.unavailable", {
    source: "catalog",
  }]);
});

Deno.test("feeds: a Transitous entry is downloaded from the publisher and cached by hash", async () => {
  const t = await setup();
  try {
    const [feed] = await loadFeeds([sel({ feedId: "fx/mini" })], t.deps);
    assertEquals(t.fetchFn.calls, [`GET ${TEST_FEED_URL}`]); // no call to Transitous
    const sha = await sha256Hex(t.zip);
    assertEquals(feed!.ref, {
      catalog: "transitous",
      feedId: "fx/mini",
      sha256: sha,
      fetchedAt: NOW.toString(),
    });
    assertEquals(feed!.info.license, {
      spdx: "CC-BY-4.0",
      url: "https://example.invalid/licence",
      publisher: "Fixture Transit Co",
      attributionText: "Data by Fixture Transit Co",
    });
    assertEquals(feed!.info.dropShapes, true);
    assertEquals(feed!.info.unappliedFixes, ["use-gtfsclean"]);
    assert(t.store.objects.has(`sources/gtfs/${sha}.zip`));
    assert(t.store.objects.has(`sources/gtfs/${sha}.json`));
    assertEquals((await Deno.readFile(feed!.path)).length, t.zip.length);
  } finally {
    await t.cleanup();
  }
});

Deno.test("feeds: a pinned feed that is cached needs no network, and a changed one is refused", async () => {
  const t = await setup();
  try {
    const sha = await sha256Hex(t.zip);
    await loadFeeds([sel({ feedId: "fx/mini" })], t.deps);
    const before = t.fetchFn.calls.length;
    const [pinned] = await loadFeeds(
      [sel({ feedId: "fx/mini", sha256: sha })],
      t.deps,
    );
    assertEquals(t.fetchFn.calls.length, before);
    assertEquals(t.progress.at(-1), "feeds.cache_hit");
    assertEquals(pinned!.info.license.spdx, "CC-BY-4.0");

    // Not cached and the publisher's file is different: refuse rather than build from other data.
    const other = "b".repeat(64);
    const error = await assertRejects(() =>
      loadFeeds([sel({ feedId: "fx/mini", sha256: other })], t.deps)
    );
    assert(error instanceof BuildFailure);
    assertEquals([error.code, error.params], ["source.unavailable", {
      source: "feed",
      reason: "changed",
    }]);
  } finally {
    await t.cleanup();
  }
});

Deno.test("feeds: the first licence record of a file is the one that stays", async () => {
  const t = await setup();
  try {
    await loadFeeds([sel({ feedId: "fx/mini" })], t.deps);
    // The same file, now reached through the Mobility Database with other licence data.
    const [again] = await loadFeeds(
      [sel({ catalog: "mdb", feedId: "tdg-1" })],
      t.deps,
    );
    assertEquals(again!.info.license.spdx, "CC-BY-4.0");
    assertEquals(again!.ref.catalog, "mdb");
  } finally {
    await t.cleanup();
  }
});

Deno.test("feeds: Mobility Database, manual and function entries resolve to publisher URLs", async () => {
  const t = await setup();
  try {
    const [mdb, manual, lux] = await loadFeeds([
      sel({ catalog: "mdb", feedId: "tdg-1" }),
      sel({ catalog: "manual", feedId: "x/y", url: TEST_FEED_URL }),
      sel({ feedId: "fx/lux" }),
    ], t.deps);
    assertEquals(mdb!.info.url, TEST_FEED_URL);
    assertEquals(mdb!.info.license, {
      url: "https://example.invalid/etalab",
      publisher: "Compagnie Test",
    });
    // All four lead to the same file, so they share one cached copy and one record.
    assertEquals(manual!.ref.sha256, mdb!.ref.sha256);
    assertEquals(manual!.ref.catalog, "manual");
    assertEquals(lux!.ref.sha256, mdb!.ref.sha256);
    assertEquals(
      t.fetchFn.calls.filter((c) => c === `GET ${TEST_FEED_URL}`).length,
      3,
    );
    assert(t.fetchFn.calls.includes("GET https://data.test/api/dataset/")); // the newest resource
    const viaTransitous = await loadFeeds([sel({ feedId: "fx/mdb" })], t.deps);
    assertEquals(viaTransitous[0]!.ref.sha256, mdb!.ref.sha256);
  } finally {
    await t.cleanup();
  }
});

Deno.test("feeds: entries that cannot be used are refused with a reason", async () => {
  const t = await setup();
  try {
    const reasons: Record<string, string> = {
      "fx/old": "feed.skipped",
      "fx/rt": "feed.not_in_catalog", // realtime entries are not feeds for us
      "fx/ftp": "feed.unsupported",
      "fx/plain": "feed.url_scheme",
      "fx/weird": "feed.unsupported",
      "fx/missing": "feed.not_in_catalog",
      "nowhere/x": "feed.not_in_catalog",
    };
    for (const [feedId, reason] of Object.entries(reasons)) {
      const error = await assertRejects(() =>
        loadFeeds([sel({ feedId })], t.deps)
      );
      assert(error instanceof BuildFailure, feedId);
      assertEquals(
        [error.code, error.params.reason],
        ["input.invalid", reason],
        feedId,
      );
    }
  } finally {
    await t.cleanup();
  }
});

Deno.test("feeds: a feed above the size limit is refused, an unreachable one is a source failure", async () => {
  const t = await setup();
  try {
    const small = { ...t.deps, maxBytes: 100 };
    const big = await assertRejects(() =>
      loadFeeds([sel({ feedId: "fx/mini" })], small)
    );
    assert(big instanceof BuildFailure);
    assertEquals(big.code, "map.too_large");
    const none = await setup({ fetchFn: fakeFetch({}) });
    try {
      const error = await assertRejects(() =>
        loadFeeds([sel({ feedId: "fx/mini" })], none.deps)
      );
      assert(error instanceof BuildFailure);
      assertEquals([error.code, error.params.source], [
        "source.unavailable",
        "feed",
      ]);
    } finally {
      await none.cleanup();
    }
  } finally {
    await t.cleanup();
  }
});
