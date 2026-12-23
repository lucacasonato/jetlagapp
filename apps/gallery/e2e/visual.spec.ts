import { expect, test } from "@playwright/test";
import { openStory, readStories, VARIANTS } from "./stories.ts";

// Screenshots of every story across the toolbar variants. Baselines are
// committed per browser and platform; CI (Linux) is the source of truth. A
// missing baseline fails. Chromium takes every variant, WebKit and Firefox
// the core ones (the @core tag, picked in playwright.config.ts).
for (const story of readStories()) {
  for (const variant of VARIANTS) {
    const tag = variant.core === true ? "@core" : [];
    test(`${story.id} ${variant.name}`, { tag }, async ({ page }) => {
      await openStory(page, story, variant);
      await expect(page).toHaveScreenshot(`${story.id}--${variant.name}.png`, {
        fullPage: true,
      });
    });
  }
}
