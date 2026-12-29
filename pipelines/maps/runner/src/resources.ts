// What the container may use. DuckDB reads the cgroup limits itself (its
// default threads are the CPUs, its default memory limit 80% of the memory),
// so the pipeline asks DuckDB: a compiled Deno binary may not read /sys.

export interface Resources {
  /** CPUs the container may use, at least 1. */
  cpus: number;
  /** Memory of the container in bytes, or null when unknown. */
  memoryBytes: number | null;
}

const GIB = 1024 ** 3;

/**
 * Memory one osmium `extract` or `tags-filter` of an extract takes: its id
 * sets span the whole OSM id range, whatever the size of the file (about
 * 4 GiB with the ids of late 2026).
 */
export const OSMIUM_PEAK_BYTES = 4.5 * GIB;

/** DuckDB's default memory limit, as a share of the memory it sees. */
const DUCKDB_DEFAULT_MEMORY_SHARE = 0.8;

const UNITS: Record<string, number> = {
  B: 1,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
  KIB: 1024,
  MIB: 1024 ** 2,
  GIB: 1024 ** 3,
  TIB: 1024 ** 4,
};

/** DuckDB prints sizes as `9.4 GiB` or `512.0 MiB`. */
export function parseDuckdbSize(text: string): number | null {
  const m = /^\s*([\d.]+)\s*([KMGT]?i?B)\s*$/i.exec(text);
  const unit = m ? UNITS[m[2]!.toUpperCase()] : undefined;
  if (!m || unit === undefined) return null;
  const n = Number(m[1]) * unit;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** What DuckDB's default settings say about the container. */
export function resourcesFromDuckdb(
  threads: number,
  memoryLimit: string,
): Resources {
  const limit = parseDuckdbSize(memoryLimit);
  return {
    cpus: Math.max(1, Math.floor(threads) || 1),
    memoryBytes: limit === null ? null : limit / DUCKDB_DEFAULT_MEMORY_SHARE,
  };
}

export async function detectResources(): Promise<Resources> {
  const fallback = {
    cpus: Math.max(1, navigator.hardwareConcurrency || 1),
    memoryBytes: null,
  };
  try {
    const out = await new Deno.Command("duckdb", {
      args: [
        "-json",
        "-c",
        "SELECT current_setting('threads') AS threads, current_setting('memory_limit') AS memory_limit",
      ],
      stdin: "null",
      stdout: "piped",
      stderr: "null",
    }).output();
    if (!out.success) return fallback;
    const [row] = JSON.parse(new TextDecoder().decode(out.stdout)) as {
      threads: number;
      memory_limit: string;
    }[];
    return row ? resourcesFromDuckdb(row.threads, row.memory_limit) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Settings for every DuckDB script: all the container's CPUs, and at most
 * a third of its memory, since DuckDB may run next to osmium and GEOS
 * allocates outside DuckDB's limit.
 */
export function duckdbSettings(r: Resources): string {
  const lines = [`SET threads = ${r.cpus};`];
  if (r.memoryBytes !== null) {
    const mib = Math.max(256, Math.floor(r.memoryBytes / 3 / 1024 ** 2));
    lines.push(`SET memory_limit = '${mib}MiB';`);
  }
  return lines.join("\n") + "\n";
}

let detected: Promise<Resources> | undefined;

/** `detectResources`, once per process. */
export function resources(): Promise<Resources> {
  return detected ??= detectResources();
}

/** `duckdbSettings` for this container. */
export async function duckdbPreamble(): Promise<string> {
  return duckdbSettings(await resources());
}

/**
 * The feature step and the physical layers run at the same time only when
 * two osmium processes fit next to the pipeline itself.
 */
export function canRunLayersInParallel(r: Resources): boolean {
  return r.cpus >= 2 && r.memoryBytes !== null &&
    r.memoryBytes >= 2 * OSMIUM_PEAK_BYTES + 2 * GIB;
}
