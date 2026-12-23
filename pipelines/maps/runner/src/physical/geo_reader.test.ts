import { assertEquals } from "@std/assert";
import { createDem } from "@jetlag/geo";
import { PmtilesReader } from "./pmtiles.ts";
import { demElevationAt } from "./verify.ts";

// The geo engine's DEM sampler (`@jetlag/geo`, files/dem.ts) must give the
// numbers of this reader, bit for bit. The archive is the one the pipeline
// built for the geo package's fixtures.
const DEM = new URL(
  "../../../../../packages/geo/test/files/fixtures/physical/d88d6ea70a33620faf4e14feb98420d777aa2c8fee97d561635c1ecae8faba89.pmtiles",
  import.meta.url,
);

Deno.test("the geo engine's DEM sampler gives the reference reader's values", async () => {
  const bytes = await Deno.readFile(DEM);
  const reference = await PmtilesReader.open(bytes);
  const dem = createDem(bytes);
  let checked = 0;
  for (let i = 0; i <= 24; i++) {
    for (let j = 0; j <= 24; j++) {
      const lon = 7.4 + i * 0.0041;
      const lat = 43.7 + j * 0.0043;
      assertEquals(
        dem.elevationM(lon, lat),
        await demElevationAt(reference, lon, lat),
      );
      checked++;
    }
  }
  assertEquals(checked, 625);
});
