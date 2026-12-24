import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { packageRoot } from "../scripts/build.ts";
import { buildIcons, validateIcon } from "../scripts/icons.ts";

const CATEGORIES = [
  "matching",
  "measuring",
  "radar",
  "thermometer",
  "photo",
  "tentacle",
];
const CARDS = ["timeBonus", "powerup", "curse"];
const HEXAGON = "M7.5 4.2h9L21 12l-4.5 7.8h-9L3 12z";

describe("icon pipeline", () => {
  const built = buildIcons(join(packageRoot, "icons"));

  test("builds the category hexagons and card icons", () => {
    for (const c of CATEGORIES) {
      expect(built.files.has(`icons/category/${c}.svg`), c).toBe(true);
    }
    for (const c of CARDS) {
      expect(built.files.has(`icons/card/${c}.svg`), c).toBe(true);
    }
    expect(built.names).toContain('"category.matching"');
    expect(built.names).toContain('"card.timeBonus"');
  });

  test("category icons are flat-top hexagons", () => {
    for (const c of CATEGORIES) {
      expect(built.files.get(`icons/category/${c}.svg`), c).toContain(HEXAGON);
    }
  });

  test("output is optimised: no comments, no fixed colours", () => {
    for (const [path, svg] of built.files) {
      expect(svg, path).not.toContain("<!--");
      expect(svg, path).not.toMatch(/#[0-9a-fA-F]{3,8}"/);
    }
  });

  test("sprite has one symbol per icon", () => {
    const sprite = built.files.get("icons/sprite.svg")!;
    // One file per icon, plus the sprite itself.
    expect(sprite.match(/<symbol /g)).toHaveLength(built.files.size - 1);
    expect(sprite).toContain('id="wp-icon-category-matching"');
  });

  test("rejects icons that break the rules", () => {
    const bad = (svg: string) =>
      validateIcon({ group: "g", name: "n", id: "g.n", svg });
    expect(bad('<svg viewBox="0 0 16 16"><path d="M0 0"/></svg>')).toHaveLength(
      1,
    );
    expect(bad('<svg viewBox="0 0 24 24" width="24"><path d="M0 0"/></svg>'))
      .toHaveLength(1);
    expect(
      bad('<svg viewBox="0 0 24 24"><path fill="#ff0000" d="M0 0"/></svg>'),
    ).toHaveLength(1);
    expect(
      bad(
        '<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M0 0"/></svg>',
      ),
    ).toEqual(
      [],
    );
  });

  test("a broken icon stops the build", () => {
    const dir = mkdtempSync(join(tmpdir(), "icons-"));
    mkdirSync(join(dir, "g"));
    writeFileSync(join(dir, "g", "bad.svg"), '<svg viewBox="0 0 10 10"/>');
    expect(() => buildIcons(dir)).toThrow(/viewBox/);
  });
});
