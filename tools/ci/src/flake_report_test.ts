import { assertEquals } from "@std/assert";
import { failingTests } from "./flake_report.ts";

Deno.test("failing tests are read from Playwright, XCTest and Gradle logs", () => {
  const log = [
    "2026-12-28T11:32:29.6812709Z ##[error]  1) [webkit] › web/home.spec.ts:296:3 › profile › signing out ends the session on this device ─────",
    "2026-12-28T11:33:07.6638299Z   1) [webkit] › web/home.spec.ts:296:3 › profile › signing out ends the session on this device ─────",
    "2026-12-28T11:33:07.6638299Z   \x1b[31m2) [chromium] › e2e/press.interaction.spec.ts:108:5 › iOS fade › a quick tap\x1b[39m",
    "2026-12-28T11:33:07.6638299Z Test Case '-[AppUITests.NavChromeUITests testActionSheet]' failed (12.3 seconds).",
    "2026-12-28T11:33:07.6638299Z app.ui.SessionTest > refreshesOnce FAILED",
    "2026-12-28T11:33:07.6638299Z   70 passed (5.7m)",
  ].join("\n");
  assertEquals(failingTests(log), [
    "[webkit] web/home.spec.ts:296 profile › signing out ends the session on this device",
    "[chromium] e2e/press.interaction.spec.ts:108 iOS fade › a quick tap",
    "AppUITests.NavChromeUITests.testActionSheet",
    "app.ui.SessionTest.refreshesOnce",
  ]);
});
