// The unlock bank: import rows, editions, answer normalisation and the
// validation both the CLI and the server run (05 §6.2 to §6.4). Pure code, so
// it runs anywhere. Answers only ever appear in the inputs and in the
// normalised entries. Issues never repeat an answer.
import { z } from "zod";
import { ENTITLEMENTS } from "./policy.ts";

export const zProduct = z.enum(ENTITLEMENTS);

export const zEditionId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/);
const zComponentId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const zLineRuleId = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

/** The most rows one import call carries. */
export const MAX_IMPORT_ROWS = 5000;
export const MAX_ANSWER_LENGTH = 100;
export const MAX_ALTERNATES = 10;
/** Warn above these (05 §6.3 item 4). */
export const PLAUSIBLE_MAX_LINE = 60;
export const PLAUSIBLE_MAX_WORD = 25;
export const MIN_ANSWER_LETTERS = 3;
export const SHORT_ANSWER_LETTERS = 4;

/** A normalisation profile. Changing how it works means a new `version`. */
export interface NormalizationProfile {
  id: "strip-diacritics" | "keep-diacritics";
  version: number;
  stripDiacritics: boolean;
}

const STRIP: NormalizationProfile = {
  id: "strip-diacritics",
  version: 1,
  stripDiacritics: true,
};
const KEEP: NormalizationProfile = {
  id: "keep-diacritics",
  version: 1,
  stripDiacritics: false,
};

const PROFILE_BY_LANGUAGE: Readonly<Record<string, NormalizationProfile>> = {
  en: STRIP,
  de: STRIP,
  fr: STRIP,
  es: STRIP,
  it: STRIP,
  // The letters differ here, so the diacritics stay.
  sv: KEEP,
  da: KEEP,
  nb: KEEP,
  no: KEEP,
  nn: KEEP,
  fi: KEEP,
  is: KEEP,
};

/** The profile of a BCP 47 language tag, or `null` if none is defined. */
export function profileFor(language: string): NormalizationProfile | null {
  const primary = language.split("-")[0]?.toLowerCase() ?? "";
  return Object.hasOwn(PROFILE_BY_LANGUAGE, primary)
    ? PROFILE_BY_LANGUAGE[primary]!
    : null;
}

export type NormalizeFailure =
  | "empty"
  | "multiple_words"
  | "digits"
  | "invalid_characters";

export type Normalized =
  | { ok: true; value: string }
  | { ok: false; reason: NormalizeFailure };

/**
 * The steps of 05 §6.4: NFKC, case fold, trim, surrounding punctuation and
 * quotes, inner apostrophes and hyphens, diacritics (where the profile says),
 * whitespace. The result is one word of letters, or a reason why not.
 */
export function normalizeAnswer(
  profile: NormalizationProfile,
  text: string,
): Normalized {
  let value = text.normalize("NFKC").toLowerCase().replaceAll("ß", "ss")
    .trim();
  value = value.replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, "");
  value = value.replace(/['’‘ʼ`´\p{Pd}]/gu, "");
  value = profile.stripDiacritics
    ? value.normalize("NFD").replace(/\p{Mn}/gu, "").normalize("NFC")
    : value.normalize("NFC");
  value = value.replace(/\s+/gu, " ").trim();
  if (value === "") return { ok: false, reason: "empty" };
  if (value.includes(" ")) return { ok: false, reason: "multiple_words" };
  if (/\p{N}/u.test(value)) return { ok: false, reason: "digits" };
  if (/[^\p{L}\p{M}]/u.test(value)) {
    return { ok: false, reason: "invalid_characters" };
  }
  return { ok: true, value };
}

export function letterCount(normalized: string): number {
  return [...normalized.matchAll(/\p{L}/gu)].length;
}

// --- editions.json ---

const zComponent = z.object({
  maxPage: z.number().int().min(1).max(9999),
  lineRule: zLineRuleId,
}).strict();
export type EditionComponent = z.infer<typeof zComponent>;

export const zEdition = z.object({
  id: zEditionId,
  product: zProduct,
  language: z.string().min(2).max(35).refine(
    (language) => profileFor(language) !== null,
    "unsupported language",
  ),
  printRunLabel: z.string().min(1).max(100).nullable().default(null),
  isbn: z.string().regex(/^[0-9Xx-]{10,17}$/).nullable().default(null),
  coverImage: z.string().min(1).max(200).nullable().default(null),
  /** The printed items the bank may point at, and how their lines count. */
  components: z.record(zComponentId, zComponent).refine(
    (components) => Object.keys(components).length > 0,
    "at least one component",
  ),
  minActiveEntries: z.number().int().min(0).max(MAX_IMPORT_ROWS),
}).strict();
export type Edition = z.infer<typeof zEdition>;
export type EditionInput = z.input<typeof zEdition>;

export const zEditionsFile = z.array(zEdition).min(1);

// --- bank rows ---

/** A row as the server takes it. The CLI strips `note` before this. */
const rowShape = {
  edition: zEditionId,
  component: zComponentId,
  page: z.number().int().min(1).max(9999),
  line: z.number().int().min(1).max(9999),
  word: z.number().int().min(1).max(9999),
  answer: z.string().min(1).max(MAX_ANSWER_LENGTH),
};
const zAlternates = z.array(z.string().min(1).max(MAX_ANSWER_LENGTH))
  .max(MAX_ALTERNATES);

export const zImportRow = z.object({
  ...rowShape,
  alternates: zAlternates.default([]),
  active: z.boolean().default(true),
}).strict();
const zCompleteRow = z.object({
  ...rowShape,
  alternates: zAlternates,
  active: z.boolean(),
}).strict();
export type ImportRow = z.output<typeof zImportRow>;

const zCount = z.union([
  z.number(),
  z.string().regex(/^\d{1,4}$/).transform(Number),
]).pipe(z.number().int().min(1).max(9999));

/**
 * A row of the product owner's file (CSV record or JSONL object). `alternates`
 * is `|`-separated text or a list, `active` defaults to true, and `note` is
 * dropped here so it never reaches the server.
 */
export const zBankFileRow = z.object({
  edition: zEditionId,
  component: zComponentId,
  page: zCount,
  line: zCount,
  word: zCount,
  answer: z.string(),
  alternates: z.union([z.string(), z.array(z.string())]).optional(),
  active: z.union([z.boolean(), z.enum(["true", "false", ""])]).optional(),
  note: z.string().optional(),
}).strict().transform((row) => ({
  edition: row.edition,
  component: row.component,
  page: row.page,
  line: row.line,
  word: row.word,
  answer: row.answer,
  alternates:
    (Array.isArray(row.alternates)
      ? row.alternates
      : (row.alternates ?? "").split("|")).map((a) => a.trim()).filter((a) =>
        a !== ""
      ),
  active: row.active === undefined || row.active === "" ? true : (
    typeof row.active === "boolean" ? row.active : row.active === "true"
  ),
})).pipe(zCompleteRow);

/** The columns of a bank CSV, in order. */
export const BANK_COLUMNS = [
  "edition",
  "component",
  "page",
  "line",
  "word",
  "answer",
  "alternates",
  "active",
  "note",
] as const;

export const zPosition = z.object({
  component: zComponentId,
  page: z.number().int().min(1).max(9999),
  line: z.number().int().min(1).max(9999),
  word: z.number().int().min(1).max(9999),
}).strict();
export type Position = z.infer<typeof zPosition>;

/** The position columns of a file row (for retire and activate). */
export const zPositionFileRow = z.object({
  component: zComponentId,
  page: zCount,
  line: zCount,
  word: zCount,
}).passthrough().transform((row) => ({
  component: row.component,
  page: row.page,
  line: row.line,
  word: row.word,
})).pipe(zPosition);

export function positionKey(p: Position): string {
  return `${p.component}/${p.page}/${p.line}/${p.word}`;
}

// --- validation ---

export const BANK_ISSUE_CODES = [
  "edition_mismatch",
  "unknown_component",
  "page_out_of_range",
  "line_implausible",
  "word_implausible",
  "not_nfc",
  "answer_empty",
  "answer_multiple_words",
  "answer_digits",
  "answer_invalid_characters",
  "answer_too_short",
  "answer_short",
  "alternate_empty",
  "alternate_multiple_words",
  "alternate_digits",
  "alternate_invalid_characters",
  "alternate_too_short",
  "alternate_short",
  "alternate_duplicates_answer",
  "alternate_duplicate",
  "duplicate_position",
  "coverage_low",
] as const;
export type BankIssueCode = (typeof BANK_ISSUE_CODES)[number];

export const zBankIssue = z.object({
  severity: z.enum(["error", "warning"]),
  code: z.enum(BANK_ISSUE_CODES),
  /** 1-based index of the row in the input. `null` for issues of the whole file. */
  row: z.number().int().min(1).nullable(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
}).strict();
export type BankIssue = z.infer<typeof zBankIssue>;

/** A row that passed, with its answers normalised. */
export interface BankEntry extends Position {
  /** 1-based index of the row in the input. */
  row: number;
  answer: string;
  alternates: string[];
  active: boolean;
}

export interface BankValidation {
  issues: BankIssue[];
  /** The rows without errors. Only use them if `errors` is 0. */
  entries: BankEntry[];
  errors: number;
  warnings: number;
  activeEntries: number;
}

const WORD_CODES = {
  empty: ["answer_empty", "alternate_empty"],
  multiple_words: ["answer_multiple_words", "alternate_multiple_words"],
  digits: ["answer_digits", "alternate_digits"],
  invalid_characters: [
    "answer_invalid_characters",
    "alternate_invalid_characters",
  ],
} as const satisfies Record<NormalizeFailure, readonly BankIssueCode[]>;

/**
 * Checks the rows of one edition. Returns every issue instead of stopping at
 * the first. Issues carry row numbers and counts, never answers.
 */
export function validateBank(
  edition: Edition,
  rows: readonly ImportRow[],
): BankValidation {
  const profile = profileFor(edition.language);
  const issues: BankIssue[] = [];
  const entries: BankEntry[] = [];
  const seen = new Map<string, { row: number; answer: string }>();
  const add = (
    severity: BankIssue["severity"],
    code: BankIssueCode,
    row: number | null,
    params: BankIssue["params"] = {},
  ) => issues.push({ severity, code, row, params });

  if (profile === null) {
    // `zEdition` rejects this already. Kept so a hand-built edition fails too.
    throw new Error("edition language has no normalisation profile");
  }

  rows.forEach((raw, index) => {
    const row = index + 1;
    const before = issues.length;
    const error = (code: BankIssueCode, params?: BankIssue["params"]) =>
      add("error", code, row, params);
    const warn = (code: BankIssueCode, params?: BankIssue["params"]) =>
      add("warning", code, row, params);

    if (raw.edition !== edition.id) error("edition_mismatch");
    const component = Object.hasOwn(edition.components, raw.component)
      ? edition.components[raw.component]
      : undefined;
    if (component === undefined) {
      error("unknown_component", { component: raw.component });
    } else if (raw.page > component.maxPage) {
      error("page_out_of_range", {
        page: raw.page,
        maxPage: component.maxPage,
      });
    }
    if (raw.line > PLAUSIBLE_MAX_LINE) {
      warn("line_implausible", { line: raw.line });
    }
    if (raw.word > PLAUSIBLE_MAX_WORD) {
      warn("word_implausible", { word: raw.word });
    }

    if (
      raw.answer !== raw.answer.normalize("NFC") ||
      raw.alternates.some((a) => a !== a.normalize("NFC"))
    ) {
      error("not_nfc");
    }

    const checkWord = (text: string, kind: 0 | 1): string | null => {
      const result = normalizeAnswer(profile, text);
      if (!result.ok) {
        error(WORD_CODES[result.reason][kind]);
        return null;
      }
      const letters = letterCount(result.value);
      if (letters < MIN_ANSWER_LETTERS) {
        error(kind === 0 ? "answer_too_short" : "alternate_too_short");
        return null;
      }
      if (letters < SHORT_ANSWER_LETTERS) {
        warn(kind === 0 ? "answer_short" : "alternate_short");
      }
      return result.value;
    };

    const answer = checkWord(raw.answer, 0);
    const alternates: string[] = [];
    for (const alternate of raw.alternates) {
      const value = checkWord(alternate, 1);
      if (value === null) continue;
      if (value === answer) {
        error("alternate_duplicates_answer");
      } else if (alternates.includes(value)) {
        error("alternate_duplicate");
      } else {
        alternates.push(value);
      }
    }

    const position: Position = {
      component: raw.component,
      page: raw.page,
      line: raw.line,
      word: raw.word,
    };
    const key = positionKey(position);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      error("duplicate_position", {
        firstRow: earlier.row,
        conflicting: answer !== null && answer !== earlier.answer,
      });
    } else {
      seen.set(key, { row, answer: answer ?? "" });
    }

    if (
      answer !== null &&
      issues.slice(before).every((i) => i.severity !== "error")
    ) {
      entries.push({
        row,
        ...position,
        answer,
        alternates,
        active: raw.active,
      });
    }
  });

  const activeEntries = entries.filter((e) => e.active).length;
  const errors = issues.filter((i) => i.severity === "error").length;
  if (activeEntries < edition.minActiveEntries) {
    add("warning", "coverage_low", null, {
      active: activeEntries,
      minimum: edition.minActiveEntries,
    });
  }
  return {
    issues,
    entries,
    errors,
    warnings: issues.length - errors,
    activeEntries,
  };
}
