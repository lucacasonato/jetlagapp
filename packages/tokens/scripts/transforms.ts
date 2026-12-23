// Custom Style Dictionary transforms and the CSS transform group.
import StyleDictionary from "style-dictionary";

interface UnitValue {
  value: number;
  unit: string;
}

const isUnitValue = (v: unknown): v is UnitValue =>
  typeof v === "object" && v !== null && "value" in v && "unit" in v;

const numberText = (n: number): string => String(Math.round(n * 10000) / 10000);

StyleDictionary.registerTransform({
  name: "wp/duration/ms",
  type: "value",
  filter: (token) => token.$type === "duration",
  transform: (token) => {
    const v: unknown = token.$value;
    if (!isUnitValue(v)) {
      throw new Error(`Bad duration at ${token.path.join(".")}`);
    }
    return v.unit === "s" ? `${numberText(v.value * 1000)}ms` : `${v.value}ms`;
  },
});

// Type sizes and line heights are rem in CSS so they follow the user's font size.
StyleDictionary.registerTransform({
  name: "wp/type/rem",
  type: "value",
  filter: (token) => token.$type === "dimension" && token.path[1] === "type",
  transform: (token) => {
    const v: unknown = token.$value;
    if (!isUnitValue(v) || v.unit !== "px") {
      throw new Error(`Type dimension must be px at ${token.path.join(".")}`);
    }
    return `${numberText(v.value / 16)}rem`;
  },
});

StyleDictionary.registerTransform({
  name: "wp/angle/css",
  type: "value",
  filter: (token) => token.$type === "angle",
  transform: (token) => {
    const v: unknown = token.$value;
    if (!isUnitValue(v)) {
      throw new Error(`Bad angle at ${token.path.join(".")}`);
    }
    return `${v.value}${v.unit}`;
  },
});

StyleDictionary.registerTransformGroup({
  name: "wp/css",
  transforms: [
    "attribute/cti",
    "name/kebab",
    "wp/duration/ms",
    "wp/angle/css",
    "wp/type/rem",
    "size/rem",
    "color/css",
    "fontFamily/css",
    "cubicBezier/css",
    "shadow/css/shorthand",
  ],
});
