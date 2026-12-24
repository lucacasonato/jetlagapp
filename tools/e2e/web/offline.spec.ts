// Offline scenarios for the client's local store and outbox (CLI-02b, 03 §9,
// 05 §4.6). A real browser runs the client's offline layer on IndexedDB; the
// network is cut in the browser, not faked in the page. The server is a small
// stand-in with the property that matters (an intent is applied once per
// idempotency key), because the game routes come with SRV-13. These scenarios
// do not need the local stack.
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { FixtureServer } from "./fixtures.ts";
import { FakeGameApi } from "./offline-server.ts";
import { offlineBundle, offlineHtml } from "./offline-bundle.ts";

interface View {
  lines: string[];
  confirmed: string[];
  answers: number;
  cursors: { stream: string; seq: number }[];
  pending: { id: string; type: string; status: string }[];
  rejected: { id: string; code: string }[];
  sync: string;
}

interface Jl {
  submit(
    type: string,
    payload: unknown,
  ): Promise<{ id?: string; refused?: string }>;
  pull(): Promise<void>;
  view(): View;
  retryNow(): void;
  deliveryState(
    id: string,
  ): { kind: string; late?: boolean; code?: string } | null;
}

const fixtures = new FixtureServer();
const api = new FakeGameApi();
let html = "";
let dbCounter = 0;

test.beforeAll(async () => {
  await fixtures.start();
  await api.start();
  html = offlineHtml(await offlineBundle());
});
test.afterAll(async () => {
  await fixtures.stop();
  await api.stop();
});
test.beforeEach(() => {
  api.applied = [];
  api.requests = [];
  api.stream.length = 0;
  api.refuse.clear();
  api.dropAfterApply = 0;
});

/** Opens the page on a database of its own, or on `db` to read an earlier one. */
async function open(page: Page, db = `db${dbCounter++}-${Date.now()}`) {
  // The server looks pages up by the whole request URL, query included.
  const url = fixtures.add(
    `/offline?api=${encodeURIComponent(api.origin)}&db=${db}`,
    html,
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(url);
  await page.locator("html[data-ready=true]").waitFor().catch((e) => {
    throw new Error(`page did not start: ${errors.join("; ")}\n${e}`);
  });
  return { db, reload: () => open(page, db) };
}

/** Calls a method of `window.jl` in the page. */
const jl = <K extends keyof Jl>(
  page: Page,
  method: K,
  ...args: Parameters<Jl[K]>
) =>
  page.evaluate(
    ([name, rest]) =>
      (globalThis as unknown as Record<
        string,
        Record<string, (...a: unknown[]) => unknown>
      >)["jl"]![
        name as string
      ]!(...(rest as unknown[])),
    [method, args] as const,
  ) as Promise<Awaited<ReturnType<Jl[K]>>>;

const view = (page: Page) => jl(page, "view");

/** Cuts the page's route to the api: a tunnel, with the page still loaded. */
async function cutApi(page: Page): Promise<void> {
  await page.context().route(
    `${api.origin}/**`,
    (route) => route.abort("connectionrefused"),
  );
}
async function restoreApi(page: Page): Promise<void> {
  await page.context().unroute(`${api.origin}/**`);
}

test.describe("offline outbox", () => {
  test("queue while offline, survive a reload, replay once on reconnect", async ({ page }) => {
    const { reload } = await open(page);
    await cutApi(page);

    await jl(page, "submit", "Chat", { text: "first" });
    await jl(page, "submit", "Chat", { text: "second" });
    await jl(page, "submit", "Answer", { answer: "no" });

    // Optimistic chat shows at once; the queued answer does not change state.
    let v = await view(page);
    expect(v.lines).toEqual(["first", "second"]);
    expect(v.answers).toBe(0);
    expect(v.pending.map((p) => p.type)).toEqual(["Chat", "Chat", "Answer"]);
    expect(api.applied).toEqual([]);

    // The page is reloaded while still offline: nothing is lost.
    await reload();
    v = await view(page);
    expect(v.lines).toEqual(["first", "second"]);
    expect(v.pending.map((p) => p.type)).toEqual(["Chat", "Chat", "Answer"]);
    expect(api.applied).toEqual([]);

    // The connection returns.
    await restoreApi(page);
    await jl(page, "retryNow");
    await expect.poll(() => api.applied.length).toBe(3);
    expect(api.applied.map((a) => a.type)).toEqual(["Chat", "Chat", "Answer"]);
    await expect.poll(async () => (await view(page)).pending.length).toBe(0);

    // The server's events arrive: each line once, the answer applied.
    await jl(page, "pull");
    v = await view(page);
    expect(v.confirmed).toEqual(["first", "second"]);
    expect(v.lines).toEqual(["first", "second"]);
    expect(v.answers).toBe(1);

    // And after another reload the cursor is where it was: no duplicates.
    await reload();
    await jl(page, "pull");
    v = await view(page);
    expect(v.lines).toEqual(["first", "second"]);
    expect(v.cursors).toEqual([{ stream: "s", seq: 3 }]);
    expect(api.applied).toHaveLength(3);
  });

  test("an answer lost in flight is sent again with the same key and applied once", async ({ page }) => {
    await open(page);
    api.dropAfterApply = 1;
    const sent = await jl(page, "submit", "Answer", { answer: "yes" });
    await expect.poll(() => api.requests.length).toBeGreaterThanOrEqual(2);
    await expect.poll(async () => (await view(page)).pending.length).toBe(0);
    expect(new Set(api.requests)).toEqual(new Set([sent.id]));
    expect(api.count("Answer")).toBe(1);
    expect(await jl(page, "deliveryState", sent.id!))
      .toMatchObject({ kind: "delivered" });
  });

  test("a rejection on reconnect rolls the optimistic message back and says why", async ({ page }) => {
    await open(page);
    api.refuse.set("psst", { status: 422, code: "request.invalid" });
    await cutApi(page);
    const sent = await jl(page, "submit", "Chat", { text: "psst" });
    await jl(page, "submit", "Chat", { text: "hello" });
    expect((await view(page)).lines).toEqual(["psst", "hello"]);

    await restoreApi(page);
    await jl(page, "retryNow");
    await expect.poll(async () => (await view(page)).pending.length).toBe(0);

    const v = await view(page);
    // The refused message is gone from the state; the one behind it was sent.
    expect(v.lines).toEqual(["hello"]);
    expect(v.rejected).toEqual([{ id: sent.id, code: "request.invalid" }]);
    expect(await jl(page, "deliveryState", sent.id!))
      .toMatchObject({ kind: "rejected", code: "request.invalid" });
    expect(api.applied.map((a) => a.text)).toEqual(["hello"]);
    // It was asked once and never again.
    expect(api.requests.filter((k) => k === sent.id)).toHaveLength(1);
  });

  test("online-only intents are refused while offline, with the catalog message", async ({ page, context }) => {
    await open(page);
    await context.setOffline(true);
    // The browser's own offline event reaches the store.
    await expect.poll(async () => (await view(page)).sync).toBe("offline");

    const refused = await jl(page, "submit", "CastCurse", {});
    expect(refused).toEqual({ refused: "error.offline.curse_conditions" });
    expect(api.requests).toEqual([]);
    expect((await view(page)).pending).toEqual([]);

    // The key is in the message catalog, with text.
    const catalog = JSON.parse(
      await readFile(
        new URL("../../../messages/en/error.json", import.meta.url),
        "utf8",
      ),
    ) as Record<string, string>;
    expect(catalog["error.offline.curse_conditions"]).toMatch(/connection/i);

    // Back online, the same action goes through.
    await context.setOffline(false);
    await expect.poll(async () => (await view(page)).sync).not.toBe("offline");
    const sent = await jl(page, "submit", "CastCurse", {});
    expect(sent.refused).toBeUndefined();
    expect(api.count("CastCurse")).toBe(1);
  });

  test("a queued intent made with the browser offline is sent when it is back", async ({ page, context }) => {
    await open(page);
    await context.setOffline(true);
    await expect.poll(async () => (await view(page)).sync).toBe("offline");
    const sent = await jl(page, "submit", "Answer", { answer: "no" });
    expect((await view(page)).pending).toHaveLength(1);
    expect(api.requests).toEqual([]);

    await context.setOffline(false);
    await expect.poll(() => api.count("Answer")).toBe(1);
    await expect.poll(async () => (await view(page)).pending.length).toBe(0);
    expect(api.requests).toEqual([sent.id]);
  });
});
