// Temporal and Zod's settings first: modules loaded after these may build
// Temporal values or schemas when they load. `await` in an imported module
// holds back the modules after it.
import "./lib/temporal.ts";
import "./lib/zod.ts";
import type { HandleClientError } from "@sveltejs/kit/hooks";

/**
 * A load or route error that Svelte's own boundaries did not catch. It goes to
 * the error reporter (PLAT-09). The page shows catalog text, never this message.
 */
export const handleError: HandleClientError = async ({ error }) => {
  try {
    // Loaded here, not at the top: the packages must load after the two
    // imports above have run (a bundler keeps import order only per chunk).
    const { boot } = await import("#lib/controllers/app.ts");
    (await boot()).reporter.report(error);
  } catch {
    // The app did not start: there is no reporter to tell.
  }
};
