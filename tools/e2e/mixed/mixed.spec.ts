// `pnpm e2e:mixed` (05 §17.6): one stack, the iOS shell, the Android shell and
// a Chromium browser. The runner has already started both shells and waited
// for their reports; this adds the browser and checks all three at the api.
import process from "node:process";
import { expect, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { ProbeClient } from "../src/probe.ts";
import { FixtureServer, probeHtml } from "../web/fixtures.ts";

const env = e2eEnv();
const probes = new ProbeClient(env.apiUrl);
const clock = new SimClockClient(env.apiUrl);
const fixtures = new FixtureServer();

test.beforeAll(() => fixtures.start());
test.afterAll(() => fixtures.stop());

test("shells and a browser reach the same api", async ({ page }) => {
  const url = fixtures.add("/probe", probeHtml(env.apiUrl));
  await page.goto(url);
  await probes.waitFor("web", "api reachable");

  const native = (process.env["E2E_NATIVE"] ?? "").split(",").filter(Boolean);
  expect(native.sort()).toEqual(["android", "ios"]);
  const seen = new Set((await probes.list()).map((p) => p.platform));
  for (const platform of [...native, "web"]) {
    expect(seen.has(platform), `${platform} reported`).toBe(true);
  }
});

test("all clients share one sim clock", async ({ request }) => {
  const before = await clock.now();
  const after = await clock.advance("PT5M");
  expect(Date.parse(after.now) - Date.parse(before.now)).toBe(5 * 60_000);
  const status = await request.get(`${env.apiUrl}/v1/server/status`);
  expect(((await status.json()) as { serverTime: string }).serverTime).toBe(
    after.now,
  );
});

// TODO(CLI-01, AUTH-02, SRV-06, NAT-03, simbot): one game across platforms.
//   1. Three accounts sign in with email codes read from Mailpit: the hider on
//      the iOS simulator (Maestro, code passed with `-e CODE=...`), one seeker
//      on the Android emulator (Maestro), one seeker in this browser.
//   2. The hider creates a room, the seekers join through the invite link.
//      `simbot` adds more seekers over the api.
//   3. Start a game. Play a GPX route on both shells (`pnpm dev:route walking`).
//   4. `clock.advance("PT30M")` ends the hiding period. Every client shows
//      the seeking phase, and an unanswered question goes overdue on the sim
//      clock.
//   5. Visibility: capture every byte that reaches the seeker clients (the
//      browser's network log, the api's frame log) and assert that no hider
//      coordinate canary appears before its reveal (05 §11.3).
//   6. Restart the api mid-game (needs a restart helper on the stack handle in
//      tools/e2e/src/run/stack.ts) and expect every client to resume without
//      losing an intent.
test.fixme("one game across the iOS shell, the Android shell and a browser", () => {});
