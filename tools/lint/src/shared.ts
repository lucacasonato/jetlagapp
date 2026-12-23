// Word lists and patterns shared by the `deno lint` plugin (`.ts`, `.tsx`) and
// the ESLint plugin (`.svelte`), so both enforce the same rules. Nothing here
// depends on an AST or a linter.

/**
 * Props and keys that carry text a user reads or hears. Compared lower-cased.
 * Other `aria-*` attributes (ids, enums, booleans) are not text.
 */
export const TEXT_NAMES: ReadonlySet<string> = new Set([
  "label",
  "title",
  "placeholder",
  "alt",
  "text",
  "message",
  "description",
  "heading",
  "caption",
  "subtitle",
  "tooltip",
  "arialabel",
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "accessibilitylabel",
  "accessibilityhint",
]);

/** Functions whose arguments are read out by screen readers. */
export const SPEAKING_CALLS: ReadonlySet<string> = new Set(["announce"]);

/** A string is visible text if it has at least one letter. */
export function hasLetters(text: string): boolean {
  return /\p{L}/u.test(text);
}

/** `#fff`, `#ffffff80` and friends, as a whole value or after a separator. */
export const HEX_COLOUR =
  /(?:^|[\s:,(\[])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i;
/** `rgb(…)`, `oklch(…)`, `color-mix(…)` and friends. */
export const COLOUR_FUNCTION =
  /(?:^|[^\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
/** Colour functions that hold literal colours. `color-mix` of tokens is fine. */
export const LITERAL_COLOUR_FUNCTION =
  /(?:^|[^\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
/** `12px`, `1.5rem`, `100vh`, as a whole value or after a separator. */
export const SIZE_WITH_UNIT =
  /(?:^|[\s:,(\[])(-?(?:\d+\.?\d*|\.\d+))(?:px|rem|em|pt|vh|vw|vmin|vmax|dvh|svh|lvh|cqw|cqh)(?![\w-])/gi;

/** Style props where a bare number is a raw size. Compared lower-cased. */
export const SIZE_PROPS: ReadonlySet<string> = new Set([
  "width",
  "height",
  "minwidth",
  "maxwidth",
  "minheight",
  "maxheight",
  "padding",
  "paddingtop",
  "paddingbottom",
  "paddingleft",
  "paddingright",
  "margin",
  "margintop",
  "marginbottom",
  "marginleft",
  "marginright",
  "gap",
  "rowgap",
  "columngap",
  "top",
  "bottom",
  "left",
  "right",
  "inset",
  "fontsize",
  "lineheight",
  "letterspacing",
  "borderradius",
  "borderwidth",
]);

/** `colour` or `size` if the text holds a raw colour or a raw size. */
export function rawProblem(text: string): "colour" | "size" | undefined {
  if (HEX_COLOUR.test(text) || COLOUR_FUNCTION.test(text)) return "colour";
  for (const match of text.matchAll(SIZE_WITH_UNIT)) {
    if (Number(match[1]) !== 0) return "size";
  }
  return undefined;
}

/** `colour` if CSS text holds a literal colour. Sizes in CSS are allowed. */
export function rawCssColour(text: string): boolean {
  return HEX_COLOUR.test(text) || LITERAL_COLOUR_FUNCTION.test(text);
}

/**
 * Attributes where a literal colour is a raw colour. Other attributes may
 * hold things that look like colours (`href="#fee"`).
 */
export const COLOUR_ATTRIBUTES: ReadonlySet<string> = new Set([
  "color",
  "fill",
  "stroke",
  "stop-color",
  "flood-color",
  "lighting-color",
  "bgcolor",
]);

/**
 * Packages a view module may not import (V2-17, 04 §7.0). Views render from
 * props and report actions through callbacks. Controllers own the client, the
 * bridge and the API.
 */
export const VIEW_FORBIDDEN_PACKAGES: readonly string[] = [
  "@jetlag/client",
  "@jetlag/bridge",
  "@jetlag/api",
];

/** The forbidden package an import specifier points into, if any. */
export function forbiddenViewImport(specifier: string): string | undefined {
  return VIEW_FORBIDDEN_PACKAGES.find((name) =>
    specifier === name || specifier.startsWith(`${name}/`)
  );
}
