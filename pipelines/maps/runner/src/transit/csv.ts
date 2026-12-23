/** Streaming CSV reader for GTFS files (RFC 4180, CRLF or LF, optional BOM). */

/** Splits one complete CSV record. Quoted fields may contain commas, quotes and newlines. */
export function parseRecord(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(field);
      field = "";
    } else field += c;
  }
  out.push(field);
  return out;
}

function quoteCount(text: string): number {
  let n = 0;
  for (let i = text.indexOf('"'); i !== -1; i = text.indexOf('"', i + 1)) n++;
  return n;
}

/** Yields the records of a CSV byte stream as string arrays, header first. */
export async function* csvRecords(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<string[]> {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let first = true;
  let pending = "";
  const emit = function* (line: string): Generator<string[]> {
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (first) {
      first = false;
      if (line.charCodeAt(0) === 0xfeff) line = line.slice(1);
    }
    if (line === "") return;
    yield parseRecord(line);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value !== undefined) buffer += value;
      let start = 0;
      while (true) {
        const end = buffer.indexOf("\n", start);
        if (end === -1) break;
        let line = buffer.slice(start, end);
        start = end + 1;
        if (pending !== "") line = `${pending}\n${line}`;
        // An odd number of quotes means the record continues on the next line.
        if (line.includes('"') && quoteCount(line) % 2 === 1) {
          pending = line;
          continue;
        }
        pending = "";
        yield* emit(line);
      }
      buffer = buffer.slice(start);
      if (done) break;
    }
    const rest = pending === "" ? buffer : `${pending}\n${buffer}`;
    if (rest !== "") yield* emit(rest);
  } finally {
    reader.releaseLock();
  }
}

/** Column lookup of the current row. Valid until the next row is read. */
export type Row = (name: string) => string;

/**
 * Reads a GTFS table: yields one accessor per data row. Missing columns and
 * empty cells read as "". Header names and cells are trimmed. The accessor is
 * reused, so a consumer copies what it keeps.
 */
export async function* csvRows(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<Row> {
  let index: Map<string, number> | undefined;
  let current: string[] = [];
  const row: Row = (name) => {
    const i = index!.get(name);
    return i === undefined ? "" : (current[i] ?? "").trim();
  };
  for await (const record of csvRecords(stream)) {
    if (index === undefined) {
      index = new Map(record.map((h, i) => [h.trim(), i]));
      continue;
    }
    current = record;
    yield row;
  }
}
