import { assertEquals, assertThrows } from "@std/assert";
import {
  BuildEvent,
  BuildInputs,
  BuildRequest,
  computeInputHash,
  isTerminal,
  makeBuildRequest,
  parseEventLine,
} from "./mod.ts";

const INPUTS: BuildInputs = {
  region: "europe/monaco",
  border: { bbox: [7.4, 43.7, 7.5, 43.8] },
  primaryTimeZone: "Europe/Monaco",
  basemapBuild: "20261222",
  basemapMaxZoom: 15,
};

Deno.test("the input hash is stable and depends on every input", async () => {
  const hash = await computeInputHash(INPUTS);
  assertEquals(hash, await computeInputHash({ ...INPUTS }));
  assertEquals(hash.length, 64);
  for (
    const changed of [
      { ...INPUTS, region: "europe/liechtenstein" },
      { ...INPUTS, extractDate: "2026-12-22" },
      { ...INPUTS, basemapBuild: "20261223" },
      { ...INPUTS, basemapMaxZoom: 14 },
      { ...INPUTS, border: { bbox: [7.4, 43.7, 7.5, 43.81] as const } },
    ]
  ) {
    const other = await computeInputHash(BuildInputs.parse(changed));
    if (other === hash) throw new Error("hash did not change");
  }
});

Deno.test("the max zoom defaults to 15, and the hash agrees", async () => {
  const { basemapMaxZoom: _, ...without } = INPUTS;
  const parsed = BuildInputs.parse(without);
  assertEquals(parsed.basemapMaxZoom, 15);
  assertEquals(await computeInputHash(parsed), await computeInputHash(INPUTS));
});

Deno.test("inputs are validated", () => {
  const bad = (patch: Record<string, unknown>) =>
    assertThrows(() => BuildInputs.parse({ ...INPUTS, ...patch }));
  bad({ region: "Europe/Monaco" });
  bad({ region: "../etc" });
  bad({ basemapBuild: "latest" });
  bad({ border: { bbox: [7.5, 43.7, 7.4, 43.8] } });
  bad({ border: { bbox: [7.4, 43.7, 200, 43.8] } });
  bad({ extractDate: "22 Dec" });
  bad({ basemapMaxZoom: 16 });
});

Deno.test("a built request parses", async () => {
  const request = await makeBuildRequest("mb_1", INPUTS);
  assertEquals(
    BuildRequest.parse(JSON.parse(JSON.stringify(request))),
    request,
  );
});

Deno.test("event lines: blank is a keep-alive, unknown types are errors", () => {
  assertEquals(parseEventLine(""), null);
  assertEquals(parseEventLine("  "), null);
  const event = {
    type: "step.started",
    step: "clip",
    index: 3,
    count: 7,
    seq: 3,
    at: "2026-12-23T12:00:00Z",
    buildId: "mb_1",
    inputHash: "a".repeat(64),
    attempt: 1,
  };
  assertEquals(parseEventLine(JSON.stringify(event)), BuildEvent.parse(event));
  assertThrows(() =>
    parseEventLine(JSON.stringify({ ...event, type: "step.exploded" }))
  );
  assertEquals(isTerminal(event), false);
  assertEquals(isTerminal({ type: "job.failed" }), true);
});

Deno.test("admin levels, categories and signals are validated and hashed", async () => {
  const base = await computeInputHash(INPUTS);
  const withLevels = BuildInputs.parse({
    ...INPUTS,
    adminLevels: {
      "1": { name: "canton", rules: [{ kind: "osmLevel", level: 4 }] },
      "4": { rules: [{ kind: "none" }] },
    },
    categories: {
      museum: { options: { galleriesCount: true } },
      park: { enabled: false, reviewPolicy: "strict" },
    },
    signals: { overtureRelease: "2026-12-17.0" },
  });
  assertEquals(withLevels.adminLevels?.["1"]?.name, "canton");
  assertEquals(withLevels.categories?.museum?.options, {
    galleriesCount: true,
  });
  const hash = await computeInputHash(withLevels);
  if (hash === base) throw new Error("the new inputs change nothing");

  const bad = (patch: Record<string, unknown>) =>
    assertThrows(() => BuildInputs.parse({ ...INPUTS, ...patch }));
  bad({ adminLevels: { "5": { rules: [] } } });
  bad({ adminLevels: { "1": { rules: [{ kind: "osmLevel", level: 1 }] } } });
  bad({ adminLevels: { "1": { rules: [{ kind: "osmRelations", ids: [] }] } } });
  bad({ adminLevels: { "1": { rules: [{ kind: "other" }] } } });
  bad({ categories: { not_a_category: { enabled: false } } });
  bad({ categories: { museum: { reviewPolicy: "loose" } } });
  bad({ signals: { overtureRelease: "../x" } });
});
