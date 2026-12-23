/** Names of the ports in `wanted` that already accept connections. */
export async function portsInUse(
  wanted: Record<string, number>,
): Promise<string[]> {
  const busy: string[] = [];
  for (const [name, port] of Object.entries(wanted)) {
    try {
      const connection = await Deno.connect({ hostname: "127.0.0.1", port });
      connection.close();
      busy.push(`${name} (${port})`);
    } catch (error) {
      if (!(error instanceof Deno.errors.ConnectionRefused)) throw error;
    }
  }
  return busy;
}

/**
 * Fails with a clear message if another process, usually another stack,
 * already listens on a port this stack needs. Two stacks can run together
 * only when `JETLAG_PORT_OFFSET` differs (`config.ts`).
 */
export async function assertPortsFree(
  wanted: Record<string, number>,
): Promise<void> {
  const busy = await portsInUse(wanted);
  if (busy.length > 0) {
    throw new Error(
      `Ports already in use: ${busy.join(", ")}. Another stack may be ` +
        "running. Stop it, or start this one with JETLAG_PORT_OFFSET=<n> " +
        "(not possible with --ios, --android or --all: the shells are built " +
        "for the default ports).",
    );
  }
}
