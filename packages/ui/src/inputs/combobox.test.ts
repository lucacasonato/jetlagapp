import { expect, test } from "vitest";
import { filterOptions, moveActive, optionId } from "./combobox.ts";

test("arrow keys move through the options and wrap", () => {
  expect(moveActive(-1, 3, "ArrowDown")).toBe(0);
  expect(moveActive(0, 3, "ArrowDown")).toBe(1);
  expect(moveActive(2, 3, "ArrowDown")).toBe(0);
  expect(moveActive(-1, 3, "ArrowUp")).toBe(2);
  expect(moveActive(0, 3, "ArrowUp")).toBe(2);
  expect(moveActive(2, 3, "ArrowUp")).toBe(1);
});

test("Home and End go to the ends, other keys change nothing", () => {
  expect(moveActive(1, 4, "Home")).toBe(0);
  expect(moveActive(1, 4, "End")).toBe(3);
  expect(moveActive(1, 4, "a")).toBe(1);
});

test("nothing is active in an empty list", () => {
  expect(moveActive(0, 0, "ArrowDown")).toBe(-1);
  expect(moveActive(-1, 0, "End")).toBe(-1);
});

test("option ids come from the listbox id", () => {
  expect(optionId("lb", 2)).toBe("lb-option-2");
});

test("filtering ignores case and accents and keeps the order", () => {
  const options = [
    { text: "Zürich HB" },
    { text: "Zug" },
    { text: "Bern" },
  ];
  expect(filterOptions(options, "zu").map((o) => o.text)).toEqual([
    "Zürich HB",
    "Zug",
  ]);
  expect(filterOptions(options, "ZUR").map((o) => o.text)).toEqual([
    "Zürich HB",
  ]);
  expect(filterOptions(options, "  ")).toHaveLength(3);
  expect(filterOptions(options, "xyz")).toEqual([]);
});
