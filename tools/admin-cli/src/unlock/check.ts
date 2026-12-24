// The local checks of `unlock validate` (05 §6.3). Nothing leaves the machine.
// Issues are lines of text with codes, record numbers and counts. They never
// repeat an answer.
import {
  type BankIssue,
  type BankValidation,
  type Edition,
  type ImportRow,
  validateBank,
} from "@jetlag/api";
import {
  type BankFormat,
  type FileIssue,
  parseBank,
  parseEditions,
} from "./files.ts";

export interface LocalCheck {
  edition: Edition | null;
  rows: ImportRow[];
  validation: BankValidation | null;
  /** One line per issue, ready to print. */
  messages: string[];
  /** File line of each row, for mapping server issues back. */
  fileLines: number[];
  errors: number;
  warnings: number;
}

function describeFileIssue(file: string, issue: FileIssue): string {
  const where = issue.line === null ? file : `${file}:${issue.line}`;
  const field = issue.field === "" ? "" : ` (${issue.field})`;
  return `error ${where}: ${issue.code}${field}`;
}

export function describeBankIssue(
  file: string,
  issue: BankIssue,
  fileLines: readonly number[],
): string {
  const line = issue.row === null ? null : fileLines[issue.row - 1] ?? null;
  const where = line === null ? file : `${file}:${line}`;
  const params = Object.entries(issue.params).map(([k, v]) => `${k}=${v}`)
    .join(" ");
  return `${issue.severity} ${where}: ${issue.code}${
    params === "" ? "" : ` (${params})`
  }`;
}

/** Parses both files and validates the bank of one edition. */
export function checkLocally(input: {
  editionId: string;
  editionsText: string;
  editionsPath: string;
  bankText: string;
  bankPath: string;
  format: BankFormat;
}): LocalCheck {
  const messages: string[] = [];
  const parsedEditions = parseEditions(input.editionsText);
  for (const issue of parsedEditions.issues) {
    messages.push(describeFileIssue(input.editionsPath, issue));
  }
  const edition =
    parsedEditions.editions.find((e) => e.id === input.editionId) ??
      null;
  if (edition === null && parsedEditions.issues.length === 0) {
    messages.push(
      `error ${input.editionsPath}: edition.not_found (${input.editionId})`,
    );
  }
  const parsedBank = parseBank(input.bankText, input.format);
  for (const issue of parsedBank.issues) {
    messages.push(describeFileIssue(input.bankPath, issue));
  }
  let validation: BankValidation | null = null;
  if (edition !== null) {
    validation = validateBank(edition, parsedBank.rows);
    for (const issue of validation.issues) {
      messages.push(describeBankIssue(input.bankPath, issue, parsedBank.lines));
    }
  }
  const fileErrors = parsedEditions.issues.length + parsedBank.issues.length +
    (edition === null && parsedEditions.issues.length === 0 ? 1 : 0);
  return {
    edition,
    rows: parsedBank.rows,
    validation,
    messages,
    fileLines: parsedBank.lines,
    errors: fileErrors + (validation?.errors ?? 0),
    warnings: validation?.warnings ?? 0,
  };
}
