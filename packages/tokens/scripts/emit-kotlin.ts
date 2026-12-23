// Kotlin output: WaypointTokens.kt plus Android colour resources. Uses the Android look and
// the default density, with the other themes and the glove density carried as values.
import type { TransformedToken } from "style-dictionary/types";
import { ctxOf, type Resolved, type TokenMap } from "./resolve.ts";
import { contextKey } from "./source.ts";
import {
  buildTree,
  camel,
  hexArgb,
  isTextStyleGroup,
  pascal,
  tokenUnit,
  type TreeNode,
} from "./native-common.ts";

const PACKAGE = "app.jetlag.waypoint";
const KEYWORDS = new Set([
  "as",
  "break",
  "class",
  "continue",
  "do",
  "else",
  "false",
  "for",
  "fun",
  "if",
  "in",
  "interface",
  "is",
  "null",
  "object",
  "package",
  "return",
  "super",
  "this",
  "throw",
  "true",
  "try",
  "typealias",
  "typeof",
  "val",
  "var",
  "when",
  "while",
]);
const GROUP_NAMES: Record<string, string> = { font: "Fonts" };

const groupName = (seg: string): string => GROUP_NAMES[seg] ?? pascal(seg, "N");
const propName = (seg: string): string => {
  const n = camel(seg, "n");
  return KEYWORDS.has(n) ? `\`${n}\`` : n;
};

const argb = (hex: string): string => `Color(0x${hexArgb(hex)})`;
const f = (n: number): string => `${n}f`;

const isColorTree = (t: TransformedToken): boolean =>
  t.$type === "color" && ["sys", "map", "comp"].includes(t.path[1]!);

function kotlinValue(token: TransformedToken): { type: string; expr: string } {
  const v: unknown = token.$value;
  switch (token.$type) {
    case "color":
      return { type: "Color", expr: argb(v as string) };
    case "dimension":
      return { type: "Dp", expr: `${tokenUnit(v)}.dp` };
    case "duration":
      return { type: "Int", expr: String(tokenUnit(v)) };
    case "angle":
      return { type: "Float", expr: f(tokenUnit(v)) };
    case "number":
      return { type: "Float", expr: f(v as number) };
    case "string":
      return { type: "String", expr: JSON.stringify(v) };
    case "fontFamily": {
      const ext = token["$extensions"] as Record<string, unknown> | undefined;
      const native = ext?.["app.jetlag.nativeFamily"];
      return {
        type: "String",
        expr: JSON.stringify(
          typeof native === "string" ? native : (v as string[])[0],
        ),
      };
    }
    case "cubicBezier": {
      const [a, b, c, d] = v as number[];
      return {
        type: "WpCubicBezier",
        expr: `WpCubicBezier(${f(a!)}, ${f(b!)}, ${f(c!)}, ${f(d!)})`,
      };
    }
    case "shadow": {
      const layers = (v as Record<string, unknown>[]).map((s) =>
        `WpShadow(${argb(String(s["color"]))}, ${tokenUnit(s["offsetX"])}.dp, ${
          tokenUnit(s["offsetY"])
        }.dp, ${tokenUnit(s["blur"])}.dp, ${tokenUnit(s["spread"])}.dp)`
      );
      return { type: "List<WpShadow>", expr: `listOf(${layers.join(", ")})` };
    }
    default:
      throw new Error(
        `Kotlin: unsupported type ${String(token.$type)} at ${
          token.path.join(".")
        }`,
      );
  }
}

function kotlinToken(
  r: Resolved,
  key: string,
  android: TokenMap,
): { type: string; expr: string } {
  const one = kotlinValue(android.get(key)!);
  const axis = r.axis.get(key);
  if (axis === "theme") {
    const t = (name: string) =>
      kotlinValue(r.raw.get(contextKey(ctxOf("theme", name)))!.get(key)!);
    return {
      type: `WpThemed<${one.type}>`,
      expr: `WpThemed(${t("light").expr}, ${t("dark").expr}, ${
        t("sunlight").expr
      })`,
    };
  }
  if (axis === "density") {
    const g = kotlinValue(
      r.raw.get(contextKey(ctxOf("density", "glove")))!.get(key)!,
    );
    return {
      type: `WpDensityValue<${one.type}>`,
      expr: `WpDensityValue(${one.expr}, ${g.expr})`,
    };
  }
  return one;
}

function textStyle(node: TreeNode, android: TokenMap): string {
  const get = (name: string): TransformedToken | undefined => {
    const child = node.children.get(name);
    return child?.key ? android.get(child.key) : undefined;
  };
  const family = get("family")!;
  const original = String((family.original as { $value: unknown }).$value);
  const familyCase = pascal(
    original.replace("{wp.font.", "").replace("}", ""),
    "N",
  );
  const width = get("width");
  const args = [
    `family = WpFontFamily.${familyCase}`,
    `size = ${tokenUnit(get("size")!.$value)}.sp`,
    `lineHeight = ${tokenUnit(get("line")!.$value)}.sp`,
    `weight = ${Number(get("weight")!.$value)}`,
    `width = ${width ? f(Number(width.$value)) : "null"}`,
    `tracking = ${get("tracking") ? f(Number(get("tracking")!.$value)) : "0f"}`,
    `uppercase = ${get("transform")?.$value === "uppercase"}`,
    `tabularNumerals = ${get("numeric") !== undefined}`,
    `m3Role = ${JSON.stringify(String(get("platformStyle")!.$value))}`,
  ];
  return `WpTextStyle(${args.join(", ")})`;
}

function emitObject(
  r: Resolved,
  node: TreeNode,
  android: TokenMap,
  indent: string,
  out: string[],
): void {
  for (const [seg, child] of node.children) {
    if (child.key !== undefined) {
      const token = android.get(child.key)!;
      if (isColorTree(token)) continue;
      const { type, expr } = kotlinToken(r, child.key, android);
      out.push(`${indent}val ${propName(seg)}: ${type} = ${expr}`);
    } else if (isTextStyleGroup(child)) {
      out.push(
        `${indent}val ${propName(seg)}: WpTextStyle = ${
          textStyle(child, android)
        }`,
      );
    } else {
      const lines: string[] = [];
      emitObject(r, child, android, indent + "    ", lines);
      if (lines.length === 0) continue;
      out.push(`${indent}object ${groupName(seg)} {`, ...lines, `${indent}}`);
    }
  }
}

// ---------- colour classes ----------

interface ColorNode {
  key?: string;
  children: Map<string, ColorNode>;
}

function colorTree(r: Resolved, android: TokenMap): ColorNode {
  const root: ColorNode = { children: new Map() };
  for (const key of r.keys) {
    const token = android.get(key)!;
    if (!isColorTree(token)) continue;
    // `sys` is flattened: WaypointTheme.colors.role.hider.accent.
    const segs = token.path.slice(token.path[1] === "sys" ? 2 : 1);
    let node = root;
    for (const seg of segs) {
      let next = node.children.get(seg);
      if (!next) {
        next = { children: new Map() };
        node.children.set(seg, next);
      }
      node = next;
    }
    node.key = key;
  }
  return root;
}

const className = (path: string[]): string =>
  path.length === 0
    ? "WaypointColors"
    : `Wp${path.map((p) => pascal(p, "N")).join("")}`;

function colorClasses(node: ColorNode, path: string[], out: string[]): void {
  const props: string[] = [];
  for (const [seg, child] of node.children) {
    if (child.key !== undefined) {
      props.push(`    val ${propName(seg)}: Color,`);
    } else {
      colorClasses(child, [...path, seg], out);
      props.push(`    val ${propName(seg)}: ${className([...path, seg])},`);
    }
  }
  const name = className(path);
  const companion = path.length === 0
    ? [
      "    companion object {",
      "        val Light = lightColors()",
      "        val Dark = darkColors()",
      "        val Sunlight = sunlightColors()",
      "    }",
    ]
    : [];
  out.push(
    `@Immutable\nclass ${name}(\n${props.join("\n")}\n) {`,
    ...companion,
    "}",
    "",
  );
}

function colorExpr(
  node: ColorNode,
  path: string[],
  values: TokenMap,
  indent: string,
): string {
  const args: string[] = [];
  for (const [seg, child] of node.children) {
    const value = child.key !== undefined
      ? argb(String(values.get(child.key)!.$value))
      : colorExpr(child, [...path, seg], values, indent + "    ");
    args.push(`${indent}    ${propName(seg)} = ${value},`);
  }
  return `${className(path)}(\n${args.join("\n")}\n${indent})`;
}

const PREAMBLE =
  `// Generated by packages/tokens/scripts/build.ts from src/tokens. Do not edit.
// Android look, default density. Colours exist for light, dark and sunlight (04 2.11).
// Fonts: the display and diagram faces are bundled by the app, see WpFontFamily.
@file:Suppress("unused")

package ${PACKAGE}

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

enum class WpTheme { Light, Dark, Sunlight }

enum class WpDensity { Standard, Glove }

@Immutable
class WpThemed<T>(val light: T, val dark: T, val sunlight: T) {
    fun value(theme: WpTheme): T = when (theme) {
        WpTheme.Light -> light
        WpTheme.Dark -> dark
        WpTheme.Sunlight -> sunlight
    }
}

@Immutable
class WpDensityValue<T>(val standard: T, val glove: T) {
    fun value(density: WpDensity): T = if (density == WpDensity.Glove) glove else standard
}

@Immutable
class WpCubicBezier(val x1: Float, val y1: Float, val x2: Float, val y2: Float)

@Immutable
class WpShadow(val color: Color, val x: Dp, val y: Dp, val blur: Dp, val spread: Dp)

enum class WpFontFamily { Ui, Display, Diagram, Mono }

@Immutable
class WpTextStyle(
    val family: WpFontFamily,
    val size: TextUnit,
    val lineHeight: TextUnit,
    val weight: Int,
    /** Value for the wdth axis of the display face, if it uses one. */
    val width: Float?,
    /** Letter spacing in em. */
    val tracking: Float,
    val uppercase: Boolean,
    val tabularNumerals: Boolean,
    /** Material 3 role this style replaces. */
    val m3Role: String,
) {
    /** Callers apply [uppercase] to the text and [width] through FontVariation when loading the face. */
    fun toTextStyle(fontFamily: (WpFontFamily) -> FontFamily? = { null }): TextStyle = TextStyle(
        fontFamily = fontFamily(family),
        fontSize = size,
        lineHeight = lineHeight,
        fontWeight = FontWeight(weight),
        letterSpacing = tracking.em,
        fontFeatureSettings = if (tabularNumerals) "\\"tnum\\", \\"lnum\\"" else null,
    )
}

`;

const COLOR_SCHEME = `
val LocalWaypointColors = staticCompositionLocalOf { WaypointColors.Light }

object WaypointTheme {
    val colors: WaypointColors
        @Composable
        @ReadOnlyComposable
        get() = LocalWaypointColors.current
}

/** Material 3 scheme built from the Waypoint colours. Role accents are applied by components. */
fun waypointColorScheme(colors: WaypointColors, dark: Boolean): ColorScheme {
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = colors.brand.highlight,
        onPrimary = colors.brand.onHighlight,
        background = colors.surface.base,
        onBackground = colors.text.primary,
        surface = colors.surface.raised,
        onSurface = colors.text.primary,
        surfaceVariant = colors.surface.sunken,
        onSurfaceVariant = colors.text.secondary,
        outline = colors.border.default,
        outlineVariant = colors.border.subtle,
        error = colors.status.danger.fg,
        errorContainer = colors.status.danger.container,
    )
}
`;

const snake = (path: string[]): string =>
  ["wp", ...path].map((p) =>
    p.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()
  ).join("_");

function colorsXml(entries: [string[], string][]): string {
  const lines = entries.map(([path, hex]) =>
    `    <color name="${snake(path)}">#${hexArgb(hex)}</color>`
  );
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated by packages/tokens/scripts/build.ts. Do not edit. -->\n<resources>\n${
    lines.join("\n")
  }\n</resources>\n`;
}

export interface KotlinOutputs {
  kt: string;
  colors: string;
  colorsNight: string;
}

export function emitKotlin(r: Resolved): KotlinOutputs {
  const android = r.raw.get(contextKey(ctxOf("look", "android")))!;
  const tree = buildTree(r.keys);
  const cTree = colorTree(r, android);

  const out: string[] = [PREAMBLE.trimEnd(), ""];
  colorClasses(cTree, [], out);
  const themeFn = (fn: string, theme: string) => {
    const values = r.raw.get(contextKey(ctxOf("theme", theme)))!;
    out.push(
      `private fun ${fn}(): WaypointColors =\n    ${
        colorExpr(cTree, [], values, "    ")
      }`,
      "",
    );
  };
  themeFn("lightColors", "light");
  themeFn("darkColors", "dark");
  themeFn("sunlightColors", "sunlight");
  out.push(COLOR_SCHEME.trim(), "");
  out.push("object WaypointTokens {");
  emitObject(r, tree, android, "    ", out);
  out.push("}", "");

  const light: [string[], string][] = [];
  const night: [string[], string][] = [];
  const dark = r.raw.get(contextKey(ctxOf("theme", "dark")))!;
  for (const key of r.keys) {
    const token = android.get(key)!;
    if (token.$type !== "color") continue;
    const path = token.path.slice(1);
    light.push([path, String(token.$value)]);
    if (r.axis.get(key) === "theme") {
      night.push([path, String(dark.get(key)!.$value)]);
    }
  }
  return {
    kt: out.join("\n"),
    colors: colorsXml(light),
    colorsNight: colorsXml(night),
  };
}
