// Unlock verification (05 §6): importing the bank, issuing challenges, checking
// answers, and the limits around them. Answers exist in plaintext only in the
// memory of one request. The database holds keyed hashes (`pepper.ts`).
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import {
  type BankEntry,
  type Edition,
  type Entitlement,
  type EntryStats,
  type ImportReport,
  type ImportRow,
  normalizeAnswer,
  type Position,
  positionKey,
  type ProblemCode,
  profileFor,
  validateBank,
} from "@jetlag/api";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { UnlockPeppers } from "../config.ts";
import type { Logger } from "../log.ts";
import { adminAudit, adminIdOf, securityAudit } from "./audit.ts";
import { type EntitlementService, insertEntitlement } from "./entitlements.ts";
import { PepperSet } from "./pepper.ts";
import { constantTimeEqual, newId } from "./tokens.ts";

export interface UnlockLimits {
  /** Wrong answers before a cooldown starts. */
  cooldownAfter: number;
  cooldown: Temporal.Duration;
  /** Wrong answers within `window` before the lockout. */
  lockoutAfter: number;
  lockout: Temporal.Duration;
  window: Temporal.Duration;
  /** Attempts per IP prefix in `window`. Answers and skips both count. */
  ipAttempts: number;
  skipsPerDay: number;
  challengeTtl: Temporal.Duration;
}

/** The limits of 05 §6.5. */
export const LIMITS: Readonly<UnlockLimits> = {
  /** Wrong answers before a cooldown starts. */
  cooldownAfter: 3,
  cooldown: Temporal.Duration.from({ minutes: 15 }),
  /** Wrong answers within `window` before the lockout. */
  lockoutAfter: 6,
  lockout: Temporal.Duration.from({ hours: 24 }),
  window: Temporal.Duration.from({ hours: 24 }),
  /** Attempts per IP prefix in `window`. Answers and skips both count. */
  ipAttempts: 30,
  skipsPerDay: 3,
  challengeTtl: Temporal.Duration.from({ minutes: 15 }),
};

/** An entry is an auto-retire candidate above these. */
const ANOMALY = { minAnswered: 10, floor: 0.8, margin: 0.25 } as const;

export type UnlockProblemCode = Extract<ProblemCode, `unlock.${string}`>;

/** A refusal the routes turn into a problem. `params` end up in the response. */
export class UnlockError extends Error {
  constructor(
    readonly code: UnlockProblemCode,
    readonly params: Record<string, string | number | boolean> = {},
  ) {
    super(code);
    this.name = "UnlockError";
  }
}

export interface UnlockClient {
  /** `ipPrefix(...)` of `auth/ip.ts`, or `"unknown"`. */
  ipPrefix: string;
}

export interface Challenge {
  challengeId: string;
  prompt: {
    component: string;
    page: number;
    line: number;
    word: number;
    lineRule: string;
  };
  expiresAt: Temporal.Instant;
  skipsRemaining: number;
}

export interface Blocks {
  cooldownUntil: Temporal.Instant | null;
  lockedUntil: Temporal.Instant | null;
}

export interface UnlockStatus extends Blocks {
  skipsRemaining: number;
}

export interface AnswerResult extends Blocks {
  ok: boolean;
}

export interface EditionSummary {
  id: string;
  product: Entitlement;
  language: string;
  printRunLabel: string | null;
  coverImage: string | null;
  unlocked: boolean;
}

interface EditionRow {
  id: string;
  product_id: Entitlement;
  language: string;
  print_run_label: string | null;
  isbn: string | null;
  cover_media_ref: string | null;
  line_rules_json: string;
  active: number;
  min_active_entries: number;
}

interface BankRow {
  id: string;
  component: string;
  page: number;
  line: number;
  word_index: number;
  answer_hmac: string;
  alt_answer_hmacs_json: string;
  profile_version: number;
  pepper_kid: string;
  source_row_hash: string;
  active: number;
}

interface IssuedRow {
  id: string;
  bank_id: string;
  expires_at: string;
  result: string | null;
  edition_id: string;
  component: string;
  page: number;
  line: number;
  word_index: number;
  answer_hmac: string;
  alt_answer_hmacs_json: string;
  profile_version: number;
  pepper_kid: string;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${
      Object.keys(value).sort().map((k) =>
        `${JSON.stringify(k)}:${
          stableJson((value as Record<string, unknown>)[k])
        }`
      ).join(",")
    }}`;
  }
  return JSON.stringify(value);
}

/** Uniform random integer in `[0, n)`. */
function randomIndex(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer); while (buffer[0]! >= limit);
  return buffer[0]! % n;
}

function positionOf(row: BankRow): Position {
  return {
    component: row.component,
    page: row.page,
    line: row.line,
    word: row.word_index,
  };
}

export class UnlockService {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #peppers: PepperSet;
  readonly #entitlements: EntitlementService;

  constructor(options: {
    db: DatabaseSync;
    clock: Clock;
    peppers: UnlockPeppers;
    entitlements: EntitlementService;
    logger?: Logger;
  }) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#peppers = new PepperSet(options.peppers);
    this.#entitlements = options.entitlements;
  }

  // --- limits ---

  /** The cooldown and lockout that apply to a user now. */
  blocks(userId: string, now: Temporal.Instant = this.#clock.now()): Blocks {
    const rows = this.#db.prepare(
      `SELECT at FROM unlock_attempts
       WHERE user_id = ? AND kind = 'answer' AND ok = 0 AND at > ?
       ORDER BY at`,
    ).all(
      userId,
      instantToDb(now.subtract(LIMITS.window).subtract(LIMITS.window)),
    ) as { at: string }[];
    const wrong = rows.map((r) => instantFromDb(r.at));

    // Every third wrong answer within a day starts a cooldown.
    let streak: Temporal.Instant[] = [];
    let cooldown: Temporal.Instant | null = null;
    for (const at of wrong) {
      if (cooldown !== null && Temporal.Instant.compare(at, cooldown) < 0) {
        continue;
      }
      const from = at.subtract(LIMITS.window);
      streak = streak.filter((t) => Temporal.Instant.compare(t, from) > 0);
      streak.push(at);
      if (streak.length === LIMITS.cooldownAfter) {
        cooldown = at.add(LIMITS.cooldown);
        streak = [];
      }
    }

    let lock: Temporal.Instant | null = null;
    for (let i = LIMITS.lockoutAfter - 1; i < wrong.length; i++) {
      const span = wrong[i]!.since(wrong[i - (LIMITS.lockoutAfter - 1)]!);
      if (Temporal.Duration.compare(span, LIMITS.window) <= 0) {
        lock = wrong[i]!.add(LIMITS.lockout);
      }
    }
    const active = (t: Temporal.Instant | null) =>
      t !== null && Temporal.Instant.compare(t, now) > 0 ? t : null;
    return { cooldownUntil: active(cooldown), lockedUntil: active(lock) };
  }

  #skipsUsed(userId: string, now: Temporal.Instant): number {
    const row = this.#db.prepare(
      `SELECT COUNT(*) AS n FROM unlock_attempts
       WHERE user_id = ? AND kind = 'skip' AND at > ?`,
    ).get(userId, instantToDb(now.subtract(LIMITS.window))) as { n: number };
    return row.n;
  }

  status(userId: string): UnlockStatus {
    const now = this.#clock.now();
    return {
      ...this.blocks(userId, now),
      skipsRemaining: Math.max(
        0,
        LIMITS.skipsPerDay - this.#skipsUsed(userId, now),
      ),
    };
  }

  /** Throws if the user or their network may not try right now. */
  #assertMayTry(userId: string, client: UnlockClient, now: Temporal.Instant) {
    const blocks = this.blocks(userId, now);
    if (blocks.lockedUntil !== null) {
      this.#logger?.info("unlock.blocked", { userId, reason: "locked_out" });
      throw new UnlockError("unlock.locked_out", {
        until: instantToDb(blocks.lockedUntil),
      });
    }
    if (blocks.cooldownUntil !== null) {
      this.#logger?.info("unlock.blocked", { userId, reason: "cooldown" });
      throw new UnlockError("unlock.cooldown", {
        until: instantToDb(blocks.cooldownUntil),
      });
    }
    const row = this.#db.prepare(
      `SELECT COUNT(*) AS n FROM unlock_attempts WHERE ip_prefix = ? AND at > ?`,
    ).get(
      client.ipPrefix,
      instantToDb(now.subtract(LIMITS.window)),
    ) as { n: number };
    if (row.n >= LIMITS.ipAttempts) {
      this.#logger?.info("unlock.blocked", { userId, reason: "ip_limit" });
      throw new UnlockError("unlock.attempt_limit");
    }
  }

  // --- the user side ---

  #edition(id: string): EditionRow | undefined {
    return this.#db.prepare("SELECT * FROM editions WHERE id = ?").get(id) as
      | EditionRow
      | undefined;
  }

  listEditions(userId: string): EditionSummary[] {
    const rows = this.#db.prepare(
      "SELECT * FROM editions WHERE active = 1 ORDER BY id",
    ).all() as unknown as EditionRow[];
    return rows.map((e) => ({
      id: e.id,
      product: e.product_id,
      language: e.language,
      printRunLabel: e.print_run_label,
      coverImage: e.cover_media_ref,
      unlocked: this.#entitlements.state(userId, e.product_id) === "active",
    }));
  }

  /**
   * Gives the user a bank entry to look up. An open challenge for the same
   * edition comes back unchanged, so a restarted app picks up where it was.
   * With `skip`, the open one is traded for a new one (limited per day).
   */
  issue(
    userId: string,
    request: { product: Entitlement; editionId: string; skip: boolean },
    client: UnlockClient,
  ): Challenge {
    const now = this.#clock.now();
    const edition = this.#edition(request.editionId);
    if (
      edition === undefined || edition.active !== 1 ||
      edition.product_id !== request.product
    ) {
      throw new UnlockError("unlock.edition_not_found");
    }
    const owned = this.#entitlements.state(userId, request.product);
    if (owned === "active") throw new UnlockError("unlock.already_unlocked");
    if (owned === "revoked") throw new UnlockError("unlock.revoked");
    this.#assertMayTry(userId, client, now);

    return transaction(this.#db, () => {
      this.#db.prepare(
        `UPDATE unlock_issued SET result = 'expired'
         WHERE user_id = ? AND result IS NULL AND expires_at <= ?`,
      ).run(userId, instantToDb(now));
      const open = this.#db.prepare(
        `SELECT i.id, i.bank_id, i.expires_at, b.edition_id
         FROM unlock_issued i JOIN unlock_bank b ON b.id = i.bank_id
         WHERE i.user_id = ? AND i.result IS NULL
         ORDER BY i.issued_at DESC LIMIT 1`,
      ).get(userId) as
        | {
          id: string;
          bank_id: string;
          expires_at: string;
          edition_id: string;
        }
        | undefined;

      let skipped = false;
      if (open !== undefined) {
        if (open.edition_id === edition.id && !request.skip) {
          return this.#challengeOf(open.id, edition, now);
        }
        if (open.edition_id === edition.id) {
          if (this.#skipsUsed(userId, now) >= LIMITS.skipsPerDay) {
            throw new UnlockError("unlock.skip_limit");
          }
          this.#db.prepare(
            `UPDATE unlock_issued SET result = 'skipped', answered_at = ?
             WHERE id = ?`,
          ).run(instantToDb(now), open.id);
          this.#db.prepare(
            `INSERT INTO unlock_attempts
               (id, user_id, issued_id, at, ok, ip_prefix, kind)
             VALUES (?, ?, ?, ?, 0, ?, 'skip')`,
          ).run(
            newId("att"),
            userId,
            open.id,
            instantToDb(now),
            client.ipPrefix,
          );
          securityAudit(this.#db, now, {
            userId,
            kind: "unlock.skip",
            ipPrefix: client.ipPrefix,
            details: { bankId: open.bank_id, editionId: edition.id },
          });
          skipped = true;
        } else {
          this.#db.prepare(
            "UPDATE unlock_issued SET result = 'replaced' WHERE id = ?",
          ).run(open.id);
        }
      }

      const candidates = this.#db.prepare(
        `SELECT b.id FROM unlock_bank b
         WHERE b.edition_id = ? AND b.active = 1
           AND NOT EXISTS (
             SELECT 1 FROM unlock_issued i
             WHERE i.bank_id = b.id AND i.user_id = ?
           )`,
      ).all(edition.id, userId) as { id: string }[];
      if (candidates.length === 0) throw new UnlockError("unlock.no_entries");
      const pick = candidates[randomIndex(candidates.length)]!;
      const id = newId("chl");
      this.#db.prepare(
        `INSERT INTO unlock_issued (id, user_id, bank_id, issued_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        id,
        userId,
        pick.id,
        instantToDb(now),
        instantToDb(now.add(LIMITS.challengeTtl)),
      );
      this.#logger?.info("unlock.issued", {
        userId,
        editionId: edition.id,
        challengeId: id,
        skipped,
      });
      return this.#challengeOf(id, edition, now);
    });
  }

  #challengeOf(
    issuedId: string,
    edition: EditionRow,
    now: Temporal.Instant,
  ): Challenge {
    const row = this.#db.prepare(
      `SELECT i.id, i.user_id, i.expires_at, b.component, b.page, b.line,
              b.word_index
       FROM unlock_issued i JOIN unlock_bank b ON b.id = i.bank_id
       WHERE i.id = ?`,
    ).get(issuedId) as unknown as {
      id: string;
      user_id: string;
      expires_at: string;
      component: string;
      page: number;
      line: number;
      word_index: number;
    };
    const components = JSON.parse(edition.line_rules_json) as Record<
      string,
      { lineRule: string }
    >;
    return {
      challengeId: row.id,
      prompt: {
        component: row.component,
        page: row.page,
        line: row.line,
        word: row.word_index,
        lineRule: components[row.component]?.lineRule ?? "",
      },
      expiresAt: instantFromDb(row.expires_at),
      skipsRemaining: Math.max(
        0,
        LIMITS.skipsPerDay - this.#skipsUsed(row.user_id, now),
      ),
    };
  }

  async answer(
    userId: string,
    challengeId: string,
    text: string,
    client: UnlockClient,
  ): Promise<AnswerResult> {
    const now = this.#clock.now();
    const row = this.#db.prepare(
      `SELECT i.id, i.bank_id, i.expires_at, i.result, b.edition_id,
              b.component, b.page, b.line, b.word_index, b.answer_hmac,
              b.alt_answer_hmacs_json, b.profile_version, b.pepper_kid
       FROM unlock_issued i JOIN unlock_bank b ON b.id = i.bank_id
       WHERE i.id = ? AND i.user_id = ?`,
    ).get(challengeId, userId) as IssuedRow | undefined;
    if (row === undefined) throw new UnlockError("unlock.challenge_not_found");
    if (row.result === "ok" || row.result === "wrong") {
      throw new UnlockError("unlock.challenge_answered");
    }
    if (
      row.result !== null ||
      Temporal.Instant.compare(instantFromDb(row.expires_at), now) <= 0
    ) {
      if (row.result === null) {
        this.#db.prepare(
          "UPDATE unlock_issued SET result = 'expired' WHERE id = ? AND result IS NULL",
        ).run(row.id);
      }
      throw new UnlockError("unlock.challenge_expired");
    }
    this.#assertMayTry(userId, client, now);

    const edition = this.#edition(row.edition_id)!;
    const profile = profileFor(edition.language)!;
    const normalized = normalizeAnswer(profile, text);
    // A guess that is not a single word is still a wrong answer. It is hashed
    // anyway so the work does not depend on the guess.
    const guess = normalized.ok ? normalized.value : "";
    const hash = await this.#peppers.answer(
      row.pepper_kid,
      row.profile_version,
      guess,
    );
    const stored = [
      row.answer_hmac,
      ...(JSON.parse(row.alt_answer_hmacs_json) as string[]),
    ];
    let match = false;
    for (const candidate of stored) {
      if (constantTimeEqual(hash, candidate)) match = true;
    }
    const ok = match && normalized.ok;

    const before = this.blocks(userId, now);
    const claimed = transaction(this.#db, () => {
      const updated = this.#db.prepare(
        `UPDATE unlock_issued SET answered_at = ?, result = ?
         WHERE id = ? AND result IS NULL`,
      ).run(instantToDb(now), ok ? "ok" : "wrong", row.id);
      if (updated.changes === 0) return false;
      this.#db.prepare(
        `INSERT INTO unlock_attempts
           (id, user_id, issued_id, at, ok, ip_prefix, kind)
         VALUES (?, ?, ?, ?, ?, ?, 'answer')`,
      ).run(
        newId("att"),
        userId,
        row.id,
        instantToDb(now),
        ok ? 1 : 0,
        client.ipPrefix,
      );
      if (ok) {
        const product = edition.product_id;
        insertEntitlement(this.#db, userId, product, "challenge", now);
        securityAudit(this.#db, now, {
          userId,
          kind: "unlock.granted",
          ipPrefix: client.ipPrefix,
          details: { bankId: row.bank_id, editionId: edition.id, product },
        });
      } else {
        securityAudit(this.#db, now, {
          userId,
          kind: "unlock.wrong",
          ipPrefix: client.ipPrefix,
          details: { bankId: row.bank_id, editionId: edition.id },
        });
      }
      return true;
    });
    if (!claimed) throw new UnlockError("unlock.challenge_answered");

    const after = ok
      ? { cooldownUntil: null, lockedUntil: null }
      : this.blocks(userId, now);
    if (!ok) {
      if (after.lockedUntil !== null && before.lockedUntil === null) {
        securityAudit(this.#db, now, {
          userId,
          kind: "unlock.locked_out",
          ipPrefix: client.ipPrefix,
          details: { until: instantToDb(after.lockedUntil) },
        });
      } else if (
        after.cooldownUntil !== null && before.cooldownUntil === null
      ) {
        securityAudit(this.#db, now, {
          userId,
          kind: "unlock.cooldown",
          ipPrefix: client.ipPrefix,
          details: { until: instantToDb(after.cooldownUntil) },
        });
      }
    }
    this.#logger?.info("unlock.answer", {
      userId,
      editionId: edition.id,
      challengeId: row.id,
      outcome: ok ? "ok" : "wrong",
    });
    if (ok) {
      this.#logger?.info("entitlement.changed", {
        userId,
        product: edition.product_id,
        source: "challenge",
        change: "granted",
      });
    }
    return { ok, ...after };
  }

  // --- the admin side ---

  /** The `admin_users` id behind a user, or `null` if they are no admin. */
  adminId(userId: string): string | null {
    return adminIdOf(this.#db, userId);
  }

  /**
   * Imports the bank of one edition. The rows are the whole bank: active
   * entries that are missing from them are retired. With `dryRun` nothing is
   * written. Plaintext answers stay in this call's memory.
   */
  async importBank(
    adminId: string,
    request: { edition: Edition; rows: readonly ImportRow[]; dryRun: boolean },
  ): Promise<ImportReport> {
    const { edition, rows, dryRun } = request;
    const profile = profileFor(edition.language);
    if (profile === null) throw new UnlockError("unlock.import_invalid");
    const validation = validateBank(edition, rows);
    const empty = {
      added: [],
      changed: [],
      retired: [],
      reactivated: [],
    };
    const existing = this.#edition(edition.id);
    if (
      existing !== undefined &&
      (existing.product_id !== edition.product ||
        existing.language !== edition.language)
    ) {
      throw new UnlockError("unlock.edition_conflict");
    }
    if (validation.errors > 0) {
      if (!dryRun) {
        throw new UnlockError("unlock.import_invalid", {
          errors: validation.errors,
        });
      }
      return {
        editionId: edition.id,
        dryRun,
        applied: false,
        importId: null,
        editionCreated: existing === undefined,
        editionChanged: false,
        counts: {
          added: 0,
          changed: 0,
          retired: 0,
          reactivated: 0,
          unchanged: 0,
        },
        ...empty,
        activeEntries: validation.activeEntries,
        minActiveEntries: edition.minActiveEntries,
        issues: validation.issues,
      };
    }

    const kid = this.#peppers.current;
    const hashed = await Promise.all(validation.entries.map(async (entry) => {
      const alternates = [...entry.alternates].sort();
      return {
        entry,
        answerHmac: await this.#peppers.answer(
          kid,
          profile.version,
          entry.answer,
        ),
        alternateHmacs: await Promise.all(
          entry.alternates.map((a) =>
            this.#peppers.answer(kid, profile.version, a)
          ),
        ),
        sourceHash: await this.#peppers.row(
          kid,
          profile.version,
          edition.id,
          positionKey(entry),
          entry.answer,
          alternates,
        ),
      };
    }));

    const current = existing === undefined ? [] : this.#db.prepare(
      "SELECT * FROM unlock_bank WHERE edition_id = ?",
    ).all(edition.id) as unknown as BankRow[];
    const byPosition = new Map(
      current.map((r) => [positionKey(positionOf(r)), r]),
    );

    const plan = {
      added: [] as typeof hashed,
      changed: [] as { row: BankRow; to: (typeof hashed)[number] }[],
      reactivated: [] as BankRow[],
      deactivated: [] as { row: BankRow; reason: string }[],
      unchanged: 0,
    };
    const seen = new Set<string>();
    for (const item of hashed) {
      const key = positionKey(item.entry);
      seen.add(key);
      const row = byPosition.get(key);
      if (row === undefined) {
        plan.added.push(item);
        continue;
      }
      let sameContent = false;
      if (row.profile_version === profile.version) {
        sameContent = row.pepper_kid === kid
          ? row.source_row_hash === item.sourceHash
          : this.#peppers.has(row.pepper_kid) &&
            row.source_row_hash === await this.#peppers.row(
                row.pepper_kid,
                row.profile_version,
                edition.id,
                key,
                item.entry.answer,
                [...item.entry.alternates].sort(),
              );
      }
      if (!sameContent) {
        plan.changed.push({ row, to: item });
      } else if (row.active === 0 && item.entry.active) {
        plan.reactivated.push(row);
      } else if (row.active === 1 && !item.entry.active) {
        plan.deactivated.push({ row, reason: "import_inactive" });
      } else {
        plan.unchanged++;
      }
    }
    for (const row of current) {
      if (!seen.has(positionKey(positionOf(row))) && row.active === 1) {
        plan.deactivated.push({ row, reason: "import_removed" });
      }
    }

    const finalActive = new Map<string, boolean>(
      current.map((r) => [positionKey(positionOf(r)), r.active === 1]),
    );
    for (const { entry } of hashed) {
      finalActive.set(positionKey(entry), entry.active);
    }
    for (const { row } of plan.deactivated) {
      finalActive.set(positionKey(positionOf(row)), false);
    }
    const activeEntries = [...finalActive.values()].filter(Boolean).length;

    const lineRules = Object.fromEntries(
      Object.entries(edition.components).map(([k, v]) => [k, v]),
    );
    const editionChanged = existing !== undefined && (
      existing.print_run_label !== edition.printRunLabel ||
      existing.isbn !== edition.isbn ||
      existing.cover_media_ref !== edition.coverImage ||
      existing.min_active_entries !== edition.minActiveEntries ||
      stableJson(JSON.parse(existing.line_rules_json)) !==
        stableJson(lineRules)
    );

    const report: ImportReport = {
      editionId: edition.id,
      dryRun,
      applied: false,
      importId: null,
      editionCreated: existing === undefined,
      editionChanged,
      counts: {
        added: plan.added.length,
        changed: plan.changed.length,
        retired: plan.deactivated.length,
        reactivated: plan.reactivated.length,
        unchanged: plan.unchanged,
      },
      added: plan.added.map((a) => positionOnly(a.entry)),
      changed: plan.changed.map((c) => positionOf(c.row)),
      retired: plan.deactivated.map((d) => positionOf(d.row)),
      reactivated: plan.reactivated.map(positionOf),
      activeEntries,
      minActiveEntries: edition.minActiveEntries,
      issues: validation.issues,
    };

    const now = this.#clock.now();
    const counts = {
      added: report.counts.added,
      changed: report.counts.changed,
      retired: report.counts.retired,
      reactivated: report.counts.reactivated,
    };
    if (dryRun) {
      adminAudit(this.#db, now, {
        adminId,
        kind: "unlock.import_preview",
        details: { editionId: edition.id, ...counts },
      });
      this.#logger?.info("unlock.import", {
        editionId: edition.id,
        dryRun: true,
        ...counts,
        errors: 0,
      });
      return report;
    }

    const importId = newId("imp");
    transaction(this.#db, () => {
      const editionJson = JSON.stringify(lineRules);
      if (existing === undefined) {
        // New editions start off. `setEdition` turns them on once the
        // coverage is enough.
        this.#db.prepare(
          `INSERT INTO editions
             (id, product_id, language, print_run_label, isbn, cover_media_ref,
              line_rules_json, active, min_active_entries)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        ).run(
          edition.id,
          edition.product,
          edition.language,
          edition.printRunLabel,
          edition.isbn,
          edition.coverImage,
          editionJson,
          edition.minActiveEntries,
        );
      } else {
        this.#db.prepare(
          `UPDATE editions SET print_run_label = ?, isbn = ?,
             cover_media_ref = ?, line_rules_json = ?, min_active_entries = ?
           WHERE id = ?`,
        ).run(
          edition.printRunLabel,
          edition.isbn,
          edition.coverImage,
          editionJson,
          edition.minActiveEntries,
          edition.id,
        );
      }
      this.#db.prepare(
        `INSERT INTO unlock_imports
           (id, edition_id, imported_by, at, rows_added, rows_changed,
            rows_retired, report_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        importId,
        edition.id,
        adminId,
        instantToDb(now),
        report.counts.added,
        report.counts.changed,
        report.counts.retired,
        JSON.stringify({ ...report, applied: true, importId }),
      );
      const insert = this.#db.prepare(
        `INSERT INTO unlock_bank
           (id, edition_id, component, page, line, word_index, answer_hmac,
            alt_answer_hmacs_json, normalization_profile, profile_version,
            pepper_kid, source_row_hash, import_id, active, retired_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of plan.added) {
        insert.run(
          newId("ubk"),
          edition.id,
          item.entry.component,
          item.entry.page,
          item.entry.line,
          item.entry.word,
          item.answerHmac,
          JSON.stringify(item.alternateHmacs),
          profile.id,
          profile.version,
          kid,
          item.sourceHash,
          importId,
          item.entry.active ? 1 : 0,
          item.entry.active ? null : "import_inactive",
        );
      }
      const update = this.#db.prepare(
        `UPDATE unlock_bank SET answer_hmac = ?, alt_answer_hmacs_json = ?,
           normalization_profile = ?, profile_version = ?, pepper_kid = ?,
           source_row_hash = ?, import_id = ?, active = ?, retired_reason = ?
         WHERE id = ?`,
      );
      for (const { row, to } of plan.changed) {
        update.run(
          to.answerHmac,
          JSON.stringify(to.alternateHmacs),
          profile.id,
          profile.version,
          kid,
          to.sourceHash,
          importId,
          to.entry.active ? 1 : 0,
          to.entry.active ? null : "import_inactive",
          row.id,
        );
      }
      const reactivate = this.#db.prepare(
        `UPDATE unlock_bank SET active = 1, retired_reason = NULL, import_id = ?
         WHERE id = ?`,
      );
      for (const row of plan.reactivated) reactivate.run(importId, row.id);
      const retire = this.#db.prepare(
        `UPDATE unlock_bank SET active = 0, retired_reason = ?, import_id = ?
         WHERE id = ?`,
      );
      for (const { row, reason } of plan.deactivated) {
        retire.run(reason, importId, row.id);
      }
      adminAudit(this.#db, now, {
        adminId,
        kind: "unlock.import",
        details: { editionId: edition.id, importId, ...counts },
      });
    });
    this.#logger?.info("unlock.import", {
      editionId: edition.id,
      importId,
      dryRun: false,
      ...counts,
      errors: 0,
    });
    return { ...report, applied: true, importId };
  }

  /** Retires the entries at these positions. All of them must exist. */
  retire(
    adminId: string,
    editionId: string,
    entries: readonly Position[],
    reason: string,
  ): number {
    return this.#setEntries(adminId, editionId, entries, false, reason);
  }

  activate(
    adminId: string,
    editionId: string,
    entries: readonly Position[],
  ): number {
    return this.#setEntries(adminId, editionId, entries, true, null);
  }

  #setEntries(
    adminId: string,
    editionId: string,
    entries: readonly Position[],
    active: boolean,
    reason: string | null,
  ): number {
    if (this.#edition(editionId) === undefined) {
      throw new UnlockError("unlock.edition_not_found");
    }
    const now = this.#clock.now();
    return transaction(this.#db, () => {
      const find = this.#db.prepare(
        `SELECT id, active FROM unlock_bank
         WHERE edition_id = ? AND component = ? AND page = ? AND line = ?
           AND word_index = ?`,
      );
      const rows: { id: string; active: number }[] = [];
      for (const entry of entries) {
        const row = find.get(
          editionId,
          entry.component,
          entry.page,
          entry.line,
          entry.word,
        ) as { id: string; active: number } | undefined;
        if (row === undefined) throw new UnlockError("unlock.entry_not_found");
        rows.push(row);
      }
      const update = this.#db.prepare(
        "UPDATE unlock_bank SET active = ?, retired_reason = ? WHERE id = ?",
      );
      let changed = 0;
      for (const row of rows) {
        if ((row.active === 1) === active) continue;
        update.run(active ? 1 : 0, active ? null : reason, row.id);
        changed++;
      }
      adminAudit(this.#db, now, {
        adminId,
        kind: active ? "unlock.entries_activated" : "unlock.entries_retired",
        details: {
          editionId,
          requested: entries.length,
          changed,
          reason: reason ?? null,
        },
      });
      return changed;
    });
  }

  /** Switches an edition on or off. On needs `minActiveEntries` active rows. */
  setEdition(
    adminId: string,
    editionId: string,
    active: boolean,
  ): {
    editionId: string;
    active: boolean;
    activeEntries: number;
    minActiveEntries: number;
  } {
    const edition = this.#edition(editionId);
    if (edition === undefined) {
      throw new UnlockError("unlock.edition_not_found");
    }
    const count = this.#db.prepare(
      "SELECT COUNT(*) AS n FROM unlock_bank WHERE edition_id = ? AND active = 1",
    ).get(editionId) as { n: number };
    const needed = Math.max(edition.min_active_entries, 1);
    if (active && count.n < needed) {
      throw new UnlockError("unlock.coverage_too_low", {
        active: count.n,
        minimum: needed,
      });
    }
    transaction(this.#db, () => {
      this.#db.prepare("UPDATE editions SET active = ? WHERE id = ?").run(
        active ? 1 : 0,
        editionId,
      );
      adminAudit(this.#db, this.#clock.now(), {
        adminId,
        kind: active
          ? "unlock.edition_activated"
          : "unlock.edition_deactivated",
        details: { editionId, activeEntries: count.n },
      });
    });
    return {
      editionId,
      active,
      activeEntries: count.n,
      minActiveEntries: edition.min_active_entries,
    };
  }

  /** Usage per entry, oldest first, with a flag for entries that look leaked. */
  entryStats(
    editionId: string,
    page: { cursor?: string | undefined; limit: number },
  ): { items: EntryStats[]; nextCursor: string | null } {
    if (this.#edition(editionId) === undefined) {
      throw new UnlockError("unlock.edition_not_found");
    }
    const totals = this.#db.prepare(
      `SELECT
         SUM(CASE WHEN i.result = 'ok' THEN 1 ELSE 0 END) AS ok,
         SUM(CASE WHEN i.result IN ('ok', 'wrong') THEN 1 ELSE 0 END) AS answered
       FROM unlock_issued i JOIN unlock_bank b ON b.id = i.bank_id
       WHERE b.edition_id = ?`,
    ).get(editionId) as { ok: number | null; answered: number | null };
    const average = (totals.answered ?? 0) === 0
      ? 0
      : (totals.ok ?? 0) / totals.answered!;
    const after = page.cursor !== undefined && /^\d{1,15}$/.test(page.cursor)
      ? Number(page.cursor)
      : 0;
    const rows = this.#db.prepare(
      `SELECT b.rowid AS cursor, b.id, b.component, b.page, b.line,
              b.word_index, b.active, b.retired_reason,
              COUNT(i.id) AS issued,
              COALESCE(SUM(CASE WHEN i.result IN ('ok', 'wrong') THEN 1 ELSE 0 END), 0) AS answered,
              COALESCE(SUM(CASE WHEN i.result = 'ok' THEN 1 ELSE 0 END), 0) AS correct
       FROM unlock_bank b LEFT JOIN unlock_issued i ON i.bank_id = b.id
       WHERE b.edition_id = ? AND b.rowid > ?
       GROUP BY b.id ORDER BY b.rowid LIMIT ?`,
    ).all(editionId, after, page.limit + 1) as unknown as {
      cursor: number;
      id: string;
      component: string;
      page: number;
      line: number;
      word_index: number;
      active: number;
      retired_reason: string | null;
      issued: number;
      answered: number;
      correct: number;
    }[];
    const items = rows.slice(0, page.limit).map((r): EntryStats => {
      const rate = r.answered === 0 ? 0 : r.correct / r.answered;
      return {
        id: r.id,
        component: r.component,
        page: r.page,
        line: r.line,
        word: r.word_index,
        active: r.active === 1,
        retiredReason: r.retired_reason,
        issued: r.issued,
        answered: r.answered,
        correct: r.correct,
        autoRetireCandidate: r.active === 1 &&
          r.answered >= ANOMALY.minAnswered && rate >= ANOMALY.floor &&
          rate >= average + ANOMALY.margin,
      };
    });
    return {
      items,
      nextCursor: rows.length > page.limit
        ? String(rows[page.limit - 1]!.cursor)
        : null,
    };
  }
}

function positionOnly(entry: BankEntry): Position {
  return {
    component: entry.component,
    page: entry.page,
    line: entry.line,
    word: entry.word,
  };
}
