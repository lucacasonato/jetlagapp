// The dev probe (05 §17.6). The E2E harness can't read the console of an iOS
// web view, so a page on the local stack tells the api what it shows and the
// harness asks the api (`tools/e2e/src/probe.ts`). The route exists on the
// local and test stacks only, so this runs only against `localhost`.
import type { Platform } from "./identity.ts";

export function isLocalApi(apiBase: string): boolean {
  try {
    return new URL(apiBase).hostname === "localhost";
  } catch {
    return false;
  }
}

/** Checks that the api answers and reports the result to the probe route. */
export async function reportProbe(
  apiBase: string,
  platform: Platform,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!isLocalApi(apiBase)) return;
  let state: string;
  try {
    // `no-cors`: only whether the connection works matters here.
    await fetcher(`${apiBase}/readyz`, { mode: "no-cors" });
    state = "api reachable";
  } catch (error) {
    state = `api unreachable: ${String(error)}`;
  }
  try {
    // A `text/plain` body keeps this a simple request with no CORS preflight.
    await fetcher(`${apiBase}/internal/dev/probe`, {
      method: "POST",
      mode: "no-cors",
      body: JSON.stringify({ platform, state }),
    });
  } catch {
    // Nothing is listening for probes: not an error of the app.
  }
}
