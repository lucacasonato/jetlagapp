// The CI check and the release gate (05 §15.6, §15.7).
//
// Normal mode (staging, pull requests): lint, unused and missing keys. Drafts
// are allowed. Release mode (`web-v*`, `server-v*`, store builds) also fails
// for every reachable message that is not reviewed.

import { type CatalogDir, type Diagnostic, loadCatalogDir } from "./catalog.ts";
import { lintCatalog } from "./lint.ts";
import { REASON_TEXT, statusOf } from "./review.ts";
import {
  checkUsage,
  KNOWN_AREAS,
  loadDynamic,
  loadKeyList,
  scanSources,
} from "./usage.ts";

export interface CheckOptions {
  /** Catalog directories, such as `messages/en` and `content/en`. */
  readonly dirs: readonly string[];
  /** Source roots to scan for key use. */
  readonly sources: readonly string[];
  /** Key list files from build steps (server, native, tree-shaken bundles). */
  readonly keyLists?: readonly string[];
  /**
   * Keys of game content that are reached by catalog ID at run time, derived
   * from the rules catalogs. Only keys that are also in a loaded catalog count.
   */
  readonly contentKeys?: ReadonlySet<string>;
  /** Release mode: unreviewed reachable messages are errors. */
  readonly release: boolean;
}

export interface CheckResult {
  readonly diagnostics: readonly Diagnostic[];
  readonly catalogs: readonly CatalogDir[];
  readonly counts: {
    readonly messages: number;
    readonly reviewed: number;
    readonly draft: number;
  };
  readonly ok: boolean;
}

export async function runChecks(options: CheckOptions): Promise<CheckResult> {
  const catalogs: CatalogDir[] = [];
  for (const dir of options.dirs) catalogs.push(await loadCatalogDir(dir));

  const diagnostics: Diagnostic[] = [];
  for (const catalog of catalogs) diagnostics.push(...lintCatalog(catalog));

  const keys = new Map<string, { file: string; line: number }>();
  for (const catalog of catalogs) {
    for (const e of catalog.entries) {
      keys.set(e.key, { file: e.file, line: e.line });
    }
  }
  const areas = new Set([
    ...KNOWN_AREAS,
    ...[...keys.keys()].map((k) => k.slice(0, k.indexOf("."))),
  ]);
  const scan = await scanSources(options.sources, new Set(keys.keys()), areas);
  const dynamic = (await Promise.all(options.dirs.map(loadDynamic))).flat();
  const listed = new Map<string, string>();
  for (const file of options.keyLists ?? []) {
    for (const key of await loadKeyList(file)) listed.set(key, file);
  }
  for (const key of options.contentKeys ?? []) {
    if (keys.has(key) && !listed.has(key)) listed.set(key, "catalog");
  }
  // The native generator puts every `native` message into the shell projects.
  for (const catalog of catalogs) {
    for (const e of catalog.entries) {
      if (e.area === "native" && !listed.has(e.key)) {
        listed.set(e.key, "native build");
      }
    }
  }
  const usage = checkUsage({ keys, scan, dynamic, listed });
  diagnostics.push(...usage.diagnostics);

  let reviewed = 0;
  let draft = 0;
  for (const catalog of catalogs) {
    for (const entry of catalog.entries) {
      if (typeof entry.source !== "string") continue;
      const status = statusOf(entry.source, catalog.review[entry.key]);
      if (status.status === "reviewed") {
        reviewed++;
        continue;
      }
      draft++;
      if (options.release && usage.reachable.has(entry.key)) {
        diagnostics.push({
          severity: "error",
          rule: "unreviewed",
          file: entry.file,
          line: entry.line,
          key: entry.key,
          message: `reachable message is a draft (${
            REASON_TEXT[status.reason]
          })`,
        });
      }
    }
  }

  return {
    diagnostics,
    catalogs,
    counts: { messages: reviewed + draft, reviewed, draft },
    ok: !diagnostics.some((d) => d.severity === "error"),
  };
}

export function formatDiagnostic(d: Diagnostic): string {
  const where = d.line !== undefined ? `${d.file}:${d.line}` : d.file;
  const key = d.key !== undefined ? ` ${d.key}:` : "";
  return `${where}: ${d.severity} [${d.rule}]${key} ${d.message}`;
}
