import { fsReader } from "@jetlag/fixtures/node";
import { REAL_MAP_PINS } from "@jetlag/fixtures";
import { beforeAll, describe, expect, test } from "vitest";
import { ask, fix, hiderQuestions, monacoPackSource } from "./cases.ts";
import { loadMapPack, type MapPack, MapPackError } from "./pack.ts";

const reader = fsReader("monaco");

let pack: MapPack;
beforeAll(async () => {
  pack = await loadMapPack(await monacoPackSource(reader));
});

const port = (p: MapPack = pack) =>
  p.geoPort({
    seekers: () => [],
    now: () => Temporal.Instant.from("2026-12-22T18:00:00Z"),
    hiderStation: () => null,
  });

describe("loadMapPack", () => {
  test("reads the Monaco pack the way the server does", () => {
    expect(pack.mapVersionId).toBe(pack.geoMap.mapVersionId);
    expect(pack.geoMap.layers.has("coastline")).toBe(true);
    expect(pack.geoMap.layers.has("elevation")).toBe(true);
    expect(pack.geoMap.layers.has("street")).toBe(true);
    expect(pack.workerMap.dem).toBeInstanceOf(Uint8Array);
    expect(pack.workerMap.bundle).toBeInstanceOf(Uint8Array);
  });

  test("the hider's proposed answers are the checked Monaco answers, computed from the pack alone", () => {
    const geo = port();
    for (const c of hiderQuestions()) {
      const result = geo.computeAnswer(c.input);
      if (result.status !== "answer") throw new Error(`${c.id}: unavailable`);
      const want = typeof c.answer === "object"
        ? { kind: "place", featureId: (c.answer as { place: string }).place }
        : { kind: c.answer };
      expect(result.answer, c.id).toEqual(want);
    }
  });

  test("a question whose layer the map disables is refused, as on the server", () => {
    const geo = port();
    expect(pack.geoMap.layers.has("admin_division_1")).toBe(false);
    expect(() =>
      geo.computeAnswer(ask("matching.admin_1", "casino", fix("fontvieille")))
    ).toThrow(/admin_division_1/);
  });

  test("a stale or inaccurate fix is not used (60 s, 50 m)", () => {
    const geo = port();
    const status = (hider: ReturnType<typeof fix> | null) => {
      const r = geo.computeAnswer(ask("radar.r3", "casino", hider));
      return r.status === "answer" ? "answer" : r.reason;
    };
    expect(status(fix("fontvieille", 60, 50))).toBe("answer");
    expect(status(fix("fontvieille", 61))).toBe("stale");
    expect(status(fix("fontvieille", 5, 51))).toBe("inaccurate");
    expect(status(null)).toBe("missing");
  });

  test("a file that does not match the manifest is refused", async () => {
    const source = await monacoPackSource(reader);
    const layer = (await import("@jetlag/geo/format")).parseMapManifest(
      JSON.parse(new TextDecoder().decode(source.manifest)),
    ).files.find((f) => f.status === "present" && f.role === "layer")!;
    if (layer.status !== "present") throw new Error("unreachable");
    const bad = await loadMapPack({
      ...source,
      read: (path) =>
        path === layer.path
          ? Promise.resolve(new Uint8Array([1, 2, 3]))
          : source.read(path),
    }).catch((e) => e);
    expect(bad).toBeInstanceOf(MapPackError);
    expect(bad.code).toBe("file_invalid");
  });

  test("a file that is not in the pack is reported missing", async () => {
    const source = await monacoPackSource(reader);
    const error = await loadMapPack({
      ...source,
      read: (path) =>
        path.endsWith(".fgb") ? Promise.resolve(null) : source.read(path),
    }).catch((e) => e);
    expect(error).toBeInstanceOf(MapPackError);
    expect(error.code).toBe("file_missing");
  });

  test("a manifest other than the pinned one is refused", async () => {
    const source = await monacoPackSource(reader);
    const error = await loadMapPack({
      ...source,
      manifestSha256: "0".repeat(64),
    }).catch((e) => e);
    expect(error.code).toBe("manifest_mismatch");
    expect(REAL_MAP_PINS.monaco).not.toBe("0".repeat(64));
  });
});
