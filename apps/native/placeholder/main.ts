// The check harness for the shells, built with JETLAG_NATIVE_WEB=check
// (scripts/build-web.sh). The web app (apps/web) is what the shells embed by
// default; it calls `startNative` the same way. This page only shows what the
// shell and the live-update boot did, and runs the manual NAT-* checks.
import "./temporal.ts";
import { startNative, tapRoute } from "@jetlag/client";
import type { InstantString, JetlagBridge } from "@jetlag/bridge";
import { runAuthCheck } from "./auth-check.ts";
import { runCourierCheck } from "./courier-check.ts";
import { runDiagnosticsCheck } from "./diagnostics-check.ts";
import { runForegroundLocationCheck } from "./foreground-location-check.ts";
import { runLocationCheck } from "./location-check.ts";
import { runMediaCheck } from "./media-check.ts";
import { runNavCheck } from "./nav-check.ts";
import { runPackCheck } from "./pack-check.ts";

declare const __JETLAG_BOOT__: {
  manifestUrl: string;
  variant: string;
  failBoot: boolean;
  pushDemoSeconds: number;
  mediaCheck: string | null;
  packCheck: string | null;
  courierCheck: string | null;
  locationCheck: string | null;
  navCheck: boolean;
  diagnosticsCheck: boolean;
  foregroundLocationCheck: boolean;
  authCheck: string | null;
};

const config = __JETLAG_BOOT__;
const log = document.getElementById("log")!;
document.getElementById("variant")!.textContent = config.variant;

// The iOS web view's console can't be read from tools: the pack and courier
// checks also send their lines to the stand-in server, which prints them.
const logOrigin = [config.packCheck, config.courierCheck, config.locationCheck]
  .filter(Boolean).map((
    url,
  ) => new URL(url!).origin)[0];

function say(line: string): void {
  const text = `[jetlag ${config.variant}] ${line}`;
  console.log(text);
  if (logOrigin) {
    fetch(`${logOrigin}/__log`, { method: "POST", mode: "no-cors", body: text })
      .catch(() => {});
  }
  log.textContent += `${text}\n`;
  globalThis.scrollTo(0, document.body.scrollHeight);
}

const result = await startNative({
  manifestUrl: config.manifestUrl,
  // A forced boot failure for testing rollback: `ready()` is never called.
  checks: config.failBoot
    ? [() => Promise.reject(new Error("forced boot failure"))]
    : [],
  onUpdateCheck: (r) => say(`update check ${JSON.stringify(r)}`),
});
if (result.bridge) {
  const hello = await result.bridge.hello();
  say(`hello ${JSON.stringify(hello)}`);
  say(`bundle ${JSON.stringify(await result.bridge.liveUpdate.current())}`);
}
say(
  `boot ${
    JSON.stringify(result.boot, (_, v) => v instanceof Error ? v.message : v)
  }`,
);

// Push check (NAT-05): registers, logs what the shell delivers and schedules
// reminders for a deadline a few seconds ahead. Off unless the bundle was
// built with JETLAG_PUSH_DEMO.
async function pushDemo(bridge: JetlagBridge, seconds: number): Promise<void> {
  bridge.push.addListener("tap", (tap) => {
    say(`push tap ${tap.id} route ${tapRoute(tap)}`);
  });
  bridge.push.addListener(
    "received",
    (push) => say(`push received ${push.id}`),
  );
  bridge.push.addListener("tokenRefresh", () => say("push token refreshed"));
  say(
    `push permission ${JSON.stringify(await bridge.push.permissionStatus())}`,
  );
  try {
    const registration = await bridge.push.register();
    say(`push registered ${JSON.stringify(registration)}`);
  } catch (error) {
    say(`push register failed ${(error as Error).message}`);
  }
  say(
    `push permission ${JSON.stringify(await bridge.push.permissionStatus())}`,
  );
  // Hand-built, like `planAnswerReminders` would: the web view has no
  // Temporal here, and the app loads a polyfill that this page doesn't.
  const at = (offset: number) =>
    new Date(Date.now() + (seconds + offset) * 1000)
      .toISOString() as InstantString;
  const stages = [
    [-120, "t-120", "native.reminder.answer.twoMinutes"],
    [-30, "t-30", "native.reminder.answer.thirtySeconds"],
    [0, "t+0", "native.reminder.answer.overdue"],
    [120, "t+120", "native.reminder.answer.stillOverdue"],
  ] as const;
  await bridge.push.scheduleLocal(stages.map(([offset, stage, messageKey]) => ({
    id: `demo:question.q1:${stage}`,
    fireAt: at(offset),
    messageKey,
    args: { question: "Radar 1 km" },
    category: "deadline",
    threadId: "demo",
    collapseId: "demo:question.q1",
  })));
  say(`reminders scheduled for a deadline in ${seconds} s`);
}
if (result.bridge && config.pushDemoSeconds > 0) {
  await pushDemo(result.bridge, config.pushDemoSeconds);
}
if (result.bridge && config.mediaCheck) {
  try {
    await runMediaCheck(result.bridge, config.mediaCheck, say);
  } catch (error) {
    say(
      `media check failed: ${error instanceof Error ? error.message : error}`,
    );
  }
}
if (result.bridge && config.packCheck) {
  try {
    await runPackCheck(result.bridge, config.packCheck, say);
  } catch (error) {
    say(`pack check failed: ${error instanceof Error ? error.message : error}`);
  }
}
if (result.bridge && config.courierCheck) {
  try {
    await runCourierCheck(result.bridge, config.courierCheck, say);
  } catch (error) {
    say(
      `courier check failed: ${error instanceof Error ? error.message : error}`,
    );
  }
}
if (result.bridge && config.locationCheck) {
  try {
    await runLocationCheck(result.bridge, config.locationCheck, say);
  } catch (error) {
    say(
      `location check failed: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }
}
if (result.bridge && config.foregroundLocationCheck) {
  try {
    await runForegroundLocationCheck(result.bridge, say);
  } catch (error) {
    say(
      `foreground location check failed: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }
}
if (result.bridge && config.navCheck) {
  try {
    runNavCheck(result.bridge, say);
  } catch (error) {
    say(`nav check failed: ${error instanceof Error ? error.message : error}`);
  }
}
if (result.bridge && config.authCheck) {
  try {
    await runAuthCheck(result.bridge, config.authCheck, say);
  } catch (error) {
    say(`auth check failed: ${error instanceof Error ? error.message : error}`);
  }
}
if (result.bridge && config.diagnosticsCheck) {
  try {
    await runDiagnosticsCheck(result.bridge, say);
  } catch (error) {
    say(
      `diagnostics check failed: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }
}
