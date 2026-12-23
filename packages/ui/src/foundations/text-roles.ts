// Semantic type roles (04 §2.3) and tones. The role styles are in `Text`, in
// the same order as the tokens.

export const TEXT_ROLES = [
  "display",
  "title1",
  "title2",
  "title3",
  "headline",
  "body",
  "bodyStrong",
  "callout",
  "footnote",
  "caption",
  "label",
  "button",
  "cardTitle",
  "cardBody",
  "banner",
  "diagramTitle",
  "diagramLabel",
  "timerXl",
  "timerL",
  "timerM",
  "timerS",
  "code",
] as const;

export type TextRole = (typeof TEXT_ROLES)[number];

/** Roles whose tokens ask for uppercase (display faces). */
export const UPPERCASE_ROLES: ReadonlySet<TextRole> = new Set<TextRole>([
  "display",
  "cardTitle",
  "banner",
  "diagramTitle",
  "diagramLabel",
]);

export const TEXT_TONES = [
  "primary",
  "secondary",
  "tertiary",
  "inverse",
  "accent",
  "success",
  "warning",
  "danger",
  "inherit",
] as const;

export type TextTone = (typeof TEXT_TONES)[number];

export const HEADING_LEVELS = [1, 2, 3, 4] as const;
export type HeadingLevel = (typeof HEADING_LEVELS)[number];

/** The type role of each heading level (04 §5.1). */
export const HEADING_ROLES = {
  1: "title1",
  2: "title2",
  3: "title3",
  4: "headline",
} as const satisfies Record<HeadingLevel, TextRole>;
