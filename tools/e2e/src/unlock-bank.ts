// The unlock bank the browser suites use: made-up words at made-up positions,
// never text from the game. The server picks a question at random, so a spec
// reads the page off the screen and looks the word up here. It is imported by
// the specs (Node) and by `seed-bank.ts` (Deno), so it holds data only.

export const BASE_EDITION = "e2e-en-base";
export const EXPANSION_EDITION = "e2e-en-exp1";

/** Words by component. The word of page `n` is at index `n - 1`. */
const WORDS: Readonly<Record<string, readonly string[]>> = {
  rulebook: [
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
  ],
  investigation_book: ["velvet", "lagoon", "cobalt", "saddle"],
};

const EXPANSION_WORDS = [
  "juniper",
  "walnut",
  "sparrow",
  "granite",
  "bramble",
  "tundra",
];

export interface BankRow {
  edition: string;
  component: string;
  page: number;
  line: number;
  word: number;
  answer: string;
  alternates: string[];
  active: true;
}

function rows(
  edition: string,
  component: string,
  words: readonly string[],
): BankRow[] {
  return words.map((answer, i) => ({
    edition,
    component,
    page: i + 1,
    line: 2,
    word: 3,
    answer,
    alternates: [],
    active: true,
  }));
}

export function editions() {
  const components = {
    rulebook: { maxPage: 40, lineRule: "body_text_only" },
    investigation_book: { maxPage: 10, lineRule: "all_text_lines" },
  };
  return [
    {
      id: BASE_EDITION,
      product: "base",
      language: "en",
      printRunLabel: "E2E print",
      isbn: null,
      coverImage: null,
      components,
      minActiveEntries: 10,
    },
    {
      id: EXPANSION_EDITION,
      product: "exp1",
      language: "en",
      printRunLabel: null,
      isbn: null,
      coverImage: null,
      components: { rulebook: components.rulebook },
      minActiveEntries: 3,
    },
  ];
}

export function bankRows(): BankRow[] {
  return [
    ...Object.entries(WORDS).flatMap(([component, words]) =>
      rows(BASE_EDITION, component, words)
    ),
    ...rows(EXPANSION_EDITION, "rulebook", EXPANSION_WORDS),
  ];
}

/** The word at a position of an edition, or `undefined` if the bank has none. */
export function answerAt(
  edition: string,
  component: string,
  page: number,
): string | undefined {
  const words = edition === EXPANSION_EDITION
    ? EXPANSION_WORDS
    : WORDS[component];
  return words?.[page - 1];
}

/** A word that is in no row of the bank. */
export const WRONG_WORD = "zeppelin";
