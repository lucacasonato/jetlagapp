import { expect, test } from "vitest";
import {
  type Edition,
  type ImportRow,
  normalizeAnswer,
  profileFor,
  validateBank,
  zBankFileRow,
  zEdition,
  zEditionsFile,
  zImportRow,
  zPositionFileRow,
} from "./unlock-bank.ts";

// Fake words only. Real bank content never goes into the repo.
const edition: Edition = zEdition.parse({
  id: "test-en-1",
  product: "base",
  language: "en",
  printRunLabel: "Test print",
  components: {
    rulebook: { maxPage: 10, lineRule: "body_text_only" },
    book: { maxPage: 4, lineRule: "all_text_lines" },
  },
  minActiveEntries: 2,
});

function row(over: Partial<ImportRow> = {}): ImportRow {
  return zImportRow.parse({
    edition: "test-en-1",
    component: "rulebook",
    page: 1,
    line: 2,
    word: 3,
    answer: "marble",
    ...over,
  });
}

function normalize(language: string, text: string) {
  return normalizeAnswer(profileFor(language)!, text);
}

test("profiles: diacritics are stripped for en, de, fr, es and it only", () => {
  for (const language of ["en", "de", "fr", "es", "it", "en-GB"]) {
    expect(profileFor(language)?.stripDiacritics).toBe(true);
  }
  for (const language of ["sv", "da", "nb", "no", "nn", "fi", "is"]) {
    expect(profileFor(language)?.stripDiacritics).toBe(false);
  }
  expect(profileFor("ja")).toBeNull();
});

test("normalisation: case, punctuation, quotes, apostrophes and hyphens", () => {
  expect(normalize("en", "  “Marble!” ")).toEqual({
    ok: true,
    value: "marble",
  });
  expect(normalize("en", "Don't")).toEqual({ ok: true, value: "dont" });
  expect(normalize("en", "Don’t")).toEqual({ ok: true, value: "dont" });
  expect(normalize("en", "well-known")).toEqual({
    ok: true,
    value: "wellknown",
  });
  // NFKC turns ligatures and full-width letters into plain ones.
  expect(normalize("en", "ＭＡＲＢＬＥ")).toEqual({
    ok: true,
    value: "marble",
  });
  expect(normalize("en", "ﬁnish")).toEqual({ ok: true, value: "finish" });
});

test("normalisation: diacritics and ß", () => {
  expect(normalize("fr", "Éléphant")).toEqual({ ok: true, value: "elephant" });
  // Composed and decomposed input give the same result.
  expect(normalize("fr", "éte")).toEqual({ ok: true, value: "ete" });
  expect(normalize("de", "Straße")).toEqual({ ok: true, value: "strasse" });
  expect(normalize("de", "Müller")).toEqual({ ok: true, value: "muller" });
  expect(normalize("sv", "Smörgås")).toEqual({ ok: true, value: "smörgås" });
  expect(normalize("sv", "SMÖRGÅS")).toEqual({ ok: true, value: "smörgås" });
  expect(normalize("sv", "Straße")).toEqual({ ok: true, value: "strasse" });
});

test("normalisation: rejects what is not one word of letters", () => {
  expect(normalize("en", "")).toEqual({ ok: false, reason: "empty" });
  expect(normalize("en", " ... ")).toEqual({ ok: false, reason: "empty" });
  expect(normalize("en", "two words")).toEqual({
    ok: false,
    reason: "multiple_words",
  });
  expect(normalize("en", "route66")).toEqual({ ok: false, reason: "digits" });
  expect(normalize("en", "a+b")).toEqual({
    ok: false,
    reason: "invalid_characters",
  });
});

test("an import row gets its defaults and refuses unknown fields", () => {
  expect(row()).toMatchObject({ alternates: [], active: true });
  expect(zImportRow.safeParse({ ...row(), note: "x" }).success).toBe(false);
});

test("file rows: CSV text, alternates, active, and note is dropped", () => {
  const parsed = zBankFileRow.parse({
    edition: "test-en-1",
    component: "rulebook",
    page: "4",
    line: "12",
    word: "1",
    answer: "marble",
    alternates: "stone | rock|",
    active: "false",
    note: "from the margin",
  });
  expect(parsed).toEqual({
    edition: "test-en-1",
    component: "rulebook",
    page: 4,
    line: 12,
    word: 1,
    answer: "marble",
    alternates: ["stone", "rock"],
    active: false,
  });
  expect("note" in parsed).toBe(false);

  const jsonl = zBankFileRow.parse({
    edition: "test-en-1",
    component: "rulebook",
    page: 4,
    line: 12,
    word: 1,
    answer: "marble",
    alternates: ["stone"],
  });
  expect(jsonl.alternates).toEqual(["stone"]);
  expect(jsonl.active).toBe(true);
  expect(
    zBankFileRow.safeParse({ ...jsonl, page: "0" }).success,
  ).toBe(false);
  expect(
    zBankFileRow.safeParse({ ...jsonl, surprise: 1 }).success,
  ).toBe(false);
  expect(
    zBankFileRow.safeParse({ ...jsonl, active: "yes" }).success,
  ).toBe(false);
});

test("position rows ignore the other columns", () => {
  expect(
    zPositionFileRow.parse({
      component: "book",
      page: "2",
      line: "1",
      word: "1",
      answer: "ignored",
    }),
  ).toEqual({ component: "book", page: 2, line: 1, word: 1 });
});

test("editions: language needs a profile, components are required", () => {
  expect(zEditionsFile.safeParse([{ ...edition, language: "ja" }]).success)
    .toBe(false);
  expect(zEdition.safeParse({ ...edition, components: {} }).success).toBe(
    false,
  );
  expect(zEdition.safeParse({ ...edition, extra: true }).success).toBe(false);
  expect(zEdition.parse({ ...edition, isbn: undefined }).isbn).toBeNull();
});

test("a clean bank passes and carries normalised answers", () => {
  const result = validateBank(edition, [
    row({ answer: "Marble", alternates: ["Stone"] }),
    row({ line: 3, answer: "river" }),
    row({ line: 4, answer: "pond", active: false }),
  ]);
  expect(result.errors).toBe(0);
  expect(result.issues).toEqual([]);
  expect(result.activeEntries).toBe(2);
  expect(result.entries[0]).toMatchObject({
    row: 1,
    answer: "marble",
    alternates: ["stone"],
  });
});

test("validation reports each problem with its row", () => {
  const result = validateBank(edition, [
    row({ edition: "other-1" }),
    row({ line: 2, component: "poster" }),
    row({ line: 3, page: 11 }),
    row({ line: 4, answer: "two words" }),
    row({ line: 5, answer: "abc1" }),
    row({ line: 6, answer: "ab" }),
    row({ line: 7, answer: "a+b+c" }),
    row({ line: 8, answer: "marble", alternates: ["Marble!"] }),
    row({ line: 9, answer: "marble", alternates: ["stone", "stone"] }),
    row({ line: 10, answer: "café".normalize("NFD") }),
  ]);
  const codes = result.issues.map((i) => `${i.row}:${i.code}`);
  expect(codes).toContain("1:edition_mismatch");
  expect(codes).toContain("2:unknown_component");
  expect(codes).toContain("3:page_out_of_range");
  expect(codes).toContain("4:answer_multiple_words");
  expect(codes).toContain("5:answer_digits");
  expect(codes).toContain("6:answer_too_short");
  expect(codes).toContain("7:answer_invalid_characters");
  expect(codes).toContain("8:alternate_duplicates_answer");
  expect(codes).toContain("9:alternate_duplicate");
  expect(codes).toContain("10:not_nfc");
  expect(result.errors).toBeGreaterThanOrEqual(10);
  // A bad row never becomes an entry.
  expect(result.entries).toEqual([]);
});

test("duplicate positions are errors, conflicting ones say so", () => {
  const result = validateBank(edition, [
    row(),
    row({ answer: "marble" }),
    row({ answer: "granite" }),
  ]);
  const duplicates = result.issues.filter((i) =>
    i.code === "duplicate_position"
  );
  expect(duplicates).toEqual([
    {
      severity: "error",
      code: "duplicate_position",
      row: 2,
      params: { firstRow: 1, conflicting: false },
    },
    {
      severity: "error",
      code: "duplicate_position",
      row: 3,
      params: { firstRow: 1, conflicting: true },
    },
  ]);
});

test("warnings: short answers, implausible positions and low coverage", () => {
  const result = validateBank(edition, [
    row({ answer: "owl", line: 61, word: 26 }),
  ]);
  expect(result.errors).toBe(0);
  expect(result.issues.map((i) => i.code).sort()).toEqual([
    "answer_short",
    "coverage_low",
    "line_implausible",
    "word_implausible",
  ]);
  expect(result.warnings).toBe(4);
});

test("issues never repeat an answer", () => {
  const result = validateBank(edition, [
    row({ answer: "secretword two", alternates: ["hidden1"] }),
  ]);
  const text = JSON.stringify(result.issues);
  expect(text).not.toContain("secretword");
  expect(text).not.toContain("hidden");
});
