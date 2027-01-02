// Value handling of CodeInput: one-time codes and room codes (04 §5.2).

export type CodeCharset = "digits" | "alnum";

/**
 * What a typed or pasted string becomes: only the characters of the charset
 * (so "123 456" and "123-456" work), upper case for letters, cut to `length`.
 */
export function normaliseCode(
  raw: string,
  charset: CodeCharset,
  length: number,
): string {
  const pattern = charset === "digits" ? /[^0-9]/gu : /[^A-Za-z0-9]/gu;
  return raw.replace(pattern, "").toUpperCase().slice(0, Math.max(0, length));
}

export function isComplete(value: string, length: number): boolean {
  return length > 0 && value.length === length;
}

/** The cells to draw: one character or an empty string for each position. */
export function codeCells(value: string, length: number): string[] {
  return Array.from({ length }, (_, index) => value[index] ?? "");
}

/** A range of the value, as `selectionStart` and `selectionEnd` give it. */
export interface CodeSelection {
  readonly start: number;
  readonly end: number;
}

/** What the input held, and where its selection was, before an edit. */
export interface CodeBefore extends CodeSelection {
  readonly value: string;
}

export interface CodeEdit {
  readonly value: string;
  /** Where the caret goes: a character count into `value`. */
  readonly caret: number;
}

/**
 * What an edit of the input leaves. `raw` is what the input holds after the
 * edit and `caret` its caret. The value is cleaned like `normaliseCode`, and
 * the caret is mapped through the cleaning, so that a dash or a space in the
 * edit does not move the caret to the end. Typing into a full code overwrites
 * the characters after the caret, as the last character would be cut off
 * otherwise.
 */
export function editCode(
  raw: string,
  caret: number,
  before: CodeBefore,
  charset: CodeCharset,
  length: number,
): CodeEdit {
  const { start } = before;
  const added = raw.length - before.value.length;
  if (
    added > 0 && before.start === before.end &&
    before.value.length >= length &&
    raw.startsWith(before.value.slice(0, start)) &&
    raw.endsWith(before.value.slice(start))
  ) {
    const typed = normaliseCode(
      raw.slice(start, start + added),
      charset,
      length,
    );
    const value = (before.value.slice(0, start) + typed +
      before.value.slice(start + typed.length)).slice(0, length);
    return { value, caret: Math.min(start + typed.length, value.length) };
  }
  const value = normaliseCode(raw, charset, length);
  const clamped = Math.min(Math.max(caret, 0), raw.length);
  return {
    value,
    caret: Math.min(
      normaliseCode(raw.slice(0, clamped), charset, length).length,
      value.length,
    ),
  };
}

/**
 * The selection a tap on a cell makes: a filled cell selects its character
 * (typing replaces it), an empty cell puts the caret after the last one.
 */
export function tapSelection(
  index: number,
  valueLength: number,
): CodeSelection {
  return index < valueLength
    ? { start: index, end: index + 1 }
    : { start: valueLength, end: valueLength };
}

/** The index of the cell nearest to a point, from the left edges and widths of the cells. */
export function nearestCell(
  x: number,
  cells: readonly { readonly left: number; readonly right: number }[],
): number {
  let best = 0;
  let distance = Infinity;
  cells.forEach((cell, index) => {
    const d = x < cell.left
      ? cell.left - x
      : x > cell.right
      ? x - cell.right
      : 0;
    if (d < distance) {
      distance = d;
      best = index;
    }
  });
  return best;
}
