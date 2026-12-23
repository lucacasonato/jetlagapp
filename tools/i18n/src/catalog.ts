// Reading catalog directories (05 §15.2): `<dir>/<area>.json` files holding
// `key → MF2 message`, plus `<dir>/_review.json` with the review metadata.

export type Severity = "error" | "warning";

export interface Diagnostic {
  readonly severity: Severity;
  /** Short rule name, for example `mf2-syntax` or `unused-key`. */
  readonly rule: string;
  readonly file: string;
  /** 1-based line of the key in the file, when known. */
  readonly line?: number;
  readonly key?: string;
  readonly message: string;
}

export interface Entry {
  readonly key: string;
  readonly source: unknown;
  readonly file: string;
  readonly area: string;
  readonly line: number;
}

export type ReviewStatus = "draft" | "reviewed";

export interface ReviewEntry {
  /** sha256 of the parsed data model, so formatting changes keep the review. */
  readonly hash: string;
  readonly status: ReviewStatus;
  readonly reviewer?: string;
  /** Instant of the approval, ISO 8601. */
  readonly at?: string;
  /** Note for reviewers and future translators. */
  readonly context?: string;
}

export type ReviewFile = Readonly<Record<string, ReviewEntry>>;

export const REVIEW_FILE = "_review.json";

export interface CatalogDir {
  readonly dir: string;
  /** Source locale, the last segment of `dir` (`messages/en` is `en`). */
  readonly locale: string;
  readonly entries: readonly Entry[];
  readonly reviewPath: string;
  readonly review: ReviewFile;
  /** Problems found while reading (bad JSON, duplicate keys, bad review file). */
  readonly diagnostics: readonly Diagnostic[];
}

function lineOf(text: string, key: string): number {
  const at = text.indexOf(`${JSON.stringify(key)}:`);
  if (at < 0) return 1;
  let line = 1;
  for (let i = 0; i < at; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseReview(
  value: unknown,
  file: string,
  text: string,
  diagnostics: Diagnostic[],
): ReviewFile {
  if (!isRecord(value)) {
    diagnostics.push({
      severity: "error",
      rule: "review-file",
      file,
      message: "review file must be a JSON object",
    });
    return {};
  }
  const review: Record<string, ReviewEntry> = {};
  for (const [key, raw] of Object.entries(value)) {
    const fail = (message: string) =>
      diagnostics.push({
        severity: "error",
        rule: "review-file",
        file,
        line: lineOf(text, key),
        key,
        message,
      });
    if (!isRecord(raw)) {
      fail("review entry must be an object");
      continue;
    }
    const { hash, status, reviewer, at, context } = raw;
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) {
      fail("hash must be a sha256 hex string");
      continue;
    }
    if (status !== "draft" && status !== "reviewed") {
      fail('status must be "draft" or "reviewed"');
      continue;
    }
    if (
      (reviewer !== undefined && typeof reviewer !== "string") ||
      (at !== undefined && typeof at !== "string") ||
      (context !== undefined && typeof context !== "string")
    ) {
      fail("reviewer, at and context must be strings");
      continue;
    }
    if (status === "reviewed" && (!reviewer || !at)) {
      fail("a reviewed entry needs reviewer and at");
      continue;
    }
    review[key] = { hash, status, reviewer, at, context };
  }
  return review;
}

/** Reads every `<area>.json` in `dir` and the review file. */
export async function loadCatalogDir(dir: string): Promise<CatalogDir> {
  const diagnostics: Diagnostic[] = [];
  const entries: Entry[] = [];
  const seen = new Map<string, string>();
  const names: string[] = [];
  for await (const item of Deno.readDir(dir)) {
    if (item.isFile && item.name.endsWith(".json") && item.name[0] !== "_") {
      names.push(item.name);
    }
  }
  names.sort();
  for (const name of names) {
    const file = `${dir}/${name}`;
    const area = name.slice(0, -".json".length);
    const text = await Deno.readTextFile(file);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      diagnostics.push({
        severity: "error",
        rule: "json",
        file,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (!isRecord(parsed)) {
      diagnostics.push({
        severity: "error",
        rule: "json",
        file,
        message: "catalog must be a JSON object",
      });
      continue;
    }
    for (const [key, source] of Object.entries(parsed)) {
      if (key === "$schema") continue;
      const line = lineOf(text, key);
      const first = seen.get(key);
      if (first !== undefined) {
        diagnostics.push({
          severity: "error",
          rule: "duplicate-key",
          file,
          line,
          key,
          message: `key is also defined in ${first}`,
        });
        continue;
      }
      seen.set(key, file);
      entries.push({ key, source, file, area, line });
    }
  }

  const reviewPath = `${dir}/${REVIEW_FILE}`;
  let review: ReviewFile = {};
  let reviewText: string | undefined;
  try {
    reviewText = await Deno.readTextFile(reviewPath);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  if (reviewText !== undefined) {
    try {
      review = parseReview(
        JSON.parse(reviewText),
        reviewPath,
        reviewText,
        diagnostics,
      );
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      diagnostics.push({
        severity: "error",
        rule: "review-file",
        file: reviewPath,
        message: error.message,
      });
    }
  }
  return {
    dir,
    locale: dir.replace(/\/+$/, "").split("/").pop() ?? dir,
    entries,
    reviewPath,
    review,
    diagnostics,
  };
}

/** The review file as written to disk: sorted keys, two-space indent. */
export function serializeReview(review: ReviewFile): string {
  const sorted: Record<string, Record<string, unknown>> = {};
  for (const key of Object.keys(review).sort()) {
    const entry = review[key]!;
    const clean: Record<string, unknown> = {
      hash: entry.hash,
      status: entry.status,
    };
    if (entry.reviewer !== undefined) clean.reviewer = entry.reviewer;
    if (entry.at !== undefined) clean.at = entry.at;
    if (entry.context !== undefined) clean.context = entry.context;
    sorted[key] = clean;
  }
  return JSON.stringify(sorted, null, 2) + "\n";
}
