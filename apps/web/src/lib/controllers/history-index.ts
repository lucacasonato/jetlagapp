// The position of the current history entry, for the ghost of the screen
// below (`GhostTrail` in `@jetlag/ui`). SvelteKit keeps it in the entry's
// state: one more for each pushed entry, the same for a replaced one. It is
// not public API. Where it is missing, the answer is `undefined` and no ghost
// is shown, which is the plain slide.

const METADATA_KEY = "sveltekit:metadata";

export function historyIndex(state: unknown): number | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const metadata = (state as Record<string, unknown>)[METADATA_KEY];
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const index = (metadata as Record<string, unknown>)["historyIndex"];
  return typeof index === "number" && Number.isSafeInteger(index)
    ? index
    : undefined;
}
