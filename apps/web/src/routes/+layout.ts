import { isApiProblem } from "@jetlag/client";
import { redirect } from "@sveltejs/kit";
import type { LayoutLoad } from "./$types";
import { type App, boot } from "#lib/controllers/app.ts";
import { storageOrUndefined } from "#lib/controllers/identity.ts";
import { saveReturn, takeReturn } from "#lib/controllers/return-to.ts";
import { screenForRoute } from "#lib/screens.ts";

// A single-page app (05 §1.8): nothing renders on a server, and the one
// fallback page serves every route.
export const ssr = false;
export const prerender = false;

/**
 * Where a signed-in person must go first, or `undefined`. A failed read (no
 * connection, a server that is down) lets them through: the screen shows its
 * own state, and onboarding is asked again on the next navigation.
 */
async function onboardingGap(app: App): Promise<string | undefined> {
  try {
    const profile = await app.account.profile();
    return profile.displayName === null ? "/sign-in/profile" : undefined;
  } catch (error) {
    if (isApiProblem(error, "auth.email_unverified")) {
      await app.http.signOut();
      return "/welcome";
    }
    return undefined;
  }
}

/** `app` is `null` when the app could not start. */
export const load: LayoutLoad = async (
  { route, url },
): Promise<{ app: App | null }> => {
  let app: App;
  try {
    app = await boot();
  } catch (error) {
    // Boot failed (a shell that did not answer, or storage that will not open).
    // Nothing is signed in and nothing can be reported: show the boot error.
    console.error(error);
    return { app: null };
  }

  const screen = screenForRoute(route.id);
  const signedIn = (await app.http.auth.state()).kind === "signed_in";
  const now = Temporal.Now.instant();

  // A deep link that needs an account goes to Welcome, and comes back after
  // sign-in (03 §1.4).
  if (screen?.auth === true && !signedIn) {
    saveReturn(
      `${url.pathname}${url.search}`,
      now,
      storageOrUndefined("sessionStorage"),
    );
    redirect(307, "/welcome");
  }
  // Welcome and the sign-in screens have nothing for someone who is signed in.
  if (screen?.guest === true && signedIn) {
    redirect(307, takeReturn(now, storageOrUndefined("sessionStorage")) ?? "/");
  }
  // A signed-in account without a name has not finished onboarding (03 A10),
  // and one without a verified email cannot use the app at all (V2-7).
  if (signedIn && screen?.auth === true && screen.onboarding !== true) {
    const unfinished = await onboardingGap(app);
    if (unfinished !== undefined) redirect(307, unfinished);
  }
  return { app };
};
