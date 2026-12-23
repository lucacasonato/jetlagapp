// Swift output: WaypointTokens.swift. Uses the iOS look and the default density, with the
// other themes and the glove density carried as values.
import type { TransformedToken } from "style-dictionary/types";
import { ctxOf, type Resolved, type TokenMap } from "./resolve.ts";
import { contextKey } from "./source.ts";
import {
  buildTree,
  camel,
  hexRgba,
  isTextStyleGroup,
  num,
  pascal,
  tokenUnit,
  type TreeNode,
} from "./native-common.ts";

const KEYWORDS = new Set([
  "default",
  "in",
  "is",
  "as",
  "self",
  "Self",
  "init",
  "internal",
  "class",
  "enum",
]);
const GROUP_NAMES: Record<string, string> = {
  type: "Typography",
  font: "Fonts",
};

const groupName = (seg: string): string => GROUP_NAMES[seg] ?? pascal(seg, "N");
const propName = (seg: string): string => {
  const n = camel(seg, "n");
  return KEYWORDS.has(n) ? `\`${n}\`` : n;
};

const TEXT_STYLES: Record<string, string> = {
  largeTitle: ".largeTitle",
  title1: ".title",
  title2: ".title2",
  title3: ".title3",
  headline: ".headline",
  subheadline: ".subheadline",
  body: ".body",
  callout: ".callout",
  footnote: ".footnote",
  caption1: ".caption",
  caption2: ".caption2",
};

const WEIGHTS: Record<number, string> = {
  100: ".ultraLight",
  200: ".thin",
  300: ".light",
  400: ".regular",
  500: ".medium",
  600: ".semibold",
  700: ".bold",
  800: ".heavy",
  900: ".black",
};

const rgba = (hex: string): string => `0x${hexRgba(hex).toUpperCase()}`;

function nativeFamilyName(token: TransformedToken): string {
  const ext = token["$extensions"] as Record<string, unknown> | undefined;
  const native = ext?.["app.jetlag.nativeFamily"];
  if (typeof native === "string") return native;
  const first = (token.$value as string[])[0] ?? "system";
  if (first.startsWith("-apple-system") || first === "system-ui") {
    return "system";
  }
  if (first === "ui-monospace") return "monospaced";
  return first;
}

function swiftValue(token: TransformedToken): { type: string; expr: string } {
  const v: unknown = token.$value;
  switch (token.$type) {
    case "color":
      return { type: "WPColor", expr: `WPColor(${rgba(v as string)})` };
    case "dimension":
      return { type: "CGFloat", expr: String(tokenUnit(v)) };
    case "duration":
      return { type: "TimeInterval", expr: String(tokenUnit(v) / 1000) };
    case "angle":
      return { type: "Double", expr: String(tokenUnit(v)) };
    case "number":
      return { type: "Double", expr: String(v) };
    case "string":
      return { type: "String", expr: JSON.stringify(v) };
    case "fontFamily":
      return { type: "String", expr: JSON.stringify(nativeFamilyName(token)) };
    case "cubicBezier": {
      const [a, b, c, d] = v as number[];
      return {
        type: "WPCubicBezier",
        expr: `WPCubicBezier(${num(a!)}, ${num(b!)}, ${num(c!)}, ${num(d!)})`,
      };
    }
    case "shadow": {
      const layers = (v as Record<string, unknown>[]).map((s) =>
        `WPShadow(color: ${rgba(String(s["color"]))}, x: ${
          tokenUnit(s["offsetX"])
        }, y: ${tokenUnit(s["offsetY"])}, blur: ${
          tokenUnit(s["blur"])
        }, spread: ${tokenUnit(s["spread"])})`
      );
      return { type: "[WPShadow]", expr: `[${layers.join(", ")}]` };
    }
    default:
      throw new Error(
        `Swift: unsupported type ${String(token.$type)} at ${
          token.path.join(".")
        }`,
      );
  }
}

/** Expression that carries the per-theme or per-density values of one token. */
function swiftToken(
  r: Resolved,
  key: string,
  ios: TokenMap,
): { type: string; expr: string } {
  const token = ios.get(key)!;
  const axis = r.axis.get(key);
  const one = swiftValue(token);
  if (axis === "theme") {
    const t = (name: string) =>
      swiftValue(r.raw.get(contextKey(ctxOf("theme", name)))!.get(key)!);
    if (token.$type === "color") {
      return {
        type: "WPColor",
        expr: `WPColor(light: ${rgba(String(token.$value))}, dark: ${
          rgba(
            String(
              r.raw.get(contextKey(ctxOf("theme", "dark")))!.get(key)!.$value,
            ),
          )
        }, sunlight: ${
          rgba(
            String(
              r.raw.get(contextKey(ctxOf("theme", "sunlight")))!.get(key)!
                .$value,
            ),
          )
        })`,
      };
    }
    return {
      type: `WPThemed<${one.type}>`,
      expr: `WPThemed(light: ${t("light").expr}, dark: ${
        t("dark").expr
      }, sunlight: ${t("sunlight").expr})`,
    };
  }
  if (axis === "density") {
    const g = swiftValue(
      r.raw.get(contextKey(ctxOf("density", "glove")))!.get(key)!,
    );
    return {
      type: `WPDensityValue<${one.type}>`,
      expr: `WPDensityValue(standard: ${one.expr}, glove: ${g.expr})`,
    };
  }
  return one;
}

function textStyle(node: TreeNode, ios: TokenMap): string {
  const get = (name: string): TransformedToken | undefined => {
    const child = node.children.get(name);
    return child?.key ? ios.get(child.key) : undefined;
  };
  const size = get("size")!;
  const line = get("line")!;
  const weight = get("weight")!;
  const family = get("family")!;
  const original = String((family.original as { $value: unknown }).$value);
  const familyCase = original.replace("{wp.font.", "").replace("}", "");
  const platform = String(get("platformStyle")!.$value);
  const style = TEXT_STYLES[platform];
  if (!style) throw new Error(`Unknown iOS text style ${platform}`);
  const w = WEIGHTS[Number(weight.$value)];
  if (!w) throw new Error(`Unsupported weight ${String(weight.$value)}`);
  const args = [
    `family: .${familyCase}`,
    `size: ${tokenUnit(size.$value)}`,
    `lineHeight: ${tokenUnit(line.$value)}`,
    `weight: ${w}`,
    `width: ${get("width") ? String(get("width")!.$value) : "nil"}`,
    `tracking: ${get("tracking") ? String(get("tracking")!.$value) : "0"}`,
    `uppercase: ${get("transform")?.$value === "uppercase"}`,
    `tabularNumerals: ${get("numeric") !== undefined}`,
    `textStyle: ${style}`,
  ];
  return `WPTextStyle(${args.join(", ")})`;
}

function emitNode(
  r: Resolved,
  node: TreeNode,
  ios: TokenMap,
  indent: string,
  out: string[],
): void {
  for (const [seg, child] of node.children) {
    if (child.key !== undefined) {
      const { type, expr } = swiftToken(r, child.key, ios);
      out.push(
        `${indent}public static let ${propName(seg)}: ${type} = ${expr}`,
      );
    } else if (isTextStyleGroup(child)) {
      out.push(
        `${indent}public static let ${propName(seg)}: WPTextStyle = ${
          textStyle(child, ios)
        }`,
      );
    } else {
      out.push(`${indent}public enum ${groupName(seg)} {`);
      emitNode(r, child, ios, indent + "    ", out);
      out.push(`${indent}}`);
    }
  }
}

const PREAMBLE =
  `// Generated by packages/tokens/scripts/build.ts from src/tokens. Do not edit.
// iOS look, default density. Colours resolve for light, dark and sunlight (04 2.11).
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

public enum WPTheme: String, CaseIterable, Sendable {
    case light, dark, sunlight
}

public enum WPDensity: String, CaseIterable, Sendable {
    case standard, glove
}

/// RGBA colour per theme, as 0xRRGGBBAA.
public struct WPColor: Sendable, Equatable {
    public let light: UInt32
    public let dark: UInt32
    public let sunlight: UInt32

    public init(light: UInt32, dark: UInt32, sunlight: UInt32) {
        self.light = light
        self.dark = dark
        self.sunlight = sunlight
    }

    public init(_ all: UInt32) {
        self.init(light: all, dark: all, sunlight: all)
    }

    public func rgba(for theme: WPTheme) -> UInt32 {
        switch theme {
        case .light: return light
        case .dark: return dark
        case .sunlight: return sunlight
        }
    }

    public func color(for theme: WPTheme) -> Color {
        let v = rgba(for: theme)
        return Color(
            .sRGB,
            red: Double((v >> 24) & 0xFF) / 255,
            green: Double((v >> 16) & 0xFF) / 255,
            blue: Double((v >> 8) & 0xFF) / 255,
            opacity: Double(v & 0xFF) / 255
        )
    }

    #if canImport(UIKit)
    /// Dynamic provider: dark follows the interface style, sunlight follows high contrast.
    public var uiColor: UIColor {
        UIColor { traits in
            let theme: WPTheme = traits.accessibilityContrast == .high
                ? .sunlight
                : (traits.userInterfaceStyle == .dark ? .dark : .light)
            let v = self.rgba(for: theme)
            return UIColor(
                red: CGFloat((v >> 24) & 0xFF) / 255,
                green: CGFloat((v >> 16) & 0xFF) / 255,
                blue: CGFloat((v >> 8) & 0xFF) / 255,
                alpha: CGFloat(v & 0xFF) / 255
            )
        }
    }

    public var color: Color { Color(uiColor: uiColor) }
    #else
    public var color: Color { color(for: .light) }
    #endif
}

public struct WPThemed<Value: Sendable>: Sendable {
    public let light: Value
    public let dark: Value
    public let sunlight: Value

    public func value(for theme: WPTheme) -> Value {
        switch theme {
        case .light: return light
        case .dark: return dark
        case .sunlight: return sunlight
        }
    }
}

public struct WPDensityValue<Value: Sendable>: Sendable {
    public let standard: Value
    public let glove: Value

    public func value(for density: WPDensity) -> Value {
        density == .glove ? glove : standard
    }
}

public struct WPCubicBezier: Sendable, Equatable {
    public let x1: Double, y1: Double, x2: Double, y2: Double

    public init(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) {
        self.x1 = x1
        self.y1 = y1
        self.x2 = x2
        self.y2 = y2
    }
}

public struct WPShadow: Sendable, Equatable {
    public let color: UInt32
    public let x: CGFloat, y: CGFloat, blur: CGFloat, spread: CGFloat
}

public enum WPFontFamily: Sendable {
    case ui, display, diagram, mono

    /// Family name of the bundled face. \`nil\` means the system font.
    public var bundledName: String? {
        switch self {
        case .ui, .mono: return nil
        case .display: return "Archivo"
        case .diagram: return "Roboto"
        }
    }
}

public struct WPTextStyle: Sendable {
    public let family: WPFontFamily
    public let size: CGFloat
    public let lineHeight: CGFloat
    public let weight: Font.Weight
    /// Value for the wdth axis of the display face, if it uses one.
    public let width: Double?
    /// Letter spacing in em.
    public let tracking: Double
    public let uppercase: Bool
    public let tabularNumerals: Bool
    /// iOS text style the role scales with (Dynamic Type).
    public let textStyle: Font.TextStyle

    public var font: Font {
        var f: Font
        switch family {
        case .ui:
            f = .system(textStyle).weight(weight)
        case .mono:
            f = .system(textStyle, design: .monospaced).weight(weight)
        case .display, .diagram:
            f = .custom(family.bundledName ?? "", size: size, relativeTo: textStyle).weight(weight)
        }
        return tabularNumerals ? f.monospacedDigit() : f
    }
}

`;

export function emitSwift(r: Resolved): string {
  const ios = r.raw.get(contextKey(ctxOf("look", "ios")))!;
  const tree = buildTree(r.keys);
  const out: string[] = [PREAMBLE.trimEnd(), "", "public enum WP {"];
  emitNode(r, tree, ios, "    ", out);
  out.push("}", "");
  return out.join("\n");
}
