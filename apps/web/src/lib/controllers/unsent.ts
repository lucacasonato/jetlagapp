// The changes this device has not delivered, for what asks before they go:
// signing out empties the offline store, and with it the outbox. The markers
// (read, played) do not count: nobody waits for them.
import {
  type Durable,
  isPending,
  type OutboxRecord,
  TABLE,
} from "@jetlag/client";

const MARKERS: ReadonlySet<string> = new Set([
  "MarkChannelRead",
  "MarkVoicePlayed",
]);

/** Whether a record matters to the person if it is lost. */
export function isUnsent(record: { readonly type: string }): boolean {
  return !MARKERS.has(record.type);
}

/**
 * How many changes wait in the device's outbox. It reads the durable store
 * the outbox keeps its records in (each one is written before it is sent), so
 * it does not open the offline store or its socket. A store that cannot be
 * read says none: the person is not stopped from signing out.
 */
export async function readUnsent(
  durable: Pick<Durable, "list">,
): Promise<number> {
  try {
    const entries = await durable.list(TABLE.outbox);
    return entries
      .map((entry) => entry.value as unknown as OutboxRecord)
      .filter((record) => isPending(record) && isUnsent(record)).length;
  } catch {
    return 0;
  }
}
