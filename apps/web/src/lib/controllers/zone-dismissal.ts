// Whether the viewer closed the "times are the room's" note of a game (03
// §8.6: "tap to dismiss for this game"). It is kept in the device's durable
// store, in the `meta` table, which the store empties on sign-out.
import { type Durable, keyOf, TABLE } from "@jetlag/client";

export interface ZoneDismissal {
  read(): Promise<boolean>;
  write(): Promise<void>;
}

export function zoneDismissal(durable: Durable, gameId: string): ZoneDismissal {
  const key = keyOf("zone-note", gameId);
  return {
    async read() {
      return await durable.get(TABLE.meta, key) !== undefined;
    },
    async write() {
      await durable.commit([{
        op: "put",
        table: TABLE.meta,
        key,
        value: { closed: true } as unknown as never,
      }]);
    },
  };
}
