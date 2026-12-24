import { assertEquals } from "@std/assert";
import type { AdminEventWire, AdminGameWire } from "@jetlag/api";
import { commitSeed, seedToHex } from "@jetlag/rules";
import { run } from "../cli.ts";
import type { StoredLogin, TokenStore } from "../auth/store.ts";
import type { CliDeps } from "../common.ts";
import { canonical, decodeJson, differences, encodeJson } from "./codec.ts";
import type { FoldMachine } from "./machines.ts";
import { replayGame } from "./replay.ts";
import { verifySeed } from "./seed.ts";

const AT = "2026-12-23T10:00:00.000Z";

/** A machine that adds up `Add` events. */
const sum: FoldMachine = {
  evolve: (state, event) =>
    event.type === "Add"
      ? {
        total: (state as { total: number }).total +
          (event.payload as { n: number }).n,
      }
      : state,
};

function event(
  seq: number,
  type: string,
  payload: unknown,
): AdminEventWire {
  return {
    seq,
    type,
    schemaVersion: 1,
    at: AT,
    payload: { actor: "system", visibility: "public", payload } as never,
  };
}

const game = (over: Partial<AdminGameWire> = {}): AdminGameWire => ({
  gameId: "gam_1",
  rulesVersion: "1.0.0",
  geoEngineVersion: "1.0.0",
  contentVersion: "1.0.0",
  seedCommitment: "abc",
  startedAt: AT,
  endedAt: null,
  lastSeq: 2,
  machine: "sum",
  stateSchemaVersion: 1,
  eventSchemaVersion: 1,
  initialState: { total: 0 },
  ...over,
});

const machines = { sum };
const LOG = [event(1, "Add", { n: 1 }), event(2, "Add", { n: 5 })];

Deno.test("replay: a state that equals the fold matches", () => {
  const verdict = replayGame({
    game: game(),
    events: LOG,
    server: { seq: 2, state: { total: 6 } },
    machines,
  });
  assertEquals(verdict, { kind: "match", foldedThrough: 2, corrections: 0 });
});

Deno.test("replay: events after the state are left out of the fold", () => {
  const verdict = replayGame({
    game: game({ lastSeq: 3 }),
    events: [...LOG, event(3, "Add", { n: 100 })],
    server: { seq: 2, state: { total: 6 } },
    machines,
  });
  assertEquals(verdict.kind, "match");
});

Deno.test("replay: a different state is reported by path only", () => {
  const verdict = replayGame({
    game: game(),
    events: LOG,
    server: { seq: 2, state: { total: 7 } },
    machines,
  });
  assertEquals(verdict, {
    kind: "mismatch",
    foldedThrough: 2,
    paths: ["$.total"],
    matchesPlainFold: false,
  });
});

const CORRECTED = [
  event(1, "Add", { n: 1 }),
  event(2, "Add", { n: 5 }),
  event(3, "CorrectionProposed", {
    correctionId: "c1",
    proposedBy: "m1",
    replacements: [{ type: "Add", payload: { n: 2 } }],
  }),
  event(4, "CorrectionApplied", { correctionId: "c1", targetSeqs: [2] }),
];

Deno.test("replay: corrections are applied before the fold", () => {
  const verdict = replayGame({
    game: game({ lastSeq: 4 }),
    events: CORRECTED,
    server: { seq: 4, state: { total: 3 } },
    machines,
  });
  assertEquals(verdict, { kind: "match", foldedThrough: 4, corrections: 1 });
});

Deno.test("replay: a server that did not refold is recognised", () => {
  const verdict = replayGame({
    game: game({ lastSeq: 4 }),
    events: CORRECTED,
    server: { seq: 4, state: { total: 6 } },
    machines,
  });
  assertEquals(verdict.kind, "mismatch");
  assertEquals(verdict.kind === "mismatch" && verdict.matchesPlainFold, true);
});

Deno.test("replay: refuses a log it cannot trust", () => {
  const state = { seq: 2, state: { total: 6 } };
  assertEquals(
    replayGame({
      game: game({ machine: "x" }),
      events: LOG,
      server: state,
      machines,
    })
      .kind,
    "unknown_machine",
  );
  assertEquals(
    replayGame({
      game: game(),
      events: [LOG[0]!, { ...LOG[1]!, seq: 3 }],
      server: state,
      machines,
    }).kind,
    "log_invalid",
  );
  assertEquals(
    replayGame({ game: game(), events: [LOG[0]!], server: state, machines })
      .kind,
    "log_invalid",
  );
  assertEquals(
    replayGame({
      game: game(),
      events: [LOG[0]!, { ...LOG[1]!, schemaVersion: 2 }],
      server: state,
      machines,
    }),
    { kind: "unsupported_event_version", seq: 2, version: 2 },
  );
});

Deno.test("codec: values survive a round trip, and differences name paths", () => {
  const value = {
    at: Temporal.Instant.from(AT),
    length: Temporal.Duration.from({ minutes: 5 }),
    list: [1, { a: "x" }],
  };
  assertEquals(encodeJson(value), {
    at: { $instant: AT },
    length: { $duration: "PT5M" },
    list: [1, { a: "x" }],
  });
  assertEquals(decodeJson(encodeJson(value)), value);
  assertEquals(canonical({ b: 1, a: [2] }), '{"a":[2],"b":1}');
  assertEquals(
    differences({ a: [1, 2], b: "x", c: 1 }, { a: [1, 3, 4], b: "x", d: 1 }),
    ["$.a[1]", "$.a[2]", "$.c", "$.d"],
  );
});

const SEED = new Uint8Array(32).fill(3);
const started = (commitment: string) =>
  event(1, "GameStarted", { rngSeedCommitment: commitment });

Deno.test("seed: the reveal must match the commitment in GameStarted", () => {
  const commitment = commitSeed(SEED);
  const base = {
    rowCommitment: commitment,
    events: [started(commitment)],
    ended: true,
  };
  assertEquals(
    verifySeed({ ...base, seedHex: seedToHex(SEED) }).kind,
    "verified",
  );
  assertEquals(
    verifySeed({ ...base, seedHex: seedToHex(new Uint8Array(32).fill(4)) })
      .kind,
    "seed_mismatch",
  );
  assertEquals(verifySeed({ ...base, seedHex: "zz" }).kind, "seed_invalid");
  assertEquals(
    verifySeed({ ...base, seedHex: undefined }).kind,
    "seed_missing",
  );
  assertEquals(
    verifySeed({ ...base, ended: false, seedHex: undefined }).kind,
    "committed",
  );
  assertEquals(
    verifySeed({ ...base, rowCommitment: "other", seedHex: undefined }).kind,
    "commitment_mismatch",
  );
  assertEquals(
    verifySeed({ ...base, events: [], seedHex: undefined }).kind,
    "no_game_started",
  );
});

// -- The command line ------------------------------------------------------

const SESSION: StoredLogin = {
  accessToken: "tok",
  accessExpiresAt: "2026-12-23T14:00:00Z",
  scopes: ["games"],
};

/** Keeps the same login for every server, or none. */
function memoryStore(login: StoredLogin | null): TokenStore {
  return {
    get: () => Promise.resolve(login),
    set: () => Promise.resolve("file"),
    delete: () => Promise.resolve(),
  };
}

function deps(over: Partial<CliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[] = [];
  const cliDeps: CliDeps = {
    env: () => undefined,
    readFile: () => Promise.reject(new Deno.errors.NotFound()),
    tokens: memoryStore(SESSION),
    now: () => Temporal.Instant.from("2026-12-23T10:00:00Z"),
    sleep: () => Promise.resolve(),
    fetch: (input, init) => {
      const url = new URL(String(input));
      calls.push(`${init?.method} ${url.pathname}${url.search}`);
      assertEquals(
        new Headers(init?.headers).get("authorization"),
        "Bearer tok",
      );
      if (url.pathname === "/admin/games/gam_1") {
        return Promise.resolve(Response.json(game({ machine: "game" })));
      }
      return Promise.resolve(
        Response.json({ code: "admin.game_not_found" }, { status: 404 }),
      );
    },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    ...over,
  };
  return { cliDeps, out, err, calls };
}

Deno.test("cli: a missing game id, command or session is a usage error", async () => {
  const t = deps();
  assertEquals(await run(["game", "replay"], t.cliDeps), 2);
  assertEquals(await run(["game", "nope", "gam_1"], t.cliDeps), 2);
  assertEquals(await run(["other"], t.cliDeps), 2);
  const signedOut = deps({ tokens: memoryStore(null) });
  assertEquals(await run(["game", "replay", "gam_1"], signedOut.cliDeps), 2);
  assertEquals(signedOut.err, [
    "error: not signed in. run: deno task admin login --env local",
  ]);
  assertEquals(signedOut.calls, []);
});

Deno.test("cli: problems of the server are printed as codes", async () => {
  const t = deps();
  assertEquals(await run(["game", "verify-seed", "gam_2"], t.cliDeps), 1);
  assertEquals(t.err, ["error: admin.game_not_found (HTTP 404)"]);
  assertEquals(t.calls, ["GET /admin/games/gam_2"]);
});

Deno.test("cli: --env reads the URL of that environment, https only", async () => {
  const seen: string[] = [];
  const t = deps({
    env: (name) =>
      ({ JETLAG_ADMIN_URL_STAGING: "https://staging.example" })[name],
    fetch: (input) => {
      seen.push(String(input));
      return Promise.resolve(
        Response.json({ code: "admin.game_not_found" }, { status: 404 }),
      );
    },
  });
  await run(["game", "replay", "gam_1", "--env", "staging"], t.cliDeps);
  assertEquals(seen, ["https://staging.example/admin/games/gam_1"]);
  const insecure = deps();
  assertEquals(
    await run(
      ["game", "replay", "gam_1", "--url", "http://example.com"],
      insecure.cliDeps,
    ),
    1,
  );
  assertEquals(insecure.err, ["error: the server URL must be https"]);
});
