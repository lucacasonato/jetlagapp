// The stations of a map version as a list a person can search. Pure data, so
// views may import it.

export interface Station {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
}

/** `a` before `b` by name, then by id, for a stable list. */
export function byName(a: Station, b: Station): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/** A name folded for matching: lower case, without accents. */
export function foldName(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Stations whose name has every word of `query` in it, ignoring case and
 * accents. An empty query keeps all of them.
 */
export function filterStations(
  stations: readonly Station[],
  query: string,
): readonly Station[] {
  const fold = foldName;
  const words = fold(query).split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return stations;
  return stations.filter((s) => {
    const name = fold(s.name);
    return words.every((w) => name.includes(w));
  });
}
