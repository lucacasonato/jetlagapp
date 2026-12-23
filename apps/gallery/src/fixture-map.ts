import {
  type FixtureMap,
  loadFixtureMap,
  type MapGenerator,
  type SyntheticPreset,
} from "@jetlag/fixtures";

// The fixture map loader (TEST-01a) finds the synthetic map generator by URL,
// which a bundle can't do. The gallery gives it the module instead: the glob
// makes Vite bundle the generator, and the `@jetlag/geo/format` alias in
// `vite.config.ts` resolves its import.
const generators = import.meta.glob<MapGenerator>(
  "../../../pipelines/maps/synthetic/src/mod.ts",
);

/** The synthetic fixture map, generated in the browser and cached. */
export async function galleryFixtureMap(
  preset: SyntheticPreset = "small",
): Promise<FixtureMap> {
  const load = Object.values(generators)[0];
  if (load === undefined) throw new Error("map generator not found");
  return await loadFixtureMap({ preset, generator: await load() });
}
