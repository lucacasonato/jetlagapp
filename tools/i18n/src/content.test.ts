import { assert, assertEquals } from "@std/assert";
import { BASE_CARDS, CATEGORIES, QUESTIONS } from "@jetlag/rules";
import {
  checkContent,
  type ContentFiles,
  KNOWN_LITERAL_UNITS,
  literalUnit,
  messageVariables,
  readContentFiles,
} from "./content.ts";

const catalog = {
  categories: CATEGORIES,
  questions: QUESTIONS,
  cards: BASE_CARDS,
};
const contentDir = new URL("../../../content/en/", import.meta.url);
const content = await readContentFiles(contentDir);

const report = (problems: ReturnType<typeof checkContent>) =>
  problems.map((p) => `${p.file}: ${p.key}: ${p.message}`);

/** The real content with one change applied. */
function changed(
  file: keyof ContentFiles,
  edit: (messages: Record<string, string>) => void,
): ContentFiles {
  const messages = { ...content[file] };
  edit(messages);
  return { ...content, [file]: messages };
}

Deno.test("content/en matches the catalogs in both directions", () => {
  assertEquals(report(checkContent(content, catalog)), []);
});

Deno.test("a catalog ID without content fails", () => {
  const key = "question.matching.zoo.subject";
  const problems = checkContent(
    changed("questions", (m) => delete m[key]),
    catalog,
  );
  assertEquals(report(problems), [`questions: ${key}: missing from content`]);
});

Deno.test("a required card key missing fails (cost, advice, condition, clear)", () => {
  for (
    const [file, key] of [
      ["cards", "card.curse_bridge_troll.cost"],
      ["cards", "card.curse_bridge_troll.removalAdvice.no_bridges"],
      ["conditions", "condition.seekers_outside.label"],
      ["effects", "clear.egg_acquired.requirement"],
      ["effects", "effect.watch.lemon_detached"],
      ["effects", "effect.constraint.under_bridge"],
    ] as const
  ) {
    const problems = checkContent(changed(file, (m) => delete m[key]), catalog);
    assertEquals(report(problems), [`${file}: ${key}: missing from content`]);
  }
});

Deno.test("content with no catalog ID fails", () => {
  for (
    const [file, key] of [
      ["questions", "question.matching.nothing.subject"],
      ["questions", "question.radar.r1.subject"], // radar has no subject
      ["cards", "card.veto.cost"], // veto has no casting cost
      ["cards", "card.curse_zoologist.removalAdvice.no_bridges"],
      ["cards", "card.not_a_card.name"],
      ["conditions", "condition.not_a_condition.label"],
      ["effects", "effect.watch.not_a_failure"],
    ] as const
  ) {
    const problems = checkContent(
      changed(file, (m) => m[key] = "Text"),
      catalog,
    );
    assert(
      report(problems).includes(
        `${file}: ${key}: no catalog ID has this key`,
      ),
      key,
    );
  }
});

Deno.test("a key in the wrong file fails", () => {
  const problems = checkContent(
    changed("conditions", (m) => m["card.veto.name"] = "Veto"),
    catalog,
  );
  assert(
    report(problems).some((p) => p.includes("does not belong in conditions")),
  );
});

Deno.test("variables must exist in the catalog entry and fit its value", () => {
  const cases: [keyof ContentFiles, string, string, string][] = [
    [
      "cards",
      "card.curse_bridge_troll.cost",
      "At least {$far :jl:distance} from you.",
      "variable $far is not an argument",
    ],
    [
      "cards",
      "card.curse_bridge_troll.cost",
      "At least {$distance :jl:duration} from you.",
      "$distance is a distance but is used with :jl:duration",
    ],
    [
      "cards",
      "card.tb_2_3_5.text",
      "{$value}",
      "$value is a duration but is used without a function",
    ],
    [
      "cards",
      "card.curse_hidden_hangman.text",
      "{$losses :jl:distance}",
      "$losses is a number but is used with :jl:distance",
    ],
  ];
  for (const [file, key, source, expected] of cases) {
    const problems = report(
      checkContent(changed(file, (m) => m[key] = source), catalog),
    );
    assert(
      problems.some((p) => p.includes(key) && p.includes(expected)),
      problems.join("\n"),
    );
  }
});

Deno.test("a catalog argument that no message uses fails", () => {
  const problems = report(checkContent(
    changed("cards", (m) => {
      m["card.curse_unguided_tourist.text"] = "Send the seekers an image.";
    }),
    catalog,
  ));
  assertEquals(problems, [
    "-: card.curse_unguided_tourist: catalog argument distance is not used by any message",
  ]);
});

Deno.test("a literal number and unit fails unless listed", () => {
  const problems = report(checkContent(
    changed("cards", (m) => {
      m["card.curse_bridge_troll.cost"] =
        "Seekers must be at least {$distance :jl:distance} (5 mi) from you.";
    }),
    catalog,
  ));
  assertEquals(problems, [
    'cards: card.curse_bridge_troll.cost: literal number and unit "5 mi": use a catalog value',
  ]);
  const stale = report(checkContent(
    changed("cards", (m) => m["card.curse_cairn.text"] = "Build a tower."),
    catalog,
  ));
  assert(stale.some((p) => p.includes("remove it from KNOWN_LITERAL_UNITS")));
});

Deno.test("MF2 syntax errors fail", () => {
  const problems = report(checkContent(
    changed("cards", (m) => m["card.veto.text"] = "Broken {$x"),
    catalog,
  ));
  assert(problems.some((p) => p.startsWith("cards: card.veto.text:")));
});

Deno.test("every known literal is a content key", () => {
  const keys = new Set(
    [content.questions, content.cards].flatMap((f) => Object.keys(f)),
  );
  for (const key of KNOWN_LITERAL_UNITS) assert(keys.has(key), key);
});

Deno.test("literalUnit", () => {
  for (
    const text of [
      "within 500 m",
      "1,000ft of it",
      "at least 5 seconds",
      "Max 3x zoom",
      "¼ mi away",
      "1.6 km",
      "155 mph",
    ]
  ) {
    assert(literalUnit(text) !== undefined, text);
  }
  for (
    const text of [
      "Draw 1, Expand 1",
      "a 5 or a 6",
      "the 2nd division",
      "roll 2 dice",
      "{$distance :jl:distance}",
      "top ⅓ of the frame",
      "five seconds",
      "5 words",
    ]
  ) {
    assertEquals(literalUnit(text), undefined, text);
  }
});

Deno.test("messageVariables reads variables, options and selectors", () => {
  const uses = messageVariables(
    ".input {$n :integer} .local $m = {$n :offset add=1} .match $n one {{{$n} {$who}}} * {{{$m :number minimumFractionDigits=$digits} {#b}x{/b}}}",
  );
  assertEquals([...uses.keys()].sort(), ["digits", "n", "who"]);
});
