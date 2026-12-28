import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Text selection in an installed app (ThemeProvider `installed`). A phone frame
// is the app in its native shell: interface text is not selectable and a long
// press shows no callout. Fields and text marked selectable keep both. The web
// frame is a browser tab, where everything stays selectable. The callout
// (`-webkit-touch-callout`) exists only in iOS WebKit, so it is not checked here.

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: [800, 900] },
  );
}

/** The computed `user-select`, prefixed in WebKit. */
function selection(locator: Locator): Promise<string> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return style.userSelect || style.getPropertyValue("-webkit-user-select");
  });
}

/** The frame's ThemeProvider root. */
const root = (page: Page) => page.locator(".wp-root").first();

for (const look of ["ios", "android"] as const) {
  test(`${look}: interface text is not selectable, a field is`, async ({ page }) => {
    await open(page, "primitives-textfield--default", { look });
    await expect(root(page)).toHaveAttribute("data-installed", "");
    expect(await selection(root(page))).toBe("none");
    const field = page.getByLabel("Team name");
    expect(await selection(field)).toBe("text");
  });
}

test("ios: the rules text stays selectable", async ({ page }) => {
  await open(page, "reference-rulessnippet--default", { look: "ios" });
  await expect(root(page)).toHaveAttribute("data-installed", "");
  expect(await selection(page.locator("article.wp-selectable"))).toBe("text");
});

test("web: a browser tab keeps normal selection", async ({ page }) => {
  await open(page, "primitives-textfield--default");
  await expect(root(page)).not.toHaveAttribute("data-installed");
  expect(await selection(root(page))).toBe("auto");
});
