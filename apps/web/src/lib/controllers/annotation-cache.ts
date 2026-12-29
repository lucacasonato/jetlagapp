// What the device keeps of a game's annotations (02 §7.4): the seekers' copy of
// the run's annotations, so a seeker who reloads offline still sees them, and
// which manual constraints the person switched off. Both live in the durable
// store's `meta` table, which the store empties on sign-out and on an account
// change, so they never outlive the seeker. The copy is the seeker's own and
// is dropped when the viewer is not a seeker of the run.
import { type Durable, keyOf, TABLE } from "@jetlag/client";
import type { StoredAnnotation } from "./annotation-model.ts";

/** The server's annotations of one run, and the `rev` the copy is as of. */
export interface SavedAnnotations {
  readonly runId: string;
  readonly head: number;
  readonly items: readonly StoredAnnotation[];
}

export interface AnnotationCache {
  read(): Promise<SavedAnnotations | undefined>;
  write(saved: SavedAnnotations): Promise<void>;
  clear(): Promise<void>;
  /** The annotations whose manual constraint is switched off. */
  readOff(runId: string): Promise<readonly string[]>;
  writeOff(runId: string, ids: readonly string[]): Promise<void>;
}

export function annotationCache(
  durable: Durable,
  gameId: string,
): AnnotationCache {
  const copy = keyOf("annotations", gameId);
  const off = keyOf("annotations-off", gameId);
  return {
    async read() {
      const value = await durable.get(TABLE.meta, copy);
      return value === undefined
        ? undefined
        : value as unknown as SavedAnnotations;
    },
    async write(saved) {
      await durable.commit([
        {
          op: "put",
          table: TABLE.meta,
          key: copy,
          value: saved as unknown as never,
        },
      ]);
    },
    async clear() {
      await durable.commit([{ op: "del", table: TABLE.meta, key: copy }]);
    },
    async readOff(runId) {
      const value = await durable.get(TABLE.meta, off) as
        | { runId: string; ids: string[] }
        | undefined;
      return value?.runId === runId ? value.ids : [];
    },
    async writeOff(runId, ids) {
      await durable.commit([
        {
          op: "put",
          table: TABLE.meta,
          key: off,
          value: { runId, ids } as unknown as never,
        },
      ]);
    },
  };
}
