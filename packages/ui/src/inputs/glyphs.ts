// Path data of the control glyphs, on a 24 by 24 grid, drawn as strokes.

export const GLYPH_PATHS = {
  check: "M5 12.5l4.5 4.5L19 7",
  minus: "M6 12h12",
  plus: "M12 6v12M6 12h12",
  chevronDown: "M6 9l6 6 6-6",
  close: "M6 6l12 12M18 6L6 18",
  arrowBack: "M19 12H5M11 6l-6 6 6 6",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20",
  question: "M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17.5v.01",
  alert: "M12 4l9 16H3zM12 10v4M12 17v.01",
} as const;

export type GlyphName = keyof typeof GLYPH_PATHS;
