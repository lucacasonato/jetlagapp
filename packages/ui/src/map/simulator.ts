// The keys of the location simulator (a test tool for local and staging
// builds, `LocationSimulator.svelte`). Alt/Option+L arms "set location", and
// again it cancels; Shift+Alt/Option+L goes back to the real position; Escape
// cancels while armed. The key is read by its physical place (`code`), because
// Option+L types a character on a Mac.

export type SimulatorMode = "off" | "armed" | "on";

/** What a key press asks of the simulator, or `undefined` for none. */
export type SimulatorAction = "arm" | "cancel" | "stop";

export interface SimulatorKeyEvent {
  readonly code: string;
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat?: boolean;
}

export function simulatorAction(
  event: SimulatorKeyEvent,
  mode: SimulatorMode,
): SimulatorAction | undefined {
  if (event.repeat === true) return undefined;
  if (event.key === "Escape") {
    return mode === "armed" && !event.altKey && !event.ctrlKey &&
        !event.metaKey && !event.shiftKey
      ? "cancel"
      : undefined;
  }
  if (
    event.code !== "KeyL" || !event.altKey || event.ctrlKey || event.metaKey
  ) return undefined;
  if (event.shiftKey) return mode === "off" ? undefined : "stop";
  return mode === "armed" ? "cancel" : "arm";
}
