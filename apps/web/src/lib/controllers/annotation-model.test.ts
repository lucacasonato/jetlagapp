import type { OutboxRecord } from "@jetlag/client";
import type { AnnotationShape } from "@jetlag/map";
import { expect, test } from "vitest";
import {
  ADD,
  annotationIdOf,
  DELETE,
  drawnAnnotations,
  EDIT,
  manualConstraintsOf,
  marksOf,
  mergeAnnotations,
  type StoredAnnotation,
  toMapShape,
  toWireShape,
} from "./annotation-model.ts";

const RUN = "run_1";

const record = (
  n: number,
  type: string,
  payload: Record<string, unknown>,
  status: OutboxRecord["status"] = "queued",
): OutboxRecord => ({
  requestId: `0193a000-0000-7000-8000-00000000000${n}`,
  game: "g1",
  type,
  payload: { runId: RUN, ...payload } as never,
  class: "optimistic",
  critical: false,
  cancelable: true,
  order: n,
  createdAt: "2026-12-23T10:00:00.000Z",
  basedOnSeq: 0,
  status,
  attempts: 0,
});

const pin = (lon: number, lat: number, note: string | null = null) => ({
  kind: "pin" as const,
  point: { lat, lon },
  note,
});

const stored = (id: string, shape: StoredAnnotation["shape"], rev = 1) =>
  [id, { id, shape, rev }] as const;

const area = (purpose: "note" | "eliminate" | "focus"): AnnotationShape => ({
  kind: "area",
  purpose,
  ring: [[7.41, 43.73], [7.42, 43.73], [7.42, 43.74]],
  note: null,
});

test("shapes convert between the contract's and the map's positions and back", () => {
  const shapes: AnnotationShape[] = [
    { kind: "pin", point: [7.4, 43.7], note: "here" },
    { kind: "line", points: [[7.4, 43.7], [7.5, 43.8]], note: null },
    area("eliminate"),
    { kind: "label", point: [7.4, 43.7], text: "Casino" },
    { kind: "station", stationId: "s1", mark: "cleared", note: null },
  ];
  for (const shape of shapes) {
    const wire = toWireShape(shape);
    expect(toMapShape(wire)).toEqual(shape);
  }
  expect(toWireShape(shapes[0]!)).toEqual({
    kind: "pin",
    point: { lat: 43.7, lon: 7.4 },
    note: "here",
  });
});

test("what the server holds is shown as it is, and not as pending", () => {
  const merged = mergeAnnotations(
    new Map([stored("ann_a", pin(7.4, 43.7))]),
    [],
    RUN,
  );
  expect(merged).toHaveLength(1);
  expect(merged[0]).toEqual({
    id: "ann_a",
    shape: { kind: "pin", point: [7.4, 43.7], note: null },
  });
});

test("an annotation made offline shows at once, pending, with the id the server will give it", () => {
  const add = record(1, ADD, { shape: pin(7.5, 43.8, "queued") });
  const merged = mergeAnnotations(new Map(), [add], RUN);
  expect(merged).toHaveLength(1);
  expect(merged[0]!.id).toBe(annotationIdOf(add.requestId));
  expect(merged[0]!.pending).toBe(true);
  expect(merged[0]!.shape).toMatchObject({ kind: "pin", note: "queued" });
});

test("queued edits and deletes of this device go on top of the server's, in order", () => {
  const server = new Map([
    stored("ann_a", pin(7.4, 43.7, "old")),
    stored("ann_b", pin(7.4, 43.71)),
  ]);
  const merged = mergeAnnotations(
    server,
    [
      record(2, DELETE, { annotationId: "ann_b" }),
      record(1, EDIT, {
        annotationId: "ann_a",
        shape: pin(7.4, 43.7, "new"),
      }),
    ],
    RUN,
  );
  expect(merged.map((a) => a.id)).toEqual(["ann_a"]);
  expect(merged[0]!.pending).toBe(true);
  expect(merged[0]!.shape).toMatchObject({ note: "new" });
});

test("an edit made offline of an annotation made offline lands on it", () => {
  const add = record(1, ADD, { shape: pin(7.5, 43.8, "first") });
  const id = annotationIdOf(add.requestId);
  const merged = mergeAnnotations(
    new Map(),
    [
      add,
      record(2, EDIT, { annotationId: id, shape: pin(7.5, 43.8, "second") }),
    ],
    RUN,
  );
  expect(merged).toHaveLength(1);
  expect(merged[0]!.shape).toMatchObject({ note: "second" });
});

test("delivered, rejected and other runs' records change nothing", () => {
  const merged = mergeAnnotations(
    new Map(),
    [
      record(1, ADD, { shape: pin(7.4, 43.7) }, "delivered"),
      record(2, ADD, { shape: pin(7.4, 43.7) }, "rejected"),
      {
        ...record(3, ADD, { shape: pin(7.4, 43.7) }),
        payload: { runId: "other", shape: pin(1, 1) } as never,
      },
    ],
    RUN,
  );
  expect(merged).toEqual([]);
});

test("a create the server already holds is the server's, not pending", () => {
  const add = record(1, ADD, { shape: pin(7.4, 43.7) });
  const id = annotationIdOf(add.requestId);
  const merged = mergeAnnotations(
    new Map([stored(id, pin(7.4, 43.7))]),
    [add],
    RUN,
  );
  expect(merged).toHaveLength(1);
  expect(merged[0]!.pending).toBeUndefined();
});

test("eliminate areas and station marks are the manual constraints", () => {
  const annotations = [
    { id: "a1", shape: area("eliminate") },
    { id: "a2", shape: area("note") },
    { id: "a3", shape: area("focus") },
    {
      id: "a4",
      shape: { kind: "station", stationId: "s1", mark: "cleared", note: null },
    },
    {
      id: "a5",
      shape: {
        kind: "station",
        stationId: "s2",
        mark: "eliminated",
        note: null,
      },
    },
    {
      id: "a6",
      shape: { kind: "station", stationId: "s3", mark: "suspect", note: null },
    },
    {
      id: "a7",
      shape: {
        kind: "station",
        stationId: "s4",
        mark: "photo_match",
        note: null,
      },
    },
    {
      id: "a8",
      shape: {
        kind: "station",
        stationId: "s5",
        mark: "photo_mismatch",
        note: null,
      },
    },
    { id: "a9", shape: { kind: "pin", point: [7.4, 43.7], note: null } },
  ] as const;
  const constraints = manualConstraintsOf(annotations, new Set());
  expect(constraints.map((c) => c.annotationId)).toEqual([
    "a1",
    "a4",
    "a5",
    "a7",
    "a8",
  ]);
  expect(constraints[0]).toMatchObject({
    id: "manual:a1",
    kind: "area",
    enabled: true,
    spec: {
      kind: "eliminate_area",
      polygons: [[[
        [7.41, 43.73],
        [7.42, 43.73],
        [7.42, 43.74],
        // The ring is closed for the engine.
        [7.41, 43.73],
      ]]],
    },
  });
  const rule = (id: string) =>
    constraints.find((c) => c.annotationId === id)!.spec;
  expect(rule("a4")).toEqual({
    kind: "stations",
    ids: ["s1"],
    relation: "except",
  });
  expect(rule("a5")).toEqual({
    kind: "stations",
    ids: ["s2"],
    relation: "except",
  });
  expect(rule("a8")).toEqual({
    kind: "stations",
    ids: ["s5"],
    relation: "except",
  });
  // A matching photo says the hider is here and nowhere else.
  expect(rule("a7")).toEqual({
    kind: "stations",
    ids: ["s4"],
    relation: "only",
  });
});

test("a constraint switched off stays in the list, off, and its area is drawn as a note", () => {
  const annotations = [{ id: "a1", shape: area("eliminate") }];
  const off = new Set(["a1"]);
  expect(manualConstraintsOf(annotations, off)[0]!.enabled).toBe(false);
  expect(drawnAnnotations(annotations, off)[0]!.shape).toMatchObject({
    kind: "area",
    purpose: "note",
  });
  expect(drawnAnnotations(annotations, new Set())[0]!.shape).toMatchObject({
    purpose: "eliminate",
  });
});

test("a station has the mark its annotation says", () => {
  const marks = marksOf([
    {
      id: "a1",
      shape: { kind: "station", stationId: "s1", mark: "suspect", note: null },
    },
    { id: "a2", shape: { kind: "pin", point: [7.4, 43.7], note: null } },
  ]);
  expect([...marks]).toEqual([["s1", { id: "a1", mark: "suspect" }]]);
});
