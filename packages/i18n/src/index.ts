// @jetlag/i18n: the MF2 runtime that compiled catalogs call, the `:jl:*`
// functions and the `Msg` types (05 §15). Catalogs are compiled by
// `tools/i18n`; the reference runtime for tests is `@jetlag/i18n/reference`.

export type {
  ComputedLength,
  DateTimeOperand,
  Dir,
  DistanceOperand,
  FormatContext,
  Msg,
  MsgFunction,
  MsgParam,
  MsgPart,
  MsgParts,
  MsgRef,
  Options,
  SpeedOperand,
  Val,
} from "./types.ts";
export { MsgError } from "./types.ts";
export {
  implicit,
  integer,
  number,
  offset,
  percent,
  string,
} from "./functions.ts";
export {
  areaIn,
  type AreaUnit,
  formatDatetime,
  formatDistance,
  formatDuration,
  formatSpeed,
  jlDatetime,
  jlDistance,
  jlDuration,
  jlSpeed,
  localeUnits,
  measurementLocale,
} from "./jl.ts";
export { ev, Out, pick, plain } from "./runtime.ts";
export { Catalog, messageFunctionName } from "./catalog.ts";
export type { CatalogModule } from "./catalog.ts";
export { FUNCTIONS } from "./registry.ts";
export type { FunctionSpec, OperandKind, OptionSpec } from "./registry.ts";
