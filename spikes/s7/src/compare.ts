// Compares reports against the first one. Prints digests per area and every
// differing line (id, expected, actual).
// Usage: deno run --allow-read compare.ts <baseline.json> <other.json>...
import type { Area, Report } from "./workload.ts";

const paths = Deno.args;
if (paths.length < 2) throw new Error("usage: compare.ts <a.json> <b.json>...");
const reports = await Promise.all(
  paths.map(async (p) => JSON.parse(await Deno.readTextFile(p)) as Report),
);

const AREAS = [
  "rules",
  "temporal",
  "i18nDataFree",
  "temporalLocale",
  "i18nCompiled",
  "i18nReference",
] as const;

const first = reports[0]!;
console.log(
  "report                         temporal   portable (rules+tz+data-free)  all (incl. ICU data)  compiled==reference",
);
reports.forEach((r, i) => {
  const same = (a: string, b: string) => (a === b ? "same" : "DIFFERENT");
  console.log(
    `${paths[i]!.padEnd(30)} ${r.env.temporal.padEnd(10)} ${
      r.portableDigest.slice(0, 12)
    } ${same(r.portableDigest, first.portableDigest).padEnd(10)} ${
      r.digest.slice(0, 12)
    } ${same(r.digest, first.digest).padEnd(10)} ${r.compiledEqualsReference}`,
  );
});

function byId(a: Area): Map<string, string> {
  return new Map(
    a.lines.map((l) => {
      const t = l.indexOf("\t");
      return [l.slice(0, t), l.slice(t + 1)];
    }),
  );
}

// Exit status: only the portable areas and compiled == reference must hold.
// Differences in ICU/CLDR-dependent areas are listed but are not failures.
const failed = reports.some((r) =>
  r.portableDigest !== first.portableDigest || !r.compiledEqualsReference
);
for (let i = 1; i < reports.length; i++) {
  for (const name of AREAS) {
    const base = reports[0]![name];
    const other = reports[i]![name];
    if (base.digest === other.digest) continue;
    const a = byId(base);
    const b = byId(other);
    const ids = [...new Set([...a.keys(), ...b.keys()])].sort();
    const diffs = ids.filter((id) => a.get(id) !== b.get(id));
    console.log(
      `\n${paths[i]} ${name}: ${diffs.length} of ${ids.length} differ`,
    );
    for (const id of diffs) {
      console.log(
        `  ${id}\n    ${paths[0]}: ${a.get(id)}\n    ${paths[i]}: ${b.get(id)}`,
      );
    }
  }
}
Deno.exit(failed ? 1 : 0);
