// Puts the e2e unlock bank (`tools/e2e/src/unlock-bank.ts`) into the stack's database and
// switches its editions on, through the same service the admin routes use, so
// the hashes are the server's own. Runs under Deno because the service is the
// server's code and Playwright's Node process has no business loading it.
//
//   deno run --allow-read --allow-write --allow-env tools/simbot/src/seed-bank.ts --data <dir>
//
// Safe to repeat: a second run finds nothing to change.
import { DatabaseSync } from "node:sqlite";
import { zEdition, zImportRow } from "../../../packages/api/src/unlock-bank.ts";
import { EntitlementService } from "../../../server/src/auth/entitlements.ts";
import { UnlockService } from "../../../server/src/auth/unlock.ts";
import { parseConfig } from "../../../server/src/config.ts";
import { bankRows, editions } from "../../e2e/src/unlock-bank.ts";

const systemClock = { now: () => Temporal.Now.instant() };

const at = Deno.args.indexOf("--data");
const dir = at < 0 ? undefined : Deno.args[at + 1];
if (dir === undefined) throw new Error("missing --data");

const ADMIN_USER = "usr_e2e_bank";
const ADMIN = "adm_e2e_bank";
const NOW = "2026-12-01T00:00:00.000Z";

const db = new DatabaseSync(`${dir}/main.db`);
try {
  db.exec("PRAGMA busy_timeout = 10000");
  db.prepare(
    `INSERT OR IGNORE INTO users (id, display_name, locale, default_units, created_at)
     VALUES (?, 'E2E bank', 'en', 'metric', ?)`,
  ).run(ADMIN_USER, NOW);
  db.prepare(
    `INSERT OR IGNORE INTO admin_users (id, user_id, created_at, scopes_json)
     VALUES (?, ?, ?, '["unlock"]')`,
  ).run(ADMIN, ADMIN_USER, NOW);

  // The same fixed key the stack uses when it has none of its own.
  const peppers = parseConfig({ APP_ENV: "local", CLOCK: "sim" }).unlock;
  if (peppers === undefined) throw new Error("the stack has no unlock peppers");
  const service = new UnlockService({
    db,
    clock: systemClock,
    peppers,
    entitlements: new EntitlementService({ db, clock: systemClock }),
  });

  const all = bankRows();
  for (const raw of editions()) {
    const edition = zEdition.parse(raw);
    const rows = all.filter((row) => row.edition === edition.id).map((row) =>
      zImportRow.parse(row)
    );
    await service.importBank(ADMIN, { edition, rows, dryRun: false });
    service.setEdition(ADMIN, edition.id, true);
  }
} finally {
  db.close();
}
