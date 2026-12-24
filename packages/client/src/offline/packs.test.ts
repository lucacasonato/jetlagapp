import type { PackStatus } from "@jetlag/bridge";
import { describe, expect, test } from "vitest";
import { packSource } from "./packs.ts";

const status = (state: PackStatus["state"]): PackStatus => ({
  mapVersionId: "mv_1",
  state,
  bytesDownloaded: 0,
  totalBytes: 0,
});

const bridge = (caps: string[], state: PackStatus["state"] | "throws") =>
  ({
    capabilities: new Set(caps),
    packs: {
      status: () =>
        state === "throws"
          ? Promise.reject(new Error("x"))
          : Promise.resolve(status(state)),
      baseUrl: () => Promise.resolve("jetlag-pack://localhost/mv_1/"),
    },
  }) as never;

describe("packSource", () => {
  test("uses the pack once it is complete", async () => {
    expect(
      await packSource(bridge(["packs.v1"], "complete"), "mv_1", "https://n/"),
    ).toEqual({ base: "jetlag-pack://localhost/mv_1/", local: true });
  });

  test("uses the network while the pack is partial, absent or unreadable", async () => {
    for (
      const state of ["downloading", "absent", "failed", "throws"] as const
    ) {
      expect(
        await packSource(bridge(["packs.v1"], state), "mv_1", "https://n/"),
      ).toEqual({ base: "https://n/", local: false });
    }
  });

  test("uses the network without the capability", async () => {
    expect(await packSource(bridge([], "complete"), "mv_1", "https://n/"))
      .toEqual({ base: "https://n/", local: false });
  });
});
