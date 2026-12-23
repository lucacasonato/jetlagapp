import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { expect, test } from "vitest";
import { computeGoldenAnswers } from "./test-support/answers.ts";
import { computeEliminationSnapshot } from "./test-support/elimination.ts";
import { computeGolden } from "./test-support/golden.ts";
import { smallMap } from "./test-support/synthetic.ts";

const GOLDEN = new URL("./test-support/golden.json", import.meta.url);

test("results match the golden snapshot (also checked under Deno)", async () => {
  const { bundleBytes, manifest } = await smallMap();
  const actual = JSON.parse(
    JSON.stringify(await computeGolden(bundleBytes, manifest)),
  );
  // JSON.stringify drops nothing meaningful here; it also normalizes -0.
  if (process.env["UPDATE_GOLDEN"] === "1") {
    writeFileSync(GOLDEN, JSON.stringify(actual, null, 1) + "\n");
  }
  const expected = JSON.parse(readFileSync(GOLDEN, "utf8"));
  expect(actual).toEqual(expected);
});

const ANSWERS = new URL("./test-support/answers.json", import.meta.url);

test("golden answers match the snapshot (also checked under Deno)", async () => {
  const actual = JSON.parse(JSON.stringify(await computeGoldenAnswers()));
  if (process.env["UPDATE_GOLDEN"] === "1") {
    writeFileSync(ANSWERS, JSON.stringify(actual, null, 1) + "\n");
  }
  const expected = JSON.parse(readFileSync(ANSWERS, "utf8"));
  expect(actual).toEqual(expected);
});

const ELIMINATION = new URL("./test-support/elimination.json", import.meta.url);

test("elimination fixtures match the snapshot (also checked under Deno)", async () => {
  const actual = JSON.parse(JSON.stringify(await computeEliminationSnapshot()));
  if (process.env["UPDATE_GOLDEN"] === "1") {
    writeFileSync(ELIMINATION, JSON.stringify(actual, null, 1) + "\n");
  }
  const expected = JSON.parse(readFileSync(ELIMINATION, "utf8"));
  expect(actual).toEqual(expected);
});
