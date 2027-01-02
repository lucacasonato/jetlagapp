// The tags the pipeline reads from OSM, as the `osmium tags-filter`
// expressions our copy of the planet is filtered by (02 §2.2.1). Every layer
// reads OSM through a `tags-filter` of its own (the transit export, the
// feature categories, the admin divisions, the water, borders and streets of
// the physical layers); each of those must be covered by one line here, or
// the pieces miss what the layer looks for. `filter.test.ts` checks that,
// from the layers' own constants and from every expression in the source.
//
// `tags-filter` keeps whole objects (all their tags) and everything they
// reference: the nodes of a way, the members of a relation and the nodes of
// member ways. So a layer may read any tag of an object that matched.
import { createHash } from "node:crypto";

const ROUTES =
  "train,subway,light_rail,tram,bus,trolleybus,ferry,monorail,funicular";

/** Tags of the feature categories with a lifecycle (`disused:` ...) form. */
const LIFECYCLE = [
  "aeroway=aerodrome",
  "amenity=cinema,clinic,embassy,hospital,library,post_office",
  "boundary=national_park,protected_area",
  "diplomatic",
  "healthcare=clinic,hospital",
  "leisure=garden,golf_course,park,water_park",
  "natural=peak,volcano",
  "office=diplomatic",
  "tourism=aquarium,gallery,museum,theme_park,zoo",
];

export const MIRROR_FILTER: readonly string[] = [
  // Transit stations and stops (the transit layer, the rail categories).
  "nwr/railway=station,halt,tram_stop",
  "nwr/public_transport=station",
  "r/public_transport=stop_area",
  "nwr/highway=bus_stop",
  "nwr/amenity=bus_station,ferry_terminal",
  "nwr/aerialway=station",
  `r/route=${ROUTES}`,
  `r/route_master=${ROUTES}`,
  // Rail lines (high-speed line category).
  "w/railway=rail",
  // Streets (physical layers).
  "w/highway",
  // Borders (physical, lines) and admin divisions (feature step, relations).
  "wr/boundary=administrative",
  // Water (physical, areas: closed ways and multipolygons).
  "wr/natural=water,bay,strait",
  "wr/waterway=riverbank",
  "wr/landuse=reservoir,basin",
  // Bridges.
  "w/bridge",
  "nwr/man_made=bridge",
  // Feature categories and their lifecycle forms.
  ...LIFECYCLE.flatMap((tag) =>
    ["", "disused:", "abandoned:", "was:"].map((prefix) =>
      `nwr/${prefix}${tag}`
    )
  ),
];

/** SHA-256 of the filter, one expression per line: names it in the manifest. */
export function filterSha256(
  filter: readonly string[] = MIRROR_FILTER,
): string {
  return createHash("sha256").update(filter.join("\n") + "\n").digest("hex");
}

/** One parsed `tags-filter` expression. `values` undefined: any value. */
export interface Expression {
  types: ReadonlySet<"n" | "w" | "r" | "a">;
  key: string;
  values: ReadonlySet<string> | undefined;
}

/** Parses `nwr/key=v1,v2`, `w/key`, `a/key=v`. Throws on other forms. */
export function parseExpression(text: string): Expression {
  const m = /^([nwra]+)\/([^=!~*]+)(?:=([^!~*]+))?$/.exec(text);
  if (!m) throw new Error(`unsupported tags-filter expression: ${text}`);
  return {
    types: new Set(m[1]!.split("") as ("n" | "w" | "r" | "a")[]),
    key: m[2]!,
    values: m[3] === undefined ? undefined : new Set(m[3].split(",")),
  };
}

/** The OSM types an expression can match. Areas are closed ways and relations. */
function osmTypes(e: Expression): Set<"n" | "w" | "r"> {
  const out = new Set<"n" | "w" | "r">();
  for (const t of e.types) {
    if (t === "a") {
      out.add("w");
      out.add("r");
    } else out.add(t);
  }
  return out;
}

/**
 * Whether everything `used` matches, `filter` keeps: one expression of the
 * filter has the same key, all the types and all the values.
 */
export function covers(filter: readonly string[], used: string): boolean {
  const u = parseExpression(used);
  const uTypes = osmTypes(u);
  // Each type may be kept by a different line.
  return [...uTypes].every((type) =>
    filter.map(parseExpression).some((f) =>
      f.key === u.key && osmTypes(f).has(type) &&
      (f.values === undefined ||
        (u.values !== undefined &&
          [...u.values].every((v) => f.values!.has(v))))
    )
  );
}
