import { assertEquals, assertRejects } from "@std/assert";
import { latestBuild, resolveBasemapBuild } from "./basemap.ts";
import { BuildFailure } from "./errors.ts";
import { tailOf } from "./tools.ts";

const BASE = "https://build.example";
const LISTING_URL = "https://builds.example/builds.json";
const SETTINGS = { basemapBase: BASE, basemapBuildsUrl: LISTING_URL };

/** Protomaps' listing keeps old builds that are no longer served; it is sorted. */
const LISTING = [
  { key: "20261221.pmtiles", size: 1 },
  { key: "20261227.pmtiles", size: 1 },
  { key: "20261229.pmtiles", size: 1 },
];

/** A stub of the two hosts: the listing, and which builds answer a range request. */
function stub(served: string[], listing: unknown = LISTING) {
  const calls: string[] = [];
  const fn = (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const range = new Headers(init?.headers).get("range");
    calls.push(range === null ? url : `${url} ${range}`);
    if (url === LISTING_URL) return Promise.resolve(Response.json(listing));
    const build = /\/(\d{8})\.pmtiles$/.exec(url)?.[1];
    return Promise.resolve(
      build !== undefined && served.includes(build)
        ? new Response("x", { status: 206 })
        : new Response("missing", { status: 404 }),
    );
  };
  return Object.assign(fn, { calls }) as typeof fetch & { calls: string[] };
}

Deno.test("latestBuild: the newest key, whatever the order", () => {
  assertEquals(latestBuild(LISTING), "20261229");
  assertEquals(latestBuild([...LISTING].reverse()), "20261229");
  assertEquals(
    latestBuild([{ key: "readme.txt" }, { key: "20261201.pmtiles" }, null]),
    "20261201",
  );
  assertEquals(latestBuild([]), undefined);
  assertEquals(latestBuild({ not: "a list" }), undefined);
});

Deno.test("no pinned build: the newest listed build", async () => {
  const fetchFn = stub([]);
  assertEquals(await resolveBasemapBuild(SETTINGS, undefined, fetchFn), {
    build: "20261229",
    replaced: false,
  });
  assertEquals(fetchFn.calls, [LISTING_URL]);
});

Deno.test("pinned build that is served: kept, the listing is not read", async () => {
  const fetchFn = stub(["20261227"]);
  assertEquals(await resolveBasemapBuild(SETTINGS, "20261227", fetchFn), {
    build: "20261227",
    replaced: false,
  });
  // One byte of the 140 GB file, once.
  assertEquals(fetchFn.calls, [`${BASE}/20261227.pmtiles bytes=0-0`]);
});

Deno.test("pinned build that answers 404: the newest listed build replaces it", async () => {
  const fetchFn = stub(["20261229"]);
  assertEquals(await resolveBasemapBuild(SETTINGS, "20261222", fetchFn), {
    build: "20261229",
    replaced: true,
  });
  assertEquals(fetchFn.calls, [
    `${BASE}/20261222.pmtiles bytes=0-0`,
    LISTING_URL,
  ]);
});

Deno.test("other answers are not a missing build: the build fails, once", async () => {
  const fetchFn =
    (() =>
      Promise.resolve(new Response("down", { status: 503 }))) as typeof fetch;
  const error = await assertRejects(
    () => resolveBasemapBuild(SETTINGS, "20261222", fetchFn),
    BuildFailure,
  );
  assertEquals(error.code, "source.unavailable");
  assertEquals(error.params, { source: "basemap" });
});

Deno.test("an unreadable or empty listing fails the build", async () => {
  for (const listing of [[], { oops: true }]) {
    const error = await assertRejects(
      () => resolveBasemapBuild(SETTINGS, undefined, stub([], listing)),
      BuildFailure,
    );
    assertEquals(error.code, "source.unavailable");
  }
  const down =
    (() =>
      Promise.resolve(new Response("down", { status: 500 }))) as typeof fetch;
  await assertRejects(
    () => resolveBasemapBuild(SETTINGS, undefined, down),
    BuildFailure,
  );
});

Deno.test("a directory of builds (fixtures): pinned file, else the newest file", async () => {
  const dir = await Deno.makeTempDir();
  try {
    for (const name of ["20261222.pmtiles", "20261224.pmtiles", "notes.txt"]) {
      await Deno.writeTextFile(`${dir}/${name}`, "");
    }
    const settings = { basemapBase: dir, basemapBuildsUrl: "" };
    assertEquals(await resolveBasemapBuild(settings, "20261222"), {
      build: "20261222",
      replaced: false,
    });
    assertEquals(await resolveBasemapBuild(settings, "20261223"), {
      build: "20261224",
      replaced: true,
    });
    assertEquals(await resolveBasemapBuild(settings, undefined), {
      build: "20261224",
      replaced: false,
    });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("tool errors keep stdout as well as stderr (pmtiles logs errors to stdout)", () => {
  assertEquals(
    tailOf(
      "",
      "2026/12/29 22:20:55 main.go:185: Failed to extract, Failed to create range reader for 20261222.pmtiles, HTTP error: 404\n",
    ),
    "2026/12/29 22:20:55 main.go:185: Failed to extract, Failed to create range reader for 20261222.pmtiles, HTTP error: 404",
  );
  assertEquals(tailOf("e1\ne2", "o1"), "e1\ne2\no1");
  const many = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
  assertEquals(tailOf(many, "").split("\n").length, 8);
});
