import type { URLS } from "./config.ts";

export interface SeedContext {
  urls: typeof URLS;
}

/**
 * Loads fixture data into the running stack (`--seed demo`, 05 §17.2).
 * TODO(SRV-04): fixture users, an unlocked account, maps and a lobby once the
 * api has the tables and the fixtures package exists.
 */
export function seed(_name: string, _context: SeedContext): Promise<void> {
  console.log("seed: no fixtures yet");
  return Promise.resolve();
}
