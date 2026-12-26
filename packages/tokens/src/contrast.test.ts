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
for (const slot of [1, 2, 3, 4, 5, 6]) {
  add(`team.${slot}.solid`, SURFACES, LARGE, "marks and swatches (1.4.11)");
}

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
add("card.face.ink", ["card.face.field"], TEXT);
add("card.face.accent", ["card.face.field"], LARGE, "line icons: graphics");
for (const size of ["small", "medium", "large"]) {
  add(`card.size.${size}.ink`, [`card.size.${size}.field`], TEXT);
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
 * Pairs that are allowed to miss their threshold, as "<theme> <fg> on <bg>". Empty since DS-01b.
 * An entry must still fail: when a listed pair starts passing, the test fails so it gets removed.
 */
const KNOWN_FAILURES: string[] = [];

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
