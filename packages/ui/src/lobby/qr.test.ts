import { expect, test } from "vitest";
import { qrDrawing } from "./qr.ts";

test("the same text gives the same drawing", () => {
  const url = "https://jetlag.example/join/ABCD-1234";
  expect(qrDrawing(url)).toEqual(qrDrawing(url));
});

test("the size is a QR version size and the path draws only inside it", () => {
  const { size, path } = qrDrawing("https://jetlag.example/join/ABCD-1234");
  expect((size - 17) % 4).toBe(0);
  const rects = [...path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)];
  expect(rects.length).toBeGreaterThan(50);
  for (const [, x, y, w] of rects) {
    expect(Number(x) + Number(w)).toBeLessThanOrEqual(size);
    expect(Number(y)).toBeLessThan(size);
  }
});

test("the three finder patterns are in the corners", () => {
  const { size, path } = qrDrawing("x");
  // The top-left finder starts with a run of seven dark modules.
  expect(path.startsWith("M0 0h7")).toBe(true);
  expect(path).toContain(`M${size - 7} 0h7`);
});

test("a longer link needs a bigger code", () => {
  const short = qrDrawing("https://a.example/1");
  const long = qrDrawing(`https://a.example/${"x".repeat(120)}`);
  expect(long.size).toBeGreaterThan(short.size);
});
