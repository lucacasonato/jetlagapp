// The boot self-check and rollback handling (05 §1.5).
//
// A bundle calls `ready()` only after the shell answered hello with a
// compatible bridge major. If a check fails the bundle never calls it, and the
// plugin resets the app to the built-in bundle after `readyTimeout` (10 s).
// The plugin resets to the built-in bundle, not to the last good one, so the
// next boot sees `rollback: true` and this code stages the last good bundle
// again.
import { checkCompatibility } from "@jetlag/bridge";
import type { BridgeHello } from "@jetlag/bridge";
import type { LiveUpdatePort } from "./port.ts";
import type { LiveUpdateState } from "./state.ts";

export interface BootDeps {
  bridge: { hello(): Promise<BridgeHello> };
  port: LiveUpdatePort;
  state: LiveUpdateState;
  /**
   * More checks that have to pass before `ready()`, such as opening the local
   * store. Offline is fine, so none of them may need the network.
   */
  checks?: readonly (() => Promise<void>)[];
}

export type BootOutcome =
  /** `ready()` was called. `rolledBack` is true when the plugin had reset the app. */
  | {
    status: "ready";
    bundleId: string | null;
    rolledBack: boolean;
    badBundleId: string | null;
  }
  /** Rolled back, and the last good bundle was staged. The web view reloads now. */
  | { status: "restoring"; badBundleId: string | null; bundleId: string }
  /** The shell's bridge major differs. Show "Update the app"; `ready()` was not called. */
  | { status: "updateRequired"; hello: BridgeHello }
  /** A check failed. `ready()` was not called, so the plugin rolls back. */
  | { status: "failed"; error: unknown };

export async function runBootSelfCheck(deps: BootDeps): Promise<BootOutcome> {
  let hello: BridgeHello;
  try {
    hello = await deps.bridge.hello();
    if (checkCompatibility(hello) === "majorMismatch") {
      return { status: "updateRequired", hello };
    }
    for (const check of deps.checks ?? []) await check();
  } catch (error) {
    return { status: "failed", error };
  }

  const { port, state } = deps;
  const result = await port.ready();

  if (!result.rollback) {
    // Remember the bundle that just proved itself, then drop the rest.
    if (result.currentBundleId !== null) {
      state.setLastGood(result.currentBundleId);
    }
    await cleanUp(port, state);
    return {
      status: "ready",
      bundleId: result.currentBundleId,
      rolledBack: false,
      badBundleId: null,
    };
  }

  // The plugin reset the app. `previousBundleId` is the bundle that failed.
  const bad = result.previousBundleId;
  if (bad !== null) {
    state.addBadBundle(bad);
    if (state.lastGood() === bad) state.setLastGood(null);
  }

  const good = state.lastGood();
  if (good !== null && !state.badBundles().includes(good)) {
    const { bundleIds } = await port.getDownloadedBundles();
    if (bundleIds.includes(good)) {
      await port.setNextBundle({ bundleId: good });
      await cleanUp(port, state);
      await port.reload();
      return { status: "restoring", badBundleId: bad, bundleId: good };
    }
  }
  // Nothing to restore: run the built-in bundle until the next update check
  // offers a good one (the manifest skips the bad ones).
  await cleanUp(port, state);
  return {
    status: "ready",
    bundleId: result.currentBundleId,
    rolledBack: true,
    badBundleId: bad,
  };
}

/**
 * Deletes downloaded bundles except the running one, the staged one and the
 * last good one. This replaces the plugin's `autoDeleteBundles`: the plugin
 * deletes inside `ready()`, before its result reaches us, and would remove the
 * last good bundle that a rollback needs.
 */
async function cleanUp(
  port: LiveUpdatePort,
  state: LiveUpdateState,
): Promise<void> {
  try {
    const keep = new Set<string | null>([
      (await port.getCurrentBundle()).bundleId,
      (await port.getNextBundle()).bundleId,
      state.lastGood(),
    ]);
    for (const bundleId of (await port.getDownloadedBundles()).bundleIds) {
      if (!keep.has(bundleId)) await port.deleteBundle({ bundleId });
    }
  } catch {
    // Disk space only. The next boot tries again.
  }
}
