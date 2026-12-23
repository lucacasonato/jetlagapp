// Readers of the map version's files that the bundle does not carry (02 §2.5):
// FlatGeobuf layer files and the street file, and the Terrarium PMTiles DEM.
export { type Bbox, FgbError, FlatGeobuf } from "./flatgeobuf.ts";
export { readLayerFile, type ReadOptions, readStreetFile } from "./layers.ts";
export {
  createDem,
  createDemFromSpec,
  DEM_CANONICAL_ZOOM,
  DemError,
} from "./dem.ts";
export { PmtilesArchive, PmtilesError } from "./pmtiles.ts";
export { decodePngRgb, PngError } from "./png.ts";
export {
  type MapExtras,
  MapFileError,
  type MapFileErrorCode,
  type MapFileSource,
  readMapExtras,
} from "./extras.ts";
