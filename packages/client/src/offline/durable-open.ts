// Picks the durable store for the platform (05 §4.6.2): the shells keep it in
// native SQLite through `bridge.store`; the web keeps it in IndexedDB.
import type { JetlagBridge } from "@jetlag/bridge";
import type { Durable } from "./durable.ts";
import { idbDurable, type IdbEnv } from "./durable-idb.ts";
import { sqlDurable } from "./durable-sql.ts";

export function openDurable(
  options: {
    bridge?: Pick<JetlagBridge, "capabilities" | "store">;
    /** IndexedDB database name on the web. */
    name?: string;
    idb?: IdbEnv;
  } = {},
): Promise<Durable> {
  const { bridge } = options;
  if (bridge?.capabilities.has("store.v1")) return sqlDurable(bridge.store);
  return idbDurable(options.name, options.idb);
}
