// Web error capture (PLAT-09, 05 §9.4): `window.onerror`, unhandled rejections
// and explicit reports, scrubbed and batched by `@jetlag/client/errors`. Unsent
// reports wait in the durable store, so they survive a reload and being offline.
import type { ErrorReportWire } from "@jetlag/api";
import { BRIDGE_VERSION } from "@jetlag/bridge";
import type { Durable, JsonValue } from "@jetlag/client";
import { ErrorReporter, type ReportStorage } from "@jetlag/client/errors";
import type { Platform } from "./identity.ts";

const TABLE = "meta";
const KEY = "errorReports";

/** Keeps unsent reports in the durable store. */
export function durableReportStorage(durable: Durable): ReportStorage {
  return {
    async load() {
      const value = await durable.get(TABLE, KEY);
      return Array.isArray(value)
        ? (value as unknown as ErrorReportWire[])
        : [];
    },
    async save(reports) {
      await durable.commit([
        reports.length === 0 ? { op: "del", table: TABLE, key: KEY } : {
          op: "put",
          table: TABLE,
          key: KEY,
          value: reports as unknown as JsonValue,
        },
      ]);
    },
  };
}

export interface ReporterSetup {
  apiBase: string;
  installId: string;
  bundleId: string;
  nativeBuild: number;
  platform: Platform;
  os: string;
  durable: Durable;
  /** The current screen as a pattern, such as `/games/:gameId/feed`. */
  route: () => string | undefined;
}

export function createReporter(setup: ReporterSetup): ErrorReporter {
  return new ErrorReporter({
    endpoint: `${setup.apiBase}/v1/telemetry/errors`,
    deviceId: setup.installId,
    release: {
      bundleId: setup.bundleId,
      nativeBuild: setup.nativeBuild,
      bridge: { major: BRIDGE_VERSION.major, minor: BRIDGE_VERSION.minor },
    },
    platform: setup.platform,
    os: setup.os,
    modelClass: setup.platform,
    route: setup.route,
    storage: durableReportStorage(setup.durable),
    // TODO(SCR-07a): the station names of the map in play, so a message that
    // quotes one is scrubbed. No map is loaded in a game yet.
  });
}
