// Unit symbols keep their case in uppercase text: "500 m" is metres, and
// "500 M" would read as mega. Text in an uppercase role is split into runs,
// and the unit runs are drawn without the transform.

export interface CaseRun {
  readonly text: string;
  /** A unit symbol after a number: not uppercased. */
  readonly unit: boolean;
}

// A unit symbol directly after a figure (or a ¼ ½ ¾ glyph), with at most one
// space between, and not followed by a letter: "500 m", "1.5km", "½ mi".
// Not "in": "3 in a row" is more likely than inches.
const UNIT = /([\d¼½¾][ \u00a0\u202f]?)(km|cm|m|mi|yd|ft)(?!\p{L})/gu;

/** Splits text into runs, with each unit symbol after a number in its own. */
export function unitRuns(text: string): CaseRun[] {
  const runs: CaseRun[] = [];
  let rest = 0;
  for (const match of text.matchAll(UNIT)) {
    const start = match.index + match[1]!.length;
    if (start > rest) runs.push({ text: text.slice(rest, start), unit: false });
    runs.push({ text: match[2]!, unit: true });
    rest = start + match[2]!.length;
  }
  if (rest < text.length || runs.length === 0) {
    runs.push({ text: text.slice(rest), unit: false });
  }
  return runs;
}
