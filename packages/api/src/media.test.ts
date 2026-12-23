import { expect, test } from "vitest";
import { listRoutes } from "./contract.ts";
import {
  MAX_MEDIA_BYTES,
  MEDIA_MIME_TYPES,
  mediaKindOf,
  mediaRoutes,
  MULTIPART_PART_SIZE,
  PURPOSE_KINDS,
  SINGLE_UPLOAD_MAX_BYTES,
  zCompleteMedia,
  zCreateMedia,
} from "./media.ts";
import { isProblemCode } from "./problems.ts";

const sha = "a".repeat(64);

test("every media route needs a verified user", () => {
  const routes = listRoutes(mediaRoutes);
  expect(routes).toHaveLength(4);
  for (const route of routes) {
    expect(route.policy).toMatchObject({ kind: "user", verified: true });
  }
});

test("the problems the routes declare exist", () => {
  for (const route of listRoutes(mediaRoutes)) {
    const errors = route.procedure["~orpc"].errorMap;
    for (const code of Object.keys(errors)) {
      expect(isProblemCode(code), code).toBe(true);
    }
  }
});

test("single uploads are one part and multipart parts are at least 5 MiB", () => {
  expect(SINGLE_UPLOAD_MAX_BYTES).toBe(MULTIPART_PART_SIZE);
  expect(MULTIPART_PART_SIZE).toBeGreaterThanOrEqual(5 * 1024 * 1024);
  // S3 allows 10,000 parts.
  expect(
    Math.max(...Object.values(MAX_MEDIA_BYTES)) / MULTIPART_PART_SIZE,
  ).toBeLessThan(10_000);
});

test("each MIME type belongs to one kind and every purpose has kinds", () => {
  const all = Object.values(MEDIA_MIME_TYPES).flat();
  expect(new Set(all).size).toBe(all.length);
  expect(mediaKindOf("image/jpeg")).toBe("image");
  expect(mediaKindOf("video/mp4")).toBe("video");
  expect(mediaKindOf("audio/mp4")).toBe("audio");
  expect(mediaKindOf("text/html")).toBeUndefined();
  for (const kinds of Object.values(PURPOSE_KINDS)) {
    expect(kinds.length).toBeGreaterThan(0);
  }
});

test("a create request commits a lowercase hex SHA-256", () => {
  const ok = {
    purpose: "evidence",
    gameId: "gam_1",
    mime: "image/jpeg",
    bytes: 10,
    sha256: sha,
  };
  expect(zCreateMedia.safeParse(ok).success).toBe(true);
  expect(zCreateMedia.safeParse({ ...ok, sha256: "A".repeat(64) }).success)
    .toBe(false);
  expect(zCreateMedia.safeParse({ ...ok, sha256: "abc" }).success).toBe(false);
  expect(zCreateMedia.safeParse({ ...ok, bytes: 0 }).success).toBe(false);
  expect(zCreateMedia.safeParse({ ...ok, purpose: "other" }).success).toBe(
    false,
  );
});

test("complete takes the media id and an optional list of parts", () => {
  const id = "med_01234567-89ab-cdef-0123-456789abcdef";
  expect(zCompleteMedia.parse({ id })).toEqual({ id, parts: [] });
  expect(zCompleteMedia.safeParse({ id: "nope" }).success).toBe(false);
});
