// Fixture files of the file readers (`test/files/fixtures`):
//   physical/  the self-test map of the map pipeline, built with its image
//   divisions/ layer files written by `ogr2ogr` the way MAP-04a does, from gen.py
//   expected/  what GDAL reads from them, and what the pipeline's reference
//              DEM reader returns (dem-reference.json)
// This module also makes a snapshot of what the readers make of them. The
// Vitest suite and the Deno test both compute it and compare it with
// `files.json`, so a result that depends on the runtime fails in one of them.
// Regenerate with `UPDATE_GOLDEN=1 pnpm exec vitest run packages/geo`.

import { readFileSync } from "node:fs";
import { parseMapManifest, sha256Hex } from "../format/index.ts";
import type { MapManifest } from "../format/index.ts";
import {
  createDem,
  type MapFileSource,
  readLayerFile,
  readMapExtras,
} from "../files/index.ts";

const ROOT = new URL("../../test/files/fixtures/", import.meta.url);

export function fixture(path: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(path, ROOT)));
}

export function fixtureText(path: string): string {
  return readFileSync(new URL(path, ROOT), "utf8");
}

/** The manifest of the physical fixture map, which the pipeline built. */
export function physicalManifest(): MapManifest {
  const name =
    "physical/74697301afb95f4eaf2f3bdc00f7d9e481dce891816f82836cfe57d4bf7b5e5a.manifest.json";
  return parseMapManifest(JSON.parse(fixtureText(name)));
}

/** Serves the physical fixture map's files by manifest path. */
export const physicalSource: MapFileSource = (path) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  try {
    return Promise.resolve(fixture(`physical/${name}`));
  } catch {
    // The basemap and other files that are not in the fixtures.
    return Promise.resolve(null);
  }
};

/** Positions where the DEM snapshot is taken: in the fixture place, inland and at sea. */
export const DEM_POINTS: readonly (readonly [lon: number, lat: number])[] = [
  [7.45, 43.714],
  [7.45, 43.75],
  [7.45, 43.777],
  [7.4123, 43.7311],
  [7.4987, 43.7899],
  [7.42, 43.7001],
];

export async function computeFilesSnapshot(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const hash = (value: unknown) =>
    sha256Hex(
      new TextEncoder().encode(JSON.stringify(value)),
    );
  const manifest = physicalManifest();
  const extras = await readMapExtras(manifest, physicalSource);
  for (const [layer, features] of Object.entries(extras.layers)) {
    out[`layer:${layer}`] = {
      ids: features.map((f) => f.id),
      sha256: await hash(features),
    };
  }
  out["streets"] = {
    ids: extras.streets!.map((w) => w.id),
    sha256: await hash(extras.streets),
  };
  for (
    const [layer, file] of [
      ["admin_division_2", "divisions/admin_division_2.fgb"],
      ["admin_border_1", "divisions/admin_border_1.fgb"],
    ] as const
  ) {
    const features = readLayerFile(fixture(file), layer);
    out[`layer:${layer}`] = {
      count: features.length,
      sha256: await hash(features),
    };
  }
  const bbox = readLayerFile(
    fixture("divisions/admin_division_2.fgb"),
    "admin_division_2",
    {
      bbox: [7.4, 43.7, 7.42, 43.715],
    },
  );
  out["bbox"] = bbox.map((f) => f.id);
  const dem = createDem(
    fixture(
      "physical/d88d6ea70a33620faf4e14feb98420d777aa2c8fee97d561635c1ecae8faba89.pmtiles",
    ),
  );
  out["dem"] = DEM_POINTS.map(([lon, lat]) => dem.elevationM(lon, lat));
  return out;
}
