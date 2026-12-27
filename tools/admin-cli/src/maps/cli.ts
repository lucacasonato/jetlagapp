// `deno task admin maps import-fixture <name>` (SRV-21): publishes a prebuilt
// map bundle, such as the Monaco fixture, as a public map on a server that has
// no map pipeline or editor yet. The server checks the files, puts them in the
// maps bucket, creates the map and version and audits the call. It needs the
// `maps` scope. Repeating it changes nothing.
//
// A server named `production` (or `prod`) is refused unless `--allow-production`
// is given, and a production server checks the same on its own.
import { parseArgs } from "node:util";
import type { ImportFixtureReport } from "@jetlag/api";
import { type CliDeps, clientFor, reportFailure } from "../common.ts";
import { FIXTURES, isFixture, loadFixtureFiles } from "./fixture.ts";

export const MAPS_USAGE =
  `usage: deno task admin maps import-fixture <name> [options]

commands
  import-fixture  publish a prebuilt map bundle as a public map

fixtures: ${FIXTURES.join(", ")}

options
  --env <name>        local, or any name with JETLAG_ADMIN_URL_<NAME> set
  --url <url>         server URL, https only (http for localhost)
  --owner <email>     the admin who owns the map (default: you). Must be an
                      active admin with that verified address.
  --title <text>      title of the map when it is created
  --dry-run           check everything and say what would happen, change nothing
  --allow-production  needed when the server is production. Ask the product
                      owner first.

Needs the maps scope. Sign in first: deno task admin login --env <name>`;

const isProductionName = (env: string | undefined) =>
  env !== undefined && ["production", "prod"].includes(env.toLowerCase());

/** What a report says, one line per fact. */
export function describe(report: ImportFixtureReport, where: string): string[] {
  const { files } = report;
  const lead = report.dryRun ? "dry run, would have " : "";
  const verb = {
    created: `${lead}created the map`,
    new_version: `${lead}added a new version to the map`,
    unchanged: "nothing to change, this version is published already",
  }[report.outcome];
  return [
    `${report.fixture} on ${where}: ${verb}`,
    `  map      ${report.mapId} (${report.visibility}), owner ${report.ownerId}`,
    `  version  ${report.versionId}, number ${report.number}, ` +
    `${report.stationCount} stations, ${report.warnings} warnings`,
    `  files    ${files.total} (${(files.bytes / 1e6).toFixed(1)} MB): ` +
    `${files.uploaded} ${report.dryRun ? "to upload" : "uploaded"}, ` +
    `${files.present} there already`,
  ];
}

export async function runMaps(
  args: string[],
  deps: CliDeps,
): Promise<number> {
  const [, command, ...rest] = args;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        env: { type: "string" },
        url: { type: "string" },
        owner: { type: "string" },
        title: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        "allow-production": { type: "boolean", default: false },
      },
    });
  } catch {
    deps.err(MAPS_USAGE);
    return 2;
  }
  const { values, positionals } = parsed;
  if (command !== "import-fixture" || positionals.length !== 1) {
    deps.err(MAPS_USAGE);
    return 2;
  }
  const name = positionals[0]!;
  if (!isFixture(name)) {
    deps.err(`error: unknown fixture ${name}. Known: ${FIXTURES.join(", ")}`);
    return 2;
  }
  if (isProductionName(values.env) && !values["allow-production"]) {
    deps.err(
      "error: this is production. Importing a map there needs --allow-production",
    );
    return 1;
  }
  try {
    const client = await clientFor(deps, values);
    if (client === null) return 2;
    const report = await client.importFixture({
      fixture: name,
      dryRun: values["dry-run"],
      allowProduction: values["allow-production"],
      ...(values.owner === undefined ? {} : { owner: values.owner }),
      ...(values.title === undefined ? {} : { title: values.title }),
      ...await loadFixtureFiles(name),
    });
    for (const line of describe(report, values.env ?? "this server")) {
      deps.out(line);
    }
    return 0;
  } catch (error) {
    const code = reportFailure(deps, error);
    if (code !== undefined) return code;
    throw error;
  }
}
