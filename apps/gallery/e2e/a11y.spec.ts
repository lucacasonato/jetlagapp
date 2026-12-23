import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openStory, readStories, VARIANTS } from "./stories.ts";

// axe over every story and variant, failing on any violation (04 §6.4).
// One browser is enough: the rules run on the DOM and computed styles (the
// WebKit and Firefox projects ignore this file).

for (const story of readStories()) {
  for (const variant of VARIANTS) {
    if (variant.skipAxe === true) continue;
    test(`${story.id} ${variant.name}`, async ({ page }) => {
      await openStory(page, story, variant);
      const results = await new AxeBuilder({ page })
        .include("#storybook-root")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(
        results.violations.map((v) => ({
          rule: v.id,
          nodes: v.nodes.map((n) => n.target),
        })),
      ).toEqual([]);
    });
  }
}
