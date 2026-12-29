import { expect, test } from "vitest";
import {
  BUBBLE_WIDTH,
  cacheKey,
  GRID_WIDTH,
  mediaIdOf,
  nameOf,
  pickVariants,
  rankOf,
  sizeFor,
  variantName,
} from "./media-variants.ts";

const ALL = [
  "320.jpg",
  "1024.jpg",
  "2048.jpg",
  "320.avif",
  "1024.avif",
  "2048.avif",
];

test("the cache key is the media id and the file's name, never an address", () => {
  expect(cacheKey("med_1", variantName(1024, "avif"))).toBe(
    "med_1/1024.avif",
  );
  expect(cacheKey("med_1", variantName(2048, "jpeg"))).toBe("med_1/2048.jpg");
  const key = cacheKey("med_1", "original");
  expect(mediaIdOf(key)).toBe("med_1");
  expect(nameOf(key)).toBe("original");
});

test("files are ranked by their width, and an upload is past every size", () => {
  expect(rankOf("320.jpg")).toBe(320);
  expect(rankOf("2048.avif")).toBe(2048);
  expect(rankOf("thumb")).toBe(320);
  expect(rankOf("original")).toBeGreaterThan(2048);
  expect(rankOf("file")).toBeGreaterThan(2048);
});

test("a bubble at 3x needs 1024, at 1x a 320 is sharp, and a huge density takes 2048", () => {
  expect(sizeFor(BUBBLE_WIDTH, 3)).toBe(1024);
  expect(sizeFor(BUBBLE_WIDTH, 2)).toBe(1024);
  expect(sizeFor(BUBBLE_WIDTH, 1)).toBe(320);
  expect(sizeFor(GRID_WIDTH, 2)).toBe(320);
  expect(sizeFor(GRID_WIDTH, 3)).toBe(1024);
  expect(sizeFor(BUBBLE_WIDTH, 8)).toBe(2048);
  // A density below 1 is not sharper than 1.
  expect(sizeFor(BUBBLE_WIDTH, 0.5)).toBe(320);
});

test("nothing on the device: the 1024 is loaded, AVIF where it decodes, over a 320", () => {
  expect(
    pickVariants({ offered: ALL, have: new Set(), target: 1024, avif: true }),
  ).toEqual({ load: "1024.avif", placeholder: "320.avif" });
  expect(
    pickVariants({ offered: ALL, have: new Set(), target: 1024, avif: false }),
  ).toEqual({ load: "1024.jpg", placeholder: "320.jpg" });
});

test("AVIF is not asked for when the server has none", () => {
  expect(
    pickVariants({
      offered: ["320.jpg", "1024.jpg", "2048.jpg"],
      have: new Set(),
      target: 1024,
      avif: true,
    }),
  ).toEqual({ load: "1024.jpg", placeholder: "320.jpg" });
});

test("a picture only the 320 exists of is loaded as that: nothing sharper is offered", () => {
  expect(
    pickVariants({
      offered: ["320.jpg"],
      have: new Set(),
      target: 1024,
      avif: true,
    }),
  ).toEqual({ load: "320.jpg", placeholder: "320.jpg" });
});

test("a 2048 already on the device is shown at once, with nothing loaded", () => {
  expect(
    pickVariants({
      offered: ALL,
      have: new Set(["320.jpg", "2048.jpg"]),
      target: 1024,
      avif: true,
    }),
  ).toEqual({ show: "2048.jpg", placeholder: "320.jpg" });
});

test("the original of the sender, or a file fetched for the viewer, is used too", () => {
  expect(
    pickVariants({
      offered: ["original"],
      have: new Set(["original", "thumb"]),
      target: 1024,
      avif: true,
    }),
  ).toEqual({ show: "original", placeholder: "thumb" });
});

test("a 1024 on the device is shown without loading, and the 320 is only the placeholder", () => {
  expect(
    pickVariants({
      offered: ALL,
      have: new Set(["1024.jpg"]),
      target: 1024,
      avif: true,
    }),
  ).toEqual({ show: "1024.jpg", placeholder: "320.avif" });
});

test("only the 320 on the device: it is the placeholder and the 1024 is loaded", () => {
  expect(
    pickVariants({
      offered: ALL,
      have: new Set(["320.avif"]),
      target: 1024,
      avif: true,
    }),
  ).toEqual({ load: "1024.avif", placeholder: "320.avif" });
});

test("offline, with nothing offered, the sharpest on the device is shown", () => {
  expect(
    pickVariants({
      offered: [],
      have: new Set(["320.jpg", "1024.jpg"]),
      target: 2048,
      avif: false,
    }),
  ).toEqual({ show: "1024.jpg", placeholder: "320.jpg" });
  expect(
    pickVariants({
      offered: [],
      have: new Set(["320.jpg"]),
      target: 1024,
      avif: false,
    }),
  ).toEqual({ show: "320.jpg", placeholder: "320.jpg" });
});

test("at 1x a 320 is sharp: it is shown, not loaded again", () => {
  expect(
    pickVariants({
      offered: ALL,
      have: new Set(["320.jpg"]),
      target: 320,
      avif: false,
    }),
  ).toEqual({ show: "320.jpg", placeholder: "320.jpg" });
});
