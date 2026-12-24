// Unlock and entitlements through the whole HTTP stack. The words are made up.
// Real bank content never goes into the repo.
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import {
  type ImportReport,
  type Problem,
  zEdition,
  zImportRow,
} from "@jetlag/api";
import { run as runCli } from "../../../tools/admin-cli/src/unlock/cli.ts";
import type { Authenticator } from "../api/context.ts";
import { createApiHandler, MemoryIdempotencyStore } from "../api/mod.ts";
import {
  createTestRouter,
  memoryErrorTelemetry,
  testContract,
} from "../api/testing.ts";
import { createApp } from "../server.ts";
import { canEnableExpansion, checkRoomStart, createAuth } from "./mod.ts";
import { createTestAuth, TEST_PEPPERS } from "./testing.ts";

let counter = 0;
const key = () =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
const hours = (n: number) => Temporal.Duration.from({ hours: n });

const WORDS = [
  "marble",
  "river",
  "lantern",
  "orchard",
  "pillow",
  "compass",
  "meadow",
  "harbour",
  "ribbon",
  "thistle",
  "anchor",
  "violin",
];

function editionJson(over: Record<string, unknown> = {}) {
  return {
    id: "test-en-1",
    product: "base",
    language: "en",
    printRunLabel: "Test print",
    isbn: null,
    coverImage: null,
    components: {
      rulebook: { maxPage: 40, lineRule: "body_text_only" },
      book: { maxPage: 10, lineRule: "all_text_lines" },
    },
    minActiveEntries: 3,
    ...over,
  };
}

/** Row `i` is at page `i + 1`, line 2, word 3 of the rulebook. */
function rows(count = WORDS.length, edition = "test-en-1") {
  return WORDS.slice(0, count).map((answer, i) => ({
    edition,
    component: "rulebook",
    page: i + 1,
    line: 2,
    word: 3,
    answer,
    alternates: [] as string[],
    active: true,
  }));
}

function setup(options: { unlock?: boolean } = {}) {
  const t = createTestAuth();
  const auth = options.unlock === false
    ? createAuth({ db: t.storage.main, clock: t.clock, logger: t.logger })
    : t.auth;
  // Stands in for the admin scopes until the ADM task: a header grants them.
  const authenticator: Authenticator = {
    async authenticate(request) {
      const principal = await auth.authenticator.authenticate(request);
      if (
        principal?.kind === "user" && request.headers.has("x-test-admin")
      ) {
        return { ...principal, adminScopes: ["unlock"] };
      }
      return principal;
    },
  };
  const app = createApp({
    logger: t.logger,
    auth: { ...auth, authenticator },
    api: { clock: t.clock, trustedProxyHops: 1 },
  });

  async function call(
    who: string | null,
    method: string,
    path: string,
    options: {
      body?: unknown;
      admin?: boolean;
      ip?: string;
      key?: string;
    } = {},
  ): Promise<Response> {
    const headers = new Headers();
    if (who !== null) {
      // Access tokens last 15 minutes. Tests move the clock further than
      // that, so every call signs in again.
      const session = await auth.sessions.createSession(who, {
        platform: "ios",
      });
      headers.set("authorization", `Bearer ${session.accessToken}`);
    }
    if (options.admin) headers.set("x-test-admin", "1");
    if (options.ip !== undefined) headers.set("x-forwarded-for", options.ip);
    if (method !== "GET") headers.set("idempotency-key", options.key ?? key());
    if (options.body !== undefined) {
      headers.set("content-type", "application/json");
    }
    return await app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
      }),
    );
  }

  function newUser(name = "Ada"): string {
    return t.auth.accounts.createUser({
      displayName: name,
      locale: "en",
      verified: true,
    });
  }

  function newAdmin(): string {
    const userId = newUser("Admin");
    t.storage.main.prepare(
      "INSERT INTO admin_users (id, user_id, created_at) VALUES (?, ?, ?)",
    ).run(`adm_${userId}`, userId, "2026-12-23T10:00:00.000Z");
    return userId;
  }

  /** Imports and switches the edition on. */
  async function seedBank(
    admin: string,
    over: { edition?: Record<string, unknown>; rows?: unknown[] } = {},
  ): Promise<ImportReport> {
    const res = await call(admin, "POST", "/admin/unlock/imports", {
      admin: true,
      body: {
        edition: editionJson(over.edition),
        rows: over.rows ?? rows(),
      },
    });
    assertEquals(res.status, 200, await res.clone().text());
    const report = await res.json() as ImportReport;
    const on = await call(
      admin,
      "POST",
      `/admin/unlock/editions/${
        (over.edition?.["id"] as string) ?? "test-en-1"
      }/state`,
      { admin: true, body: { active: true } },
    );
    assertEquals(on.status, 200, await on.clone().text());
    return report;
  }

  return { t, auth, app, call, newUser, newAdmin, seedBank };
}

type Setup = ReturnType<typeof setup>;

async function problemOf(response: Response): Promise<Problem> {
  assertEquals(
    response.headers.get("content-type"),
    "application/problem+json",
  );
  return await response.json() as Problem;
}

/** Looks up what the bank holds at a challenge's position. */
function answerFor(
  prompt: { component: string; page: number; line: number; word: number },
): string {
  // The test knows the plaintext because it made the rows: page `n` holds
  // word `n - 1`.
  assertEquals(prompt.component, "rulebook");
  return WORDS[prompt.page - 1]!;
}

async function issue(
  s: Setup,
  userId: string,
  extra: { skip?: boolean; ip?: string; product?: string; editionId?: string } =
    {},
) {
  return await s.call(userId, "POST", "/v1/unlock/challenges", {
    ip: extra.ip,
    body: {
      product: extra.product ?? "base",
      editionId: extra.editionId ?? "test-en-1",
      ...(extra.skip === undefined ? {} : { skip: extra.skip }),
    },
  });
}

async function answer(
  s: Setup,
  userId: string,
  challengeId: string,
  text: string,
  ip?: string,
) {
  return await s.call(
    userId,
    "POST",
    `/v1/unlock/challenges/${challengeId}/answer`,
    { body: { answer: text }, ip },
  );
}

async function wrongAnswer(s: Setup, userId: string) {
  const res = await issue(s, userId);
  assertEquals(res.status, 200, await res.clone().text());
  const challenge = await res.json();
  const wrong = await answer(s, userId, challenge.challengeId, "nothing");
  assertEquals(wrong.status, 200);
  return await wrong.json();
}

// --- import ---

Deno.test("a dry run reports the diff and writes nothing", async () => {
  const s = setup();
  const admin = s.newAdmin();
  const res = await s.call(admin, "POST", "/admin/unlock/imports", {
    admin: true,
    body: { edition: editionJson(), rows: rows(5), dryRun: true },
  });
  assertEquals(res.status, 200);
  const report = await res.json() as ImportReport;
  assertEquals(report.applied, false);
  assertEquals(report.importId, null);
  assertEquals(report.editionCreated, true);
  assertEquals(report.counts.added, 5);
  assertEquals(report.activeEntries, 5);
  const count = (table: string) =>
    (s.t.storage.main.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
      n: number;
    }).n;
  assertEquals(count("editions"), 0);
  assertEquals(count("unlock_bank"), 0);
  assertEquals(count("unlock_imports"), 0);
});

Deno.test("an import stores hashes only, in the database and in the logs", async () => {
  const s = setup();
  const admin = s.newAdmin();
  const report = await s.seedBank(admin, {
    rows: rows().map((r, i) => ({
      ...r,
      alternates: i === 0 ? ["pebble"] : [],
    })),
  });
  assertEquals(report.applied, true);
  assertEquals(report.counts, {
    added: 12,
    changed: 0,
    retired: 0,
    reactivated: 0,
    unchanged: 0,
  });

  const db = s.t.storage.main;
  const bank = db.prepare("SELECT * FROM unlock_bank").all() as Record<
    string,
    string | number
  >[];
  assertEquals(bank.length, 12);
  for (const row of bank) {
    assertMatch(String(row["answer_hmac"]), /^[0-9a-f]{64}$/);
    assertMatch(String(row["source_row_hash"]), /^[0-9a-f]{64}$/);
    assertEquals(row["pepper_kid"], "k1");
    assertEquals(row["normalization_profile"], "strip-diacritics");
    assertEquals(row["active"], 1);
  }
  assertEquals(
    JSON.parse(String(bank[0]!["alt_answer_hmacs_json"])).length,
    1,
  );

  // No table holds an answer, and neither do the logs.
  const secrets = [...WORDS, "pebble"];
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  ).all() as { name: string }[];
  for (const { name } of tables) {
    const dump = JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all());
    for (const word of secrets) {
      assertFalse(dump.includes(word), `${name} holds ${word}`);
    }
  }
  const logs = s.t.logs.join("\n");
  for (const word of secrets) assertFalse(logs.includes(word));
  assertFalse(JSON.stringify(report).includes("marble"));

  const imports = db.prepare("SELECT * FROM unlock_imports").all() as Record<
    string,
    string | number
  >[];
  assertEquals(imports.length, 1);
  assertEquals(imports[0]!["rows_added"], 12);
  assertEquals(imports[0]!["imported_by"], `adm_${admin}`);
  const audit = db.prepare(
    "SELECT kind, details_json FROM admin_audit WHERE kind = 'unlock.import'",
  ).all() as { kind: string; details_json: string }[];
  assertEquals(audit.length, 1);
  assertEquals(JSON.parse(audit[0]!.details_json).added, 12);
  assertFalse(audit[0]!.details_json.includes("marble"));
});

Deno.test("re-importing diffs: unchanged, changed, retired, reactivated", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);

  const again = async (list: unknown[], dryRun = false) => {
    const res = await s.call(admin, "POST", "/admin/unlock/imports", {
      admin: true,
      body: { edition: editionJson(), rows: list, dryRun },
    });
    assertEquals(res.status, 200, await res.clone().text());
    return await res.json() as ImportReport;
  };

  const same = await again(rows());
  assertEquals(same.counts.unchanged, 12);
  assertEquals(
    same.counts.added + same.counts.changed + same.counts.retired,
    0,
  );

  // Page 1 gets another answer, page 12 leaves the file, a new row appears.
  const next = rows().slice(0, 11);
  next[0] = { ...next[0]!, answer: "granite" };
  next.push({ ...rows()[0]!, page: 30, answer: "willow" });
  const preview = await again(next, true);
  assertEquals(preview.counts, {
    added: 1,
    changed: 1,
    retired: 1,
    reactivated: 0,
    unchanged: 10,
  });
  assertEquals(preview.changed, [
    { component: "rulebook", page: 1, line: 2, word: 3 },
  ]);
  assertEquals(preview.retired, [
    { component: "rulebook", page: 12, line: 2, word: 3 },
  ]);
  const applied = await again(next);
  assertEquals(applied.applied, true);

  // Page 12 comes back.
  const back = await again([...next, rows()[11]!]);
  assertEquals(back.counts.reactivated, 1);
  assertEquals(back.counts.unchanged, 12);
  const active = s.t.storage.main.prepare(
    "SELECT COUNT(*) AS n FROM unlock_bank WHERE active = 1",
  ).get() as { n: number };
  assertEquals(active.n, 13);
});

Deno.test("the bank still matches after the current pepper changes", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const rotated = createAuth({
    db: s.t.storage.main,
    clock: s.t.clock,
    unlock: { ...TEST_PEPPERS, current: "k2" },
  });
  const unlock = rotated.unlock!;
  const adminId = unlock.adminId(admin)!;
  const report = await unlock.importBank(adminId, {
    edition: zEdition.parse(editionJson()),
    rows: rows().map((r) => zImportRow.parse(r)),
    dryRun: false,
  });
  // Old rows are checked with their own pepper, so nothing changes.
  assertEquals(report.counts.unchanged, 12);
  assertEquals(
    (s.t.storage.main.prepare(
      "SELECT DISTINCT pepper_kid FROM unlock_bank",
    ).all() as { pepper_kid: string }[]).map((r) => r.pepper_kid),
    ["k1"],
  );

  // A row that changes is written with the new pepper, and old answers
  // still verify under the old one.
  const changed = rows().map((r) => zImportRow.parse(r));
  changed[0] = zImportRow.parse({ ...rows()[0]!, answer: "granite" });
  await unlock.importBank(adminId, {
    edition: zEdition.parse(editionJson()),
    rows: changed,
    dryRun: false,
  });
  const kids = s.t.storage.main.prepare(
    "SELECT pepper_kid, COUNT(*) AS n FROM unlock_bank GROUP BY pepper_kid ORDER BY pepper_kid",
  ).all() as { pepper_kid: string; n: number }[];
  assertEquals(kids.map((k) => [k.pepper_kid, k.n]), [["k1", 11], ["k2", 1]]);

  // Answers check against the pepper each row was hashed with.
  const client = { ipPrefix: "203.0.113.0/24" };
  for (const page of [1, 2]) {
    const user = s.newUser("User " + page);
    let challenge = unlock.issue(
      user,
      { product: "base", editionId: "test-en-1", skip: false },
      client,
    );
    // Draw until the entry under test comes up. The clock moves on so the
    // daily limits do not get in the way.
    for (let i = 0; i < 12 && challenge.prompt.page !== page; i++) {
      s.t.clock.advance(hours(25));
      challenge = unlock.issue(
        user,
        { product: "base", editionId: "test-en-1", skip: true },
        client,
      );
    }
    assertEquals(challenge.prompt.page, page);
    const text = page === 1 ? "granite" : WORDS[page - 1]!;
    assert((await unlock.answer(user, challenge.challengeId, text, client)).ok);
  }
});

Deno.test("invalid rows are refused and the report names them without answers", async () => {
  const s = setup();
  const admin = s.newAdmin();
  const bad = [
    ...rows(3),
    { ...rows(1)[0]!, page: 5, answer: "two words" },
    { ...rows(1)[0]!, page: 6, component: "poster" },
  ];
  const dry = await s.call(admin, "POST", "/admin/unlock/imports", {
    admin: true,
    body: { edition: editionJson(), rows: bad, dryRun: true },
  });
  assertEquals(dry.status, 200);
  const report = await dry.json() as ImportReport;
  assertEquals(
    report.issues.filter((i) => i.severity === "error").map((i) =>
      `${i.row}:${i.code}`
    ),
    ["4:answer_multiple_words", "5:unknown_component"],
  );
  assertFalse(JSON.stringify(report).includes("two words"));

  const real = await s.call(admin, "POST", "/admin/unlock/imports", {
    admin: true,
    body: { edition: editionJson(), rows: bad },
  });
  assertEquals(real.status, 422);
  assertEquals((await problemOf(real)).code, "unlock.import_invalid");
  assertEquals(
    (s.t.storage.main.prepare("SELECT COUNT(*) AS n FROM unlock_bank")
      .get() as {
        n: number;
      }).n,
    0,
  );
});

Deno.test("an edition keeps its product and language", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  for (const over of [{ product: "exp1" }, { language: "de" }]) {
    const res = await s.call(admin, "POST", "/admin/unlock/imports", {
      admin: true,
      body: { edition: editionJson(over), rows: rows() },
    });
    assertEquals(res.status, 409);
    assertEquals((await problemOf(res)).code, "unlock.edition_conflict");
  }
});

Deno.test("only an admin with the unlock scope can use the admin routes", async () => {
  const s = setup();
  const admin = s.newAdmin();
  const user = s.newUser();
  const body = { edition: editionJson(), rows: rows(3), dryRun: true };
  const path = "/admin/unlock/imports";

  assertEquals(
    (await problemOf(await s.call(null, "POST", path, { body }))).code,
    "auth.unauthenticated",
  );
  // No scope.
  assertEquals(
    (await problemOf(await s.call(admin, "POST", path, { body }))).code,
    "auth.forbidden",
  );
  // The scope without an admin account behind it.
  assertEquals(
    (await problemOf(await s.call(user, "POST", path, { body, admin: true })))
      .code,
    "auth.forbidden",
  );
  assertEquals(
    (await s.call(admin, "POST", path, { body, admin: true })).status,
    200,
  );
  assertEquals(
    (await s.call(admin, "GET", "/admin/unlock/editions/x-1/entries"))
      .status,
    403,
  );
});

Deno.test("an edition needs enough entries before it can be switched on", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.call(admin, "POST", "/admin/unlock/imports", {
    admin: true,
    body: { edition: editionJson(), rows: rows(2) },
  });
  const state = (active: boolean) =>
    s.call(admin, "POST", "/admin/unlock/editions/test-en-1/state", {
      admin: true,
      body: { active },
    });
  const refused = await state(true);
  assertEquals(refused.status, 409);
  const problem = await problemOf(refused);
  assertEquals(problem.code, "unlock.coverage_too_low");
  assertEquals(problem.params, { active: 2, minimum: 3 });

  // New editions start off, so nobody gets challenges from it yet.
  const user = s.newUser();
  assertEquals(
    (await problemOf(await issue(s, user))).code,
    "unlock.edition_not_found",
  );
  assertEquals(
    (await s.call(admin, "POST", "/admin/unlock/editions/nope-1/state", {
      admin: true,
      body: { active: true },
    })).status,
    404,
  );
});

Deno.test("retire and activate change single entries and are audited", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin, { rows: rows(4) });
  const entry = { component: "rulebook", page: 1, line: 2, word: 3 };

  const retired = await s.call(
    admin,
    "POST",
    "/admin/unlock/editions/test-en-1/entries/retire",
    { admin: true, body: { entries: [entry], reason: "leaked" } },
  );
  assertEquals(await retired.json(), { changed: 1 });
  const row = s.t.storage.main.prepare(
    "SELECT active, retired_reason FROM unlock_bank WHERE page = 1",
  ).get() as { active: number; retired_reason: string };
  assertEquals([row.active, row.retired_reason], [0, "leaked"]);

  // The retired entry is never issued.
  const user = s.newUser();
  const seen = new Set<number>();
  for (let i = 0; i < 3; i++) {
    const res = await issue(s, user, { skip: true });
    seen.add((await res.json()).prompt.page);
  }
  assertFalse(seen.has(1));

  const missing = await s.call(
    admin,
    "POST",
    "/admin/unlock/editions/test-en-1/entries/activate",
    { admin: true, body: { entries: [{ ...entry, page: 99 }] } },
  );
  assertEquals((await problemOf(missing)).code, "unlock.entry_not_found");
  const back = await s.call(
    admin,
    "POST",
    "/admin/unlock/editions/test-en-1/entries/activate",
    { admin: true, body: { entries: [entry] } },
  );
  assertEquals(await back.json(), { changed: 1 });
  const kinds = s.t.storage.main.prepare(
    "SELECT kind FROM admin_audit ORDER BY at, rowid",
  ).all() as { kind: string }[];
  assert(kinds.some((k) => k.kind === "unlock.entries_retired"));
  assert(kinds.some((k) => k.kind === "unlock.entries_activated"));
});

Deno.test("entry stats flag entries that are answered too well", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const db = s.t.storage.main;
  const ids = (db.prepare(
    "SELECT id FROM unlock_bank ORDER BY page",
  ).all() as { id: string }[]).map((r) => r.id);
  // Entry 0: 12 answers, all right. The rest: 12 answers, 4 right.
  const user = s.newUser();
  let n = 0;
  const addIssued = (bankId: string, result: string) => {
    db.prepare(
      `INSERT INTO unlock_issued
         (id, user_id, bank_id, issued_at, expires_at, answered_at, result)
       VALUES (?, ?, ?, '2026-12-23T09:00:00.000Z', '2026-12-23T09:15:00.000Z',
               '2026-12-23T09:01:00.000Z', ?)`,
    ).run(`chl_${++n}`, user, bankId, result);
  };
  for (let i = 0; i < 12; i++) addIssued(ids[0]!, "ok");
  for (const id of ids.slice(1)) {
    for (let i = 0; i < 12; i++) addIssued(id, i < 4 ? "ok" : "wrong");
  }

  const res = await s.call(
    admin,
    "GET",
    "/admin/unlock/editions/test-en-1/entries?limit=5",
    { admin: true },
  );
  assertEquals(res.status, 200);
  const first = await res.json();
  assertEquals(first.items.length, 5);
  assertEquals(first.items[0].page, 1);
  assertEquals(first.items[0].autoRetireCandidate, true);
  assertEquals(first.items[0].issued, 12);
  assertEquals(first.items[1].autoRetireCandidate, false);
  assertEquals(first.items[1].correct, 4);
  assert(first.nextCursor !== null);

  const rest = await (await s.call(
    admin,
    "GET",
    `/admin/unlock/editions/test-en-1/entries?limit=50&cursor=${first.nextCursor}`,
    { admin: true },
  )).json();
  assertEquals(rest.items.length, 7);
  assertEquals(rest.nextCursor, null);
});

// --- challenges ---

Deno.test("a challenge shows where to look and nothing about the answer", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();

  const editions = await (await s.call(user, "GET", "/v1/unlock/editions"))
    .json();
  assertEquals(editions.items, [{
    id: "test-en-1",
    product: "base",
    language: "en",
    printRunLabel: "Test print",
    coverImage: null,
    unlocked: false,
  }]);
  assertEquals(editions.status, {
    cooldownUntil: null,
    lockedUntil: null,
    skipsRemaining: 3,
  });

  const res = await issue(s, user);
  assertEquals(res.status, 200);
  const challenge = await res.json();
  assertMatch(challenge.challengeId, /^chl_/);
  assertEquals(Object.keys(challenge.prompt).sort(), [
    "component",
    "line",
    "lineRule",
    "page",
    "word",
  ]);
  assertEquals(challenge.prompt.component, "rulebook");
  assertEquals(challenge.prompt.lineRule, "body_text_only");
  assertEquals(challenge.prompt.line, 2);
  assertEquals(challenge.prompt.word, 3);
  assertEquals(challenge.expiresAt, "2026-12-23T10:15:00.000Z");
  assertEquals(challenge.skipsRemaining, 3);
  const text = JSON.stringify(challenge);
  for (const word of WORDS) assertFalse(text.includes(word));

  // Asking again, for the same edition, gives the same challenge.
  const again = await (await issue(s, user)).json();
  assertEquals(again.challengeId, challenge.challengeId);
  assertEquals(again.expiresAt, challenge.expiresAt);
});

Deno.test("a right answer unlocks the product", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  assertEquals(
    await (await s.call(user, "GET", "/v1/me/entitlements")).json(),
    { items: [] },
  );

  const challenge = await (await issue(s, user)).json();
  // Case, quotes and surrounding space do not matter.
  const right = answerFor(challenge.prompt).toUpperCase();
  const res = await answer(s, user, challenge.challengeId, `  “${right}” `);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    ok: true,
    cooldownUntil: null,
    lockedUntil: null,
  });

  const entitlements = await (await s.call(user, "GET", "/v1/me/entitlements"))
    .json();
  assertEquals(entitlements, {
    items: [{
      product: "base",
      source: "challenge",
      grantedAt: "2026-12-23T10:00:00.000Z",
    }],
  });
  const db = s.t.storage.main;
  const audit = db.prepare(
    "SELECT * FROM security_audit WHERE kind = 'unlock.granted'",
  ).all() as { user_id: string; ip_prefix: string; details_json: string }[];
  assertEquals(audit.length, 1);
  assertEquals(audit[0]!.user_id, user);
  const details = JSON.parse(audit[0]!.details_json);
  assertMatch(details.bankId, /^ubk_/);
  assertEquals(details.product, "base");
  assertFalse(audit[0]!.details_json.includes(right.toLowerCase()));

  assertEquals(
    (await problemOf(await issue(s, user))).code,
    "unlock.already_unlocked",
  );
  const list = await (await s.call(user, "GET", "/v1/unlock/editions")).json();
  assertEquals(list.items[0].unlocked, true);
});

Deno.test("alternates and diacritics are accepted per the language profile", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin, {
    rows: rows(3).map((r) => ({
      ...r,
      answer: "café",
      alternates: ["bistro"],
    })).map((r, i) => ({ ...r, page: i + 1 })),
  });
  const user = s.newUser();
  const challenge = await (await issue(s, user)).json();
  const ok = await (await answer(s, user, challenge.challengeId, "CAFE"))
    .json();
  assertEquals(ok.ok, true);

  const other = s.newUser("Grace");
  const second = await (await issue(s, other)).json();
  assertEquals(
    (await (await answer(s, other, second.challengeId, "Bistro")).json()).ok,
    true,
  );
});

Deno.test("each challenge takes one answer and only from its user", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  const stranger = s.newUser("Grace");
  const challenge = await (await issue(s, user)).json();
  const path = `/v1/unlock/challenges/${challenge.challengeId}/answer`;

  assertEquals(
    (await problemOf(
      await s.call(stranger, "POST", path, { body: { answer: "marble" } }),
    )).code,
    "unlock.challenge_not_found",
  );
  assertEquals(
    (await problemOf(await answer(s, user, "chl_nothing", "marble"))).code,
    "unlock.challenge_not_found",
  );

  assertEquals(
    (await (await answer(s, user, challenge.challengeId, "nope")).json()).ok,
    false,
  );
  const second = await answer(
    s,
    user,
    challenge.challengeId,
    answerFor(challenge.prompt),
  );
  assertEquals(second.status, 409);
  assertEquals((await problemOf(second)).code, "unlock.challenge_answered");
  // The right answer afterwards did not grant anything.
  assertEquals(s.auth.entitlements.products(user), []);
});

Deno.test("a challenge runs out after 15 minutes", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  const challenge = await (await issue(s, user)).json();
  s.t.clock.advance(minutes(15));
  const res = await answer(
    s,
    user,
    challenge.challengeId,
    answerFor(challenge.prompt),
  );
  assertEquals(res.status, 410);
  assertEquals((await problemOf(res)).code, "unlock.challenge_expired");
  assertEquals(s.auth.entitlements.products(user), []);

  // The next challenge is a new one.
  const next = await (await issue(s, user)).json();
  assert(next.challengeId !== challenge.challengeId);
});

Deno.test("an entry is never issued twice to the same user", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin, { rows: rows(3) });
  const user = s.newUser();
  const pages = new Set<number>();
  for (let i = 0; i < 3; i++) {
    const challenge = await (await issue(s, user, { skip: true })).json();
    pages.add(challenge.prompt.page);
  }
  assertEquals(pages.size, 3);
  // Three entries, three skips: the fourth ask has nothing left.
  s.t.clock.advance(hours(25));
  const res = await issue(s, user, { skip: true });
  assertEquals(res.status, 409);
  assertEquals((await problemOf(res)).code, "unlock.no_entries");
});

// --- limits ---

Deno.test("3 wrong answers start a 15 minute cooldown", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();

  assertEquals((await wrongAnswer(s, user)).cooldownUntil, null);
  assertEquals((await wrongAnswer(s, user)).cooldownUntil, null);
  const third = await wrongAnswer(s, user);
  assertEquals(third.ok, false);
  assertEquals(third.cooldownUntil, "2026-12-23T10:15:00.000Z");
  assertEquals(third.lockedUntil, null);

  const blocked = await issue(s, user);
  assertEquals(blocked.status, 429);
  const problem = await problemOf(blocked);
  assertEquals(problem.code, "unlock.cooldown");
  assertEquals(problem.params, { until: "2026-12-23T10:15:00.000Z" });
  const status = (await (await s.call(user, "GET", "/v1/unlock/editions"))
    .json()).status;
  assertEquals(status.cooldownUntil, "2026-12-23T10:15:00.000Z");

  s.t.clock.advance(minutes(14));
  assertEquals((await issue(s, user)).status, 429);
  s.t.clock.advance(minutes(1));
  assertEquals((await issue(s, user)).status, 200);

  const kinds = s.t.storage.main.prepare(
    "SELECT kind FROM security_audit WHERE kind LIKE 'unlock.%' ORDER BY rowid",
  ).all() as { kind: string }[];
  assertEquals(
    kinds.map((k) => k.kind).filter((k) => k === "unlock.cooldown").length,
    1,
  );
});

Deno.test("a challenge in hand cannot be answered during a cooldown", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  const open = await (await issue(s, user)).json();
  for (let i = 0; i < 3; i++) {
    s.t.storage.main.prepare(
      `INSERT INTO unlock_attempts (id, user_id, issued_id, at, ok, ip_prefix, kind)
       VALUES (?, ?, ?, '2026-12-23T10:00:00.000Z', 0, 'unknown', 'answer')`,
    ).run("att_" + i, user, open.challengeId);
  }
  const res = await answer(
    s,
    user,
    open.challengeId,
    answerFor(open.prompt),
  );
  assertEquals(res.status, 429);
  assertEquals((await problemOf(res)).code, "unlock.cooldown");
  assertEquals(s.auth.entitlements.products(user), []);
});

Deno.test("6 wrong answers in 24 hours lock the user out for 24 hours", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  for (let i = 0; i < 3; i++) await wrongAnswer(s, user);
  s.t.clock.advance(minutes(16));
  for (let i = 0; i < 2; i++) await wrongAnswer(s, user);
  const sixth = await wrongAnswer(s, user);
  assertEquals(sixth.lockedUntil, "2026-12-24T10:16:00.000Z");

  const locked = await issue(s, user);
  assertEquals(locked.status, 429);
  const problem = await problemOf(locked);
  assertEquals(problem.code, "unlock.locked_out");
  assertEquals(problem.params, { until: "2026-12-24T10:16:00.000Z" });

  s.t.clock.advance(hours(23));
  assertEquals((await issue(s, user)).status, 429);
  s.t.clock.advance(hours(1));
  assertEquals((await issue(s, user)).status, 200);
  assertEquals(
    (s.t.storage.main.prepare(
      "SELECT COUNT(*) AS n FROM security_audit WHERE kind = 'unlock.locked_out'",
    ).get() as { n: number }).n,
    1,
  );
});

Deno.test("wrong answers spread over more than a day do not lock", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  // 6 wrong answers over 40 hours. Each cooldown is over long before the next
  // one, and no 24 hours hold 6 of them.
  for (let i = 0; i < 6; i++) {
    await wrongAnswer(s, user);
    s.t.clock.advance(hours(8));
  }
  assertEquals((await issue(s, user)).status, 200);
  assertEquals(s.auth.unlock!.blocks(user).lockedUntil, null);
});

Deno.test("skips swap the challenge, are limited to 3 a day and never start a cooldown", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  const first = await (await issue(s, user)).json();
  const pages = [first.prompt.page];
  for (let i = 1; i <= 3; i++) {
    const res = await issue(s, user, { skip: true });
    assertEquals(res.status, 200);
    const next = await res.json();
    assertEquals(next.skipsRemaining, 3 - i);
    pages.push(next.prompt.page);
  }
  assertEquals(new Set(pages).size, 4);

  const refused = await issue(s, user, { skip: true });
  assertEquals(refused.status, 429);
  assertEquals((await problemOf(refused)).code, "unlock.skip_limit");
  // Skipping is not guessing: the user can still answer.
  const open = await (await issue(s, user)).json();
  assertEquals(
    (await (await answer(s, user, open.challengeId, "nope")).json())
      .cooldownUntil,
    null,
  );

  // The skipped challenge can't be answered any more.
  const old = await answer(s, user, first.challengeId, "marble");
  assertEquals(old.status, 410);

  s.t.clock.advance(hours(24));
  assertEquals((await issue(s, user, { skip: true })).status, 200);
  assertEquals(
    (s.t.storage.main.prepare(
      "SELECT COUNT(*) AS n FROM unlock_attempts WHERE kind = 'skip'",
    ).get() as { n: number }).n,
    3,
  );
});

Deno.test("an IP prefix gets 30 attempts a day, skips included", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  // 10 users x 3 skips = 30 attempts from one /24.
  for (let u = 0; u < 10; u++) {
    const user = s.newUser(`User ${u}`);
    const ip = `198.51.100.${u + 1}`;
    assertEquals((await issue(s, user, { ip })).status, 200);
    for (let i = 0; i < 3; i++) {
      assertEquals((await issue(s, user, { skip: true, ip })).status, 200);
    }
  }
  const late = s.newUser("Late");
  const blocked = await issue(s, late, { ip: "198.51.100.200" });
  assertEquals(blocked.status, 429);
  assertEquals((await problemOf(blocked)).code, "unlock.attempt_limit");
  // Another /24 is fine.
  assertEquals((await issue(s, late, { ip: "198.51.101.1" })).status, 200);
  // The prefix is stored, never the address.
  const rows = s.t.storage.main.prepare(
    "SELECT DISTINCT ip_prefix FROM unlock_attempts",
  ).all() as { ip_prefix: string }[];
  assertEquals(rows, [{ ip_prefix: "198.51.100.0/24" }]);
  s.t.clock.advance(hours(24));
  assertEquals((await issue(s, late, { ip: "198.51.100.200" })).status, 200);
});

Deno.test("a revoked product is not given back by a challenge", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  s.auth.entitlements.grant(user, "base", "admin", "test");
  assert(s.auth.entitlements.revoke(user, "base", "test"));
  const res = await issue(s, user);
  assertEquals(res.status, 403);
  assertEquals((await problemOf(res)).code, "unlock.revoked");
});

Deno.test("without peppers the unlock routes answer 503", async () => {
  const s = setup({ unlock: false });
  const user = s.newUser();
  for (
    const res of [
      await s.call(user, "GET", "/v1/unlock/editions"),
      await issue(s, user),
      await s.call(user, "POST", "/v1/unlock/challenges/chl_x/answer", {
        body: { answer: "x" },
      }),
    ]
  ) {
    assertEquals(res.status, 503);
    assertEquals((await problemOf(res)).code, "server.unavailable");
  }
  // Entitlements do not need the keys.
  assertEquals((await s.call(user, "GET", "/v1/me/entitlements")).status, 200);
});

Deno.test("the logs name events and ids, never answers", async () => {
  const s = setup();
  const admin = s.newAdmin();
  await s.seedBank(admin);
  const user = s.newUser();
  const challenge = await (await issue(s, user)).json();
  await answer(s, user, challenge.challengeId, "hunter2typo");
  const right = await (await issue(s, user)).json();
  await answer(s, user, right.challengeId, answerFor(right.prompt));
  const logs = s.t.logs.join("\n");
  assertFalse(logs.includes("hunter2typo"));
  for (const word of WORDS) assertFalse(logs.includes(word));
  assert(logs.includes('"event":"unlock.answer"'));
  assert(logs.includes('"event":"unlock.import"'));
  assertFalse(logs.includes("droppedFields"));
});

// --- entitlements and the policy layer ---

Deno.test("the policy layer checks the entitlement of the session's user", async () => {
  const t = createTestAuth();
  const api = createApiHandler({
    contract: testContract,
    router: createTestRouter({ count: 0 }),
    services: {
      clock: t.clock,
      version: "test",
      authenticator: t.auth.authenticator,
      access: {
        roomRole: () => Promise.resolve(null),
        gameRoles: () => Promise.resolve(null),
      },
      rateLimiter: { allow: () => Promise.resolve(true) },
      idempotency: new MemoryIdempotencyStore(),
      errors: memoryErrorTelemetry(t.clock),
      problemTypeBase: "https://example.test/problems",
    },
  });
  const userId = t.auth.accounts.createUser({
    displayName: "Ada",
    locale: "en",
    verified: true,
  });
  const call = async () => {
    const session = await t.auth.sessions.createSession(userId, {
      platform: "ios",
    });
    return (await api.handle(
      new Request("http://localhost/v1/test/premium", {
        method: "POST",
        headers: {
          authorization: `Bearer ${session.accessToken}`,
          "idempotency-key": key(),
        },
      }),
    )).response;
  };

  const locked = await call();
  assertEquals(locked.status, 403);
  const problem = await problemOf(locked);
  assertEquals(problem.code, "auth.entitlement_required");
  assertEquals(problem.params, { entitlement: "exp1" });

  // A base unlock is not an expansion unlock.
  t.auth.entitlements.grant(userId, "base", "admin", "test");
  assertEquals((await call()).status, 403);

  t.auth.entitlements.grant(userId, "exp1", "promo", "test");
  assertEquals((await call()).status, 200);

  assert(t.auth.entitlements.revoke(userId, "exp1", "test"));
  assertEquals((await call()).status, 403);
  assertEquals(
    t.auth.entitlements.list(userId).map((e) => e.product),
    ["base"],
  );
});

Deno.test("a start needs one member with base, an expansion one with exp1", () => {
  assertEquals(checkRoomStart([["base"], []], { expansion: false }), {
    ok: true,
    missing: [],
  });
  assertEquals(checkRoomStart([[], []], { expansion: false }), {
    ok: false,
    missing: ["base"],
  });
  assertEquals(checkRoomStart([["base"], []], { expansion: true }), {
    ok: false,
    missing: ["exp1"],
  });
  assertEquals(checkRoomStart([["base"], ["exp1"]], { expansion: true }), {
    ok: true,
    missing: [],
  });
  assertEquals(checkRoomStart([["exp1"]], { expansion: true }).missing, [
    "base",
  ]);
  assertEquals(checkRoomStart([], { expansion: false }).missing, ["base"]);
  assert(canEnableExpansion([[], ["base", "exp1"]]));
  assertFalse(canEnableExpansion([["base"], []]));
  assertFalse(canEnableExpansion([]));
});

Deno.test("the admin CLI imports a bank through the real routes", async () => {
  const s = setup();
  const admin = s.newAdmin();
  const session = await s.auth.sessions.createSession(admin, {
    platform: "web",
  });
  const files: Record<string, string> = {
    "editions.json": JSON.stringify([editionJson({ minActiveEntries: 2 })]),
    "bank.csv": [
      "edition,component,page,line,word,answer,alternates,active,note",
      "test-en-1,rulebook,1,2,3,marble,pebble,,notesecret",
      "test-en-1,rulebook,2,2,3,river,,,",
      "test-en-1,rulebook,3,2,3,lantern,,,",
    ].join("\n"),
  };
  const out: string[] = [];
  const err: string[] = [];
  const cli = (args: string[]) =>
    runCli(args, {
      env: (name) => ({ JETLAG_ADMIN_TOKEN: session.accessToken })[name],
      readFile: (path) =>
        Promise.resolve(new TextEncoder().encode(files[path] ?? "")),
      // The server's app stands in for the network. The test-only header
      // stands in for the admin scope.
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-test-admin", "1");
        return s.app.handler(new Request(input, { ...init, headers }));
      },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });

  assertEquals(
    await cli(["unlock", "diff", "--edition", "test-en-1", "bank.csv"]),
    0,
  );
  assert(out.join("\n").includes("3 added"));
  assertEquals(
    await cli(["unlock", "import", "--edition", "test-en-1", "bank.csv"]),
    2,
  );
  assertEquals(
    await cli([
      "unlock",
      "import",
      "--edition",
      "test-en-1",
      "--yes",
      "bank.csv",
    ]),
    0,
  );
  assertEquals(err.length, 1);
  assertEquals(
    await cli(["unlock", "activate", "--edition", "test-en-1", "--whole"]),
    0,
  );

  const db = s.t.storage.main;
  assertEquals(
    (db.prepare("SELECT COUNT(*) AS n FROM unlock_bank WHERE active = 1")
      .get() as {
        n: number;
      }).n,
    3,
  );
  // Neither the answers nor the note reached the database or the logs.
  const dump = JSON.stringify(db.prepare("SELECT * FROM unlock_bank").all()) +
    JSON.stringify(db.prepare("SELECT * FROM unlock_imports").all()) +
    JSON.stringify(db.prepare("SELECT * FROM admin_audit").all()) +
    s.t.logs.join("\n");
  for (const word of ["marble", "pebble", "river", "lantern", "notesecret"]) {
    assertFalse(dump.includes(word), word);
  }

  // A second import with one entry changed shows up in the diff.
  files["bank.csv"] = files["bank.csv"]!.replace("river", "willow");
  out.length = 0;
  assertEquals(
    await cli(["unlock", "diff", "--edition", "test-en-1", "bank.csv"]),
    0,
  );
  assert(out.join("\n").includes("1 changed"));
  assert(out.join("\n").includes("rulebook p2 l2 w3"));

  // The user can now unlock with one of the imported words.
  const user = s.newUser();
  const challenge = await (await issue(s, user)).json();
  const right = ["marble", "river", "lantern"][challenge.prompt.page - 1]!;
  assertEquals(
    (await (await answer(s, user, challenge.challengeId, right)).json()).ok,
    true,
  );
});
