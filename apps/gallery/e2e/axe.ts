import type { Page } from "@playwright/test";
import axe from "axe-core";

/** The WCAG levels the gallery holds every story to (04 §6.4). */
export const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

interface AxePage {
  axe: typeof axe;
}

/** Puts axe into the page. Do it once per page load. */
export async function injectAxe(page: Page): Promise<void> {
  await page.evaluate(axe.source);
}

/** Runs axe over the story root and returns the violations, `[]` when clean. */
export async function axeViolations(
  page: Page,
): Promise<{ rule: string; nodes: unknown[] }[]> {
  return await page.evaluate(async (tags) => {
    const results = await (window as unknown as AxePage).axe.run(
      { include: ["#storybook-root"] },
      { runOnly: { type: "tag", values: tags } },
    );
    return results.violations.map((v) => ({
      rule: v.id,
      nodes: v.nodes.map((n) => n.target),
    }));
  }, TAGS);
}
