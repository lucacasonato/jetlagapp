// The wire form of a channel entry, for the release routes under `/admin/app/`
// (`packages/api/src/admin-release.ts`). CI and the release CLI
// (`tools/live-update`) call them with a CI credential or an admin session.
import { instantToDb } from "../db/time.ts";
import type { BundleHealth } from "./health.ts";
import type { ChannelEntry } from "./store.ts";

/** The wire form of a channel entry. */
export function entryJson(entry: ChannelEntry, health?: BundleHealth) {
  const { bundle } = entry;
  return {
    channel: entry.channel,
    bundleId: bundle.bundleId,
    sha256: bundle.sha256,
    tag: bundle.tag,
    commit: bundle.commit,
    requiresNative: bundle.requiresNative,
    minServerApi: bundle.minServerApi,
    rolloutPercent: entry.rolloutPercent,
    addedAt: instantToDb(entry.addedAt),
    frozen: entry.frozenAt === null ? null : {
      at: instantToDb(entry.frozenAt),
      reason: entry.frozenReason,
    },
    ...(health === undefined ? {} : { health }),
  };
}
