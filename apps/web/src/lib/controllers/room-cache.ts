// The room facts of a game, kept in the device's durable store so that the
// shell opens without a connection (V2-5). They live in the `meta` table, which
// the store empties on sign-out and on an account change.
import { type Durable, keyOf, TABLE } from "@jetlag/client";
import type { RoomFacts } from "./room-facts.ts";

export interface RoomCache {
  read(): Promise<RoomFacts | undefined>;
  write(facts: RoomFacts): Promise<void>;
}

export function roomCache(durable: Durable, gameId: string): RoomCache {
  const key = keyOf("room", gameId);
  return {
    async read() {
      const value = await durable.get(TABLE.meta, key);
      return value === undefined ? undefined : value as unknown as RoomFacts;
    },
    async write(facts) {
      await durable.commit([{
        op: "put",
        table: TABLE.meta,
        key,
        value: facts as unknown as never,
      }]);
    },
  };
}
