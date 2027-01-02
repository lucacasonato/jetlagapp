// The feed and chat (SCR-09, 03 §6, §9.3, §9.9) against the local stack on the
// sim clock: channels and who can read them, every kind of message, reactions,
// the outbox and the catch-up card after a gap. Copy is draft, so the checks
// use roles, landmarks and test ids, not wording.
import {
  type Browser,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { gameView, sessionOf } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  openGame,
  playUntilSeeking,
  seedGame,
  SEEKERS,
} from "../src/game-setup.ts";
import { drag, pixelsOf, testPicture } from "../src/photo.ts";

test.afterEach(closeContexts);

/** A 1 x 1 picture: small, and a valid one for every browser's decoder. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function openFeed(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /feed/i })
    .click();
  await expect(page.getByTestId("feed-tab")).toBeVisible();
}

const field = (page: Page): Locator =>
  page.getByRole("textbox", { name: /^message/i });

async function say(page: Page, text: string): Promise<void> {
  await field(page).fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
}

const bubble = (page: Page, text: string): Locator =>
  page.getByRole("article").filter({ hasText: text });

async function action(
  page: Page,
  message: Locator,
  name: string,
): Promise<void> {
  // A reply quotes its message, so the first one is the message itself.
  await message.getByRole("button", { name: "More actions" }).first().click();
  await page.getByRole("menuitem", { name }).click();
}

/** Reacts from the quick-reaction pill of a message's reaction button. */
async function react(
  page: Page,
  message: Locator,
  emoji: string,
): Promise<void> {
  await message.hover();
  await message.getByRole("button", { name: "Add reaction" }).first().click();
  await page.getByRole("toolbar", { name: "Quick reactions" })
    .getByRole("button", { name: new RegExp(`react with .?${emoji}`, "iu") })
    .click();
}

/** Reacts with any emoji: the pill's "+", then a search in the picker. */
async function reactFromPicker(
  page: Page,
  message: Locator,
  search: string,
  name: string,
): Promise<void> {
  await message.hover();
  await message.getByRole("button", { name: "Add reaction" }).first().click();
  await page.getByRole("button", { name: "More reactions" }).click();
  const picker = page.getByRole("dialog", { name: "Choose a reaction" });
  await picker.getByRole("combobox", { name: "Search emoji" }).fill(search);
  await picker.getByRole("button", { name, exact: true }).click();
  await expect(picker).toHaveCount(0);
}

/**
 * The names of the files the page has put in its media cache (IndexedDB
 * `jetlag-media-<user>`, keys `<media id>/<name>`). The app keeps what the
 * device sent after the upload, in the background, and a reload before it is
 * done loses it.
 */
async function cachedFiles(page: Page): Promise<string[]> {
  return await page.evaluate(async () => {
    const keys: string[] = [];
    for (const info of await indexedDB.databases()) {
      if (!info.name?.startsWith("jetlag-media-")) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(info.name!);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const rows = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const request = db.transaction("blobs").objectStore("blobs")
          .getAllKeys();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      keys.push(...rows.map(String));
    }
    return keys;
  });
}

/**
 * Whether this page can keep a blob in IndexedDB. WebKit in a Playwright
 * context (it has no disk) cannot: the write aborts with no error. The app's
 * cache then holds nothing, and a reload has nothing to wait for.
 */
async function idbKeepsBlobs(page: Page): Promise<boolean> {
  return await page.evaluate(async () => {
    try {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("e2e-blob-probe");
        request.onupgradeneeded = () => request.result.createObjectStore("b");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("b", "readwrite");
        tx.objectStore("b").put(new Blob(["x"]), "k");
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("abort"));
      });
      db.close();
      indexedDB.deleteDatabase("e2e-blob-probe");
      return true;
    } catch {
      return false;
    }
  });
}

/** A tap starts a hands-free recording; it lasts a moment, then it is sent. */
async function record(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Record voice message" }).click();
  const send = page.getByRole("button", { name: "Send voice message" });
  await expect(send).toBeVisible();
  // Under a second is dropped as a slip of the finger.
  await page.waitForTimeout(1500);
  await send.click();
}

/**
 * Two players in a started game, with no time passed since the room began: a
 * message needs neither the hiding period nor a station.
 */
async function pair(browser: Browser) {
  const game = await seedGame();
  const hider = await openGame(browser, game.hider.email, game.gameId);
  const seeker = await openGame(browser, game.seeker.email, game.gameId);
  await openFeed(hider);
  await openFeed(seeker);
  return { game, hider, seeker };
}

/**
 * The bucket refuses a signature dated more than 15 minutes from its own
 * clock, and the sim clock only moves forward: the games before this one in
 * the run may have moved it past that. Files need it, so these tests run
 * first, and say so when the clock has gone too far.
 */
async function bucketTrustsTheClock(): Promise<boolean> {
  const sim = await new SimClockClient(e2eEnv().apiUrl).now();
  const skew = Math.abs(Date.parse(sim.now) - Date.now());
  return skew < 10 * 60_000;
}

test.describe("media", () => {
  test.beforeEach(async () => {
    test.skip(
      !await bucketTrustsTheClock(),
      "the sim clock is too far ahead of the bucket's for a signed upload",
    );
  });

  test("a photo is uploaded and the other side sees it arrive", async ({ browser }) => {
    const { hider, seeker } = await pair(browser);

    await seeker.getByRole("button", { name: "Attach" }).click();
    const chooser = seeker.waitForEvent("filechooser");
    await seeker.getByRole("menuitem", { name: /library/i }).click();
    await (await chooser).setFiles({
      name: "street.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    await field(seeker).fill("This corner");
    await seeker.getByRole("button", { name: "Send message" }).click();

    // The upload ran to the end: the message is in the log, and not queued.
    const sent = bubble(seeker, "This corner");
    await expect(sent).toBeVisible();
    await expect(sent.locator("[data-delivery=queued], [data-delivery=failed]"))
      .toHaveCount(0, { timeout: 30_000 });
    // The other side has it, waiting for the media worker (which this stack
    // does not run) to make the picture they can open.
    const arrived = bubble(hider, "This corner");
    await expect(arrived).toBeVisible({ timeout: 30_000 });
    await expect(arrived).toContainText(/processing/i);
  });

  test("a photo shows a large size in the bubble, and a photo already seen shows again after a reload with no media connection", async ({ browser }) => {
    const { seeker } = await pair(browser);
    const env = e2eEnv();

    await seeker.getByRole("button", { name: "Attach" }).click();
    const chooser = seeker.waitForEvent("filechooser");
    await seeker.getByRole("menuitem", { name: /library/i }).click();
    // 1200 px wide: more than the 320 px preview the server makes first.
    await (await chooser).setFiles({
      name: "street.png",
      mimeType: "image/png",
      buffer: await testPicture(seeker),
    });
    await field(seeker).fill("Big one");
    await seeker.getByRole("button", { name: "Send message" }).click();
    const sent = bubble(seeker, "Big one");
    await expect(sent).toBeVisible();
    // The outbox has settled it: a reload before that would send it again,
    // and the file of this page would be gone.
    await expect(
      sent.locator(
        "[data-delivery=queued], [data-delivery=sending], [data-delivery=failed]",
      ),
    ).toHaveCount(0, { timeout: 30_000 });

    // The bubble holds the picture at 1024 px or more, never the 320 px thumb,
    // and says nothing is waiting: it is on its way or done, not "waiting".
    const picture = (page: Page) =>
      bubble(page, "Big one").locator("img").last();
    const width = (page: Page) =>
      picture(page).evaluate((img: HTMLImageElement) =>
        img.complete ? img.naturalWidth : 0
      );
    await expect.poll(() => width(seeker)).toBeGreaterThanOrEqual(1024);
    await expect(sent.getByLabel(/waiting to send|sends when/i)).toHaveCount(0);
    // The sender's own copy goes into the device's cache in the background,
    // after the message is settled. The reload below needs it there, so it
    // waits for it: a reload that came first would lose the picture.
    if (await idbKeepsBlobs(seeker)) {
      await expect.poll(() => cachedFiles(seeker), { timeout: 30_000 })
        .toContainEqual(expect.stringMatching(/^med_.+\/original$/));
    }

    // A reload that can reach the api, but not the media files: no address
    // for the picture can be had, so it comes from this device by its id.
    await seeker.route(
      (url) => url.pathname.startsWith("/v1/media/"),
      (route) => route.abort(),
    );
    await seeker.route(
      (url) =>
        !url.href.startsWith(env.webUrl) && !url.href.startsWith(env.apiUrl),
      (route) => route.abort(),
    );
    await seeker.reload();
    await openFeed(seeker);
    await expect(bubble(seeker, "Big one")).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => width(seeker)).toBeGreaterThanOrEqual(1024);
  });

  test("the hider hides details in a photo for Everyone before it goes", async ({ browser }) => {
    const { game, hider, seeker } = await pair(browser);

    // In a channel seekers read, the hider's pictures come through the page
    // and offer "Hide details".
    await hider.getByRole("button", { name: "Attach" }).click();
    const chooser = hider.waitForEvent("filechooser");
    await hider.getByRole("menuitem", { name: /library/i }).click();
    await (await chooser).setFiles({
      name: "corner.png",
      mimeType: "image/png",
      buffer: await testPicture(hider),
    });
    await hider.getByRole("button", { name: /^hide details in /i }).click();
    const editor = hider.getByTestId("photo-redactor");
    await expect(editor).toHaveAttribute("data-ready", "true");
    await expect(editor.getByTestId("redact-reminder")).toBeVisible();
    await expect(editor.getByRole("checkbox")).toHaveCount(0);
    await editor.getByRole("button", { name: /^box$/i }).click();
    await drag(hider, editor.getByRole("img"), [[0.55, 0.1], [0.92, 0.4]]);
    await expect(editor).toHaveAttribute("data-marks", "1");
    await editor.getByRole("button", { name: /^done$/i }).click();
    await expect(editor).toHaveCount(0);
    // The picture says its details are hidden, and can be opened again.
    await expect(
      hider.getByRole("button", { name: /^change what is hidden in /i }),
    ).toBeVisible();

    await field(hider).fill("Look up");
    await hider.getByRole("button", { name: "Send message" }).click();
    const sent = bubble(hider, "Look up");
    await expect(sent).toBeVisible();
    await expect(sent.locator("[data-delivery=queued], [data-delivery=failed]"))
      .toHaveCount(0, { timeout: 30_000 });
    await expect(bubble(seeker, "Look up")).toBeVisible({ timeout: 30_000 });

    // The file that went up has the box burned in and no metadata.
    const env = e2eEnv();
    const session = await sessionOf(hider.context(), env, game.hider.email);
    const posted = (await gameView(session, game.gameId)).streams
      .flatMap((s) => s.items).find((item) =>
        item.type === "MessagePosted" &&
        (item.data["body"] as { kind?: string }).kind === "media"
      );
    const mediaId = (posted?.data["body"] as { items: { mediaId: string }[] })
      .items[0]!.mediaId;
    let url: string | undefined;
    await expect(async () => {
      const view = await session.call<{ download: { url: string } | null }>(
        "GET",
        `/v1/media/${mediaId}`,
      );
      url = view.download?.url;
      expect(url).toBeDefined();
    }).toPass({ timeout: 30_000 });
    const file = await hider.context().request.get(url!);
    const bytes = await file.body();
    expect(bytes.includes("Exif")).toBe(false);
    const [inside, sky] = await pixelsOf(hider, bytes, [[0.7, 0.24], [
      0.2,
      0.15,
    ]]);
    expect(Math.max(...inside!)).toBeLessThan(40);
    expect(sky![2]).toBeGreaterThan(180);
  });

  test("a photo chosen offline waits with the message and goes out later", async ({ browser }) => {
    const { hider, seeker } = await pair(browser);
    await seeker.context().setOffline(true);
    await seeker.getByRole("button", { name: "Attach" }).click();
    const chooser = seeker.waitForEvent("filechooser");
    await seeker.getByRole("menuitem", { name: /library/i }).click();
    await (await chooser).setFiles({
      name: "street.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    await field(seeker).fill("From the tunnel");
    await seeker.getByRole("button", { name: "Send message" }).click();
    const queued = bubble(seeker, "From the tunnel");
    await expect(queued.locator("[data-delivery=queued]")).toHaveCount(1);
    await seeker.context().setOffline(false);
    await expect(bubble(hider, "From the tunnel")).toBeVisible({
      timeout: 30_000,
    });
    await expect(queued.locator("[data-delivery=queued]")).toHaveCount(0);
  });
});

/**
 * Whether this browser can record at all. WebKit on Linux (the CI image) has no
 * `MediaRecorder`, and the app then leaves the mic out of the composer, so a
 * recording cannot start there: these tests can only pass where it exists.
 */
async function browserRecords(browser: Browser): Promise<boolean> {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => typeof MediaRecorder === "function");
  } finally {
    await page.close();
  }
}

test.describe("voice", () => {
  test.beforeEach(async ({ browser }) => {
    test.skip(
      !await browserRecords(browser),
      "this browser has no MediaRecorder, so the composer has no mic",
    );
    test.skip(
      !await bucketTrustsTheClock(),
      "the sim clock is too far ahead of the bucket's for a signed upload",
    );
  });

  test("a voice message is recorded and the other side hears of it", async ({ browser }) => {
    const { hider, seeker } = await pair(browser);

    // A tap starts a hands-free recording, which the send button ends.
    await record(seeker);

    // It shows with its length on both sides. Playing waits for the media
    // worker's waveform, which this stack does not run.
    const voice = (page: Page) =>
      page.getByRole("article").filter({
        has: page.getByRole("button", { name: /play voice message/i }),
      });
    await expect(voice(seeker)).toBeVisible();
    await expect(voice(hider)).toBeVisible({ timeout: 30_000 });
    await expect(voice(hider)).toContainText(/00:0\d/);
    await expect(voice(seeker).locator("[data-delivery=queued]")).toHaveCount(
      0,
    );
  });

  test("a voice message recorded offline goes out when the connection is back", async ({ browser }) => {
    const { hider, seeker } = await pair(browser);
    await seeker.context().setOffline(true);
    await record(seeker);
    const own = seeker.getByRole("article").filter({
      has: seeker.getByRole("button", { name: /voice message/i }),
    });
    await expect(own.locator("[data-delivery=queued]")).toHaveCount(1);
    await seeker.context().setOffline(false);
    await expect(
      hider.getByRole("button", { name: /voice message/i }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(own.locator("[data-delivery=queued]")).toHaveCount(0);
  });
});

test.describe("chat in Everyone", () => {
  test("a message reaches the other side, with a reply, a reaction, an edit and a delete", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    await openFeed(seeker);
    await openFeed(hider);

    await say(seeker, "Heading for the port");
    await expect(bubble(hider, "Heading for the port")).toBeVisible();

    // A reply names who it answers.
    await action(hider, bubble(hider, "Heading for the port"), "Reply");
    await say(hider, "Which side of it?");
    const reply = bubble(seeker, "Which side of it?");
    await expect(reply).toBeVisible();
    await expect(reply).toContainText("Heading for the port");

    // A reaction from the pill shows on both sides.
    await react(seeker, bubble(seeker, "Which side of it?"), "🔥");
    await expect(
      bubble(hider, "Which side of it?").getByText("🔥"),
    ).toBeVisible();

    // The author edits within the window; everyone sees "edited".
    await action(seeker, bubble(seeker, "Heading for the port"), "Edit");
    await expect(field(seeker)).toHaveValue("Heading for the port");
    await field(seeker).fill("Heading for the harbour");
    await seeker.getByRole("button", { name: "Send message" }).click();
    await expect(bubble(hider, "Heading for the harbour").first())
      .toBeVisible();
    await expect(bubble(hider, "Heading for the harbour").first())
      .toContainText(/edited/i);

    // A delete leaves a line that says so, on both sides.
    await action(seeker, bubble(seeker, "Heading for the harbour"), "Delete");
    await seeker.getByRole("alertdialog").getByRole("button", {
      name: "Delete",
    }).click();
    await expect(hider.getByText("Message deleted").first()).toBeVisible();
    await expect(hider.getByText("Heading for the harbour")).toHaveCount(0);
  });

  test("any emoji from the picker reaches the other side, and the pill takes a reaction back", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    await openFeed(seeker);
    await openFeed(hider);
    await say(seeker, "Which side of it?");
    await expect(bubble(hider, "Which side of it?")).toBeVisible();

    // Any emoji from the full picker, here a region's flag.
    await reactFromPicker(
      hider,
      bubble(hider, "Which side of it?"),
      "scotland",
      "flag: Scotland",
    );
    await expect(
      bubble(seeker, "Which side of it?").getByText("🏴󠁧󠁢󠁳󠁣󠁴󠁿"),
    ).toBeVisible();

    // Picked twice from the pill, the seeker's own reaction is taken back.
    await react(seeker, bubble(seeker, "Which side of it?"), "🔥");
    await expect(
      bubble(hider, "Which side of it?").getByText("🔥"),
    ).toBeVisible();
    await react(seeker, bubble(seeker, "Which side of it?"), "🔥");
    await expect(
      bubble(hider, "Which side of it?").getByText("🔥"),
    ).toHaveCount(0);
  });

  test("on a phone, a held message stays open when the finger lifts, and its pill reacts", async ({ browser, browserName }) => {
    test.skip(
      browserName !== "chromium",
      "a held touch is driven through the DevTools protocol",
    );
    await new SimClockClient(e2eEnv().apiUrl).advance("PT2M");
    const game = await seedGame();
    const hider = await openGame(browser, game.hider.email, game.gameId);
    const seeker = await openGame(browser, game.seeker.email, game.gameId, {
      look: {
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
        deviceScaleFactor: 2,
      },
      context: { viewport: { width: 390, height: 844 }, isMobile: true },
    });
    await openFeed(hider);
    await openFeed(seeker);
    await say(hider, "Over by the fountain");
    const message = bubble(seeker, "Over by the fountain").getByRole("group")
      .first();
    await expect(message).toBeVisible();

    // Hold, then lift: the release and the click the browser sends after it
    // land inside the layer, which stays open.
    const box = (await message.boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cdp = await seeker.context().newCDPSession(seeker);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [point],
    });
    const pill = seeker.getByRole("toolbar", { name: "Quick reactions" });
    await expect(pill).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await pill.getByRole("button", { name: /react with .?🔥/iu }).tap();
    await expect(pill).toHaveCount(0);
    await expect(
      bubble(hider, "Over by the fountain").getByText("🔥"),
    ).toBeVisible();
  });

  test("a message in Markdown shows as formatting", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    await openFeed(seeker);
    await openFeed(hider);
    await say(seeker, "**bold** and *slanted*");
    const message = bubble(hider, "slanted");
    await expect(message.locator("strong")).toHaveText("bold");
    await expect(message.locator("em")).toHaveText("slanted");
  });
});

test.describe("the new-messages line", () => {
  test("it opens near the top, and a later visit only has what is still unread", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    await openFeed(hider);
    const tab = (page: Page, name: RegExp): Locator =>
      page.getByRole("navigation").getByRole("button", { name });
    const line = seeker.getByTestId("feed-tab").getByRole("separator");
    const list = seeker.getByRole("feed");
    /** How far down the list a thing starts, in pixels. */
    const below = async (thing: Locator): Promise<number> => {
      const [box, area] = await Promise.all([
        thing.boundingBox(),
        list.boundingBox(),
      ]);
      return box!.y - area!.y;
    };

    // The seeker is on another tab when a message, taller than the list,
    // comes. The Feed tab counts it.
    const tall = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`)
      .join("\n\n");
    await say(hider, tall);
    await expect(tab(seeker, /feed/i)).toContainText("1");

    // Opening the feed puts the line near the top, with the message below it.
    await tab(seeker, /feed/i).click();
    await expect(line).toBeVisible();
    await expect(line).toHaveCount(1);
    const height = (await list.boundingBox())!.height;
    expect(await below(line)).toBeGreaterThanOrEqual(0);
    expect(await below(line)).toBeLessThan(height / 2);
    expect(await below(bubble(seeker, "Line 1"))).toBeGreaterThan(
      await below(line),
    );

    // What was on screen is read: the tab's count goes.
    await expect(tab(seeker, /feed/i)).not.toContainText("1");

    // Away and back: the line is for what is still unread, and there is none.
    // With nothing new, the list is where it was.
    const scrolled = await list.evaluate((el) => el.scrollTop);
    await tab(seeker, /map/i).click();
    await expect(seeker.getByTestId("feed-tab")).toHaveCount(0);
    await tab(seeker, /feed/i).click();
    await expect(seeker.getByTestId("feed-tab")).toBeVisible();
    await expect(bubble(seeker, "Line 1")).toBeVisible();
    await expect(line).toHaveCount(0);
    await expect.poll(() =>
      list.evaluate((el, from) => Math.abs(el.scrollTop - from), scrolled)
    ).toBeLessThan(40);

    // Another message comes while the seeker is away: the line is above only
    // that one.
    await tab(seeker, /map/i).click();
    await say(hider, "Second one");
    await expect(tab(seeker, /feed/i)).toContainText("1");
    await tab(seeker, /feed/i).click();
    await expect(line).toHaveCount(1);
    const second = bubble(seeker, "Second one");
    await expect(second).toBeVisible();
    expect(await below(second)).toBeGreaterThan(await below(line));
    await expect(bubble(seeker, "Line 40")).toBeVisible();
    expect(await below(bubble(seeker, "Line 40"))).toBeLessThan(
      await below(line),
    );
  });
});

test.describe("channels", () => {
  test("the Seekers channel and the hider team's chat stay on their side", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      players: 4,
    });
    const seekerMate = await openGame(
      browser,
      game.seekerMates[0]!.email,
      game.gameId,
    );
    const hiderMate = await openGame(
      browser,
      game.hiderMates[0]!.email,
      game.gameId,
    );
    for (const page of [seeker, seekerMate, hider, hiderMate]) {
      await openFeed(page);
    }

    // Seekers have three channels, the hider team two: no Seekers for them.
    const seekerChannels = seeker.getByTestId("feed-channels");
    await expect(seekerChannels.getByRole("radio")).toHaveCount(3);
    await expect(
      hider.getByTestId("feed-channels").getByRole("radio"),
    ).toHaveCount(2);
    await expect(
      hider.getByTestId("feed-channels").getByRole("radio", {
        name: /seekers/i,
      }),
    ).toHaveCount(0);

    await seeker.locator("label").filter({
      has: seeker.getByRole("radio", { name: /seekers/i }),
    }).click();
    await say(seeker, "Take the lower road");
    await seekerMate.locator("label").filter({
      has: seekerMate.getByRole("radio", { name: /seekers/i }),
    }).click();
    await expect(bubble(seekerMate, "Take the lower road")).toBeVisible();

    await hider.locator("label").filter({
      has: hider.getByRole("radio", { name: /my team/i }),
    }).click();
    await say(hider, "They are on the lower road");
    await hiderMate.locator("label").filter({
      has: hiderMate.getByRole("radio", { name: /my team/i }),
    }).click();
    await expect(bubble(hiderMate, "They are on the lower road")).toBeVisible();

    // Neither reaches Everyone, the other side, or the stored copy of it.
    for (const page of [seeker, hider]) {
      await page.locator("label").filter({
        has: page.getByRole("radio", { name: /everyone/i }),
      }).click();
    }
    await expect(seeker.getByText("They are on the lower road")).toHaveCount(0);
    await expect(hider.getByText("Take the lower road")).toHaveCount(0);
    const stored = await hider.evaluate(async () => {
      const parts: string[] = [];
      for (const info of await indexedDB.databases()) {
        if (info.name === undefined) continue;
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(info.name!);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        for (const name of Array.from(db.objectStoreNames)) {
          const rows = await new Promise<unknown[]>((resolve, reject) => {
            const request = db.transaction(name).objectStore(name).getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          parts.push(JSON.stringify(rows));
        }
        db.close();
      }
      return parts.join("\n");
    });
    expect(stored).not.toContain("Take the lower road");
  });
});

test.describe("offline", () => {
  test("a message waits in the outbox and goes out when the connection is back", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    await openFeed(seeker);
    await openFeed(hider);
    await say(hider, "Anyone there?");
    await expect(bubble(seeker, "Anyone there?")).toBeVisible();

    await seeker.context().setOffline(true);
    await expect(seeker.getByTestId("feed-tab")).toHaveAttribute(
      "data-offline",
      "true",
    );
    await say(seeker, "Going through a tunnel");
    // The bubble is there at once, marked as not sent.
    const queued = bubble(seeker, "Going through a tunnel");
    await expect(queued).toBeVisible();
    await expect(queued.locator("[data-delivery=queued]")).toHaveCount(1);
    await expect(bubble(hider, "Going through a tunnel")).toHaveCount(0);

    // A reaction made offline is already on the message.
    await react(seeker, bubble(seeker, "Anyone there?"), "👍");
    await expect(
      bubble(seeker, "Anyone there?").getByText("👍"),
    ).toBeVisible();

    // The outbox lists both, oldest first, and says how many. The banner that
    // opens it shows once the connection has been gone for its grace (5 s);
    // the click waits for it.
    await seeker.getByRole("button", { name: /waiting changes/i }).click();
    const outbox = seeker.getByTestId("outbox");
    await expect(outbox).toBeVisible();
    await expect(outbox.getByRole("listitem")).toHaveCount(2);
    // Each row says what it holds, not just that it is a message.
    await expect(outbox.getByRole("listitem").first()).toContainText(
      /going through a tunnel/i,
    );

    // Back online: both go out, in order, and the hider sees them.
    await seeker.context().setOffline(false);
    await expect(bubble(hider, "Going through a tunnel")).toBeVisible();
    await expect(bubble(hider, "Anyone there?").getByText("👍")).toBeVisible();
    await expect(outbox.getByRole("listitem")).toHaveCount(0);
    expect(game.gameId).not.toBe("");
  });

  test("after a gap the feed says what happened, and jumps to it", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    const clock = new SimClockClient(e2eEnv().apiUrl);
    await openFeed(seeker);
    await openFeed(hider);
    await say(hider, "Before the gap");
    await expect(bubble(seeker, "Before the gap")).toBeVisible();

    await seeker.context().setOffline(true);
    await expect(seeker.getByTestId("feed-tab")).toHaveAttribute(
      "data-offline",
      "true",
    );
    await clock.advance("PT1M");
    await say(hider, "First while you were gone");
    await clock.advance("PT3M");
    await say(hider, "Second while you were gone");
    await seeker.context().setOffline(false);

    // The messages arrive, and the "new messages" line says how many came
    // while the connection was gone and for how long: one line, no card.
    await expect(bubble(seeker, "Second while you were gone")).toBeVisible();
    const line = seeker.getByTestId("feed-tab").getByRole("separator");
    await expect(line).toBeVisible({ timeout: 15_000 });
    await expect(line).toContainText(/2 new while you were offline/i);
    await expect(line).toContainText(/\d+ min/);
    await expect(
      seeker.getByRole("button", { name: /while you were offline/i }),
    ).toHaveCount(0);
  });

  test("a message the server refuses stays, says why, and can be sent again", async ({ browser }) => {
    const { seeker } = await playUntilSeeking(browser, { position: SEEKERS });
    await openFeed(seeker);
    // The device cannot know that the server refuses markup. It queues the
    // message, and the server answers when the connection is back.
    await seeker.context().setOffline(true);
    await say(seeker, "<b>markup</b>");
    const bad = bubble(seeker, "markup");
    await expect(bad.locator("[data-delivery=queued]")).toHaveCount(1);
    await seeker.context().setOffline(false);
    await expect(bad.locator("[data-delivery=failed]")).toHaveCount(1);
    await bad.getByRole("button", { name: /what happened/i }).click();
    await expect(seeker.getByRole("dialog")).toContainText(/html/i);
  });
});

test.describe("on a phone", () => {
  const IOS =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

  test("there is no button beside a bubble: a long press opens the menu, a swipe replies", async ({ browser }) => {
    const game = await seedGame();
    const hider = await openGame(browser, game.hider.email, game.gameId);
    const seeker = await openGame(browser, game.seeker.email, game.gameId, {
      look: { userAgent: IOS, deviceScaleFactor: 2 },
    });
    await openFeed(hider);
    await openFeed(seeker);
    await say(hider, "Which way now?");
    const message = bubble(seeker, "Which way now?");
    await expect(message).toBeVisible();
    // The button is not drawn, though it is there for the keyboard.
    expect(
      await message.locator(".actions").boundingBox().then((box) =>
        box?.width ?? 0
      ),
    ).toBeLessThan(4);

    // A long press.
    const box = (await message.locator(".bubble").boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await seeker.mouse.move(x, y);
    await seeker.mouse.down();
    await seeker.waitForTimeout(700);
    await seeker.mouse.up();
    await expect(seeker.getByRole("menuitem", { name: "Reply" })).toBeVisible();
    await seeker.keyboard.press("Escape");

    // A swipe to the end of the line, from where the bubble is now.
    const from = (await message.locator(".bubble").boundingBox())!;
    const line = from.y + from.height / 2;
    await seeker.mouse.move(from.x + 20, line);
    await seeker.mouse.down();
    for (let step = 1; step <= 8; step++) {
      await seeker.mouse.move(from.x + 20 + step * 14, line);
    }
    await seeker.mouse.up();
    await expect(seeker.getByText(/replying to/i)).toBeVisible();
  });
});
