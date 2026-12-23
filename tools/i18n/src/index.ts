// @jetlag/i18n-tools: catalog tooling. The MF2 compiler (I18N-01), catalog
// lint, review status, usage checks, the release gate and pseudo-locales
// (I18N-02). The CLI is `main.ts`.

export { CatalogError, compileCatalog, exportName } from "./compile.ts";
export type { CompileOptions, Problem } from "./compile.ts";
export { loadCatalogDir, serializeReview } from "./catalog.ts";
export type {
  CatalogDir,
  Diagnostic,
  Entry,
  ReviewEntry,
  ReviewFile,
} from "./catalog.ts";
export { lintCatalog, MARKUP } from "./lint.ts";
export { approve, messageHash, prune, statusOf } from "./review.ts";
export { checkUsage, scanSources } from "./usage.ts";
export { formatDiagnostic, runChecks } from "./check.ts";
export type { CheckOptions, CheckResult } from "./check.ts";
export {
  isPseudoLocale,
  PSEUDO_LOCALES,
  pseudoCatalog,
  pseudoMessage,
} from "./pseudo.ts";
export { buildCatalogs } from "./build.ts";
export {
  analyzeNative,
  generateNative,
  INFO_PLIST_KEYS,
  NativeError,
} from "./native.ts";
export type { GeneratedFiles, NativeMessage } from "./native.ts";
