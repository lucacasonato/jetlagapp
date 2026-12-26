import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type axe from "axe-core";
import { DEFAULT_GLOBALS } from "../src/globals.ts";
import { injectAxe, TAGS } from "./axe.ts";
import type { StoryEntry, Variant } from "./stories.ts";
import {
  holdMapLibre,
  newGalleryContext,
  readStories,
  VARIANTS,
} from "./stories.ts";

// axe over every story and variant, failing on any violation (04 §6.4).
// One browser is enough: the rules run on the DOM and computed styles (the
// WebKit and Firefox projects ignore this file).
//
// Loading the preview takes about as long as the axe run itself, so each
// worker loads it once and then switches story and toolbar globals over
// Storybook's channel, the way the manager does. axe runs in the page
// directly: the Playwright wrapper opens a second page for every run.
//
// The map stories never start MapLibre here (the request for its code is held
// back). Axe reads the DOM and cannot see into a WebGL canvas, but a software
// GL map costs seconds of CPU per story and variant, a triptych three maps at
// once, and the stories switch faster than a map finishes. Without it a map
// story is in its loading state, with the controls, legend, summary and
// credits around it, and the same every run. The map with its canvas is
// checked by axe in e2e/map.interaction.spec.ts, in several looks and themes.

interface Channel {
  on(event: string, listener: (...args: never[]) => void): void;
  off(event: string, listener: (...args: never[]) => void): void;
  emit(event: string, ...args: unknown[]): void;
}

interface PreviewWindow {
  __STORYBOOK_ADDONS_CHANNEL__: Channel;
  __STORYBOOK_PREVIEW__: {
    storyStoreValue: { userGlobals: { get(): Record<string, unknown> } };
  };
  axe: typeof axe;
}

const stories = readStories();

let context: BrowserContext;
let page: Page;
let viewport = "";

test.beforeAll(async ({ browser }, { project }) => {
  // The same context options as the config gives the other suites.
  context = await newGalleryContext(browser, project);
  page = await context.newPage();
  await holdMapLibre(page);
  const first = stories[0];
  if (first === undefined) {
    throw new Error("The Storybook build has no stories");
  }
  const params = new URLSearchParams({ id: first.id, viewMode: "story" });
  await page.goto(`/iframe.html?${params}`);
  await page.waitForSelector("body.sb-show-main", { state: "attached" });
  await injectAxe(page);
});

test.afterAll(async () => {
  await context.close();
});

/** Renders a story with the variant's toolbar globals. */
async function showStory(story: StoryEntry, variant: Variant): Promise<void> {
  const [columns, rows] = variant.viewport;
  const size = `${columns}x${rows}`;
  if (size !== viewport) {
    await page.setViewportSize({ width: columns, height: rows });
    viewport = size;
  }
  // A variant names only the globals it changes.
  const globals: Record<string, unknown> = {
    ...DEFAULT_GLOBALS,
    ...variant.globals,
  };
  await page.evaluate(
    ({ id, globals }) =>
      new Promise<void>((resolve, reject) => {
        const w = window as unknown as PreviewWindow;
        const channel = w.__STORYBOOK_ADDONS_CHANNEL__;
        const matches = () => {
          const current = w.__STORYBOOK_PREVIEW__.storyStoreValue.userGlobals
            .get();
          return Object.entries(globals).every(([key, value]) =>
            current[key] === value
          );
        };
        const failures = [
          "storyErrored",
          "storyThrewException",
          "storyMissing",
        ];
        const stop = () => {
          channel.off("storyRendered", onRendered);
          for (const event of failures) channel.off(event, onFailure);
        };
        // A render of this story that predates the globals is not enough.
        const onRendered = (rendered: string) => {
          if (rendered !== id || !matches()) return;
          stop();
          resolve();
        };
        const onFailure = (detail: unknown) => {
          stop();
          reject(
            new Error(
              `Story ${id} failed to render: ${JSON.stringify(detail)}`,
            ),
          );
        };
        channel.on("storyRendered", onRendered);
        for (const event of failures) channel.on(event, onFailure);
        channel.emit("updateGlobals", { globals });
        channel.emit("setCurrentStory", { storyId: id, viewMode: "story" });
      }),
    { id: story.id, globals },
  );
  await page.evaluate(() => document.fonts.ready);
}

for (const story of stories) {
  for (const variant of VARIANTS) {
    if (variant.skipAxe === true) continue;
    test(`${story.id} ${variant.name}`, async () => {
      await showStory(story, variant);
      const violations = await page.evaluate(async (tags) => {
        const { axe } = window as unknown as PreviewWindow;
        const results = await axe.run(
          { include: ["#storybook-root"] },
          { runOnly: { type: "tag", values: tags } },
        );
        return results.violations.map((v) => ({
          rule: v.id,
          nodes: v.nodes.map((n) => n.target),
        }));
      }, TAGS);
      expect(violations).toEqual([]);
    });
  }
}
