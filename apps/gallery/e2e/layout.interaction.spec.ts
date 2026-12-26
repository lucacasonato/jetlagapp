import { expect, test } from "@playwright/test";
import { openStory } from "./stories.ts";

// Layout props are not inherited: a Stack inside a padded Stack has none of
// its parent's padding or gap (DS-16).
test("a nested Stack does not inherit its parent's padding or gap", async ({ page }) => {
  await openStory(
    page,
    {
      id: "foundations-stack--nested-padding",
      title: "Foundations/Stack",
      name: "NestedPadding",
    },
    { name: "nested", globals: { look: "web" }, viewport: [800, 600] },
  );
  const outer = page.getByTestId("nested-outer").locator(
    "xpath=ancestor::*[contains(@class,'layout')][1]",
  );
  await expect(outer).toHaveCSS("padding-left", /^[1-9]/);
  const inner = page.getByTestId("nested-inner").locator(
    "xpath=ancestor::*[contains(@class,'layout')][1]",
  );
  await expect(inner).toHaveCSS("padding-left", "0px");
  await expect(inner).toHaveCSS("padding-top", "0px");
  await expect(inner).toHaveCSS("row-gap", "0px");
});
