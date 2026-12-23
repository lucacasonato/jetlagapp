// A small FlatGeobuf reader over bytes in memory (02 §2.5).
//
// Why not the `flatgeobuf` package: its bbox search works over HTTP Range
// requests only, and map files are read whole from the object store or the
// offline pack (05 §7.4). The reader here needs no I/O: header, packed
// Hilbert R-tree search and feature decoding are about 300 lines of
// `DataView` code. It runs unchanged in Deno, browsers and workers.
//
// Format: https://flatgeobuf.org (magic, size-prefixed header, optional packed
// R-tree, size-prefixed features). Only what the pipeline writes is decoded:
// line and polygon geometries and scalar or string properties.

const MAGIC = [0x66, 0x67, 0x62, 0x03, 0x66, 0x67, 0x62];
const NODE_BYTES = 40;

export class FgbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FgbError";
  }
}

/** `[minLon, minLat, maxLon, maxLat]` in degrees. */
export type Bbox = readonly [number, number, number, number];

const GEOMETRY_TYPES = [
  "Unknown",
  "Point",
  "LineString",
  "Polygon",
  "MultiPoint",
  "MultiLineString",
  "MultiPolygon",
] as const;
type GeometryType = (typeof GEOMETRY_TYPES)[number] | "Other";

// Column types of the FlatGeobuf schema.
const COLUMN = {
  byte: 0,
  ubyte: 1,
  bool: 2,
  short: 3,
  ushort: 4,
  int: 5,
  uint: 6,
  long: 7,
  ulong: 8,
  float: 9,
  double: 10,
  string: 11,
  json: 12,
  datetime: 13,
  binary: 14,
} as const;

export type FgbHeader = {
  readonly geometryType: GeometryType;
  readonly featuresCount: number;
  /** 0: no spatial index. */
  readonly indexNodeSize: number;
  readonly crsCode: number;
  readonly columns: readonly { readonly name: string; readonly type: number }[];
};

/** A geometry as the file stores it: coordinates in lon/lat. */
export type FgbGeometry =
  | { readonly kind: "lines"; readonly lines: readonly Float64Array[] }
  /** Rings are as stored. The first ring of a polygon is its exterior. */
  | {
    readonly kind: "polygons";
    readonly polygons: readonly (readonly Float64Array[])[];
  };

/** A decoded feature. Coordinates are flat `[lon, lat, lon, lat, ...]`. */
export type FgbFeature = {
  readonly properties: Readonly<Record<string, unknown>>;
  /** Null for a feature without geometry. */
  readonly geometry: FgbGeometry | null;
};

/** Field `index` of the flatbuffers table at `table`, as the position of its value or -1. */
function field(view: DataView, table: number, index: number): number {
  const vtable = table - view.getInt32(table, true);
  const size = view.getUint16(vtable, true);
  const slot = 4 + index * 2;
  if (slot >= size) return -1;
  const offset = view.getUint16(vtable + slot, true);
  return offset === 0 ? -1 : table + offset;
}

function readString(view: DataView, position: number): string {
  const start = position + view.getUint32(position, true);
  const length = view.getUint32(start, true);
  return new TextDecoder().decode(
    new Uint8Array(view.buffer, view.byteOffset + start + 4, length),
  );
}

/** Start of the elements of the vector at `position`, and its length. */
function vector(
  view: DataView,
  position: number,
): { start: number; length: number } {
  const pos = position + view.getUint32(position, true);
  return { start: pos + 4, length: view.getUint32(pos, true) };
}

function u64(view: DataView, pos: number): number {
  return view.getUint32(pos, true) + view.getUint32(pos + 4, true) * 2 ** 32;
}

function f64s(view: DataView, position: number): Float64Array {
  const { start, length } = vector(view, position);
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = view.getFloat64(start + i * 8, true);
  }
  return out;
}

function u32s(view: DataView, position: number): Uint32Array {
  const { start, length } = vector(view, position);
  const out = new Uint32Array(length);
  for (let i = 0; i < length; i++) out[i] = view.getUint32(start + i * 4, true);
  return out;
}

/** Splits flat coordinates at `ends` (counted in points). No `ends`: one part. */
function split(xy: Float64Array, ends: Uint32Array | null): Float64Array[] {
  if (ends === null || ends.length === 0) return [xy];
  const out: Float64Array[] = [];
  let from = 0;
  for (const end of ends) {
    out.push(xy.subarray(from * 2, end * 2));
    from = end;
  }
  return out;
}

function decodeGeometry(
  view: DataView,
  table: number,
  fallback: GeometryType,
): FgbGeometry | null {
  const typeAt = field(view, table, 6);
  const stored: GeometryType = typeAt < 0
    ? "Unknown"
    : GEOMETRY_TYPES[view.getUint8(typeAt)] ?? "Other";
  const type = stored === "Unknown" ? fallback : stored;
  const xyAt = field(view, table, 1);
  const endsAt = field(view, table, 0);
  const partsAt = field(view, table, 7);
  const ends = endsAt < 0 ? null : u32s(view, endsAt);
  if (type === "LineString" || type === "MultiLineString") {
    if (xyAt < 0) return null;
    return { kind: "lines", lines: split(f64s(view, xyAt), ends) };
  }
  if (type === "Polygon") {
    if (xyAt < 0) return null;
    return { kind: "polygons", polygons: [split(f64s(view, xyAt), ends)] };
  }
  if (type === "MultiPolygon") {
    const polygons: Float64Array[][] = [];
    if (partsAt >= 0) {
      const { start, length } = vector(view, partsAt);
      for (let i = 0; i < length; i++) {
        const slot = start + i * 4;
        const part = decodeGeometry(
          view,
          slot + view.getUint32(slot, true),
          "Polygon",
        );
        if (part?.kind === "polygons") {
          polygons.push(...part.polygons.map((p) => [...p]));
        }
      }
    } else if (xyAt >= 0) {
      // One polygon without parts.
      polygons.push(split(f64s(view, xyAt), ends));
    }
    return polygons.length === 0 ? null : { kind: "polygons", polygons };
  }
  throw new FgbError(`unsupported geometry type ${type}`);
}

function decodeProperties(
  view: DataView,
  position: number,
  columns: FgbHeader["columns"],
): Record<string, unknown> {
  const { start, length } = vector(view, position);
  const out: Record<string, unknown> = {};
  const decoder = new TextDecoder();
  let pos = start;
  const end = start + length;
  while (pos < end) {
    const index = view.getUint16(pos, true);
    pos += 2;
    const column = columns[index];
    if (column === undefined) throw new FgbError("property of unknown column");
    let value: unknown;
    switch (column.type) {
      case COLUMN.byte:
        value = view.getInt8(pos);
        pos += 1;
        break;
      case COLUMN.ubyte:
        value = view.getUint8(pos);
        pos += 1;
        break;
      case COLUMN.bool:
        value = view.getUint8(pos) !== 0;
        pos += 1;
        break;
      case COLUMN.short:
        value = view.getInt16(pos, true);
        pos += 2;
        break;
      case COLUMN.ushort:
        value = view.getUint16(pos, true);
        pos += 2;
        break;
      case COLUMN.int:
        value = view.getInt32(pos, true);
        pos += 4;
        break;
      case COLUMN.uint:
        value = view.getUint32(pos, true);
        pos += 4;
        break;
      case COLUMN.long:
        value = Number(view.getBigInt64(pos, true));
        pos += 8;
        break;
      case COLUMN.ulong:
        value = Number(view.getBigUint64(pos, true));
        pos += 8;
        break;
      case COLUMN.float:
        value = view.getFloat32(pos, true);
        pos += 4;
        break;
      case COLUMN.double:
        value = view.getFloat64(pos, true);
        pos += 8;
        break;
      case COLUMN.string:
      case COLUMN.json:
      case COLUMN.datetime:
      case COLUMN.binary: {
        const n = view.getUint32(pos, true);
        pos += 4;
        if (pos + n > end) throw new FgbError("truncated property");
        value = column.type === COLUMN.binary ? null : decoder.decode(
          new Uint8Array(view.buffer, view.byteOffset + pos, n),
        );
        pos += n;
        break;
      }
      default:
        throw new FgbError(`unsupported column type ${column.type}`);
    }
    out[column.name] = value;
  }
  return out;
}

/** Bounding box of a decoded geometry. */
export function geometryBbox(
  geometry: FgbGeometry,
): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const parts = geometry.kind === "lines"
    ? geometry.lines
    : geometry.polygons.flat();
  for (const xy of parts) {
    for (let i = 0; i < xy.length; i += 2) {
      const x = xy[i]!;
      const y = xy[i + 1]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return [minX, minY, maxX, maxY];
}

function intersects(a: Bbox, b: Bbox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

/** An open FlatGeobuf file. */
export class FlatGeobuf {
  readonly header: FgbHeader;
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  /** Start of the R-tree, or -1. */
  readonly #indexAt: number;
  readonly #featuresAt: number;

  private constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    if (bytes.length < 12 || MAGIC.some((b, i) => bytes[i] !== b)) {
      throw new FgbError("not a FlatGeobuf file");
    }
    const size = this.#view.getUint32(8, true);
    if (bytes.length < 12 + size) throw new FgbError("truncated header");
    this.header = readHeader(
      new DataView(bytes.buffer, bytes.byteOffset + 12, size),
    );
    const { featuresCount, indexNodeSize } = this.header;
    let pos = 12 + size;
    if (indexNodeSize > 0) {
      if (featuresCount === 0) throw new FgbError("index without a count");
      this.#indexAt = pos;
      pos += treeNodes(featuresCount, indexNodeSize).total * NODE_BYTES;
    } else {
      this.#indexAt = -1;
    }
    if (pos > bytes.length) throw new FgbError("truncated index");
    this.#featuresAt = pos;
  }

  static open(bytes: Uint8Array): FlatGeobuf {
    try {
      return new FlatGeobuf(bytes);
    } catch (e) {
      if (e instanceof FgbError) throw e;
      // A `DataView` read past the end.
      throw new FgbError("truncated file");
    }
  }

  /**
   * Features whose bounding box meets `bbox`, or all of them. In file order.
   * With a spatial index only the matching nodes are visited; without one
   * every feature is decoded and checked.
   */
  features(bbox?: Bbox): FgbFeature[] {
    try {
      return this.#features(bbox);
    } catch (e) {
      if (e instanceof FgbError) throw e;
      throw new FgbError("truncated or corrupt file");
    }
  }

  #features(bbox: Bbox | undefined): FgbFeature[] {
    const out: FgbFeature[] = [];
    if (bbox !== undefined && this.#indexAt >= 0) {
      for (const offset of this.#search(bbox)) {
        out.push(this.#feature(this.#featuresAt + offset).feature);
      }
      return out;
    }
    let pos = this.#featuresAt;
    const total = this.header.featuresCount;
    for (let n = 0; total === 0 ? pos < this.#bytes.length : n < total; n++) {
      const { feature, next } = this.#feature(pos);
      pos = next;
      if (bbox !== undefined) {
        if (feature.geometry === null) continue;
        if (!intersects(geometryBbox(feature.geometry), bbox)) continue;
      }
      out.push(feature);
    }
    return out;
  }

  #feature(pos: number): { feature: FgbFeature; next: number } {
    const view = this.#view;
    const size = view.getUint32(pos, true);
    if (pos + 4 + size > this.#bytes.length) {
      throw new FgbError("truncated feature");
    }
    const buffer = new DataView(
      this.#bytes.buffer,
      this.#bytes.byteOffset + pos + 4,
      size,
    );
    const table = buffer.getUint32(0, true);
    const geometryAt = field(buffer, table, 0);
    const propertiesAt = field(buffer, table, 1);
    const geometry = geometryAt < 0 ? null : decodeGeometry(
      buffer,
      geometryAt + buffer.getUint32(geometryAt, true),
      this.header.geometryType,
    );
    const properties = propertiesAt < 0
      ? {}
      : decodeProperties(buffer, propertiesAt, this.header.columns);
    return { feature: { properties, geometry }, next: pos + 4 + size };
  }

  /** Offsets (from the first feature) of the leaves that meet `bbox`, ascending. */
  #search(bbox: Bbox): number[] {
    const { featuresCount, indexNodeSize } = this.header;
    const { levels } = treeNodes(featuresCount, indexNodeSize);
    const view = this.#view;
    const leafStart = levels[0]![0];
    const found: number[] = [];
    // [node index, level], starting at the root.
    const stack: [number, number][] = [[0, levels.length - 1]];
    while (stack.length > 0) {
      const [first, level] = stack.pop()!;
      const end = Math.min(first + indexNodeSize, levels[level]![1]);
      for (let i = first; i < end; i++) {
        const pos = this.#indexAt + i * NODE_BYTES;
        const node: Bbox = [
          view.getFloat64(pos, true),
          view.getFloat64(pos + 8, true),
          view.getFloat64(pos + 16, true),
          view.getFloat64(pos + 24, true),
        ];
        if (!intersects(node, bbox)) continue;
        const offset = u64(view, pos + 32);
        if (i >= leafStart) found.push(offset);
        else stack.push([offset, level - 1]);
      }
    }
    return found.sort((a, b) => a - b);
  }
}

/**
 * Layout of the packed R-tree: the `[first, end)` node range of each level,
 * leaves first and the root last, and the node count.
 */
function treeNodes(
  count: number,
  nodeSize: number,
): { levels: [number, number][]; total: number } {
  if (nodeSize < 2) throw new FgbError("bad index node size");
  const sizes = [count];
  let n = count;
  let total = count;
  do {
    n = Math.ceil(n / nodeSize);
    total += n;
    sizes.push(n);
  } while (n !== 1);
  const levels: [number, number][] = [];
  let rest = total;
  for (const size of sizes) {
    levels.push([rest - size, rest]);
    rest -= size;
  }
  return { levels, total };
}

function readHeader(view: DataView): FgbHeader {
  const table = view.getUint32(0, true);
  const pos = (i: number) => field(view, table, i);
  const typeAt = pos(2);
  const columnsAt = pos(7);
  const countAt = pos(8);
  const indexAt = pos(9);
  const crsAt = pos(10);

  const columns: { name: string; type: number }[] = [];
  if (columnsAt >= 0) {
    const { start, length } = vector(view, columnsAt);
    for (let i = 0; i < length; i++) {
      const slot = start + i * 4;
      const columnTable = slot + view.getUint32(slot, true);
      const nameAt = field(view, columnTable, 0);
      const typeField = field(view, columnTable, 1);
      columns.push({
        name: nameAt < 0 ? "" : readString(view, nameAt),
        type: typeField < 0 ? 0 : view.getUint8(typeField),
      });
    }
  }
  let crsCode = 0;
  if (crsAt >= 0) {
    const crsTable = crsAt + view.getUint32(crsAt, true);
    const codeAt = field(view, crsTable, 1);
    if (codeAt >= 0) crsCode = view.getInt32(codeAt, true);
  }
  return {
    geometryType: GEOMETRY_TYPES[typeAt < 0 ? 0 : view.getUint8(typeAt)] ??
      "Other",
    featuresCount: countAt < 0 ? 0 : u64(view, countAt),
    // The default of the schema is 16.
    indexNodeSize: indexAt < 0 ? 16 : view.getUint16(indexAt, true),
    crsCode,
    columns,
  };
}
