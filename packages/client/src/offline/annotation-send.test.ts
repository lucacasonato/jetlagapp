import { describe, expect, test } from "vitest";
import {
  annotationIntentSender,
  type AnnotationRoutes,
  isAnnotationSendType,
  withAnnotations,
} from "./annotation-send.ts";
import type { OutboxRecord, Send } from "./outbox.ts";

const answer = {
  annotation: {
    id: "ann_0193a000-0000-7000-8000-000000000001",
    runId: "run_1",
    shape: null,
    createdBy: "mbr_a",
    createdAt: "2026-12-23T10:00:00.000Z",
    updatedBy: "mbr_a",
    editedAt: "2026-12-23T10:00:01.250Z",
    deletedAt: null,
    rev: 4,
  },
  applied: true,
};

const record = (
  type: string,
  payload: OutboxRecord["payload"],
): OutboxRecord => ({
  requestId: "0193a000-0000-7000-8000-000000000001",
  game: "g1",
  type,
  payload,
  class: "optimistic",
  critical: false,
  cancelable: true,
  order: 1,
  createdAt: "2026-12-23T10:00:00.500Z",
  basedOnSeq: 0,
  status: "queued",
  attempts: 0,
});

const context = {
  idempotencyKey: "0193a000-0000-7000-8000-000000000001",
  signal: new AbortController().signal,
};

type Calls = { name: string; input: unknown; options: unknown }[];

function routes(calls: Calls): AnnotationRoutes {
  const make = (name: string) => (input: unknown, options: unknown) => {
    calls.push({ name, input, options });
    return Promise.resolve(answer);
  };
  return {
    create: make("create"),
    update: make("update"),
    delete: make("delete"),
  } as unknown as AnnotationRoutes;
}

const shape = {
  kind: "area",
  purpose: "eliminate",
  ring: [
    { lat: 43.73, lon: 7.41 },
    { lat: 43.73, lon: 7.42 },
    { lat: 43.74, lon: 7.42 },
  ],
  note: null,
};

describe("annotationIntentSender", () => {
  test("a create goes with the record's key and the time it was made", async () => {
    const calls: Calls = [];
    const seen: unknown[] = [];
    const send = annotationIntentSender(routes(calls), (game, a) => {
      seen.push([game, a.annotation.rev]);
    });
    const result = await send(
      record("AddAnnotation", { runId: "run_1", shape }),
      context,
    );
    expect(result).toEqual({
      ok: true,
      receivedAt: Temporal.Instant.from("2026-12-23T10:00:01.250Z"),
    });
    expect(calls).toEqual([{
      name: "create",
      input: {
        gameId: "g1",
        runId: "run_1",
        shape,
        editedAt: "2026-12-23T10:00:00.500Z",
      },
      options: {
        context: { idempotencyKey: context.idempotencyKey },
        signal: context.signal,
      },
    }]);
    expect(seen).toEqual([["g1", 4]]);
  });

  test("an edit and a delete name the annotation", async () => {
    const calls: Calls = [];
    const send = annotationIntentSender(routes(calls));
    const id = "ann_0193a000-0000-7000-8000-0000000000aa";
    await send(
      record("EditAnnotation", { runId: "run_1", annotationId: id, shape }),
      context,
    );
    await send(
      record("DeleteAnnotation", { runId: "run_1", annotationId: id }),
      context,
    );
    expect(
      calls.map((
        c,
      ) => [c.name, (c.input as { annotationId: string }).annotationId]),
    )
      .toEqual([["update", id], ["delete", id]]);
  });

  test("a record that cannot be a request ends as rejected, with nothing sent", async () => {
    const calls: Calls = [];
    const send = annotationIntentSender(routes(calls));
    const bad = { ok: false, problem: { code: "request.invalid", params: {} } };
    // No run, a shape the contract does not know, an edit with no target.
    expect(await send(record("AddAnnotation", { shape }), context)).toEqual(
      bad,
    );
    expect(
      await send(
        record("AddAnnotation", { runId: "run_1", shape: { kind: "poly" } }),
        context,
      ),
    ).toEqual(bad);
    expect(
      await send(record("EditAnnotation", { runId: "run_1", shape }), context),
    ).toEqual(bad);
    expect(await send(record("DeleteAnnotation", { runId: "run_1" }), context))
      .toEqual(bad);
    expect(calls).toEqual([]);
  });

  test("only annotation records go to it", async () => {
    expect(isAnnotationSendType("AddAnnotation")).toBe(true);
    expect(isAnnotationSendType("PostMessage")).toBe(false);
    const sent: string[] = [];
    const other: Send = (r) => {
      sent.push(`other:${r.type}`);
      return Promise.resolve({
        ok: true,
        receivedAt: Temporal.Instant.from("2026-12-23T10:00:00Z"),
      });
    };
    const annotations: Send = (r) => {
      sent.push(`annotations:${r.type}`);
      return Promise.resolve({
        ok: true,
        receivedAt: Temporal.Instant.from("2026-12-23T10:00:00Z"),
      });
    };
    const both = withAnnotations(other, annotations);
    await both(record("AskQuestion", {}), context);
    await both(record("DeleteAnnotation", {}), context);
    expect(sent).toEqual(["other:AskQuestion", "annotations:DeleteAnnotation"]);
  });
});
