// Tests for catalog lint, review status, usage checks, the release gate,
// pseudo-locales and the build. Each test builds a small catalog in a temp
// directory.

import {
  assert,
  assertEquals,
  assertNotEquals,
  assertStringIncludes,
} from "@std/assert";
import { parseMessage } from "messageformat";
import { formatReference } from "@jetlag/i18n/reference";
import { loadCatalogDir, serializeReview } from "./catalog.ts";
import { runChecks } from "./check.ts";
import { compileCatalog } from "./compile.ts";
import { lintCatalog } from "./lint.ts";
import { pseudoCatalog, pseudoMessage } from "./pseudo.ts";
import { approve, messageHash, prune, statusOf } from "./review.ts";
import { buildCatalogs } from "./build.ts";
import { readCatalog } from "./fixtures.ts";

interface Project {
  readonly root: string;
  readonly dir: string;
  readonly src: string;
}

/** A temp project with `messages/en/<area>.json` files and a source file. */
async function project(
  files: Record<string, Record<string, unknown> | unknown[]>,
  source = "",
): Promise<Project> {
  const root = await Deno.makeTempDir({ prefix: "i18n-" });
  const dir = `${root}/messages/en`;
  const src = `${root}/src`;
  await Deno.mkdir(dir, { recursive: true });
  await Deno.mkdir(src);
  for (const [name, value] of Object.entries(files)) {
    await Deno.writeTextFile(`${dir}/${name}`, JSON.stringify(value, null, 2));
  }
  await Deno.writeTextFile(`${src}/app.ts`, source);
  return { root, dir, src };
}

function run(p: Project, release = false) {
  return runChecks({ dirs: [p.dir], sources: [p.src], release });
}

function rules(diagnostics: readonly { rule: string }[]): string[] {
  return diagnostics.map((d) => d.rule).sort();
}

Deno.test("hash ignores formatting in the data model, not text", () => {
  const a = ".input {$n :integer} .match $n one {{One}} * {{Many}}";
  const b = ".input {$n :integer}\n.match $n\none   {{One}}\n*   {{Many}}";
  assertEquals(messageHash(a), messageHash(b));
  assertNotEquals(messageHash(a), messageHash(a.replace("Many", "Several")));
});

Deno.test("status is draft until approved and after any text change", async () => {
  const p = await project({
    "common.json": { "common.action.cancel": "Cancel" },
  });
  const catalog = await loadCatalogDir(p.dir);
  assertEquals(statusOf("Cancel", undefined), {
    status: "draft",
    reason: "no-entry",
  });
  const review = approve(
    catalog,
    ["common.action.cancel"],
    "Sam",
    "2026-12-23T10:00:00Z",
  );
  const entry = review["common.action.cancel"];
  assertEquals(statusOf("Cancel", entry).status, "reviewed");
  assertEquals(statusOf("Cancel.", entry), {
    status: "draft",
    reason: "changed",
  });
  assertEquals(
    statusOf("Cancel", { ...entry!, status: "draft" }),
    { status: "draft", reason: "not-approved" },
  );
});

Deno.test("review file round-trips and orphans can be pruned", async () => {
  const p = await project({
    "common.json": { "common.action.cancel": "Cancel" },
  });
  let catalog = await loadCatalogDir(p.dir);
  const review = approve(
    catalog,
    ["common.action.cancel"],
    "Sam",
    "2026-12-23T10:00:00Z",
  );
  await Deno.writeTextFile(
    catalog.reviewPath,
    serializeReview({
      ...review,
      "common.action.gone": review["common.action.cancel"]!,
    }),
  );
  catalog = await loadCatalogDir(p.dir);
  assertEquals(catalog.diagnostics, []);
  assertEquals(rules(lintCatalog(catalog)), ["orphan-review"]);
  assertEquals(Object.keys(prune(catalog)), ["common.action.cancel"]);
});

Deno.test("a malformed review file is an error", async () => {
  const p = await project({
    "common.json": {},
    "_review.json": { "common.action.cancel": { hash: "x", status: "ok" } },
  });
  const catalog = await loadCatalogDir(p.dir);
  assertEquals(rules(catalog.diagnostics), ["review-file"]);
});

Deno.test("lint accepts good messages", async () => {
  const p = await project({
    "game.json": {
      "game.answerSheet.sendButton": "Send answer: {$answer}",
      "game.lobby.waiting":
        ".input {$count :integer} .match $count one {{Waiting for {$count} player}} * {{Waiting for {$count} players}}",
      "game.feed.summary":
        "Answered {#b}{$answer}{/b}, see {#link to=$url}rules{/link}{#unit/}.",
      "game.deadline": "{$left :jl:duration style=narrow} left",
    },
  });
  const catalog = await loadCatalogDir(p.dir);
  assertEquals(lintCatalog(catalog), []);
});

Deno.test("lint finds each kind of problem", async () => {
  const p = await project({
    "game.json": {
      "game.syntax": "Hello {$name",
      "game.noFallback": ".input {$n :integer} .match $n one {{x}}",
      "game.badFunction": "{$x :jl:nope}",
      "game.badOption": "{$d :jl:duration style=huge}",
      "game.noOne": ".input {$n :integer} .match $n 0 {{none}} * {{{$n} left}}",
      "game.badCategory":
        ".input {$n :integer} .match $n one {{x}} several {{y}} * {{z}}",
      "game.unit": "Stay at least 500 m away.",
      "game.unitFraction": "Wait 15 minutes.",
      "game.markupUnknown": "{#blink}hi{/blink}",
      "game.markupOpen": "{#b}hi",
      "game.markupMismatch": "{#b}{#i}hi{/b}{/i}",
      "game.markupOption": "{#link}hi{/link}",
      "game.markupStandalone": "{#b/}",
      "BadKey": "x",
      "onlyOne": "x",
      "game.number": 3,
    },
  });
  const catalog = await loadCatalogDir(p.dir);
  const byKey = new Map<string, string[]>();
  for (const d of lintCatalog(catalog)) {
    assertEquals(d.severity, "error");
    assert(d.line !== undefined && d.line > 1, `${d.key} has a line`);
    byKey.set(d.key!, [...(byKey.get(d.key!) ?? []), d.rule]);
  }
  assertEquals(byKey.get("game.syntax"), ["mf2-syntax"]);
  assertEquals(byKey.get("game.noFallback"), ["mf2-syntax"]);
  assertEquals(byKey.get("game.badFunction"), ["compile"]);
  assertEquals(byKey.get("game.badOption"), ["compile"]);
  assertEquals(byKey.get("game.noOne"), ["plural"]);
  assertEquals(byKey.get("game.badCategory"), ["plural"]);
  assertEquals(byKey.get("game.unit"), ["literal-unit"]);
  assertEquals(byKey.get("game.unitFraction"), ["literal-unit"]);
  assertEquals(byKey.get("game.markupUnknown"), ["markup"]);
  assertEquals(byKey.get("game.markupOpen"), ["markup"]);
  assertEquals(byKey.get("game.markupMismatch")?.[0], "markup");
  assertEquals(byKey.get("game.markupOption"), ["markup"]);
  assertEquals(byKey.get("game.markupStandalone"), ["markup"]);
  assertEquals(byKey.get("BadKey"), ["key-format"]);
  assertEquals(byKey.get("onlyOne"), ["key-format"]);
  assertEquals(byKey.get("game.number"), ["mf2-syntax"]);
});

Deno.test("lint does not flag numbers that are not quantities", async () => {
  const p = await project({
    "game.json": {
      "game.a": "Question 5 of 12.",
      "game.b": "Room code A1m2.",
      "game.c": "Ask {$n :integer} questions.",
    },
  });
  assertEquals(lintCatalog(await loadCatalogDir(p.dir)), []);
});

Deno.test("lint warns about long button labels", async () => {
  const p = await project({
    "common.json": {
      "common.action.save": "Save all of the changes you made",
      "game.sendButton": "Send",
    },
  });
  const diagnostics = lintCatalog(await loadCatalogDir(p.dir));
  assertEquals(diagnostics.map((d) => [d.severity, d.rule, d.key]), [
    ["warning", "length", "common.action.save"],
  ]);
});

Deno.test("unused keys fail", async () => {
  const p = await project({
    "common.json": {
      "common.action.cancel": "Cancel",
      "common.action.retry": "Retry",
    },
  }, `const k = "common.action.cancel";`);
  const result = await run(p);
  assertEquals(
    result.diagnostics.map((d) => [d.rule, d.key]),
    [["unused-key", "common.action.retry"]],
  );
  assert(!result.ok);
});

Deno.test("a key counts as used by its literal or its compiled function", async () => {
  const p = await project(
    {
      "common.json": {
        "common.action.cancel": "Cancel",
        "common.action.retry": "Retry",
        "game.rich": "{#b}Hi{/b}",
      },
    },
    `import { common_action_cancel, game_rich$parts } from "./m.ts";
const key = 'common.action.retry';`,
  );
  const result = await run(p);
  assertEquals(result.diagnostics, []);
});

Deno.test("generated modules, tests and fixtures do not count as use", async () => {
  const p = await project({
    "common.json": { "common.action.cancel": "Cancel" },
  });
  await Deno.writeTextFile(
    `${p.src}/messages.ts`,
    '// Generated by tools/i18n from common.json. Do not edit.\nexport const common_action_cancel = "common.action.cancel";',
  );
  await Deno.writeTextFile(
    `${p.src}/a.test.ts`,
    'const k = "common.action.cancel";',
  );
  await Deno.mkdir(`${p.src}/fixtures`);
  await Deno.writeTextFile(
    `${p.src}/fixtures/f.ts`,
    'const k = "common.action.cancel";',
  );
  const result = await run(p);
  assertEquals(result.diagnostics.map((d) => d.rule), ["unused-key"]);
});

Deno.test("missing keys fail", async () => {
  const p = await project(
    {
      "common.json": { "common.action.cancel": "Cancel" },
    },
    `a("common.action.cancel");
const ref = { key: "common.action.cancle" };
c(msg("game.json")); d("error.not_host"); e({ key: "notAnArea.x.y" });
f(msg('push.register'));`,
  );
  const result = await run(p);
  assertEquals(
    result.diagnostics.map((d) => [d.rule, d.key, d.line]),
    [
      ["missing-key", "common.action.cancle", 2],
      ["missing-key", "push.register", 4],
    ],
  );
});

Deno.test("dynamic patterns and key lists mark keys as used", async () => {
  const p = await project({
    "error.json": {
      "error.curse.locked": "Locked",
      "error.auth.expired": "Expired",
    },
    "push.json": { "push.question.title": "Question" },
    "_dynamic.json": ["error.*"],
  });
  const list = `${p.root}/server-keys.json`;
  await Deno.writeTextFile(list, JSON.stringify(["push.question.title"]));
  const result = await runChecks({
    dirs: [p.dir],
    sources: [p.src],
    keyLists: [list],
    release: false,
  });
  assertEquals(result.diagnostics, []);
  const bad = `${p.root}/bad-keys.json`;
  await Deno.writeTextFile(bad, JSON.stringify(["push.nothing.here"]));
  const missing = await runChecks({
    dirs: [p.dir],
    sources: [p.src],
    keyLists: [list, bad],
    release: false,
  });
  assertEquals(missing.diagnostics.map((d) => [d.rule, d.key]), [
    ["missing-key", "push.nothing.here"],
  ]);
});

Deno.test("release gate: drafts pass normally and fail in release mode", async () => {
  const p = await project({
    "common.json": { "common.action.cancel": "Cancel" },
  }, `m("common.action.cancel");`);
  assert((await run(p)).ok);
  const release = await run(p, true);
  assert(!release.ok);
  assertEquals(release.diagnostics.map((d) => [d.rule, d.key]), [
    ["unreviewed", "common.action.cancel"],
  ]);
  assertStringIncludes(release.diagnostics[0]!.message, "never reviewed");
});

Deno.test("release gate: approval passes, an edit sends it back to draft", async () => {
  const p = await project({
    "common.json": { "common.action.cancel": "Cancel" },
  }, `m("common.action.cancel");`);
  const catalog = await loadCatalogDir(p.dir);
  await Deno.writeTextFile(
    catalog.reviewPath,
    serializeReview(
      approve(catalog, ["common.action.cancel"], "Sam", "2026-12-23T10:00:00Z"),
    ),
  );
  const approved = await run(p, true);
  assert(approved.ok);
  assertEquals(approved.counts, { messages: 1, reviewed: 1, draft: 0 });

  // Formatting only: still reviewed.
  await Deno.writeTextFile(
    `${p.dir}/common.json`,
    '{ "common.action.cancel": "Cancel" }',
  );
  assert((await run(p, true)).ok);

  await Deno.writeTextFile(
    `${p.dir}/common.json`,
    '{ "common.action.cancel": "Cancel it" }',
  );
  const edited = await run(p, true);
  assert(!edited.ok);
  assertStringIncludes(edited.diagnostics[0]!.message, "changed since review");
});

Deno.test("release gate: a draft that nothing reaches fails as unused, not as draft", async () => {
  const p = await project({
    "common.json": { "common.action.cancel": "Cancel" },
  });
  const result = await run(p, true);
  assertEquals(result.diagnostics.map((d) => d.rule), ["unused-key"]);
});

// Not release mode: committed messages stay drafts until a human reviews them
// (05 §15.7), and the release gate fails on a reachable draft by design.
Deno.test("the committed catalog is clean and every key is used", async () => {
  const root = new URL("../../../", import.meta.url).pathname;
  const result = await runChecks({
    dirs: [`${root}messages/en`],
    sources: [`${root}apps`, `${root}packages`, `${root}server`],
    release: false,
  });
  // Native messages ship in the shells, so they are reachable. Until a human
  // reviews them, the release gate rightly flags them. Nothing else may fail.
  assertEquals(
    result.diagnostics.filter((d) =>
      d.rule !== "unreviewed" || !d.file.endsWith("/native.json")
    ),
    [],
  );
});

// Pseudo-locales

/** The data model with text parts blanked, to compare structure. */
function skeleton(source: string): unknown {
  const message = parseMessage(source);
  const blank = (p: unknown[]) => p.filter((part) => typeof part !== "string");
  if (message.type === "message") {
    return { ...message, pattern: blank(message.pattern) };
  }
  return {
    ...message,
    variants: message.variants.map((v) => ({ ...v, value: blank(v.value) })),
  };
}

Deno.test("en-XA accents, lengthens and brackets text", () => {
  const out = pseudoMessage("Send answer: {$answer}", "en-XA");
  assert(out.startsWith("⟦"));
  assert(out.endsWith("⟧"));
  assertStringIncludes(out, "Šéñd áñšwér: {$answer}");
  assert(out.length >= "Send answer: {$answer}".length * 1.4 - 5);
});

Deno.test("pseudo-locales keep placeholders, options, variant keys and markup", async () => {
  const catalog = await readCatalog();
  for (const locale of ["en-XA", "ar-XB"] as const) {
    const pseudo = pseudoCatalog(catalog, locale);
    for (const [key, source] of Object.entries(catalog)) {
      assertEquals(
        skeleton(pseudo[key]!),
        skeleton(source),
        `${locale} ${key}`,
      );
    }
    // Everything still compiles.
    compileCatalog(pseudo, { runtimeModule: "@jetlag/i18n", sourceName: "x" });
  }
});

Deno.test("pseudo-localized plurals and placeholders still format", () => {
  const source =
    ".input {$count :integer} .match $count one {{Waiting for {$count} player}} * {{Waiting for {$count} players}}";
  const ctx = { locale: "en-XA", bidiIsolation: "none" as const };
  const one = formatReference(
    pseudoMessage(source, "en-XA"),
    { count: 1 },
    ctx,
  );
  const many = formatReference(
    pseudoMessage(source, "en-XA"),
    { count: 3 },
    ctx,
  );
  assertStringIncludes(one, "1 pláýér");
  assertStringIncludes(many, "3 pláýérš");
  assert(!one.includes("pláýérš"));
  assert(many.startsWith("⟦") && many.endsWith("⟧"));
});

Deno.test("ar-XB forces text right to left and leaves markup alone", () => {
  const out = pseudoMessage("{#b}Hello{/b} {$name}", "ar-XB");
  assertStringIncludes(out, "{#b}\u202EHello\u202C{/b}");
  assertStringIncludes(out, "{$name}");
  assert(out.startsWith("\u200F"));
});

Deno.test("build writes source and pseudo-locale modules", async () => {
  const p = await project({
    "common.json": { "common.action.cancel": "Cancel" },
    "game.json": {
      "game.count":
        ".input {$n :integer} .match $n one {{{$n} card}} * {{{$n} cards}}",
    },
  });
  const out = `${p.root}/out`;
  const written = await buildCatalogs({
    dir: p.dir,
    out,
    runtime: "@jetlag/i18n",
  });
  assertEquals(
    written.map((w) => w.slice(out.length + 1)).sort(),
    [
      "ar-XB/common.json",
      "ar-XB/common.ts",
      "ar-XB/game.json",
      "ar-XB/game.ts",
      "en-XA/common.json",
      "en-XA/common.ts",
      "en-XA/game.json",
      "en-XA/game.ts",
      "en/common.ts",
      "en/game.ts",
    ],
  );
  const xa = await Deno.readTextFile(`${out}/en-XA/common.ts`);
  assertStringIncludes(xa, "Çáñçél");
});

Deno.test("content keys count as used only when the catalog has them", async () => {
  const p = await project({
    "questions.json": {
      "question.photo.zoo.name": "Zoo",
      "question.photo.orphan.name": "Orphan",
    },
  });
  const result = await runChecks({
    dirs: [p.dir],
    sources: [p.src],
    contentKeys: new Set(["question.photo.zoo.name", "question.photo.gone"]),
    release: false,
  });
  assertEquals(result.diagnostics.map((d) => [d.rule, d.key]), [
    ["unused-key", "question.photo.orphan.name"],
  ]);
});

Deno.test("lint skips literal units listed in KNOWN_LITERAL_UNITS only", async () => {
  const p = await project({
    "cards.json": {
      "card.curse_ransom_note.clarification": "Wait 5 seconds",
      "card.other.text": "Wait 5 seconds",
    },
  });
  const result = await runChecks({
    dirs: [p.dir],
    sources: [p.src],
    contentKeys: new Set([
      "card.curse_ransom_note.clarification",
      "card.other.text",
    ]),
    release: false,
  });
  assertEquals(result.diagnostics.map((d) => [d.rule, d.key]), [
    ["literal-unit", "card.other.text"],
  ]);
});
