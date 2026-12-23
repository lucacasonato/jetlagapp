// `deno task admin unlock validate|diff|import|retire|activate` (05 §6.6).
//
//   validate  checks the files on this machine. Nothing is sent.
//   diff      validates, then asks the server what an import would change.
//   import    validates, shows the diff, and applies it with --yes.
//   retire    takes entries out of use. With --whole, switches the edition off.
//   activate  puts retired entries back. With --whole, switches the edition on.
//
// Admin auth is a bearer token in JETLAG_ADMIN_TOKEN until the device-code
// flow of the admin task exists.
import { parseArgs } from "node:util";
import type { ImportReport, Position } from "@jetlag/api";
import { AdminApiError, AdminClient, assertSecureUrl } from "./client.ts";
import { checkLocally, describeBankIssue, type LocalCheck } from "./check.ts";
import {
  type BankFormat,
  decodeUtf8,
  formatOf,
  parsePositions,
} from "./files.ts";

export interface CliDeps {
  env(name: string): string | undefined;
  readFile(path: string): Promise<Uint8Array>;
  fetch?: typeof fetch;
  out(line: string): void;
  err(line: string): void;
}

const USAGE =
  `usage: deno task admin unlock <command> --edition <id> [options] [file]

commands
  validate   check the bank file and editions.json on this machine
  diff       validate, then show what the server would change
  import     validate, show the diff, apply it with --yes
  retire     retire the entries listed in the file (--whole: switch the edition off)
  activate   reactivate the entries listed in the file (--whole: switch the edition on)

options
  --edition <id>    edition to work on (required)
  --editions <path> editions.json (default: editions.json)
  --env <name>      local, or any name with JETLAG_ADMIN_URL_<NAME> set
  --url <url>       server URL, https only (http for localhost)
  --yes             apply an import
  --reason <text>   reason for retire
  --whole           retire and activate act on the edition, not on entries

The admin token is read from JETLAG_ADMIN_TOKEN.`;

const MAX_LISTED = 50;

const position = (p: Position) =>
  `${p.component} p${p.page} l${p.line} w${p.word}`;

function listPositions(
  out: CliDeps["out"],
  label: string,
  items: readonly Position[],
): void {
  if (items.length === 0) return;
  out(`  ${label}:`);
  for (const p of items.slice(0, MAX_LISTED)) out(`    ${position(p)}`);
  if (items.length > MAX_LISTED) {
    out(`    ... and ${items.length - MAX_LISTED} more`);
  }
}

function printReport(
  deps: CliDeps,
  report: ImportReport,
  file: string,
  fileLines: readonly number[],
): void {
  const { counts } = report;
  deps.out(
    `${report.editionId}: ${counts.added} added, ${counts.changed} changed, ` +
      `${counts.retired} retired, ${counts.reactivated} reactivated, ` +
      `${counts.unchanged} unchanged` +
      (report.dryRun ? " (nothing written)" : ""),
  );
  if (report.editionCreated) deps.out("  new edition, starts switched off");
  if (report.editionChanged) deps.out("  edition details changed");
  listPositions(deps.out, "added", report.added);
  listPositions(deps.out, "changed", report.changed);
  listPositions(deps.out, "retired", report.retired);
  listPositions(deps.out, "reactivated", report.reactivated);
  deps.out(
    `  ${report.activeEntries} active entries, ${report.minActiveEntries} needed`,
  );
  for (const issue of report.issues) {
    deps.out(describeBankIssue(file, issue, fileLines));
  }
}

function serverUrl(
  deps: CliDeps,
  values: { env?: string | undefined; url?: string | undefined },
): string | null {
  if (values.url !== undefined) return values.url;
  const env = values.env ?? "local";
  if (env === "local") return "https://localhost:8443";
  return deps.env(
    `JETLAG_ADMIN_URL_${env.toUpperCase().replace(/\W/g, "_")}`,
  ) ??
    null;
}

async function readText(deps: CliDeps, path: string): Promise<string> {
  return decodeUtf8(await deps.readFile(path));
}

export async function run(args: string[], deps: CliDeps): Promise<number> {
  const [group, command, ...rest] = args;
  if (group !== "unlock" || command === undefined) {
    deps.err(USAGE);
    return 2;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        edition: { type: "string" },
        editions: { type: "string", default: "editions.json" },
        env: { type: "string" },
        url: { type: "string" },
        yes: { type: "boolean", default: false },
        reason: { type: "string" },
        whole: { type: "boolean", default: false },
      },
    });
  } catch {
    deps.err(USAGE);
    return 2;
  }
  const { values, positionals } = parsed;
  const editionId = values.edition;
  const file = positionals[0];
  if (editionId === undefined) {
    deps.err("error: --edition is required");
    return 2;
  }
  if (!["validate", "diff", "import", "retire", "activate"].includes(command)) {
    deps.err(USAGE);
    return 2;
  }

  let format: BankFormat | null = null;
  const needsFile = !(
    (command === "retire" || command === "activate") && values.whole
  );
  if (needsFile) {
    if (file === undefined) {
      deps.err("error: a file is required");
      return 2;
    }
    format = formatOf(file);
    if (format === null) {
      deps.err("error: the file must be .csv or .jsonl");
      return 2;
    }
  }

  try {
    if (command === "validate" || command === "diff" || command === "import") {
      const check = await checkFiles(deps, {
        editionId,
        editionsPath: values.editions,
        bankPath: file!,
        format: format!,
      });
      for (const line of check.messages) deps.err(line);
      deps.out(
        `${check.errors} errors, ${check.warnings} warnings, ` +
          `${check.validation?.activeEntries ?? 0} active entries`,
      );
      if (check.errors > 0 || check.edition === null) return 1;
      if (command === "validate") return 0;

      const client = clientFor(deps, values);
      if (client === null) return 2;
      const preview = await client.importBank(check.edition, check.rows, true);
      printReport(deps, preview, file!, check.fileLines);
      if (command === "diff") return 0;
      if (!values.yes) {
        deps.err("not applied. Read the diff, then run again with --yes.");
        return 2;
      }
      const applied = await client.importBank(check.edition, check.rows, false);
      deps.out(`imported as ${applied.importId}`);
      if (applied.activeEntries < applied.minActiveEntries) {
        deps.out("the edition cannot be switched on yet: too few entries");
      }
      return 0;
    }

    // retire, activate
    const client = clientFor(deps, values);
    if (client === null) return 2;
    const active = command === "activate";
    if (values.whole) {
      const state = await client.setEdition(editionId, active);
      deps.out(
        `${state.editionId} is ${state.active ? "on" : "off"} ` +
          `(${state.activeEntries} active entries)`,
      );
      return 0;
    }
    const entries = parsePositions(await readText(deps, file!), format!);
    for (const issue of entries.issues) {
      deps.err(
        `error ${file}:${issue.line ?? 0}: ${issue.code} (${issue.field})`,
      );
    }
    if (entries.issues.length > 0 || entries.rows.length === 0) return 1;
    if (active) {
      const result = await client.activate(editionId, entries.rows);
      deps.out(`${result.changed} entries activated`);
    } else {
      if (values.reason === undefined || values.reason.trim() === "") {
        deps.err("error: --reason is required for retire");
        return 2;
      }
      const result = await client.retire(
        editionId,
        entries.rows,
        values.reason,
      );
      deps.out(`${result.changed} entries retired`);
    }
    return 0;
  } catch (error) {
    if (error instanceof AdminApiError) {
      const params = Object.entries(error.params).map(([k, v]) => `${k}=${v}`)
        .join(" ");
      deps.err(
        `error: ${error.code} (HTTP ${error.status})${
          params === "" ? "" : ` ${params}`
        }`,
      );
      return 1;
    }
    if (error instanceof Error && error.message === "url.insecure") {
      deps.err("error: the server URL must be https");
      return 1;
    }
    if (error instanceof Deno.errors.NotFound) {
      deps.err("error: file not found");
      return 1;
    }
    if (error instanceof TypeError) {
      // Invalid UTF-8 and failed connections both land here. The message of a
      // fetch failure can hold the URL, which is fine, but never the body.
      deps.err(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function checkFiles(
  deps: CliDeps,
  input: {
    editionId: string;
    editionsPath: string;
    bankPath: string;
    format: BankFormat;
  },
): Promise<LocalCheck> {
  return checkLocally({
    editionId: input.editionId,
    editionsPath: input.editionsPath,
    editionsText: await readText(deps, input.editionsPath),
    bankPath: input.bankPath,
    bankText: await readText(deps, input.bankPath),
    format: input.format,
  });
}

function clientFor(
  deps: CliDeps,
  values: { env?: string | undefined; url?: string | undefined },
): AdminClient | null {
  const token = deps.env("JETLAG_ADMIN_TOKEN");
  if (token === undefined || token === "") {
    deps.err("error: set JETLAG_ADMIN_TOKEN");
    return null;
  }
  const url = serverUrl(deps, values);
  if (url === null) {
    deps.err(
      `error: no server URL. Pass --url, or set JETLAG_ADMIN_URL_${
        (values.env ?? "").toUpperCase()
      }`,
    );
    return null;
  }
  assertSecureUrl(url);
  return new AdminClient({
    baseUrl: url,
    token,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
  });
}
