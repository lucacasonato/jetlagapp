import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import * as mod from "./index.ts";

const SRC = fileURLToPath(new URL(".", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}${e.name}`;
    if (e.isDirectory()) return sources(`${path}/`);
    return e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [path] : [];
  });
}

test("@jetlag/fixtures exports the fixture builders", () => {
  for (
    const name of [
      "fixtureUsers",
      "makeRoom",
      "ROOM_VARIANTS",
      "allQuestions",
      "allCards",
      "loadSmallMap",
      "fixtureRoutes",
      "toGpx",
      "fixtureClock",
    ]
  ) {
    expect(Object.keys(mod)).toContain(name);
  }
});

describe("fixture sources", () => {
  const files = sources(SRC);

  test("never use Math.random or Date", () => {
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/Math\.random/);
      expect(text, file).not.toMatch(/\bDate\b/);
    }
  });

  test("import only from packages that run in a browser", () => {
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/from "(node:|npm:|jsr:)/);
      expect(text, file).not.toMatch(/\bDeno\./);
    }
  });
});
