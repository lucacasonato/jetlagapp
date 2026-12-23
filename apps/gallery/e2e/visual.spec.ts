import { expect, test } from "@playwright/test";
import { openStory, readStories, VARIANTS } from "./stories.ts";

// Screenshots of every story across the toolbar variants. Baselines are
// committed per browser and platform; CI (Linux) is the source of truth.
for (const story of readStories()) {
  for (const variant of VARIANTS) {
    test(`${story.id} ${variant.name}`, async ({ page }) => {
      await openStory(page, story, variant);
      await expect(page).toHaveScreenshot(`${story.id}--${variant.name}.png`, {
        fullPage: true,
      });
    });
  }
}
