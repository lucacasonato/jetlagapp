// Seekers' map annotations through the outbox (02 §4.6, §7.4). An annotation
// change is a record with the intent's name and payload, so it is stored,
// ordered and retried like any other, and this sender picks the route.
//
// The record's id is the `Idempotency-Key`, and the server makes the
// annotation's id `ann_<key>` from the key of the create, so the screen knows
// the id of an annotation it has only queued. An edit says when it was made
// (the record's creation time, as the device estimated the server's clock), so
// edits made offline merge by last writer wins when they arrive.
import { zAnnotationShape } from "@jetlag/api";
import type { Api } from "../http.ts";
import type { JsonValue } from "./durable.ts";
import type { Send, SendResult } from "./outbox.ts";

/** The routes of `api.games.annotations` the sender calls. */
export type AnnotationRoutes = Pick<
  Api["games"]["annotations"],
  "create" | "update" | "delete"
>;

/** The intent types that go to the annotation routes. */
export const ANNOTATION_SEND_TYPES: ReadonlySet<string> = new Set([
  "AddAnnotation",
  "EditAnnotation",
  "DeleteAnnotation",
]);

export const isAnnotationSendType = (type: string): boolean =>
  ANNOTATION_SEND_TYPES.has(type);

/** What the server answered to a write: the annotation as it holds it now. */
export type AnnotationAnswer = Awaited<
  ReturnType<AnnotationRoutes["create"]>
>;

export type AnnotationReceived = (
  gameId: string,
  answer: AnnotationAnswer,
) => void;

type Json = { readonly [key: string]: JsonValue };

const asObject = (value: JsonValue | undefined): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Json
    : undefined;

const BAD_REQUEST: SendResult = {
  ok: false,
  problem: { code: "request.invalid", params: {} },
};

/**
 * The outbox's `send` for annotation records. A record whose payload does not
 * have the shape its type needs ends as rejected: nothing can make it right
 * later. `received` is told what the server answered, applied or not.
 */
export function annotationIntentSender(
  routes: AnnotationRoutes,
  received?: AnnotationReceived,
): Send {
  return async (record, context) => {
    const gameId = record.game;
    const payload = asObject(record.payload);
    if (gameId === null || payload === undefined) return BAD_REQUEST;
    const runId = payload["runId"];
    if (typeof runId !== "string") return BAD_REQUEST;
    const call = {
      context: { idempotencyKey: context.idempotencyKey },
      signal: context.signal,
    };
    const editedAt = record.createdAt;
    const annotationId = payload["annotationId"];
    const shape = zAnnotationShape.safeParse(payload["shape"]);
    let answer: AnnotationAnswer;
    switch (record.type) {
      case "AddAnnotation":
        if (!shape.success) return BAD_REQUEST;
        answer = await routes.create(
          { gameId, runId, shape: shape.data, editedAt },
          call,
        );
        break;
      case "EditAnnotation":
        if (!shape.success || typeof annotationId !== "string") {
          return BAD_REQUEST;
        }
        answer = await routes.update(
          { gameId, runId, annotationId, shape: shape.data, editedAt },
          call,
        );
        break;
      case "DeleteAnnotation":
        if (typeof annotationId !== "string") return BAD_REQUEST;
        answer = await routes.delete({ gameId, runId, annotationId }, call);
        break;
      default:
        return BAD_REQUEST;
    }
    received?.(gameId, answer);
    return {
      ok: true,
      receivedAt: Temporal.Instant.from(answer.annotation.editedAt),
    };
  };
}

/** Sends annotation records to the annotation routes and everything else with `other`. */
export function withAnnotations(other: Send, annotations: Send): Send {
  return (record, context) =>
    isAnnotationSendType(record.type)
      ? annotations(record, context)
      : other(record, context);
}
