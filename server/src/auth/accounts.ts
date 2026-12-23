// Users and their profile (05 §5.6). The stored personal data is the display
// name, an avatar reference, the locale and the verified email in
// `user_contacts`. Sign-in methods (AUTH-02, AUTH-03) create users here.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import {
  DISPLAY_NAME_MAX,
  type Profile,
  type ProfileUpdate,
  type UnitSet,
  zDisplayName,
  zLocale,
} from "@jetlag/api";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import { newId } from "./tokens.ts";

export class AccountError extends Error {
  constructor(
    readonly code: "display_name_invalid" | "locale_invalid",
    readonly field: string,
  ) {
    super(code);
    this.name = "AccountError";
  }
}

export interface NewUser {
  /** Left out when the account has no name yet. Stored as an empty string. */
  displayName?: string;
  /** BCP 47 tag. */
  locale: string;
  defaultUnits?: UnitSet;
  /** The email is already verified (a verified sign-in created this user). */
  verified?: boolean;
  avatarMediaId?: string;
}

/** Trims, normalises (NFC) and checks a display name. */
export function normalizeDisplayName(text: string): string {
  const parsed = zDisplayName.safeParse(text);
  if (!parsed.success) {
    throw new AccountError("display_name_invalid", "displayName");
  }
  const name = parsed.data.normalize("NFC");
  if (name.length > DISPLAY_NAME_MAX) {
    throw new AccountError("display_name_invalid", "displayName");
  }
  return name;
}

function normalizeLocale(text: string): string {
  if (!zLocale.safeParse(text).success) {
    throw new AccountError("locale_invalid", "locale");
  }
  return Intl.getCanonicalLocales(text)[0]!;
}

interface UserRow {
  id: string;
  display_name: string;
  avatar_media_id: string | null;
  locale: string;
  default_units: UnitSet;
  created_at: string;
  verified_at: string | null;
  email: string | null;
}

export class AccountService {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;

  constructor(options: { db: DatabaseSync; clock: Clock }) {
    this.#db = options.db;
    this.#clock = options.clock;
  }

  /** Returns the id of the new user. */
  createUser(input: NewUser): string {
    const displayName = input.displayName === undefined
      ? ""
      : normalizeDisplayName(input.displayName);
    const locale = normalizeLocale(input.locale);
    const id = newId("usr");
    const now = instantToDb(this.#clock.now());
    this.#db.prepare(
      `INSERT INTO users (id, display_name, avatar_media_id, locale,
         default_units, created_at, verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      displayName,
      input.avatarMediaId ?? null,
      locale,
      input.defaultUnits ?? "metric",
      now,
      input.verified === true ? now : null,
    );
    return id;
  }

  /** `null` for a user that does not exist or was deleted. */
  getProfile(userId: string): Profile | null {
    const row = this.#db.prepare(
      `SELECT u.id, u.display_name, u.avatar_media_id, u.locale,
              u.default_units, u.created_at, u.verified_at,
              (SELECT c.value_normalized FROM user_contacts c
               WHERE c.user_id = u.id AND c.kind = 'email'
                 AND c.verified_at IS NOT NULL
               ORDER BY c.is_primary DESC, c.id LIMIT 1) AS email
       FROM users u WHERE u.id = ? AND u.deleted_at IS NULL`,
    ).get(userId) as UserRow | undefined;
    if (row === undefined) return null;
    return {
      userId: row.id,
      displayName: row.display_name === "" ? null : row.display_name,
      avatarMediaId: row.avatar_media_id,
      locale: row.locale,
      defaultUnits: row.default_units,
      emailVerified: row.verified_at !== null,
      email: row.email,
      createdAt: instantFromDb(row.created_at),
    };
  }

  /**
   * Changes the given fields. `avatarMediaId` is a reference only: the media
   * routes (SRV-07a) own uploads. Returns `null` for an unknown user. Throws
   * `AccountError` for a value that is not valid.
   */
  updateProfile(userId: string, patch: ProfileUpdate): Profile | null {
    // TODO(SRV-07a): check that the media object is a ready avatar of this user.
    const sets: string[] = [];
    const params: (string | null)[] = [];
    if (patch.displayName !== undefined) {
      sets.push("display_name = ?");
      params.push(normalizeDisplayName(patch.displayName));
    }
    if (patch.avatarMediaId !== undefined) {
      sets.push("avatar_media_id = ?");
      params.push(patch.avatarMediaId);
    }
    if (patch.locale !== undefined) {
      sets.push("locale = ?");
      params.push(normalizeLocale(patch.locale));
    }
    if (patch.defaultUnits !== undefined) {
      sets.push("default_units = ?");
      params.push(patch.defaultUnits);
    }
    return transaction(this.#db, () => {
      if (sets.length > 0) {
        this.#db.prepare(
          `UPDATE users SET ${
            sets.join(", ")
          } WHERE id = ? AND deleted_at IS NULL`,
        ).run(...params, userId);
      }
      return this.getProfile(userId);
    });
  }
}
