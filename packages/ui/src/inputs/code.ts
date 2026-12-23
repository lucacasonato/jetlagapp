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
