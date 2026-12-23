// Test helper: the small synthetic map from the MAP-01 generator, as bytes.
// Shared by the Vitest tests and the Deno determinism test.
import type { MapManifest } from "../format/index.ts";

// The generator is loaded by URL at run time: it is not erasable TypeScript
// (parameter properties), so the geo typecheck must not follow the import.
type Generator = {
  generateSyntheticMap(
    opts: { preset: "small" | "japan"; seed: number },
  ): Promise<{
    manifest: MapManifest;
    files: { key: string; bytes: Uint8Array }[];
  }>;
};
const GENERATOR = new URL(
  "../../../../pipelines/maps/synthetic/src/mod.ts",
  import.meta.url,
);

export type SmallMap = {
  manifest: MapManifest;
  bundleBytes: Uint8Array;
};

const cached: Partial<Record<"small" | "japan", Promise<SmallMap>>> = {};

export function smallMap(): Promise<SmallMap> {
  return syntheticMap("small");
}

/** The Japan-scale map: 8,500 stations. Takes about a second to generate. */
export function japanMap(): Promise<SmallMap> {
  return syntheticMap("japan");
}

function syntheticMap(preset: "small" | "japan"): Promise<SmallMap> {
  return cached[preset] ??= (async () => {
    const generator = await import(GENERATOR.href) as Generator;
    const map = await generator.generateSyntheticMap({ preset, seed: 1 });
    const entry = map.manifest.files.find((f) => f.role === "bundle");
    if (entry === undefined || entry.status !== "present") {
      throw new Error("generator produced no bundle");
    }
    const file = map.files.find((f) => f.key === entry.path);
    if (file === undefined) throw new Error("bundle file missing");
    return { manifest: map.manifest, bundleBytes: file.bytes };
  })();
}

/** Deterministic pseudo-random numbers in [0, 1) (xorshift32; no Math.random). */
export function lcg(seed: number): () => number {
  let x = (seed >>> 0) || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x1_0000_0000;
  };
}
