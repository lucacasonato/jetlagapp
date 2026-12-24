// Fake words only. Real bank content never goes into the repo.
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { assertSecureUrl, uuidV7 } from "./client.ts";
import type { StoredLogin, TokenStore } from "../auth/store.ts";
import { type CliDeps, run } from "./cli.ts";
import { parseBank, parseCsv, parsePositions } from "./files.ts";

const EDITIONS = JSON.stringify([{
  id: "test-en-1",
  product: "base",
  language: "en",
  printRunLabel: "Test print",
  isbn: null,
  coverImage: null,
  components: {
    rulebook: { maxPage: 40, lineRule: "body_text_only" },
  },
  minActiveEntries: 2,
}]);

const BANK = [
  "edition,component,page,line,word,answer,alternates,active,note",
  'test-en-1,rulebook,1,2,3,marble,"stone|rock",true,"from the margin, left"',
  "test-en-1,rulebook,2,2,3,river,,,",
  'test-en-1,rulebook,3,4,1,"lantern",,false,',
].join("\r\n");

interface Call {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");
const SESSION: StoredLogin = {
  accessToken: "tok_test",
  accessExpiresAt: "2026-12-23T14:00:00Z",
  scopes: ["unlock"],
};

/** Keeps the same login for every server, or none. */
function memoryStore(login: StoredLogin | null): TokenStore {
  return {
    get: () => Promise.resolve(login),
    set: () => Promise.resolve("file"),
    delete: () => Promise.resolve(),
  };
}

function setup(
  files: Record<string, string>,
  env: Record<string, string> = {},
  session: StoredLogin | null = SESSION,
) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: Call[] = [];
  const deps: CliDeps = {
    env: (name) => env[name],
    readFile: (path) => {
      const text = files[path];
      return text === undefined
        ? Promise.reject(new Deno.errors.NotFound())
        : Promise.resolve(new TextEncoder().encode(text));
    },
    tokens: memoryStore(session),
    now: () => NOW,
    sleep: () => Promise.resolve(),
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body));
      calls.push({ url: String(input), headers, body });
      const path = new URL(String(input)).pathname;
      if (path === "/admin/unlock/imports") {
        const dryRun = body.dryRun === true;
        return Promise.resolve(Response.json({
          editionId: "test-en-1",
          dryRun,
          applied: !dryRun,
          importId: dryRun ? null : "imp_1",
          editionCreated: true,
          editionChanged: false,
          counts: {
            added: 2,
            changed: 0,
            retired: 0,
            reactivated: 0,
            unchanged: 0,
          },
          added: [
            { component: "rulebook", page: 1, line: 2, word: 3 },
            { component: "rulebook", page: 2, line: 2, word: 3 },
          ],
          changed: [],
          retired: [],
          reactivated: [],
          activeEntries: 2,
          minActiveEntries: 2,
          issues: [{
            severity: "warning",
            code: "answer_short",
            row: 2,
            params: {},
          }],
        }));
      }
      if (path.endsWith("/state")) {
        return Promise.resolve(Response.json({
          editionId: "test-en-1",
          active: body.active,
          activeEntries: 2,
          minActiveEntries: 2,
        }));
      }
      if (path.includes("/entries/")) {
        return Promise.resolve(Response.json({ changed: 1 }));
      }
      return Promise.resolve(
        Response.json({ code: "route.not_found", params: {} }, { status: 404 }),
      );
    },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  return { deps, out, err, calls };
}

const files = { "editions.json": EDITIONS, "bank.csv": BANK };
const base = ["unlock"];

Deno.test("csv: quotes, doubled quotes, commas and newlines in fields, CRLF", () => {
  const records = parseCsv(
    'a,b\r\n"x, y","say ""hi"""\r\n\r\n"two\nlines",z\n',
  );
  assertEquals(records.map((r) => r.fields), [
    ["a", "b"],
    ["x, y", 'say "hi"'],
    ["two\nlines", "z"],
  ]);
  assertEquals(records.map((r) => r.line), [1, 2, 4]);
  assertEquals(parseCsv("a,b,\nc,d,e").map((r) => r.fields), [
    ["a", "b", ""],
    ["c", "d", "e"],
  ]);
});

Deno.test("bank files: note is stripped, the BOM is ignored", () => {
  const parsed = parseBank("﻿" + BANK, "csv");
  assertEquals(parsed.issues, []);
  assertEquals(parsed.lines, [2, 3, 4]);
  assertEquals(parsed.rows[0], {
    edition: "test-en-1",
    component: "rulebook",
    page: 1,
    line: 2,
    word: 3,
    answer: "marble",
    alternates: ["stone", "rock"],
    active: true,
  });
  assertEquals(parsed.rows[2]!.active, false);
  assertFalse(JSON.stringify(parsed.rows).includes("margin"));
});

Deno.test("bank files: JSONL, and problems name the line and field only", () => {
  const jsonl = [
    '{"edition":"test-en-1","component":"rulebook","page":1,"line":2,"word":3,"answer":"marble","note":"x"}',
    "",
    "not json",
    '{"edition":"test-en-1","component":"rulebook","page":0,"line":2,"word":3,"answer":"secretword","extra":1}',
  ].join("\n");
  const parsed = parseBank(jsonl, "jsonl");
  assertEquals(parsed.rows.length, 1);
  const found = parsed.issues.map((i) => `${i.line}:${i.code}`);
  assert(found.includes("3:jsonl.invalid_json"));
  assert(found.includes("4:row.unrecognized_keys"));
  assert(found.some((i) => i.startsWith("4:row.too_small")));
  assertFalse(JSON.stringify(parsed.issues).includes("secretword"));
});

Deno.test("bank files: a missing or unknown column is refused", () => {
  const missing = parseBank("edition,component,page\nx,y,1", "csv");
  assertEquals(
    missing.issues.map((i) => `${i.code}:${i.field}`),
    [
      "csv.missing_column:line",
      "csv.missing_column:word",
      "csv.missing_column:answer",
    ],
  );
  const unknown = parseBank(
    "edition,component,page,line,word,answer,surprise\n",
    "csv",
  );
  assertEquals(unknown.issues.map((i) => i.code), ["csv.unknown_column"]);
});

Deno.test("positions: only the position columns count", () => {
  const parsed = parsePositions(BANK, "csv");
  assertEquals(parsed.issues, []);
  assertEquals(parsed.rows[1], {
    component: "rulebook",
    page: 2,
    line: 2,
    word: 3,
  });
});

Deno.test("validate reports without sending anything", async () => {
  const t = setup(files);
  assertEquals(
    await run(
      [...base, "validate", "--edition", "test-en-1", "bank.csv"],
      t.deps,
    ),
    0,
  );
  assertEquals(t.calls, []);
  assertEquals(t.out, ["0 errors, 0 warnings, 2 active entries"]);
  assertFalse(t.err.join("\n").includes("marble"));
});

Deno.test("validate exits 1 on errors and never prints answers", async () => {
  const bank = [
    "edition,component,page,line,word,answer",
    "test-en-1,rulebook,1,2,3,two words",
    "test-en-1,rulebook,99,2,3,hunter2",
    "test-en-1,poster,1,2,3,fine",
  ].join("\n");
  const t = setup({ ...files, "bad.csv": bank });
  assertEquals(
    await run(
      [...base, "validate", "--edition", "test-en-1", "bad.csv"],
      t.deps,
    ),
    1,
  );
  const text = t.err.join("\n");
  assertMatch(text, /error bad\.csv:2: answer_multiple_words/);
  assertMatch(
    text,
    /error bad\.csv:3: page_out_of_range \(page=99 maxPage=40\)/,
  );
  assertMatch(text, /error bad\.csv:4: unknown_component/);
  assertFalse(text.includes("two words"));
  assertFalse(text.includes("hunter2"));
  assertEquals(t.calls, []);
});

Deno.test("an unknown edition or a missing file is an error", async () => {
  const t = setup(files);
  assertEquals(
    await run([...base, "validate", "--edition", "nope-1", "bank.csv"], t.deps),
    1,
  );
  assertMatch(t.err.join("\n"), /edition\.not_found/);
  const missing = setup(files);
  assertEquals(
    await run(
      [...base, "validate", "--edition", "test-en-1", "x.csv"],
      missing.deps,
    ),
    1,
  );
  assertEquals(
    await run(
      [...base, "validate", "--edition", "test-en-1", "x.txt"],
      missing.deps,
    ),
    2,
  );
});

Deno.test("diff asks the server for a dry run and prints the report", async () => {
  const t = setup(files);
  const code = await run(
    [...base, "diff", "--edition", "test-en-1", "bank.csv"],
    t.deps,
  );
  assertEquals(code, 0);
  assertEquals(t.calls.length, 1);
  const call = t.calls[0]!;
  assertEquals(call.url, "https://localhost:8443/admin/unlock/imports");
  assertEquals(call.headers.get("authorization"), "Bearer tok_test");
  assertMatch(call.headers.get("idempotency-key")!, /^[0-9a-f-]{36}$/);
  assertEquals(call.body.dryRun, true);
  // The note never leaves the machine.
  assertFalse(JSON.stringify(call.body).includes("margin"));
  assertFalse(JSON.stringify(call.body).includes("note"));
  const text = t.out.join("\n");
  assertMatch(text, /2 added, 0 changed, 0 retired/);
  assertMatch(text, /rulebook p1 l2 w3/);
  assertMatch(text, /warning bank\.csv:3: answer_short/);
});

Deno.test("import shows the diff and needs --yes to apply", async () => {
  const dry = setup(files);
  assertEquals(
    await run(
      [...base, "import", "--edition", "test-en-1", "bank.csv"],
      dry.deps,
    ),
    2,
  );
  assertEquals(dry.calls.map((c) => c.body.dryRun), [true]);
  assertMatch(dry.err.join("\n"), /--yes/);

  const t = setup(files);
  assertEquals(
    await run(
      [...base, "import", "--edition", "test-en-1", "--yes", "bank.csv"],
      t.deps,
    ),
    0,
  );
  assertEquals(t.calls.map((c) => c.body.dryRun), [true, false]);
  assert(t.out.includes("imported as imp_1"));
  // The two calls are separate requests with their own keys.
  assert(
    t.calls[0]!.headers.get("idempotency-key") !==
      t.calls[1]!.headers.get("idempotency-key"),
  );
});

Deno.test("a session, the URL and https are required", async () => {
  const noSession = setup(files, {}, null);
  assertEquals(
    await run(
      [...base, "diff", "--edition", "test-en-1", "bank.csv"],
      noSession.deps,
    ),
    2,
  );
  assertMatch(noSession.err.join("\n"), /not signed in.*admin login/);
  assertEquals(noSession.calls, []);
  const ended = setup(files, {}, {
    ...SESSION,
    accessExpiresAt: "2026-12-23T09:59:59Z",
  });
  assertEquals(
    await run(
      [...base, "diff", "--edition", "test-en-1", "bank.csv"],
      ended.deps,
    ),
    2,
  );
  assertMatch(ended.err.join("\n"), /session has ended/);
  assertEquals(ended.calls, []);
  const noUrl = setup(files);
  assertEquals(
    await run(
      [
        ...base,
        "diff",
        "--edition",
        "test-en-1",
        "--env",
        "staging",
        "bank.csv",
      ],
      noUrl.deps,
    ),
    2,
  );
  assertMatch(noUrl.err.join("\n"), /JETLAG_ADMIN_URL_STAGING/);

  const plain = setup(files, {
    JETLAG_ADMIN_URL_STAGING: "http://staging.example",
  });
  assertEquals(
    await run(
      [
        ...base,
        "diff",
        "--edition",
        "test-en-1",
        "--env",
        "staging",
        "bank.csv",
      ],
      plain.deps,
    ),
    1,
  );
  assertEquals(plain.calls, []);

  const staging = setup(files, {
    JETLAG_ADMIN_URL_STAGING: "https://staging.example",
  });
  await run(
    [...base, "diff", "--edition", "test-en-1", "--env", "staging", "bank.csv"],
    staging.deps,
  );
  assertEquals(
    staging.calls[0]!.url,
    "https://staging.example/admin/unlock/imports",
  );
  assertSecureUrl("http://localhost:8443");
});

Deno.test("retire and activate take positions, or switch the whole edition", async () => {
  const t = setup(files);
  assertEquals(
    await run(
      [...base, "retire", "--edition", "test-en-1", "bank.csv"],
      t.deps,
    ),
    2,
  );
  assertEquals(
    await run(
      [
        ...base,
        "retire",
        "--edition",
        "test-en-1",
        "--reason",
        "leaked",
        "bank.csv",
      ],
      t.deps,
    ),
    0,
  );
  assertEquals(
    await run(
      [...base, "activate", "--edition", "test-en-1", "bank.csv"],
      t.deps,
    ),
    0,
  );
  assertEquals(
    await run(
      [...base, "activate", "--edition", "test-en-1", "--whole"],
      t.deps,
    ),
    0,
  );
  assertEquals(
    await run([...base, "retire", "--edition", "test-en-1", "--whole"], t.deps),
    0,
  );
  assertEquals(t.calls.map((c) => new URL(c.url).pathname), [
    "/admin/unlock/editions/test-en-1/entries/retire",
    "/admin/unlock/editions/test-en-1/entries/activate",
    "/admin/unlock/editions/test-en-1/state",
    "/admin/unlock/editions/test-en-1/state",
  ]);
  assertEquals(t.calls[0]!.body.reason, "leaked");
  assertEquals((t.calls[0]!.body.entries as unknown[]).length, 3);
  // Positions only: no answers in the request.
  assertFalse(JSON.stringify(t.calls[0]!.body).includes("marble"));
  assertEquals(t.calls.map((c) => c.body.active), [
    undefined,
    undefined,
    true,
    false,
  ]);
});

Deno.test("a problem from the server is printed as code and params", async () => {
  const t = setup(files);
  t.deps.fetch = () =>
    Promise.resolve(Response.json(
      { code: "unlock.coverage_too_low", params: { active: 2, minimum: 50 } },
      { status: 409 },
    ));
  assertEquals(
    await run(
      [...base, "activate", "--edition", "test-en-1", "--whole"],
      t.deps,
    ),
    1,
  );
  assertEquals(t.err, [
    "error: unlock.coverage_too_low (HTTP 409) active=2 minimum=50",
  ]);
});

Deno.test("usage errors exit 2", async () => {
  const t = setup(files);
  assertEquals(await run([], t.deps), 2);
  assertEquals(
    await run(["unlock", "frobnicate", "--edition", "x-1"], t.deps),
    2,
  );
  assertEquals(await run(["unlock", "validate", "bank.csv"], t.deps), 2);
  assertEquals(
    await run(["unlock", "validate", "--edition", "x-1"], t.deps),
    2,
  );
});

Deno.test("idempotency keys are UUID v7", () => {
  const key = uuidV7(Temporal.Instant.from("2026-12-23T10:00:00Z"));
  assertMatch(
    key,
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  // 2026-12-23T10:00:00Z in ms is 0x19b4_...: the first 12 hex digits.
  assertEquals(
    key.replace("-", "").slice(0, 12),
    Temporal.Instant.from("2026-12-23T10:00:00Z").epochMilliseconds
      .toString(16).padStart(12, "0"),
  );
});
