// What the player has unlocked (03 §1.1, P3): the base game and Expansion Pack
// 1. The rules chapters, the profile and the Games tab read it.
import type { Api } from "@jetlag/client";

export interface Unlocks {
  readonly base: boolean;
  readonly exp1: boolean;
}

/** Nothing unlocked: a signed-out visitor, or a read that failed. */
export const NOTHING: Unlocks = { base: false, exp1: false };

type Grants = Awaited<ReturnType<Api["me"]["entitlements"]["list"]>>;

export function unlocksOf(grants: Grants): Unlocks {
  const has = (product: "base" | "exp1") =>
    grants.items.some((grant) => grant.product === product);
  return { base: has("base"), exp1: has("exp1") };
}

/** Reads the grants. Throws when the api cannot be reached. */
export async function loadUnlocks(
  api: Pick<Api, "me">,
): Promise<Unlocks> {
  return unlocksOf(await api.me.entitlements.list());
}

/**
 * For the Rules tab, which is open to people who are not signed in and works
 * offline: no session or no answer means nothing is unlocked yet.
 */
export async function unlocksOrNothing(
  app: {
    readonly http: { readonly api: Pick<Api, "me">; readonly auth: Auth };
  },
): Promise<Unlocks> {
  if ((await app.http.auth.state()).kind !== "signed_in") return NOTHING;
  return await loadUnlocks(app.http.api).catch(() => NOTHING);
}

interface Auth {
  state(): Promise<{ readonly kind: string }>;
}
