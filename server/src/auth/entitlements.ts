// Entitlements (05 §6.7): which products a user has. The authenticator reads
// them on every request, and the policy layer checks the `entitlement` of a
// route against them. The checks for starting a game and enabling the
// expansion are pure functions, ready for SRV-06.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import {
  type Entitlement,
  type EntitlementGrant,
  ENTITLEMENTS,
} from "@jetlag/api";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import { securityAudit } from "./audit.ts";

export type EntitlementSource = EntitlementGrant["source"];

interface EntitlementRow {
  product_id: string;
  source: EntitlementSource;
  granted_at: string;
}

/**
 * Gives a user a product. Does nothing if they already have it, active or
 * revoked: bringing a revoked product back is an admin decision (`grant`).
 * Returns whether a row was added.
 */
export function insertEntitlement(
  db: DatabaseSync,
  userId: string,
  product: Entitlement,
  source: EntitlementSource,
  at: Temporal.Instant,
): boolean {
  const result = db.prepare(
    `INSERT INTO entitlements (user_id, product_id, source, granted_at)
     VALUES (?, ?, ?, ?) ON CONFLICT (user_id, product_id) DO NOTHING`,
  ).run(userId, product, source, instantToDb(at));
  return result.changes > 0;
}

export class EntitlementService {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;

  constructor(options: { db: DatabaseSync; clock: Clock; logger?: Logger }) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
  }

  /** The products a user has now, for the principal of a request. */
  products(userId: string): Entitlement[] {
    const rows = this.#db.prepare(
      `SELECT product_id FROM entitlements
       WHERE user_id = ? AND revoked_at IS NULL ORDER BY product_id`,
    ).all(userId) as { product_id: string }[];
    return rows.map((r) => r.product_id).filter(isEntitlement);
  }

  list(userId: string): EntitlementGrant[] {
    const rows = this.#db.prepare(
      `SELECT product_id, source, granted_at FROM entitlements
       WHERE user_id = ? AND revoked_at IS NULL ORDER BY granted_at, product_id`,
    ).all(userId) as unknown as EntitlementRow[];
    return rows.filter((r) => isEntitlement(r.product_id)).map((r) => ({
      product: r.product_id as Entitlement,
      source: r.source,
      grantedAt: instantFromDb(r.granted_at),
    }));
  }

  /** `revoked` if the user has the product but an admin revoked it. */
  state(userId: string, product: Entitlement): "none" | "active" | "revoked" {
    const row = this.#db.prepare(
      "SELECT revoked_at FROM entitlements WHERE user_id = ? AND product_id = ?",
    ).get(userId, product) as { revoked_at: string | null } | undefined;
    if (row === undefined) return "none";
    return row.revoked_at === null ? "active" : "revoked";
  }

  /**
   * Admin or promo grant. Also restores a revoked product. The audit row has
   * the reason, which must not hold personal data.
   */
  grant(
    userId: string,
    product: Entitlement,
    source: "admin" | "promo",
    reason: string,
  ): void {
    const now = this.#clock.now();
    transaction(this.#db, () => {
      this.#db.prepare(
        `INSERT INTO entitlements (user_id, product_id, source, granted_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, product_id) DO UPDATE
         SET source = excluded.source, granted_at = excluded.granted_at,
             revoked_at = NULL`,
      ).run(userId, product, source, instantToDb(now));
      securityAudit(this.#db, now, {
        userId,
        kind: "entitlement.granted",
        details: { product, source, reason },
      });
    });
    this.#logger?.info("entitlement.changed", {
      userId,
      product,
      source,
      change: "granted",
    });
  }

  /** Games that already run are not affected (05 §6.7). */
  revoke(userId: string, product: Entitlement, reason: string): boolean {
    const now = this.#clock.now();
    const changed = transaction(this.#db, () => {
      const result = this.#db.prepare(
        `UPDATE entitlements SET revoked_at = ?
         WHERE user_id = ? AND product_id = ? AND revoked_at IS NULL`,
      ).run(instantToDb(now), userId, product);
      if (result.changes === 0) return false;
      securityAudit(this.#db, now, {
        userId,
        kind: "entitlement.revoked",
        details: { product, reason },
      });
      return true;
    });
    if (changed) {
      this.#logger?.info("entitlement.changed", {
        userId,
        product,
        change: "revoked",
      });
    }
    return changed;
  }
}

function isEntitlement(value: string): value is Entitlement {
  return (ENTITLEMENTS as readonly string[]).includes(value);
}

// --- Checks for rooms (05 §6.7). SRV-06 calls these when it starts a game. ---

export type MissingProduct = Entitlement;

export interface StartCheck {
  ok: boolean;
  /** Products no member has, for the readiness row of the lobby. */
  missing: MissingProduct[];
}

/**
 * `rooms:start` needs at least one member with `base`. Turning on expansion
 * cards needs at least one member with `exp1`. Each member is the list of
 * products of one person. Run again at start, so a revoked product is seen.
 */
export function checkRoomStart(
  members: readonly (readonly Entitlement[])[],
  options: { expansion: boolean },
): StartCheck {
  const missing: MissingProduct[] = [];
  if (!members.some((m) => m.includes("base"))) missing.push("base");
  if (options.expansion && !members.some((m) => m.includes("exp1"))) {
    missing.push("exp1");
  }
  return { ok: missing.length === 0, missing };
}

/** Can this room turn on expansion cards now? */
export function canEnableExpansion(
  members: readonly (readonly Entitlement[])[],
): boolean {
  return members.some((m) => m.includes("exp1"));
}
