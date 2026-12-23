// The scrubbing fuzzer with the real station names of the fixture map
// (PLAT-09): coordinates, tokens, emails, station names and URLs with query
// strings, alone and combined.
import { fuzzCases, mixedCases } from "@jetlag/api/scrub-fuzz";
import { scrubText } from "@jetlag/api/scrub";
import { loadSmallMap } from "@jetlag/fixtures";
import { describe, expect, test } from "vitest";

describe("scrubbing fuzzer with fixture station names", async () => {
  const map = await loadSmallMap();
  const names = [
    ...new Set(
      map.bundle.stations.name.map((ref) => map.bundle.strings[ref]!),
    ),
  ].filter((n) => [...n].length >= 3);

  test("the fixture map has station names to scrub", () => {
    expect(names.length).toBeGreaterThan(3);
  });

  for (const seed of [101, 102, 103]) {
    test(`single secrets, seed ${seed}`, () => {
      for (const c of fuzzCases(seed, 200, names)) {
        const out = scrubText(c.text, { terms: names });
        for (const secret of c.secrets) {
          expect(out, `${c.kind}: ${c.text}`).not.toContain(secret);
        }
      }
    });

    test(`combined secrets, seed ${seed}`, () => {
      for (const c of mixedCases(seed, 150, names)) {
        const out = scrubText(c.text, { terms: names });
        for (const secret of c.secrets) {
          expect(out, c.text).not.toContain(secret);
        }
      }
    });
  }
});
