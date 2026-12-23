// The rule articles (content/en/rules, content/rules/articles.json): every
// chapter compiles and renders for every game size and both unit systems,
// with the reference runtime and with the compiled functions (I18N-05).

import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { compileCatalog } from "./compile.ts";
import {
  type Args,
  type Block,
  loadRulesContent,
  renderArticle,
  renderChapter,
  REPO,
  type Size,
  SIZES,
  UNIT_SYSTEMS,
  type UnitSystem,
} from "./rules_content.ts";

const content = await loadRulesContent();
const { chapters, images } = content.articles;

function exportName(key: string): string {
  const base = key.replace(/[^A-Za-z0-9_$]/g, "_");
  return /^[0-9]/.test(base) ? `_${base}` : base;
}

/** Every message key an article refers to. */
function keysOf(block: Block): string[] {
  switch (block.type) {
    case "p":
    case "heading":
    case "banner":
      return [block.key];
    case "list":
      return block.items.map((i) => i.key);
    case "table":
      return [
        ...(block.head ?? []).map((h) => h.key),
        ...block.rows.flatMap((r) =>
          r.cells.flatMap((c) => c.type === "text" ? [c.key] : [])
        ),
      ];
    case "image":
      return [block.alt];
    case "quote":
      return block.items.map((i) => i.key);
  }
}

/** Messages that arguments are bound to (size names, unit words). */
function boundKeys(args: Args | undefined): string[] {
  return Object.values(args ?? {}).flatMap((b) =>
    b.kind === "sizeName"
      ? [`rules.shared.size.${b.size}`]
      : b.kind === "message"
      ? [b.key]
      : []
  );
}

function argsOf(block: Block): (Args | undefined)[] {
  switch (block.type) {
    case "p":
    case "heading":
      return [block.args];
    case "list":
      return block.items.map((i) => i.args);
    case "table":
      return block.rows.flatMap((r) =>
        r.cells.map((c) => c.type === "text" ? c.args : undefined)
      );
    default:
      return [];
  }
}

const referenced = new Set<string>();
for (const chapter of chapters) {
  referenced.add(chapter.title);
  for (const article of chapter.articles) {
    referenced.add(article.title);
    for (const block of article.blocks) {
      keysOf(block).forEach((k) => referenced.add(k));
      argsOf(block).flatMap(boundKeys).forEach((k) => referenced.add(k));
      if (block.type === "table") {
        for (const row of block.rows) {
          for (const cell of row.cells) {
            if (cell.type === "sizePill") {
              referenced.add(`rules.shared.size.${cell.size}`);
            }
          }
        }
      }
    }
  }
}

Deno.test("every rulebook chapter file is an article, in order", async () => {
  const expected: string[] = [];
  const dirs: string[] = [];
  for await (const e of Deno.readDir(new URL("rules/", REPO))) {
    if (e.isDirectory && /^\d\d_/.test(e.name)) dirs.push(e.name);
  }
  for (const dir of dirs.sort()) {
    const names: string[] = [];
    for await (const e of Deno.readDir(new URL(`rules/${dir}/`, REPO))) {
      if (e.isFile && e.name.endsWith(".md")) names.push(e.name);
    }
    for (const name of names.sort()) {
      expected.push(
        `${dir.replace(/^\d+_/, "")}/${
          name.replace(/^\d+_/, "").replace(/\.md$/, "")
        }`,
      );
    }
  }
  const actual = chapters.flatMap((c) =>
    c.articles.map((a) => `${c.id}/${a.id}`)
  );
  assertEquals(actual, expected);
});

Deno.test("messages and structure agree, and every message is a draft", () => {
  const keys = Object.keys(content.messages).sort();
  assertEquals([...referenced].sort(), keys);
  assertEquals(Object.keys(content.review).sort(), keys);
  for (const [key, entry] of Object.entries(content.review)) {
    assertEquals(entry, { status: "draft" }, key);
  }
});

Deno.test("images exist, and each one is used", async () => {
  const used = new Set<string>();
  for (const chapter of chapters) {
    for (const article of chapter.articles) {
      for (const block of article.blocks) {
        if (block.type === "image") used.add(block.id);
      }
    }
  }
  assertEquals([...used].sort(), Object.keys(images).sort());
  const files: string[] = [];
  for await (const e of Deno.readDir(new URL("rules/images/", REPO))) {
    files.push(e.name);
  }
  assertEquals(
    Object.values(images).map((i) => i.path.replace(/^.*\//, "")).sort(),
    files.sort(),
  );
  for (const image of Object.values(images)) {
    await Deno.stat(new URL(image.path, REPO));
  }
});

Deno.test("expansion chapter is the only one behind the expansion unlock", () => {
  assertEquals(
    chapters.map((c) => [c.id, c.access]),
    [
      ["quickstart", "open"],
      ["setting_up_your_map", "base"],
      ["seeking", "base"],
      ["hiding", "base"],
      ["general_tips", "base"],
      ["experimental_game_designs", "base"],
      ["expansion_pack_1", "expansion"],
    ],
  );
});

// --- No literal values --------------------------------------------------------

const NUMBER_WORD =
  "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty)";
const UNIT =
  "(?:minutes?|mins?|seconds?|secs?|hours?|hrs?|days?|miles?|mi|feet|foot|ft|inch(?:es)?|kilomet\\w+|km|metres?|meters?|m|cm|mph|%)";
const LITERAL = new RegExp(
  `(?:\\d[\\d,.]*|[¼½¾]|\\b${NUMBER_WORD})\\s*(?:[–-]\\s*\\d+\\s*)?${UNIT}(?![\\w])`,
  "i",
);

/** Printed numbers with units that stay literal, and why. */
const ALLOWED_LITERALS: ReadonlyArray<readonly [string, string]> = [
  // Descriptive game lengths, not rule values (and `:jl:duration` has no days).
  ["rules.quickstart.choosing_a_game_size.table1.row1.c2", "4–8 hours"],
  ["rules.quickstart.choosing_a_game_size.table1.row2.c2", "1 day"],
  ["rules.quickstart.choosing_a_game_size.table1.row3.c2", "4 days"],
  // Accuracy, not a rule value.
  ["rules.seeking.measuring_questions.sea_level.p2", "100%"],
  // The diagrams are fixed pictures in miles.
  ["rules.seeking.radar_questions.image1.alt", "100 miles"],
  ["rules.seeking.thermometer_questions.image1.alt", "10 miles"],
  ["rules.seeking.tentacle_questions.image1.alt", "15 miles"],
  // Song lyrics, verbatim.
  [
    "rules.expansion_pack_1.curses.curse_of_the_okaihau_express.quote1.v4",
    "30 miles",
  ],
  [
    "rules.expansion_pack_1.curses.curse_of_the_okaihau_express.quote1.v5",
    "10 miles",
  ],
];

Deno.test("no message carries a number followed by a unit", () => {
  const found: string[] = [];
  for (const [key, source] of Object.entries(content.messages)) {
    const m = source.match(LITERAL);
    if (m === null) continue;
    const allowed = ALLOWED_LITERALS.some(([k, text]) =>
      k === key && source.includes(text)
    );
    if (!allowed) found.push(`${key}: ${m[0]}`);
  }
  assertEquals(found, []);
  // The allowlist doesn't go stale.
  for (const [key, text] of ALLOWED_LITERALS) {
    assertStringIncludes(content.messages[key] ?? "", text);
  }
});

// --- Compile and render -------------------------------------------------------

const compiledSource = compileCatalog(content.messages, {
  runtimeModule: new URL("../../../packages/i18n/src/index.ts", import.meta.url)
    .href,
  sourceName: "content/en/rules/*.json",
});
const dir = await Deno.makeTempDir();
const modulePath = `${dir}/rules.generated.ts`;
await Deno.writeTextFile(modulePath, compiledSource);
type Compiled = Record<string, (args: unknown, ctx: unknown) => string>;
const compiled = await import(`file://${modulePath}`) as Compiled;
await Deno.remove(dir, { recursive: true });

Deno.test("every message compiles to a function", () => {
  for (const key of Object.keys(content.messages)) {
    assertEquals(typeof compiled[exportName(key)], "function", key);
  }
});

const SIZE_CASES: readonly (Size | undefined)[] = [...SIZES, undefined];

function bad(text: string): string | undefined {
  // Fallback output of a failed placeholder, or an undefined value.
  const m = text.match(/\{[^}]*\}|\$[a-z]|undefined|NaN|\[object/i);
  return m?.[0];
}

Deno.test("every chapter renders for S, M, L and without a game, in both unit systems", () => {
  for (const units of UNIT_SYSTEMS) {
    for (const size of SIZE_CASES) {
      for (const chapter of chapters) {
        const options = { units, ...(size === undefined ? {} : { size }) };
        const label = `${chapter.id} ${size ?? "no game"} ${units}`;
        const reference = renderChapter(content, chapter, options);
        assert(reference.text.length > 200, label);
        // The "title" lines that `renderChapter` prints are never empty.
        assertFalse(/^#+ *$/m.test(reference.text), label);
        assertEquals(
          bad(reference.text.replace(/\{#?\/?[a-z]+[^}]*\}/g, "")),
          undefined,
          label,
        );

        // The compiled functions give the same text.
        const fast = renderChapter(content, chapter, {
          ...options,
          format: (key, args, ctx) => {
            const f = compiled[exportName(key)];
            assert(f, key);
            return f(args, ctx);
          },
        });
        assertEquals(fast.text, reference.text, label);
      }
    }
  }
});

function renderAll(units: UnitSystem, size?: Size): string {
  const options = { units, ...(size === undefined ? {} : { size }) };
  return chapters.map((c) => renderChapter(content, c, options).text).join(
    "\n",
  );
}

Deno.test("sizes and units pick the rulebook's own values, never converted", () => {
  const imperial = renderAll("imperial");
  const metric = renderAll("metric");
  // Hiding zone: ¼ mi is 500 m, ½ mi is 1 km (not 402 m or 805 m).
  assertStringIncludes(imperial, "extends ¼ mi from the transit station");
  assertStringIncludes(metric, "extends 500 m from the transit station");
  assertStringIncludes(metric, "it is a 1 km radius");
  for (const converted of ["402", "805", "0.62", "1.6 km radius"]) {
    assertFalse(metric.includes(converted), converted);
  }
  // Radar and thermometer values differ between systems (50 mi is 80 km on a
  // radar and 75 km on a thermometer).
  assertStringIncludes(imperial, "- 100 mi");
  assertStringIncludes(metric, "- 160 km");
  assertStringIncludes(metric, "- 80 km");
  assertStringIncludes(metric, "- 75 km");
  assertStringIncludes(metric, "- 15 km");
  // Words follow the unit system.
  assertStringIncludes(imperial, "Within ____ miles of me");
  assertStringIncludes(metric, "Within ____ kilometers of me");
  assertStringIncludes(metric, "Minimum speed of 250 km/h");
  assertStringIncludes(imperial, "Minimum speed of 155 mph");
  assertStringIncludes(imperial, "10 - 100 sq mi");
  assertStringIncludes(metric, "25 - 250 km²");
});

Deno.test("size tables show the game's own row", () => {
  const rows = (size?: Size) =>
    renderAll("imperial", size).split("\n").filter((l) =>
      /^\| (Small|Medium|Large) \| \d+ minutes \|$/.test(l)
    );
  assertEquals(rows("S"), ["| Small | 30 minutes |"]);
  assertEquals(rows("M"), ["| Medium | 60 minutes |"]);
  assertEquals(rows("L"), ["| Large | 180 minutes |"]);
  assertEquals(rows().length, 3);
});

Deno.test("size sections appear only in the sizes they apply to", () => {
  const text = (size: Size) => renderAll("metric", size);
  const small = text("S");
  const medium = text("M");
  const large = text("L");
  assertStringIncludes(small, "Widest Street");
  assertFalse(small.includes("Tallest Building Visible from Transit Station"));
  assertFalse(small.includes("Museums Within"));
  assertFalse(small.includes("- 75 km"));
  assertStringIncludes(medium, "Tallest Building Visible from Transit Station");
  assertStringIncludes(medium, "Museums Within 2 km");
  assertFalse(medium.includes("Metro Lines Within"));
  assertFalse(medium.includes("- 75 km"));
  assertStringIncludes(large, "Metro Lines Within 25 km");
  assertStringIncludes(large, "- 75 km");
  assertStringIncludes(large, "5 Buildings");
});

Deno.test("catalog values reach the text", () => {
  const text = renderAll("imperial");
  // Hand limit, question count and chalice rewards come from the catalog.
  assertStringIncludes(text, "The hider can keep 6 cards in their hand");
  assertStringIncludes(text, "keep up to 7 cards at once (or 8 if");
  assertStringIncludes(text, "At your disposal are 80 questions");
  assertStringIncludes(text, "Tentacle questions become draw 5, keep 2.");
  assertStringIncludes(
    text,
    "recommend that your deck be about 50% time bonus cards, 25% powerup cards, and 25% curses",
  );
  assertStringIncludes(text, "may draw 1 card and keep 1.");
});

Deno.test("metric value missing in the printed materials is the only fallback", () => {
  const notes = new Set<string>();
  for (const chapter of chapters) {
    for (const article of chapter.articles) {
      for (const units of UNIT_SYSTEMS) {
        for (
          const note of renderArticle(content, article, { units })
            .notes
        ) {
          notes.add(note);
        }
      }
    }
  }
  assertEquals([...notes], [
    "rules.seeking.photo_questions.half_mile_of_streets_traced.title",
  ]);
});
