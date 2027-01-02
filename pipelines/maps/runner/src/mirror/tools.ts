// What the mirror needs from osmium. Tests replace it with a fake.
import type { Box } from "./tiles.ts";
import { exec } from "../tools.ts";

/** What every file the mirror writes says in its header. */
export interface MirrorHeader {
  sequence: number;
  /** `2027-01-01T00:00:00Z`. */
  timestamp: string;
  baseUrl: string;
}

export interface MirrorTools {
  /** The replication timestamp and sequence in the PBF header, when there. */
  header(pbf: string): Promise<{ timestamp?: string; sequence?: number }>;
  /** `osmium apply-changes`: `input` plus the changes, written to `output`. */
  applyChanges(
    input: string,
    changes: readonly string[],
    output: string,
    header: MirrorHeader,
  ): Promise<void>;
  /** `osmium tags-filter`, keeping referenced objects. */
  tagsFilter(
    input: string,
    output: string,
    expressions: readonly string[],
    header: MirrorHeader,
  ): Promise<void>;
  /**
   * One `osmium extract` pass (strategy `smart`) writing one file per box.
   * Relations of `relationTypes` that touch a box are kept whole in it.
   */
  extractBoxes(
    input: string,
    outputs: readonly { box: Box; path: string }[],
    relationTypes: readonly string[],
    header: MirrorHeader,
  ): Promise<void>;
  /** Whether the file holds no objects. */
  isEmpty(pbf: string): Promise<boolean>;
}

const headerArgs = (h: MirrorHeader) => [
  `--output-header=osmosis_replication_timestamp=${h.timestamp}`,
  `--output-header=osmosis_replication_sequence_number=${h.sequence}`,
  `--output-header=osmosis_replication_base_url=${h.baseUrl}`,
  `--output-header=timestamp=${h.timestamp}`,
];

export class ProcessMirrorTools implements MirrorTools {
  async header(pbf: string) {
    const { stdout } = await exec("osmium", ["fileinfo", "-j", pbf]);
    const option = (JSON.parse(stdout) as {
      header?: { option?: Record<string, string> };
    }).header?.option ?? {};
    const ts = option["osmosis_replication_timestamp"];
    const seq = option["osmosis_replication_sequence_number"];
    return {
      ...(ts ? { timestamp: ts } : {}),
      ...(seq && /^\d+$/.test(seq) ? { sequence: Number(seq) } : {}),
    };
  }

  async applyChanges(
    input: string,
    changes: readonly string[],
    output: string,
    header: MirrorHeader,
  ) {
    await exec("osmium", [
      "apply-changes",
      "--overwrite",
      ...headerArgs(header),
      "-o",
      output,
      input,
      ...changes,
    ]);
  }

  async tagsFilter(
    input: string,
    output: string,
    expressions: readonly string[],
    header: MirrorHeader,
  ) {
    await exec("osmium", [
      "tags-filter",
      "--overwrite",
      ...headerArgs(header),
      "-o",
      output,
      input,
      ...expressions,
    ]);
  }

  async extractBoxes(
    input: string,
    outputs: readonly { box: Box; path: string }[],
    relationTypes: readonly string[],
    header: MirrorHeader,
  ) {
    const config = `${input}.extract.json`;
    await Deno.writeTextFile(
      config,
      JSON.stringify({
        extracts: outputs.map((o) => ({ output: o.path, bbox: o.box })),
      }),
    );
    try {
      await exec("osmium", [
        "extract",
        "--overwrite",
        "--strategy=smart",
        "-S",
        `types=${relationTypes.join(",")}`,
        ...headerArgs(header),
        "-c",
        config,
        input,
      ]);
    } finally {
      await Deno.remove(config).catch(() => {});
    }
  }

  async isEmpty(pbf: string) {
    // Only ever asked of small files. (`fileinfo -e -j` fails on an empty one.)
    const { stdout } = await exec("osmium", ["cat", "-f", "opl", pbf]);
    return stdout.trim() === "";
  }
}
