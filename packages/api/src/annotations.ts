// Seekers' map annotations (02 §4.6, §7.4). They belong to one run and are
// read and written by the seeker side of that run while it is being played,
// and by no one else: never the hider team, never spectators. Changes reach
// the other seekers live in the `anns` frame.
//
// Offline: every write is an outbox record with its `Idempotency-Key`. Like
// the feed's writes, the game keeps the answer for good (not the shared
// 24-hour store), so a retry days later gets the first answer. The
// annotation id is `ann_<key of the create>`, so the client knows it before
// the answer. Edits are last-writer-wins on `editedAt` (the device's estimate
// of server time, never later than the receipt). A delete is final: it
// leaves a tombstone, and later edits of it are not applied. A write that
// lost answers `applied: false` with what the server holds.
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { zAnnotationId, zAnnotationShape } from "./annotation-shape.ts";
import { problemErrors, route } from "./contract.ts";

export * from "./annotation-shape.ts";

const currentSeeker = {
  kind: "game",
  param: "gameId",
  as: "currentSeeker",
} as const;
const tags = ["annotations"] as const;
const gameId = z.string().min(1);
const runId = z.string().min(1).max(128);
const membership = z.string().min(1).max(128);

export const zAnnotation = z.object({
  id: zAnnotationId,
  runId,
  /** `null` once deleted. */
  shape: zAnnotationShape.nullable(),
  createdBy: membership,
  createdAt: zInstant,
  /** The member of the last applied write. */
  updatedBy: membership,
  /** The time of the last applied write, as the writer's device put it. */
  editedAt: zInstant,
  deletedAt: zInstant.nullable(),
  /** Grows with every applied write in the game. Newer wins on the client. */
  rev: z.int().min(1),
});
export type Annotation = z.infer<typeof zAnnotation>;

/** What every write answers. */
export const zAnnotationReceipt = z.object({
  annotation: zAnnotation,
  /** `false` when a newer edit or a delete won over this write. */
  applied: z.boolean(),
});
export type AnnotationReceipt = z.infer<typeof zAnnotationReceipt>;

export const zAnnotationList = z.object({
  runId,
  /**
   * Ordered by `rev`. Without `after` only live annotations; with it every
   * change after that `rev`, tombstones included.
   */
  items: z.array(zAnnotation),
  /** The highest `rev` in the game so far. Pass it as `after` next time. */
  head: z.int().min(0),
});
export type AnnotationList = z.infer<typeof zAnnotationList>;

const errors = problemErrors(
  "auth.forbidden",
  "game.run_not_found",
  "server.unavailable",
);

const writeErrors = problemErrors(
  "auth.forbidden",
  "game.run_not_found",
  "annotation.not_found",
  "server.unavailable",
);

const path = "/v1/games/{gameId}/runs/{runId}/annotations" as const;

export const annotationRoutes = {
  list: route({
    method: "GET",
    path,
    summary: "The seekers' annotations of the run being played",
    tags,
    policy: currentSeeker,
    input: z.object({
      gameId,
      runId,
      /** The `head` of an earlier list: only changes after it. */
      after: z.coerce.number().int().min(0).optional(),
    }),
    output: zAnnotationList,
    errors,
  }),
  create: route({
    method: "POST",
    path,
    summary: "Add an annotation. Its id is `ann_<Idempotency-Key>`.",
    tags,
    policy: currentSeeker,
    ownIdempotency: true,
    input: z.object({
      gameId,
      runId,
      shape: zAnnotationShape,
      /** When the member drew it. Defaults to the receipt time. */
      editedAt: zInstant.optional(),
    }),
    output: zAnnotationReceipt,
    errors: problemErrors(
      "auth.forbidden",
      "game.run_not_found",
      "annotation.limit",
      "annotation.id_conflict",
      "server.unavailable",
    ),
  }),
  update: route({
    method: "PATCH",
    path: `${path}/{annotationId}`,
    summary: "Replace what an annotation draws, if no newer edit won",
    tags,
    policy: currentSeeker,
    ownIdempotency: true,
    input: z.object({
      gameId,
      runId,
      annotationId: zAnnotationId,
      shape: zAnnotationShape,
      /** When the member edited it. Defaults to the receipt time. */
      editedAt: zInstant.optional(),
    }),
    output: zAnnotationReceipt,
    errors: writeErrors,
  }),
  delete: route({
    method: "DELETE",
    path: `${path}/{annotationId}`,
    summary: "Delete an annotation. It stays as a tombstone.",
    tags,
    policy: currentSeeker,
    ownIdempotency: true,
    input: z.object({ gameId, runId, annotationId: zAnnotationId }),
    output: zAnnotationReceipt,
    errors: writeErrors,
  }),
};
