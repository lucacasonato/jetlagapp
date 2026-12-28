import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { buildAll, COMMITTED_PREFIX, packageRoot } from "../scripts/build.ts";
import { resolveAll } from "../scripts/resolve.ts";
import { loadSource } from "../scripts/source.ts";

describe("token build", () => {
  let outputs: Map<string, string>;
  beforeAll(async () => {
    outputs = await buildAll();
  });

  test("committed generated files are up to date", () => {
    for (const [path, content] of outputs) {
      if (!path.startsWith(COMMITTED_PREFIX)) continue;
      expect(readFileSync(join(packageRoot, path), "utf8"), path).toBe(content);
    }
  });

  test("CSS has the naming from 04 2.12 and a block per theme, look and density", () => {
    const css = outputs.get("dist/tokens.css")!;
    expect(css).toContain("--wp-sys-role-hider-accent: #b8481a;");
    expect(css).toContain("--wp-sys-cat-radar-solid: #6d3fd1;");
    expect(css).toContain("--wp-space-400: 16px;");
    expect(css).toContain("--wp-type-timer-xl-size: 4.5rem;");
    expect(css).toContain("--wp-motion-duration-deliberate: 480ms;");
    for (
      const selector of [
        '[data-theme="dark"]',
        '[data-theme="sunlight"]',
        '[data-look="web"]',
        '[data-look="ios"]',
        '[data-look="android"]',
        '[data-density="glove"]',
        "@media (prefers-color-scheme: dark)",
        "@media (prefers-contrast: more)",
      ]
    ) {
      expect(css, selector).toContain(selector);
    }
    const dark = /\[data-theme="dark"\] \{([^}]*)\}/.exec(css)![1]!;
    expect(dark).toContain("--wp-sys-surface-base: #141d28;");
  });

  test("timers use tabular numerals", () => {
    const css = outputs.get("dist/tokens.css")!;
    expect(css).toContain(
      "--wp-type-timer-xl-numeric: tabular-nums lining-nums;",
    );
    expect(css).toContain(".wp-tnum");
  });

  test("CSS never hyphenates and shows the focus ring for keyboard focus only", () => {
    const css = outputs.get("dist/tokens.css")!;
    expect(css).toMatch(
      /:root \{[^}]*hyphens: manual;[^}]*word-break: normal;/,
    );
    expect(css).not.toContain("hyphens: auto");
    expect(css).toContain(".wp-break-anywhere");
    const hidden =
      /:root\[data-input="pointer"\],\s*:root\[data-input="pointer"\] \* \{([^}]*)\}/
        .exec(css)![1]!;
    expect(hidden).toContain("--wp-sys-focus-ring: transparent;");
    expect(hidden).toContain("--wp-sys-focus-halo: transparent;");
  });

  test("Swift and Kotlin outputs carry the same names", () => {
    expect(outputs.get("dist/swift/WaypointTokens.swift")).toContain(
      "public enum Hider {",
    );
    const kt = outputs.get("dist/kotlin/WaypointTokens.kt")!;
    expect(kt).toContain("val accent: Color,");
    expect(kt).toContain("object WaypointTheme");
    expect(outputs.get("dist/android/values/colors.xml")).toContain(
      '<color name="wp_sys_role_hider_accent">#FFB8481A</color>',
    );
    expect(outputs.get("dist/android/values-night/colors.xml")).toContain(
      '<color name="wp_sys_role_hider_accent">#FFFF9A5C</color>',
    );
  });

  test("font CSS imports the pinned font packages", () => {
    const fonts = outputs.get("dist/fonts.css")!;
    expect(fonts).toContain("@fontsource-variable/archivo/wdth.css");
    expect(fonts).toContain("@fontsource/roboto/700.css");
    expect(fonts).toContain("@fontsource/google-sans/500.css");
    const pkg = JSON.parse(
      readFileSync(join(packageRoot, "package.json"), "utf8"),
    ) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies["@fontsource-variable/archivo"]).toMatch(/^\d/);
    expect(pkg.dependencies["@fontsource/roboto"]).toMatch(/^\d/);
    expect(pkg.dependencies["@fontsource/google-sans"]).toMatch(/^\d/);
  });
});

describe("token rules", () => {
  const tree = loadSource(join(packageRoot, "src/tokens"));

  test("every token has a type and each tier is present", async () => {
    const r = await resolveAll(tree);
    for (const token of r.raw.get("light/web/default")!.values()) {
      expect(token.$type, token.path.join(".")).toBeTruthy();
    }
    for (const tier of ["ref", "sys", "comp"]) {
      expect(r.keys.some((k) => k.startsWith(`wp.${tier}.`)), tier).toBe(true);
    }
  });

  test("comp tokens never reference ref tokens", async () => {
    const r = await resolveAll(tree);
    for (const token of r.raw.get("light/web/default")!.values()) {
      if (token.path[1] !== "comp") continue;
      expect(JSON.stringify(token.original), token.path.join(".")).not
        .toContain("wp.ref.");
    }
  });

  test("tokens vary on one axis only", async () => {
    // resolveAll throws when a token differs on more than one axis.
    await expect(resolveAll(tree)).resolves.toBeDefined();
  });
});
