/**
 * One JSON line per event on stdout (Railway collects them). Callers pass
 * codes, ids and counts only: never coordinates, tokens or signed URLs.
 */
export type Fields = Record<string, string | number | boolean | undefined>;

export interface Logger {
  info(event: string, fields?: Fields): void;
  error(event: string, fields?: Fields): void;
}

export function createLogger(
  now: () => Temporal.Instant,
  sink: (line: string) => void = (line) => console.log(line),
): Logger {
  const write = (level: string, event: string, fields: Fields = {}) =>
    sink(JSON.stringify({ time: now().toString(), level, event, ...fields }));
  return {
    info: (event, fields) => write("info", event, fields),
    error: (event, fields) => write("error", event, fields),
  };
}

export const silentLogger: Logger = { info() {}, error() {} };
