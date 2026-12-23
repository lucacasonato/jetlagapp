// Optional curation signals from outside OSM (02 §1.10, §2.2): Wikidata,
// Overture Places and OurAirports.
//
// They are inputs the build reads from the source cache, never downloaded by
// a build. A separate preparation job (not part of MAP-04a) writes them:
//
//   sources/signals/wikidata/{wikidataDumpAt}/{region}.ndjson
//     {"qid":"Q42","categories":["museum"],"sitelinks":31,"name":"...","lon":8.5,"lat":47.3}
//     One line per Wikidata item whose `P31` is in a category's class tree
//     (`categories` lists the map categories, so builds need no class trees).
//     `lon`, `lat` and `name` are optional.
//   sources/signals/overture/{overtureRelease}/{region}.ndjson
//     {"id":"08f...","name":"...","category":"museum","confidence":0.91,"sources":2,"lon":8.5,"lat":47.3}
//     Overture Places filtered to the categories of `OVERTURE_CATEGORIES`;
//     `sources` is the number of distinct sources of the record.
//   sources/signals/ourairports/{ourAirportsDate}.csv
//     OurAirports `airports.csv`, unchanged.
//
// A build whose `signals` input names a file that is not in the cache fails
// with `source.unavailable`. Without `signals`, only OSM tags and the Wikidata
// ids inside OSM are used.
import { z } from "zod";
import { CATEGORY_KEYS } from "@jetlag/geo/format";
import type { SignalSources } from "@jetlag/maps-protocol";
import { BuildFailure } from "../errors.ts";
import type { ObjectStore } from "../store.ts";
import type { FeatureCategoryKey } from "./categories.ts";
import type {
  AirportIndex,
  AirportRecord,
  OvertureRecord,
  Signals,
  WikidataRecord,
} from "./types.ts";

/** Overture place categories (`categories.primary`) and the map category they suggest. */
export const OVERTURE_CATEGORIES: Readonly<Record<string, FeatureCategoryKey>> =
  {
    museum: "museum",
    art_museum: "museum",
    history_museum: "museum",
    science_museum: "museum",
    amusement_park: "amusement_park",
    theme_park: "amusement_park",
    water_park: "amusement_park",
    zoo: "zoo",
    aquarium: "aquarium",
    golf_course: "golf_course",
    movie_theater: "movie_theater",
    cinema: "movie_theater",
    hospital: "hospital",
    library: "library",
    public_library: "library",
    consulate: "foreign_consulate",
    post_office: "post_office",
    park: "park",
    national_park: "park",
    airport: "commercial_airport",
    international_airport: "commercial_airport",
  };

export const signalKeys = {
  wikidata: (dumpAt: string, region: string) =>
    `sources/signals/wikidata/${
      dumpAt.replace(/[^0-9A-Za-z]/g, "-")
    }/${region}.ndjson`,
  overture: (release: string, region: string) =>
    `sources/signals/overture/${release}/${region}.ndjson`,
  ourAirports: (date: string) => `sources/signals/ourairports/${date}.csv`,
};

const WikidataLine = z.object({
  qid: z.string().regex(/^Q\d+$/),
  categories: z.array(z.enum(CATEGORY_KEYS)),
  sitelinks: z.int().min(0).default(0),
  name: z.string().optional(),
  lon: z.number().min(-180).max(180).optional(),
  lat: z.number().min(-90).max(90).optional(),
});

const OvertureLine = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  confidence: z.number().min(0).max(1),
  sources: z.int().min(0),
  lon: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
});

function lines(text: string): string[] {
  return text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
}

export function parseWikidata(text: string): Map<string, WikidataRecord> {
  const out = new Map<string, WikidataRecord>();
  for (const line of lines(text)) {
    const r = WikidataLine.parse(JSON.parse(line));
    out.set(r.qid, {
      qid: r.qid,
      categories: r.categories,
      sitelinks: r.sitelinks,
      ...(r.name === undefined ? {} : { name: r.name }),
      ...(r.lon === undefined ? {} : { lon: r.lon }),
      ...(r.lat === undefined ? {} : { lat: r.lat }),
    });
  }
  return out;
}

export function parseOverture(text: string): OvertureRecord[] {
  return lines(text).map((line) => OvertureLine.parse(JSON.parse(line)));
}

/** RFC 4180 CSV into rows of fields. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** OurAirports `airports.csv`: airports with a type that can carry passengers. */
export function parseOurAirports(text: string): AirportIndex {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { byIata: new Map(), all: [] };
  const col = (name: string) => header.indexOf(name);
  const need = [
    "id",
    "type",
    "name",
    "latitude_deg",
    "longitude_deg",
    "scheduled_service",
    "iata_code",
  ].map((n) => [n, col(n)] as const);
  const missing = need.filter(([, i]) => i < 0).map(([n]) => n);
  if (missing.length > 0) {
    throw new Error(`airports.csv misses columns: ${missing.join(", ")}`);
  }
  const at = Object.fromEntries(need) as Record<string, number>;
  const all: AirportRecord[] = [];
  const byIata = new Map<string, AirportRecord>();
  for (const r of rows) {
    const type = r[at.type!]!;
    if (
      type !== "large_airport" && type !== "medium_airport" &&
      type !== "small_airport"
    ) continue;
    const lon = Number(r[at.longitude_deg!]);
    const lat = Number(r[at.latitude_deg!]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const record: AirportRecord = {
      id: r[at.id!]!,
      name: r[at.name!]!,
      lon,
      lat,
      iata: r[at.iata_code!]!.trim().toUpperCase(),
      scheduledService: r[at.scheduled_service!] === "yes",
      type,
    };
    all.push(record);
    if (record.iata !== "") byIata.set(record.iata, record);
  }
  return { byIata, all };
}

/** Reads the pinned signal files of a build from the source cache. */
export async function loadSignals(
  store: ObjectStore,
  wanted: SignalSources | undefined,
  region: string,
): Promise<Signals> {
  const out: { -readonly [K in keyof Signals]: Signals[K] } = {};
  const read = async (source: string, key: string): Promise<string> => {
    const bytes = await store.get(key);
    if (!bytes) throw new BuildFailure("source.unavailable", { source });
    return new TextDecoder().decode(bytes);
  };
  const parse = <T>(source: string, fn: () => T): T => {
    try {
      return fn();
    } catch (error) {
      throw new BuildFailure("source.unavailable", { source }, {
        cause: error,
      });
    }
  };
  if (wanted?.wikidataDumpAt) {
    const text = await read(
      "wikidata",
      signalKeys.wikidata(wanted.wikidataDumpAt, region),
    );
    out.wikidata = parse("wikidata", () => parseWikidata(text));
  }
  if (wanted?.overtureRelease) {
    const text = await read(
      "overture",
      signalKeys.overture(wanted.overtureRelease, region),
    );
    out.overture = parse("overture", () => parseOverture(text));
  }
  if (wanted?.ourAirportsDate) {
    const text = await read(
      "ourairports",
      signalKeys.ourAirports(wanted.ourAirportsDate),
    );
    out.airports = parse("ourairports", () => parseOurAirports(text));
  }
  return out;
}

// ---- Name matching ----

/** Lower case, no accents, no punctuation, single spaces. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  const padded = ` ${s} `;
  for (let i = 0; i < padded.length - 1; i++) {
    const g = padded.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Sørensen–Dice similarity of two names over character bigrams, 0..1. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (x === "" || y === "") return 0;
  if (x === y) return 1;
  const gx = bigrams(x);
  const gy = bigrams(y);
  let overlap = 0;
  let total = 0;
  for (const n of gx.values()) total += n;
  for (const n of gy.values()) total += n;
  for (const [g, n] of gx) overlap += Math.min(n, gy.get(g) ?? 0);
  return (2 * overlap) / total;
}
