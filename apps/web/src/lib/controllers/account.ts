// The signed-in user's profile (AUTH-05: `GET` and `PATCH /v1/me`), kept for the
// screens that need to know whether onboarding is done. One copy per page load;
// it is dropped when the session ends.
import type { Api } from "@jetlag/client";
/** What `GET /v1/me` answers, as the client receives it. */
export type Profile = Awaited<ReturnType<Api["me"]["get"]>>;

/** The longest display name the api takes (`DISPLAY_NAME_MAX`). */
export const NAME_MAX = 50;

export type NameCheck = "ok" | "empty" | "tooLong";

/** The same rules as the api: trimmed, 1 to 50 characters, no control characters. */
export function checkName(text: string): NameCheck {
  const name = text.trim();
  if (name === "" || /\p{Cc}/u.test(name)) return "empty";
  return [...name].length > NAME_MAX ? "tooLong" : "ok";
}

export class Account {
  readonly #api: Pick<Api, "me">;
  #profile: Promise<Profile> | undefined;
  #admin: Promise<boolean> | undefined;

  constructor(api: Pick<Api, "me">) {
    this.#api = api;
  }

  /** The profile, from the api the first time. A failed read is not kept. */
  profile(): Promise<Profile> {
    this.#profile ??= this.#api.me.get()
      .catch((error: unknown) => {
        this.#profile = undefined;
        throw error;
      });
    return this.#profile;
  }

  /**
   * Whether the account is an admin, so Profile offers the screen that
   * approves a code of the admin CLI. A failed read is not kept.
   */
  isAdmin(): Promise<boolean> {
    this.#admin ??= this.#api.me.admin()
      .then((status) => status.admin)
      .catch((error: unknown) => {
        this.#admin = undefined;
        throw error;
      });
    return this.#admin;
  }

  /** Sets the display name (the profile step). */
  async saveName(text: string): Promise<Profile> {
    const profile = await this.#api.me.update({ displayName: text.trim() });
    this.#profile = Promise.resolve(profile);
    return profile;
  }

  /** Forgets the copy, after sign-out or when it may be out of date. */
  clear(): void {
    this.#profile = undefined;
    this.#admin = undefined;
  }
}
