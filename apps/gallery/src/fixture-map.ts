import {
  type FixtureMap,
  loadFixtureMap,
  loadRealMap,
  type MapGenerator,
  type RealFixtureMap,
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

// The real fixture map (MAP-08) is a directory of content-addressed files.
// Vite serves them as URLs, and the loader checks every file against the
// pinned manifest hash.
const realMapFiles = import.meta.glob<string>(
  "../../../packages/fixtures/maps/monaco/[0-9a-f]*",
  { query: "?url", import: "default" },
);

/** The Monaco fixture map, fetched from the dev server or the build output. */
export function galleryRealMap(): Promise<RealFixtureMap> {
  return loadRealMap({
    reader: async (name) => {
      const entry = Object.entries(realMapFiles).find(([path]) =>
        path.endsWith(`/${name}`)
      );
      if (entry === undefined) throw new Error(`${name} is not in the bundle`);
      const response = await fetch(await entry[1]());
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
  });
}
