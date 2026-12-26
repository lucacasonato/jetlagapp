// What the unlock specs share: the bank in the stack's database, reading the
// question off the page, and the word that answers it (`unlock-bank.ts`).
import { execFile } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Page } from "@playwright/test";
import { dataDir } from "./provision.ts";
import { answerAt, BASE_EDITION, EXPANSION_EDITION } from "./unlock-bank.ts";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Imports the e2e bank and switches its editions on. Safe to repeat. */
export async function seedBank(): Promise<void> {
  const data = process.env["E2E_DATA_DIR"];
  if (data === undefined || data === "") {
    throw new Error(
      "E2E_DATA_DIR is not set. Run the suite with `pnpm e2e:web`.",
    );
  }
  await run("deno", [
    "run",
    "--allow-read",
    "--allow-write",
    "--allow-env",
    "tools/simbot/src/seed-bank.ts",
    "--data",
    data,
  ], { cwd: ROOT, maxBuffer: 10_000_000 });
}

export interface Question {
  component: string;
  page: number;
}

/** The question on the screen. */
export async function questionOf(page: Page): Promise<Question> {
  const prompt = page.getByTestId("unlock-prompt");
  await prompt.waitFor();
  const component = await prompt.getAttribute("data-component");
  const number = await prompt.getAttribute("data-page");
  if (component === null || number === null) {
    throw new Error("the question has no position");
  }
  return { component, page: Number(number) };
}

/** The right word for the question on the screen. */
export async function rightWord(
  page: Page,
  product: "base" | "exp1" = "base",
): Promise<string> {
  const question = await questionOf(page);
  const word = answerAt(
    product === "base" ? BASE_EDITION : EXPANSION_EDITION,
    question.component,
    question.page,
  );
  if (word === undefined) {
    throw new Error(
      `the bank has no word for ${question.component} page ${question.page}`,
    );
  }
  return word;
}

/**
 * Forgets every unlock attempt. The api counts attempts per network for a
 * day, and the sim clock stands still, so every spec on this machine is one
 * network and the count would only grow. Each spec uses new accounts, so
 * nothing it checks depends on the attempts of an earlier one.
 */
export function forgetAttempts(): void {
  const db = new DatabaseSync(`${dataDir()}/main.db`);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    db.exec("DELETE FROM unlock_attempts");
  } finally {
    db.close();
  }
}
