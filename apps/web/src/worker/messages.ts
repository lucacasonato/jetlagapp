// What the page and the service worker send each other (CLI-05). Plain data,
// so both sides and the tests share one description.
import type { PushTap } from "@jetlag/bridge";

/** Where the worker serves the files of complete offline packs (05 §4.6.6). */
export const PACKS_PATH = "/_packs/";

/** Page to worker. */
export type ToWorker =
  /** Take over from the running worker now (the page reloads after). */
  | { type: "jetlag.skip-waiting" }
  /** Ask which build the worker belongs to. Answered on the sender. */
  | { type: "jetlag.status" };

/** Worker to page. */
export type FromWorker =
  | {
    type: "jetlag.status";
    /** Names the shell cache: the build's version. */
    version: string;
    /** The `bundleId` of the `config.json` the shell was installed with. */
    bundleId: string | null;
  }
  | { type: "jetlag.push"; event: "tap" | "received"; payload: PushTap };

export function isFromWorker(value: unknown): value is FromWorker {
  if (typeof value !== "object" || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === "jetlag.status" || type === "jetlag.push";
}
