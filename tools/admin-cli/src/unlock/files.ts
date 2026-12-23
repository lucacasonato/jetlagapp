// Reading the product owner's files (05 §6.2): a CSV (RFC 4180) or JSONL bank
// and `editions.json`. Problems name a record and a field, never a value, so a
// report can be pasted into a chat without leaking an answer.
import {
  BANK_COLUMNS,
  type Edition,
  type ImportRow,
  type Position,
  zBankFileRow,
  zEditionsFile,
  zPositionFileRow,
} from "@jetlag/api";

export interface FileIssue {
  /** 1-based line of the record in the file. `null` for the whole file. */
  line: number | null;
  /** Dotted path of the field, or an empty string. */
  field: string;
  code: string;
}

export interface ParsedFile<T> {
  rows: T[];
  /** `lines[i]` is the file line of `rows[i]`. */
  lines: number[];
  issues: FileIssue[];
}

/** A byte order mark (U+FEFF) at the start comes from spreadsheet exports. It is not data. */
export function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/** Decodes UTF-8 and refuses invalid bytes. */
export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export interface CsvRecord {
  fields: string[];
  line: number;
}

/**
 * RFC 4180: quoted fields with doubled quotes, CRLF or LF, newlines inside
 * quotes. Empty lines are skipped. Throws `CsvError` for an unclosed quote.
 */
export function parseCsv(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let started = false;
  let line = 1;
  let recordLine = 1;

  const endField = () => {
    fields.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    if (!(fields.length === 1 && fields[0] === "" && !started)) {
      records.push({ fields, line: recordLine });
    }
    fields = [];
    started = false;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (c === "\n") line++;
        field += c;
      }
      continue;
    }
    if (c === '"' && field === "") {
      quoted = true;
      started = true;
    } else if (c === ",") {
      started = true;
      endField();
    } else if (c === "\r" && text[i + 1] === "\n") {
      // Handled with the "\n".
    } else if (c === "\n") {
      endRecord();
      line++;
      recordLine = line;
    } else {
      started = true;
      field += c;
    }
  }
  if (quoted) throw new CsvError(recordLine);
  if (started || field !== "" || fields.length > 0) endRecord();
  return records;
}

export class CsvError extends Error {
  constructor(readonly line: number) {
    super("csv.unclosed_quote");
    this.name = "CsvError";
  }
}

type Row = Record<string, unknown>;

/** Header and records of a CSV as objects. */
function csvObjects(
  text: string,
  required: readonly string[],
  allowed: readonly string[] | null,
  issues: FileIssue[],
): { objects: Row[]; lines: number[] } {
  let records: CsvRecord[];
  try {
    records = parseCsv(stripBom(text));
  } catch (error) {
    if (error instanceof CsvError) {
      issues.push({ line: error.line, field: "", code: "csv.unclosed_quote" });
      return { objects: [], lines: [] };
    }
    throw error;
  }
  const header = records[0];
  if (header === undefined) {
    issues.push({ line: null, field: "", code: "csv.empty" });
    return { objects: [], lines: [] };
  }
  const names = header.fields.map((f) => f.trim());
  for (const name of required) {
    if (!names.includes(name)) {
      issues.push({
        line: header.line,
        field: name,
        code: "csv.missing_column",
      });
    }
  }
  if (allowed !== null) {
    for (const name of names) {
      if (!allowed.includes(name)) {
        issues.push({
          line: header.line,
          field: name,
          code: "csv.unknown_column",
        });
      }
    }
  }
  if (new Set(names).size !== names.length) {
    issues.push({ line: header.line, field: "", code: "csv.duplicate_column" });
  }
  if (issues.length > 0) return { objects: [], lines: [] };

  const objects: Row[] = [];
  const lines: number[] = [];
  for (const record of records.slice(1)) {
    if (record.fields.length !== names.length) {
      issues.push({
        line: record.line,
        field: "",
        code: "csv.wrong_field_count",
      });
      continue;
    }
    const object: Row = {};
    names.forEach((name, i) => object[name] = record.fields[i]);
    objects.push(object);
    lines.push(record.line);
  }
  return { objects, lines };
}

function jsonlObjects(
  text: string,
  issues: FileIssue[],
): { objects: Row[]; lines: number[] } {
  const objects: Row[] = [];
  const lines: number[] = [];
  stripBom(text).split(/\r?\n/).forEach((raw, index) => {
    if (raw.trim() === "") return;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        issues.push({
          line: index + 1,
          field: "",
          code: "jsonl.not_an_object",
        });
        return;
      }
      objects.push(value as Row);
      lines.push(index + 1);
    } catch {
      issues.push({ line: index + 1, field: "", code: "jsonl.invalid_json" });
    }
  });
  return { objects, lines };
}

export type BankFormat = "csv" | "jsonl";

/** `.csv` is CSV, `.jsonl` and `.ndjson` are JSONL. */
export function formatOf(path: string): BankFormat | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) return "jsonl";
  return null;
}

function fieldOf(path: readonly PropertyKey[]): string {
  return path.map(String).join(".");
}

function parseRows<T>(
  text: string,
  format: BankFormat,
  columns: { required: readonly string[]; allowed: readonly string[] | null },
  parse: (row: Row) => { ok: true; value: T } | {
    ok: false;
    issues: { field: string; code: string }[];
  },
): ParsedFile<T> {
  const issues: FileIssue[] = [];
  const { objects, lines } = format === "csv"
    ? csvObjects(text, columns.required, columns.allowed, issues)
    : jsonlObjects(text, issues);
  const rows: T[] = [];
  const keptLines: number[] = [];
  objects.forEach((object, i) => {
    const result = parse(object);
    if (result.ok) {
      rows.push(result.value);
      keptLines.push(lines[i]!);
    } else {
      for (const issue of result.issues) {
        issues.push({ line: lines[i]!, ...issue });
      }
    }
  });
  return { rows, lines: keptLines, issues };
}

/**
 * Rows of a bank file. `note` is dropped here, so it can never be sent. Other
 * unknown columns or fields are refused.
 */
export function parseBank(
  text: string,
  format: BankFormat,
): ParsedFile<ImportRow> {
  return parseRows(
    text,
    format,
    {
      required: ["edition", "component", "page", "line", "word", "answer"],
      allowed: BANK_COLUMNS,
    },
    (row) => {
      const result = zBankFileRow.safeParse(row);
      return result.success ? { ok: true, value: result.data } : {
        ok: false,
        issues: result.error.issues.map((i) => ({
          field: fieldOf(i.path),
          code: `row.${i.code}`,
        })),
      };
    },
  );
}

/** Positions only, for `retire` and `activate`. Other columns are ignored. */
export function parsePositions(
  text: string,
  format: BankFormat,
): ParsedFile<Position> {
  return parseRows(
    text,
    format,
    { required: ["component", "page", "line", "word"], allowed: null },
    (row) => {
      const result = zPositionFileRow.safeParse(row);
      return result.success ? { ok: true, value: result.data } : {
        ok: false,
        issues: result.error.issues.map((i) => ({
          field: fieldOf(i.path),
          code: `row.${i.code}`,
        })),
      };
    },
  );
}

/** `editions.json`: an array of editions. */
export function parseEditions(
  text: string,
): { editions: Edition[]; issues: FileIssue[] } {
  let json: unknown;
  try {
    json = JSON.parse(stripBom(text));
  } catch {
    return {
      editions: [],
      issues: [{ line: null, field: "", code: "json.invalid" }],
    };
  }
  const result = zEditionsFile.safeParse(json);
  if (!result.success) {
    return {
      editions: [],
      issues: result.error.issues.map((i) => ({
        line: null,
        field: fieldOf(i.path),
        code: `edition.${i.code}`,
      })),
    };
  }
  const ids = result.data.map((e) => e.id);
  const issues: FileIssue[] = ids.length === new Set(ids).size ? [] : [
    { line: null, field: "id", code: "edition.duplicate_id" },
  ];
  return { editions: result.data, issues };
}
