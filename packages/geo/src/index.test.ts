import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/geo exports its public API", () => {
  for (
    const name of [
      "geodesicDistanceM",
      "geodesicDistanceCm",
      "lengthToMetres",
      "pairedToCm",
      "distanceToPolylineM",
      "PointIndex",
      "SegmentIndex",
      "PolygonIndex",
      "FIX_MAX_AGE",
      "fixUsability",
      "readBundle",
      "buildMapIndex",
      "computeAnswer",
      "lengthToCmExact",
    ]
  ) {
    expect(Object.keys(mod)).toContain(name);
  }
});
