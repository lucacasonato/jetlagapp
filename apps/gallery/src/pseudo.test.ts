import { expect, test } from "vitest";
import { pseudoAccented, pseudoMirrored } from "./pseudo.ts";

test("accented pseudo-locale is bracketed and about 40% longer", () => {
  const source = "Ask a question";
  const out = pseudoAccented(source);
  expect(out.startsWith("⟦")).toBe(true);
  expect(out.endsWith("⟧")).toBe(true);
  expect(out).toContain("Ášķ");
  expect(out.length).toBeGreaterThanOrEqual(Math.ceil(source.length * 1.4));
});

test("placeholders are left alone", () => {
  expect(pseudoAccented("Hi {name}")).toContain("{name}");
  expect(pseudoMirrored("Hi {name}")).toContain("{name}");
});

test("mirrored pseudo-locale wraps the text in bidi controls", () => {
  const out = pseudoMirrored("Hello");
  expect(out.startsWith("‏‮")).toBe(true);
  expect(out.endsWith("‬‏")).toBe(true);
});
