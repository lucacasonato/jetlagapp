/** Runs a command to completion with inherited output. Throws on failure. */
export async function run(
  command: string,
  args: string[],
  options: { env?: Record<string, string>; quiet?: boolean } = {},
): Promise<void> {
  const result = await new Deno.Command(command, {
    args,
    env: options.env,
    stdin: "null",
    stdout: options.quiet ? "null" : "inherit",
    stderr: options.quiet ? "piped" : "inherit",
  }).output();
  if (!result.success) {
    const detail = options.quiet
      ? `\n${new TextDecoder().decode(result.stderr)}`
      : "";
    throw new Error(
      `${command} ${args.join(" ")} failed (exit ${result.code})${detail}`,
    );
  }
}

/**
 * Runs a long command with all its output going to `logFile`. Throws with the
 * end of the log on failure, so the console stays quiet on success.
 */
export async function runLogged(
  command: string,
  args: string[],
  options: { logFile: string; env?: Record<string, string>; cwd?: string },
): Promise<void> {
  const result = await new Deno.Command(command, {
    args,
    env: options.env,
    cwd: options.cwd,
    stdin: "null",
  }).output();
  const decoder = new TextDecoder();
  const text = decoder.decode(result.stdout) + decoder.decode(result.stderr);
  await Deno.writeTextFile(options.logFile, text);
  if (!result.success) {
    const tail = text.trimEnd().split("\n").slice(-20).join("\n");
    throw new Error(
      `${command} ${
        args.join(" ")
      } failed (exit ${result.code}), log: ${options.logFile}\n${tail}`,
    );
  }
}

/** Runs a command and returns its trimmed stdout. */
export async function capture(
  command: string,
  args: string[],
  env?: Record<string, string>,
): Promise<string> {
  const result = await new Deno.Command(command, { args, env }).output();
  if (!result.success) {
    throw new Error(
      `${command} ${args.join(" ")} failed: ${
        new TextDecoder().decode(result.stderr)
      }`,
    );
  }
  return new TextDecoder().decode(result.stdout).trim();
}

export async function commandExists(command: string): Promise<boolean> {
  try {
    await new Deno.Command(command, {
      args: ["--version"],
      stdout: "null",
      stderr: "null",
    }).output();
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

/** Polls until `check` stops throwing. */
export async function waitFor(
  what: string,
  check: () => Promise<void>,
  options: { timeout?: Temporal.Duration; interval?: Temporal.Duration } = {},
): Promise<void> {
  const timeout = (options.timeout ?? Temporal.Duration.from({ seconds: 60 }))
    .total({ unit: "milliseconds" });
  const interval = (options.interval ?? Temporal.Duration.from({ seconds: 1 }))
    .total({ unit: "milliseconds" });
  const started = performance.now();
  let last: unknown;
  while (performance.now() - started < timeout) {
    try {
      await check();
      return;
    } catch (error) {
      last = error;
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
  }
  throw new Error(
    `${what} was not ready in time: ${
      last instanceof Error ? last.message : String(last)
    }`,
  );
}
