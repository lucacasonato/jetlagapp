// GeoJSON text sequences (one feature per line; osmium and GDAL write them).
import type { Geometry, Position } from "./geometry.ts";
import type { OsmFeature, OsmType } from "./types.ts";

export type SeqFeature = {
  geometry: Geometry;
  properties: Record<string, unknown>;
};

/** Reads a GeoJSON sequence line by line, without holding the file in memory. */
export async function* readSeq(path: string): AsyncGenerator<SeqFeature> {
  const file = await Deno.open(path, { read: true });
  const decoder = new TextDecoder();
  let rest = "";
  const parse = (line: string): SeqFeature | null => {
    // RFC 8142 puts a record separator in front of each line.
    const text = line.replaceAll("\x1e", "").trim();
    if (text === "") return null;
    const f = JSON.parse(text) as {
      geometry: Geometry | null;
      properties: Record<string, unknown> | null;
    };
    if (!f.geometry) return null;
    return { geometry: f.geometry, properties: f.properties ?? {} };
  };
  for await (const chunk of file.readable) {
    rest += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = rest.indexOf("\n")) >= 0) {
      const f = parse(rest.slice(0, nl));
      rest = rest.slice(nl + 1);
      if (f) yield f;
    }
  }
  rest += decoder.decode();
  const f = parse(rest);
  if (f) yield f;
}

const TYPE: Record<string, OsmType> = {
  node: "node",
  way: "way",
  relation: "relation",
};
const PREFIX: Record<OsmType, string> = { node: "n", way: "w", relation: "r" };

/**
 * Reads the objects `osmium export --attributes=type,id` wrote. A closed way
 * with area tags comes out as a line and as a polygon; the polygon wins.
 */
export async function readOsmFeatures(path: string): Promise<OsmFeature[]> {
  const byRef = new Map<string, OsmFeature>();
  for await (const { geometry, properties } of readSeq(path)) {
    const type = TYPE[String(properties["@type"])];
    const id = Number(properties["@id"]);
    if (type === undefined || !Number.isFinite(id)) continue;
    const tags: Record<string, string> = {};
    for (const [k, v] of Object.entries(properties)) {
      if (!k.startsWith("@") && v !== null && v !== undefined) {
        tags[k] = String(v);
      }
    }
    const ref = `osm:${PREFIX[type]}${id}`;
    const isArea = geometry.type === "Polygon" ||
      geometry.type === "MultiPolygon";
    const previous = byRef.get(ref);
    if (previous && !isArea) continue;
    byRef.set(ref, { ref, type, id, tags, geometry });
  }
  return [...byRef.values()];
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Quantises to 1e-6 degrees and drops points that collapse onto their neighbour. */
export function quantizeLine(points: readonly Position[]): Position[] {
  const out: Position[] = [];
  for (const p of points) {
    const q: Position = [round6(p[0]), round6(p[1])];
    const last = out.at(-1);
    if (!last || last[0] !== q[0] || last[1] !== q[1]) out.push(q);
  }
  return out;
}

function quantizeRing(ring: readonly Position[]): Position[] | null {
  const q = quantizeLine(ring);
  const first = q[0]!;
  const last = q.at(-1)!;
  if (q.length > 1 && first[0] === last[0] && first[1] === last[1]) q.pop();
  if (q.length < 3) return null;
  return [...q, q[0]!];
}

/** Polygon or MultiPolygon as MultiPolygon coordinates, 1e-6 degree grid, no degenerate rings. */
export function toQuantizedMultiPolygon(
  g: Geometry,
): Position[][][] | null {
  const parts = g.type === "Polygon"
    ? [g.coordinates]
    : g.type === "MultiPolygon"
    ? g.coordinates
    : [];
  const out: Position[][][] = [];
  for (const part of parts) {
    const outer = quantizeRing(part[0]!);
    if (!outer) continue;
    const holes = part.slice(1).map(quantizeRing).filter((r) => r !== null);
    out.push([outer, ...holes]);
  }
  return out.length > 0 ? out : null;
}

/** Line or MultiLineString as MultiLineString coordinates. */
export function toQuantizedMultiLine(g: unknown): Position[][] | null {
  const geometry = g as { type: string; coordinates: unknown };
  const lines = geometry.type === "LineString"
    ? [geometry.coordinates as Position[]]
    : geometry.type === "MultiLineString"
    ? geometry.coordinates as Position[][]
    : [];
  const out = lines.map(quantizeLine).filter((l) => l.length >= 2);
  return out.length > 0 ? out : null;
}

export async function writeSeq(
  path: string,
  features: Iterable<{
    geometry: { type: string; coordinates: unknown };
    properties: Record<string, unknown>;
  }>,
): Promise<number> {
  const lines: string[] = [];
  for (const f of features) {
    lines.push(JSON.stringify({ type: "Feature", ...f }));
  }
  await Deno.writeTextFile(
    path,
    lines.length > 0 ? lines.join("\n") + "\n" : "",
  );
  return lines.length;
}
