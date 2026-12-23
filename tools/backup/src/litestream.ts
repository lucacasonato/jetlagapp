import type { Restorer } from "./drill.ts";

export interface LitestreamOptions {
  /** Path of the `litestream` binary. */
  bin: string;
  /** Litestream config; its `dbs[].path` entries must resolve under `dataDir`. */
  config: string;
  /** Where the live databases are (or would be): `DATA_DIR`. */
  dataDir: string;
}

/**
 * Restores through `litestream restore`, looking replicas up by the live path
 * in the config and writing to a different `-o` path, so a drill never touches
 * the live files.
 */
export class LitestreamRestorer implements Restorer {
  constructor(readonly options: LitestreamOptions) {}

  async restore(name: string, output: string): Promise<void> {
    const { bin, config, dataDir } = this.options;
    const command = new Deno.Command(bin, {
      args: [
        "restore",
        "-config",
        config,
        "-o",
        output,
        `${dataDir}/${name}.db`,
      ],
      stdout: "piped",
      stderr: "piped",
      env: { DATA_DIR: dataDir },
    });
    const result = await command.output();
    if (!result.success) {
      const text = new TextDecoder().decode(result.stderr).trim();
      throw new Error(`litestream restore ${name} failed: ${text}`);
    }
  }
}
