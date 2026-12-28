// Publishes (or brings up to date) the Monaco fixture map on a local stack:
// its files in the maps store and its version in the database, with the
// manifest the map access signs links for (SRV-16, SCR-08). A stack
// provisioned before then has the version but no manifest and no files, and
// its games say "Map not loaded". Nothing is deleted. Safe to repeat.
//
//   deno task dev:publish-map [--data-dir .local/data] [--blob-dir .local/blobs]
//
// The Monaco map must exist already (a bot game, `seed-game` or an e2e run
// made it), or `--owner <userId>` names who it is for.
import { parseArgs } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { FsBlobStore } from "../../../server/src/drivers/blob.ts";
import { publishMonaco } from "./provision.ts";

const { values } = parseArgs({
  args: Deno.args,
  options: {
    "data-dir": { type: "string", default: ".local/data" },
    "blob-dir": { type: "string", default: ".local/blobs" },
    owner: { type: "string" },
  },
});

const db = new DatabaseSync(`${values["data-dir"]}/main.db`);
try {
  db.exec("PRAGMA busy_timeout = 10000");
  const { mapVersionId } = await publishMonaco({
    db,
    maps: new FsBlobStore(values["blob-dir"]!),
    owner: values.owner,
    now: Temporal.Now.instant(),
  });
  console.log(`published ${mapVersionId}`);
} finally {
  db.close();
}
