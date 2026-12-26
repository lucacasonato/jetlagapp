import { beforeAll, describe, expect, test } from "vitest";
import { colourDifference, VISIONS } from "../scripts/cvd.ts";
import { ctxOf, resolveAll, type Resolved } from "../scripts/resolve.ts";
import {
  contextKey,
  loadSource,
  type Theme,
  THEMES,
} from "../scripts/source.ts";

// Smallest colour difference (CIE76) between any two team colours, and between a
// team colour and the hider or seeker accent, for normal vision and each
// colour-vision deficiency. Colour never carries a team alone (each slot has its
// own mark and a written name), so this is a floor, not a promise.
const FLOOR: Record<Theme, number> = { light: 9, dark: 8, sunlight: 6 };
const NORMAL_FLOOR = 15;
const SLOTS = [1, 2, 3, 4, 5, 6];

describe("team colours", () => {
  let resolved: Resolved;
  beforeAll(async () => {
    resolved = await resolveAll(
      loadSource(new URL("./tokens", import.meta.url).pathname),
    );
  });

  const value = (theme: Theme, path: string): string =>
    String(
      resolved.raw.get(contextKey(ctxOf("theme", theme)))!.get(
        `wp.sys.${path}`,
      )!.$value,
    );

  for (const theme of THEMES) {
    test(`${theme}: slots are apart from each other and from the roles`, () => {
      const colours = [
        ...SLOTS.map((n) => ({
          name: `team.${n}`,
          hex: value(theme, `team.${n}.solid`),
        })),
        { name: "hider", hex: value(theme, "role.hider.accent") },
        { name: "seeker", hex: value(theme, "role.seeker.accent") },
      ];
      const close: string[] = [];
      for (let i = 0; i < colours.length; i++) {
        for (let j = i + 1; j < colours.length; j++) {
          const a = colours[i]!;
          const b = colours[j]!;
          if (!a.name.startsWith("team") && !b.name.startsWith("team")) {
            continue;
          }
          for (const vision of VISIONS) {
            const floor = vision === "normal" ? NORMAL_FLOOR : FLOOR[theme];
            const delta = colourDifference(a.hex, b.hex, vision);
            if (delta < floor) {
              close.push(
                `${a.name} and ${b.name} as ${vision}: ${
                  delta.toFixed(1)
                }, needs ${floor}`,
              );
            }
          }
        }
      }
      expect(close).toEqual([]);
    });
  }

  test("six distinct slots", () => {
    expect(new Set(SLOTS.map((n) => value("light", `team.${n}.solid`))).size)
      .toBe(6);
  });
});
