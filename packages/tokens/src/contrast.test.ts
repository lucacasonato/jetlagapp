import { beforeAll, describe, expect, test } from "vitest";
import { contrast } from "../scripts/contrast.ts";
import { resolveAll, type Resolved } from "../scripts/resolve.ts";
import {
  contextKey,
  loadSource,
  type Theme,
  THEMES,
} from "../scripts/source.ts";
import { ctxOf } from "../scripts/resolve.ts";

// Thresholds from 04 2.2: 4.5 for body text, 3 for large text and non-text graphics (WCAG 1.4.11).
const TEXT = 4.5;
const LARGE = 3;

interface Pair {
  fg: string;
  bg: string;
  min: number;
  note?: string;
}

const SURFACES = ["surface.base", "surface.raised", "surface.sunken"];
const pairs: Pair[] = [];
const add = (fg: string, bgs: string[], min: number, note?: string) => {
  for (const bg of bgs) pairs.push({ fg, bg, min, ...(note ? { note } : {}) });
};

add("text.primary", SURFACES, TEXT);
add("text.secondary", SURFACES, TEXT);
add("text.tertiary", ["surface.base", "surface.raised"], TEXT, "metadata only");
add("text.inverse", ["surface.inverse"], TEXT);
add(
  "surface.badge.frame",
  ["surface.badge.field"],
  TEXT,
  "text on the badge field",
);
add("border.default", SURFACES, LARGE, "WCAG 1.4.11");
add("border.strong", ["surface.base", "surface.raised"], LARGE, "WCAG 1.4.11");
add("focus.ring", ["surface.base", "surface.raised"], LARGE, "WCAG 1.4.11");
add("brand.onHighlight", ["brand.highlight"], TEXT);

for (const role of ["hider", "seeker", "neutral"]) {
  const p = `role.${role}`;
  add(`${p}.accent`, ["surface.base", "surface.raised"], TEXT);
  add(`${p}.onAccent`, [`${p}.accent`], TEXT);
  add(`${p}.onSolid`, [`${p}.solid`], TEXT);
  add(`${p}.onContainer`, [`${p}.container`], TEXT);
}

for (
  const cat of [
    "matching",
    "measuring",
    "radar",
    "thermometer",
    "photo",
    "tentacle",
  ]
) {
  add(`cat.${cat}.onSolid`, [`cat.${cat}.solid`], TEXT);
  add("text.primary", [`cat.${cat}.container`], TEXT);
}

for (
  const card of [
    "timeBonus",
    "timeBonusPct",
    "powerup",
    "curse",
    "timeTrap",
    "nothing",
  ]
) {
  add(`card.${card}.ink`, [`card.${card}.field`], TEXT);
}
add(
  "card.curse.onBand",
  ["card.curse.band"],
  LARGE,
  "heavy title is large text",
);

for (
  const tone of [
    "success",
    "warning",
    "danger",
    "info",
    "paused",
    "offline",
    "pending",
  ]
) {
  add(`status.${tone}.fg`, [`status.${tone}.container`], TEXT);
}
for (const tone of ["success", "warning", "danger", "info"]) {
  add(`status.${tone}.fg`, ["surface.raised"], TEXT);
}
add("status.warning.onSolid", ["status.warning.solid"], TEXT);
add(
  "status.pendingUrgent.onSolid",
  ["status.pendingUrgent.solid"],
  TEXT,
  "bold text",
);
add("comp.countdown.urgent.fg", ["comp.countdown.urgent.bg"], TEXT);

/**
 * Pairs where the value in 04 2.2 misses its own threshold. Kept as given and reported
 * (see the DS-01 report). Each entry must still fail: when the plan or tokens change and the
 * pair starts passing, this test fails so the entry gets removed.
 */
const KNOWN_FAILURES: string[] = [
  // 04 2.2.5 nothing card: #5B6878 on #E2E5EA is 4.497:1, just under 4.5:1.
  ...["light", "sunlight"].map((t) =>
    `${t} card.nothing.ink on card.nothing.field`
  ),
  // 04 2.2.6 gives 5.2:1 and 5.7:1, measured on white. On the tinted container they are 4.17:1 and 4.35:1.
  ...["light", "sunlight"].flatMap((t) => [
    `${t} status.success.fg on status.success.container`,
    `${t} status.danger.fg on status.danger.container`,
    `${t} comp.countdown.urgent.fg on comp.countdown.urgent.bg`,
  ]),
  // 04 2.2.6 pendingUrgent: white bold text on #EB3539 is 4.12:1. Bold 15 px is not large text.
  ...["light", "dark", "sunlight"].map((t) =>
    `${t} status.pendingUrgent.onSolid on status.pendingUrgent.solid`
  ),
  // 04 2.2.2 border.default: dark #5B6878 is 2.99:1 on base and 2.40:1 on raised, needs 3:1.
  "dark border.default on surface.base",
  "dark border.default on surface.raised",
];

const failKey = (theme: Theme, p: Pair) => `${theme} ${p.fg} on ${p.bg}`;

describe("contrast", () => {
  let resolved: Resolved;
  beforeAll(async () => {
    resolved = await resolveAll(
      loadSource(new URL("./tokens", import.meta.url).pathname),
    );
  });

  const value = (theme: Theme, path: string): string => {
    const token = resolved.raw.get(contextKey(ctxOf("theme", theme)))!.get(
      `wp.sys.${path}`,
    ) ??
      resolved.raw.get(contextKey(ctxOf("theme", theme)))!.get(`wp.${path}`);
    if (!token) throw new Error(`Unknown token ${path}`);
    return String(token.$value);
  };

  for (const theme of THEMES) {
    test(`${theme} theme meets the thresholds in 04 2.2`, () => {
      const unexpected: string[] = [];
      for (const p of pairs) {
        const ratio = contrast(value(theme, p.fg), value(theme, p.bg));
        const key = failKey(theme, p);
        const failing = ratio < p.min;
        const known = KNOWN_FAILURES.includes(key);
        if (failing && !known) {
          unexpected.push(`${key}: ${ratio.toFixed(2)}:1, needs ${p.min}:1`);
        }
        if (!failing && known) {
          unexpected.push(`${key} passes now, remove it from KNOWN_FAILURES`);
        }
      }
      expect(unexpected).toEqual([]);
    });
  }

  test("every pair refers to an existing token", () => {
    for (const p of pairs) {
      expect(() => value("light", p.fg), p.fg).not.toThrow();
      expect(() => value("light", p.bg), p.bg).not.toThrow();
    }
  });
});
