// `jetlag-server admin grant|disable|list`: the operator's way to create and
// remove admins (05 §6.6). It runs on the machine that holds the database,
// next to the running server, and writes through the same service the API
// uses, so every change is audited. There is no API route for it on purpose:
// the first admin cannot approve anything yet, and a stolen admin session
// must not be able to mint more admins.
//
//   jetlag-server admin grant --email <address> --scopes unlock,deploy [--create]
//   jetlag-server admin approve --email <address> --code ABCD-EFGH
//   jetlag-server admin disable --email <address>
//   jetlag-server admin list
//
// The data directory is `--data-dir`, or `DATA_DIR`, or `.local/data`.
import { parseArgs } from "node:util";
import { type Clock, systemClock } from "@jetlag/time";
import { ADMIN_SCOPES } from "@jetlag/api";
import { AccountService } from "./auth/accounts.ts";
import { AdminError, AdminService } from "./auth/admin.ts";
import { SessionService } from "./auth/sessions.ts";
import { MigrationError } from "./db/migrate.ts";
import { openMigrated } from "./db/open.ts";
import { mainMigrations } from "./db/migrations.ts";
import type { DatabaseSync } from "node:sqlite";

export interface AdminOpsDeps {
  env(name: string): string | undefined;
  out(line: string): void;
  err(line: string): void;
  /** Opens `main.db` of a data directory, migrated. Tests pass their own. */
  openMain?(dir: string): DatabaseSync;
  clock?: Clock;
}

const USAGE = `usage: jetlag-server admin <command> [options]

commands
  grant    --email <address> --scopes <list> [--create]
                                               make a user an admin, or change the scopes
  approve  --email <address> --code <code>     approve the code that the CLI shows, as this admin
  disable  --email <address>                   switch an admin off and end its sessions
  list                                         show all admins

options
  --data-dir <path>   where main.db is (default: DATA_DIR, else .local/data)

scopes: ${ADMIN_SCOPES.join(", ")} (comma separated)
The user must have signed in once, so that the address is verified. With
--create the account is made for an address that has not signed in yet; you
vouch for the address. approve is for when the admin cannot sign in to the app
or web to approve the code.`;

function openMainDb(dir: string): DatabaseSync {
  return openMigrated(`${dir}/main.db`, mainMigrations).db;
}

function adminMessage(error: AdminError): string {
  switch (error.code) {
    case "scopes_invalid":
      return `error: scopes must be a list of: ${ADMIN_SCOPES.join(", ")}`;
    case "email_invalid":
      return "error: that is not an email address";
    case "user_not_found":
      return "error: no signed-in user has that verified address. " +
        "They must sign in once first, or pass --create.";
    case "not_admin":
      return "error: no active admin has that address";
    case "device_code_invalid":
      return "error: that code does not exist or was used";
    case "device_expired":
      return "error: that code has expired. Run login again";
    default:
      return `error: ${error.code}`;
  }
}

/** Returns the exit code. */
export async function runAdminOps(
  args: string[],
  deps: AdminOpsDeps,
): Promise<number> {
  const [command, ...rest] = args;
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        email: { type: "string" },
        scopes: { type: "string" },
        code: { type: "string" },
        create: { type: "boolean", default: false },
        "data-dir": { type: "string" },
      },
      allowPositionals: false,
    }));
  } catch {
    deps.err(USAGE);
    return 2;
  }
  if (
    command !== "grant" && command !== "disable" && command !== "list" &&
    command !== "approve"
  ) {
    deps.err(USAGE);
    return 2;
  }
  if (command !== "list" && values.email === undefined) {
    deps.err(USAGE);
    return 2;
  }
  if (command === "grant" && values.scopes === undefined) {
    deps.err(USAGE);
    return 2;
  }
  if (command === "approve" && values.code === undefined) {
    deps.err(USAGE);
    return 2;
  }

  const dir = values["data-dir"] ?? deps.env("DATA_DIR") ?? ".local/data";
  let db: DatabaseSync;
  try {
    db = (deps.openMain ?? openMainDb)(dir);
  } catch (error) {
    if (error instanceof MigrationError) {
      deps.err(`error: ${error.code}`);
    } else {
      deps.err(`error: cannot open the database in ${dir}`);
    }
    return 1;
  }
  try {
    const clock = deps.clock ?? systemClock;
    const sessions = new SessionService({ db, clock });
    const accounts = new AccountService({ db, clock });
    const admin = new AdminService({ db, clock, sessions, accounts });
    if (command === "list") {
      const admins = admin.list();
      if (admins.length === 0) deps.out("no admins");
      for (const a of admins) {
        deps.out(
          `${a.adminId} user ${a.userId} ${
            a.disabledAt === null ? "active" : "disabled"
          } ${a.scopes.join(",")}`,
        );
      }
      return 0;
    }
    if (command === "disable") {
      const done = admin.disable(values.email!);
      deps.out(done ? "admin disabled" : "no active admin with that address");
      return done ? 0 : 1;
    }
    if (command === "approve") {
      await admin.approveAsOperator(values.email!, values.code!);
      deps.out("code approved. The CLI gets its session on its next poll.");
      return 0;
    }
    const scopes = values.scopes!.split(",").map((s) => s.trim());
    const granted = admin.grant(values.email!, scopes, {
      create: values.create === true,
    });
    deps.out(
      `${granted.adminId} user ${granted.userId} active ${
        granted.scopes.join(",")
      }`,
    );
    return 0;
  } catch (error) {
    if (error instanceof AdminError) {
      deps.err(adminMessage(error));
      return 1;
    }
    throw error;
  } finally {
    if (deps.openMain === undefined) db.close();
  }
}
