import { expect, test } from "vitest";
import {
  foldSearch,
  matchesSearch,
  searchText,
  searchWords,
  sectionItems,
} from "./search.ts";

test("folding drops case and accents", () => {
  expect(foldSearch("Zürich HB")).toBe("zurich hb");
  expect(searchWords("  Gare  de MONACO ")).toEqual(["gare", "de", "monaco"]);
  expect(searchWords("")).toEqual([]);
});

test("a match has every word, anywhere", () => {
  expect(matchesSearch("Zürich Stadelhofen", "stadel zur")).toBe(true);
  expect(matchesSearch("Zürich Stadelhofen", "bern")).toBe(false);
  expect(matchesSearch("anything", "")).toBe(true);
});

test("names that start with the query come first, each group in order", () => {
  const names = ["Bahnhof Enge", "Enge", "Zürich Enge", "Engelberg", "Bern"];
  expect(searchText(names, (n) => n, "enge")).toEqual([
    "Enge",
    "Engelberg",
    "Bahnhof Enge",
    "Zürich Enge",
  ]);
  expect(searchText(names, (n) => n, "")).toEqual(names);
});

test("the rows of the sections, in order", () => {
  const a = { id: "a", label: { key: "x" } };
  const b = { id: "b", label: { key: "y" } };
  expect(sectionItems([{ id: "1", items: [a] }, { id: "2", items: [b] }]))
    .toEqual([a, b]);
});
