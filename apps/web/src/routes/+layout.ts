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
  // Welcome has nothing for someone who is signed in.
  if (screen?.id === "welcome" && signedIn) {
    redirect(307, takeReturn(now, storageOrUndefined("sessionStorage")) ?? "/");
  }
  return { app };
};
