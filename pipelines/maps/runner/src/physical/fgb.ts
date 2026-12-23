// A minimal FlatGeobuf header reader: enough to check that a layer file meets
// `LAYER_FILE_REQUIREMENTS` (index, CRS, geometry type, columns). Reading
// features is the geo engine's job (GEO side, with the `flatgeobuf` package).

const MAGIC = [0x66, 0x67, 0x62, 0x03, 0x66, 0x67, 0x62];

const GEOMETRY_TYPES = [
  "Unknown",
  "Point",
  "LineString",
  "Polygon",
  "MultiPoint",
  "MultiLineString",
  "MultiPolygon",
] as const;

export interface FgbHeader {
  name: string;
  geometryType: string;
  featuresCount: number;
  /** 0 means the file has no spatial index. */
  indexNodeSize: number;
  crsCode: number;
  envelope: readonly number[];
  columns: readonly string[];
}

export class FgbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FgbError";
  }
}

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

/**
 * Problems of a layer file against `LAYER_FILE_REQUIREMENTS` (02 §2.5): empty
 * means the file is fine.
 */
export function checkLayerFile(
  header: FgbHeader,
  expected: { geometry: string; columns: readonly string[] },
): string[] {
  const problems: string[] = [];
  if (header.indexNodeSize === 0) problems.push("no spatial index");
  if (header.crsCode !== 4326) problems.push(`crs is ${header.crsCode}`);
  if (header.geometryType !== expected.geometry) {
    problems.push(`geometry type is ${header.geometryType}`);
  }
  if (header.featuresCount === 0) problems.push("no features");
  for (const column of expected.columns) {
    if (!header.columns.includes(column)) problems.push(`no column ${column}`);
  }
  return problems;
}

/** Reads the header from the start of a FlatGeobuf file. */
export function readFgbHeader(bytes: Uint8Array): FgbHeader {
  if (bytes.length < 12 || MAGIC.some((b, i) => bytes[i] !== b)) {
    throw new FgbError("not a FlatGeobuf file");
  }
  const size = new DataView(bytes.buffer, bytes.byteOffset + 8, 4).getUint32(
    0,
    true,
  );
  if (bytes.length < 12 + size) throw new FgbError("truncated header");
  const view = new DataView(bytes.buffer, bytes.byteOffset + 12, size);
  const table = view.getUint32(0, true);

  const at = (i: number) => field(view, table, i);
  const nameAt = at(0);
  const envelopeAt = at(1);
  const typeAt = at(2);
  const columnsAt = at(7);
  const countAt = at(8);
  const indexAt = at(9);
  const crsAt = at(10);

  const envelope: number[] = [];
  if (envelopeAt >= 0) {
    const start = envelopeAt + view.getUint32(envelopeAt, true);
    const n = view.getUint32(start, true);
    for (let i = 0; i < n; i++) {
      envelope.push(view.getFloat64(start + 4 + i * 8, true));
    }
  }

  const columns: string[] = [];
  if (columnsAt >= 0) {
    const start = columnsAt + view.getUint32(columnsAt, true);
    const n = view.getUint32(start, true);
    for (let i = 0; i < n; i++) {
      const slot = start + 4 + i * 4;
      const columnTable = slot + view.getUint32(slot, true);
      const nameField = field(view, columnTable, 0);
      columns.push(nameField < 0 ? "" : readString(view, nameField));
    }
  }

  let crsCode = 0;
  if (crsAt >= 0) {
    const crsTable = crsAt + view.getUint32(crsAt, true);
    const codeAt = field(view, crsTable, 1);
    if (codeAt >= 0) crsCode = view.getInt32(codeAt, true);
  }

  return {
    name: nameAt < 0 ? "" : readString(view, nameAt),
    geometryType: GEOMETRY_TYPES[typeAt < 0 ? 0 : view.getUint8(typeAt)] ??
      "Other",
    featuresCount: countAt < 0 ? 0 : Number(view.getBigUint64(countAt, true)),
    // The default of the schema is 16.
    indexNodeSize: indexAt < 0 ? 16 : view.getUint16(indexAt, true),
    crsCode,
    envelope,
    columns,
  };
}

/** Reads the header of a (possibly large) file without reading the features. */
export async function readFgbHeaderOf(path: string): Promise<FgbHeader> {
  const file = await Deno.open(path, { read: true });
  try {
    const prefix = new Uint8Array(12);
    const read = (await file.read(prefix)) ?? 0;
    if (read < 12 || MAGIC.some((b, i) => prefix[i] !== b)) {
      throw new FgbError("not a FlatGeobuf file");
    }
    const size = new DataView(prefix.buffer).getUint32(8, true);
    const bytes = new Uint8Array(12 + size);
    bytes.set(prefix);
    let at = 12;
    while (at < bytes.length) {
      const n = await file.read(bytes.subarray(at));
      if (n === null) throw new FgbError("truncated header");
      at += n;
    }
    return readFgbHeader(bytes);
  } finally {
    file.close();
  }
}
