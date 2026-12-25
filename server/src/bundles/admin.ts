// The release routes under `/admin/app/`, called by the release CI and the
// release CLI (`tools/live-update`). Same bearer token as the deploy gate.
//
//   POST   /admin/app/bundles                              register and put on a channel
//   GET    /admin/app/channels/{channel}                   entries and their health
//   PUT    /admin/app/channels/{channel}/{bundleId}/rollout  {rolloutPercent}
//   POST   /admin/app/channels/{channel}/{bundleId}/freeze   {reason?}
//   POST   /admin/app/channels/{channel}/{bundleId}/resume
//   DELETE /admin/app/channels/{channel}/{bundleId}          take it off the channel
import {
  BUNDLE_CHANNELS,
  BUNDLE_ID,
  type BundleChannel,
  zBundleRelease,
} from "@jetlag/api";
import { z } from "zod";
import { instantToDb } from "../db/time.ts";
import type { BundleHealth } from "./health.ts";
import { BundleError, type BundleService } from "./service.ts";
import type { ChannelEntry } from "./store.ts";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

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

const zRollout = z.object({ rolloutPercent: z.int().min(0).max(100) });
const zFreeze = z.object({ reason: z.string().max(500).optional() });

export interface AdminReply {
  route: string;
  response: Response;
}

/**
 * Answers one admin request for the bundle routes. `invalid` makes the
 * server's own 422 problem. Returns `null` for paths that are not ours.
 */
export async function handleBundleAdmin(
  request: Request,
  pathname: string,
  bundles: BundleService | undefined,
  invalid: () => Response,
): Promise<AdminReply | null> {
  const channelMatch =
    /^\/admin\/app\/channels\/([^/]+)(?:\/([^/]+)\/(rollout|freeze|resume))?$/
      .exec(pathname);
  const entryMatch = /^\/admin\/app\/channels\/([^/]+)\/([^/]+)$/.exec(
    pathname,
  );
  if (
    pathname !== "/admin/app/bundles" && channelMatch === null &&
    entryMatch === null
  ) return null;
  if (bundles === undefined) {
    return {
      route: "admin.app",
      response: json({ code: "bundle.unavailable" }, 503),
    };
  }
  const body = async () => await request.json().catch(() => null);
  try {
    if (pathname === "/admin/app/bundles") {
      if (request.method !== "POST") return null;
      const parsed = zBundleRelease.safeParse(await body());
      if (!parsed.success) {
        return { route: "admin.app_bundles", response: invalid() };
      }
      const { created, entry } = await bundles.release(parsed.data);
      return {
        route: "admin.app_bundles",
        response: json(
          { created, entry: entryJson(entry) },
          created ? 201 : 200,
        ),
      };
    }

    const channel = (channelMatch?.[1] ?? entryMatch?.[1]) as
      | BundleChannel
      | undefined;
    if (channel === undefined || !BUNDLE_CHANNELS.includes(channel)) {
      return { route: "admin.app_channels", response: invalid() };
    }
    if (channelMatch !== null && channelMatch[2] === undefined) {
      if (request.method !== "GET") return null;
      return {
        route: "admin.app_channels",
        response: json({
          channel,
          entries: bundles.list(channel).map(({ entry, health }) =>
            entryJson(entry, health)
          ),
        }),
      };
    }
    const bundleId = channelMatch?.[2] ?? entryMatch?.[2];
    if (bundleId === undefined || !BUNDLE_ID.test(bundleId)) {
      return { route: "admin.app_channels", response: invalid() };
    }
    if (entryMatch !== null && request.method === "DELETE") {
      bundles.withdraw(channel, bundleId);
      return { route: "admin.app_channels", response: json({}) };
    }
    const action = channelMatch?.[3];
    if (action === "rollout" && request.method === "PUT") {
      const parsed = zRollout.safeParse(await body());
      if (!parsed.success) {
        return { route: "admin.app_channels", response: invalid() };
      }
      const entry = bundles.setRollout(
        channel,
        bundleId,
        parsed.data.rolloutPercent,
      );
      return {
        route: "admin.app_channels",
        response: json(entryJson(entry)),
      };
    }
    if (action === "freeze" && request.method === "POST") {
      const parsed = zFreeze.safeParse(await body() ?? {});
      if (!parsed.success) {
        return { route: "admin.app_channels", response: invalid() };
      }
      const entry = bundles.freeze(
        channel,
        bundleId,
        parsed.data.reason ?? "frozen by an admin",
      );
      return {
        route: "admin.app_channels",
        response: json(entryJson(entry)),
      };
    }
    if (action === "resume" && request.method === "POST") {
      return {
        route: "admin.app_channels",
        response: json(entryJson(bundles.resume(channel, bundleId))),
      };
    }
    return null;
  } catch (error) {
    if (error instanceof BundleError) {
      return {
        route: "admin.app",
        response: json({ code: error.code }, error.status),
      };
    }
    throw error;
  }
}
