import { expect, test } from "vitest";
import { initials } from "./initials.ts";

test("two words give two letters", () => {
  expect(initials("Mira Okafor", "en")).toBe("MO");
  expect(initials("  mira   brandt-okafor ", "en")).toBe("MB");
});

test("the first and last word count, not the middle", () => {
  expect(initials("Maximiliane Bettina von Hohenzollern", "de")).toBe("MH");
});

test("one word gives one letter", () => {
  expect(initials("Li", "en")).toBe("L");
  expect(initials("Q", "en")).toBe("Q");
});

test("other scripts", () => {
  expect(initials("ليلى الحداد", "ar")).toBe("لا");
  expect(initials("田中太郎", "ja")).toBe("田");
  expect(initials("Анна Петрова", "ru")).toBe("АП");
  expect(initials("åsa ñuñez", "sv")).toBe("ÅÑ");
});

test("a blank name gives nothing", () => {
  expect(initials("   ", "en")).toBe("");
});
