// The web app against the local stack (CLI-01, 03 §1.4, 05 §1.8). `pnpm
// e2e:web` builds `apps/web` and serves the build the way the Railway Website
// will, with the api paths forwarded to the stack. Copy is draft and changes,
// so the checks use landmarks and test ids, not wording.
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);

// Every page load asks the api to refresh the session, and the api limits that
// route per minute of the sim clock, which stands still unless a test moves it.
// Moving it keeps a long run from being counted as one burst.
test.beforeEach(async () => {
  await clock.advance("PT2M");
});

/** Records every Content Security Policy violation the page reports. */
async function watchCsp(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (globalThis as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return () =>
    page.evaluate(() => (globalThis as unknown as { __csp: string[] }).__csp);
}

test.describe("deep links", () => {
  test("a signed-out visitor to the home screen lands on Welcome", async ({ page }) => {
    await page.goto(`${env.webUrl}/`);
    await expect(page).toHaveURL(`${env.webUrl}/welcome`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Welcome is outside both shells: no tab bar.
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });

  for (
    const path of [
      "/join/abc123",
      "/join?code=ABC123",
      "/rooms/room1",
      "/rooms/room1/settings",
      "/maps",
      "/maps/map1",
      "/maps/map1/edit",
      "/maps/map1/versions/3/rules",
      "/profile",
      "/unlock",
      "/unlock/expansion",
      "/games/game1",
      "/games/game1/feed/seekers",
      "/games/game1/questions/q1",
      "/games/game1/draw/d1",
      "/games/game1/map-rules/transit",
      "/games/game1/outbox",
    ]
  ) {
    test(`${path} needs an account`, async ({ page }) => {
      await page.goto(`${env.webUrl}${path}`);
      await expect(page).toHaveURL(`${env.webUrl}/welcome`);
      // The route is kept for after sign-in, in session storage only.
      const saved = await page.evaluate(() =>
        sessionStorage.getItem("jl.returnTo")
      );
      expect(JSON.parse(saved ?? "{}").path).toBe(path);
    });
  }

  test("sign-in links and rules articles are open to everyone", async ({ page }) => {
    await page.goto(`${env.webUrl}/auth/link/vch_abc.def`);
    await expect(page).toHaveURL(`${env.webUrl}/auth/link/vch_abc.def`);
    // The link screen looks the token up, which this one does not exist for.
    await expect(page.getByTestId("sign-in-status")).toBeVisible();

    await page.goto(`${env.webUrl}/rules/quickstart`);
    await expect(page).toHaveURL(`${env.webUrl}/rules/quickstart`);
    await expect(page.getByTestId("screen-frame")).toContainText("quickstart");
    // Inside the app shell: one navigation landmark with the four tabs.
    await expect(page.getByRole("navigation")).toHaveCount(1);
  });

  test("an unknown route says so and offers a way back", async ({ page }) => {
    await page.goto(`${env.webUrl}/no/such/place`);
    await expect(page.getByTestId("error-frame")).toBeVisible();
  });
});

test.describe("page", () => {
  test("every route renders without a policy violation or a missing message", async ({ page }) => {
    const violations = await watchCsp(page);
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    for (
      const path of [
        "/welcome",
        "/sign-in",
        "/sign-in/email",
        "/rules",
        "/rules/quickstart",
        "/nope",
      ]
    ) {
      await page.goto(`${env.webUrl}${path}`);
      await expect(
        page.locator(
          "main, [data-testid=screen-frame], [data-testid=welcome], [data-testid^=sign-in], [data-testid=error-frame]",
        )
          .first(),
      ).toBeVisible();
      // A key that resolves to nothing shows as `{key}`.
      expect(await page.locator("body").innerText()).not.toMatch(
        /\{[a-z]+\.[A-Za-z.]+\}/,
      );
    }
    expect(await violations()).toEqual([]);
    expect(problems).toEqual([]);
  });

  test("the policy allows jetlag-pack: for connections and workers", async ({ request }) => {
    const page = await (await request.get(`${env.webUrl}/welcome`)).text();
    const policy = /http-equiv="content-security-policy" content="([^"]+)"/
      .exec(page)?.[1] ?? "";
    const directive = (name: string) =>
      policy.split(";").map((part) => part.trim()).find((part) =>
        part.startsWith(`${name} `)
      ) ?? "";
    expect(directive("connect-src")).toContain("jetlag-pack:");
    expect(directive("worker-src")).toContain("jetlag-pack:");
    // Nothing broader than needed: scripts and stylesheets are ours, and the
    // components' `style` attributes are the one inline allowance.
    expect(policy).not.toContain("unsafe-eval");
    expect(directive("script-src")).not.toContain("unsafe");
    expect(directive("style-src")).not.toContain("unsafe");
    expect(directive("style-src-attr")).toBe("style-src-attr 'unsafe-inline'");
    expect(directive("default-src")).toBe("default-src 'self'");
  });

  test("the headers of the Website are sent", async ({ request }) => {
    const response = await request.get(`${env.webUrl}/welcome`);
    expect(response.headers()["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(response.headers()["strict-transport-security"]).toBeTruthy();
    const config = await (await request.get(`${env.webUrl}/config.json`))
      .json();
    // The update channel is the native shell's, not the web bundle's (PLAT-11b).
    expect(config).toMatchObject({ apiUrl: "" });
    expect(config).not.toHaveProperty("channel");
  });

  test("browser back leaves a pushed screen", async ({ page }) => {
    await page.goto(`${env.webUrl}/rules`);
    await page.goto(`${env.webUrl}/rules/quickstart`);
    // A full load, then back: the browser does what it does.
    await page.goBack();
    await expect(page).toHaveURL(`${env.webUrl}/rules`);
  });

  test("the app reaches the api through its own origin and reports its state", async ({ page }) => {
    const status = page.waitForResponse((response) =>
      response.url().endsWith("/v1/server/status")
    );
    await page.goto(`${env.webUrl}/rules`);
    expect((await status).status()).toBe(200);
  });

  test("an error on the page is captured and sent to the api", async ({ page }) => {
    await page.goto(`${env.webUrl}/rules`);
    await expect(page.getByTestId("screen-frame")).toBeVisible();
    const sent = page.waitForRequest((request) =>
      request.url().endsWith("/v1/telemetry/errors")
    );
    await page.evaluate(() => {
      globalThis.dispatchEvent(
        new ErrorEvent("error", { error: new TypeError("e2e capture") }),
      );
      // Reports go out every 10 s and when the page is hidden.
      globalThis.dispatchEvent(new Event("pagehide"));
    });
    const request = await sent;
    const body = request.postDataJSON() as {
      reports: {
        name: string;
        message: string;
        platform: string;
        route?: string;
      }[];
    };
    expect(body.reports[0]).toMatchObject({
      name: "TypeError",
      message: "e2e capture",
      platform: "web",
      route: "/rules",
    });
  });
});
