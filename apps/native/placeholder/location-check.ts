// TODO(CLI-01): goes away with the placeholder. A check of location sharing
// (NAT-04a iOS, NAT-04b Android) on a simulator or emulator, driven by `tools/dev-stack/src/location-e2e.ts`. It
// needs the stand-in of `tools/dev-stack/src/location-check-server.ts` at
// `JETLAG_LOCATION_CHECK` (the shell's `JETLAG_API_HOST` has to point at it too:
// the native upload only goes to the host the shell was built with).
//
// The page asks for the permission, starts a session and logs what the shell
// tells it. Every two seconds it asks the stand-in for a command (`start`,
// `update`, `stop`), which is how the driver plays the part of the web layer
// that follows the server's profile. Where the shell has the run Live Activity
// (iOS), the page starts it with the session and ends it with a `stop`.
import type { JetlagBridge, LocationProfile } from "@jetlag/bridge";

type Say = (line: string) => void;

interface Command {
  id: number;
  kind: "start" | "update" | "stop";
  profile?: LocationProfile;
  until?: string;
  token?: string;
}

const instant = (ms: number) => new Date(ms).toISOString() as never;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runLocationCheck(
  bridge: JetlagBridge,
  base: string,
  say: Say,
): Promise<void> {
  const caps = ["permission", "session", "fix", "status"].map((n) =>
    `${n}=${bridge.capabilities.has(`location.${n}.v1`)}`
  );
  say(
    `location capabilities ${caps.join(" ")} liveActivity=${
      bridge.capabilities.has("liveActivity.v1")
    }`,
  );

  let permission = await bridge.location.permissionStatus();
  say(`location permission ${JSON.stringify(permission)}`);
  if (permission.authorization !== "whenInUse") {
    permission = await bridge.location.requestPermission("whenInUse");
    say(`location permission after request ${JSON.stringify(permission)}`);
  }

  let fixes = 0;
  bridge.location.addListener("fix", () => {
    fixes++;
    if (fixes % 10 === 1) say(`location fix event #${fixes}`);
  });
  bridge.location.addListener("status", (status) => {
    say(`location status event ${JSON.stringify(status)}`);
  });

  const until = (hours: number) =>
    new Date(Date.now() + hours * 3600_000).toISOString() as never;
  let activityId: string | null = null;
  const startActivity = async (runUntil: string) => {
    if (!bridge.capabilities.has("liveActivity.v1") || activityId) return;
    try {
      const handle = await bridge.liveActivity.start({
        gameId: "g1",
        role: "seeker",
        phase: "seeking",
        clock: { direction: "up", at: instant(Date.now()) },
        until: runUntil as never,
        pendingDeadline: {
          messageKey: "native.liveActivity.deadline.answer.seeker",
          args: {},
          at: instant(Date.now() + 5 * 60_000),
        },
        sharing: "sharing",
      });
      activityId = handle.activityId;
      say(`live activity ${handle.activityId}`);
    } catch (error) {
      say(`live activity failed ${(error as Error).message}`);
    }
  };
  const start = async (profile: LocationProfile, token: string) => {
    const runUntil = until(2);
    await bridge.location.startSession({
      gameId: "g1",
      uploadUrl: `${base}/v1/games/g1/locations`,
      uploadToken: token,
      profile,
      until: runUntil,
      clockOffset: "-PT0.5S" as never,
    });
    await startActivity(runUntil);
  };

  // Opening the page is opening the app: the web layer starts its session
  // again. Starting a session of the same game keeps what is queued.
  say(
    `location status at start ${
      JSON.stringify(await bridge.location.getStatus())
    }`,
  );
  await start("active", "location-token");
  say("location session started");

  let last = 0;
  for (;;) {
    await sleep(2000);
    let command: Command | null = null;
    try {
      const response = await fetch(`${base}/__cmd?after=${last}`);
      command = await response.json() as Command | null;
    } catch {
      continue;
    }
    if (!command) continue;
    last = command.id;
    try {
      if (command.kind === "start") {
        await start(
          command.profile ?? "active",
          command.token ?? "location-token",
        );
      } else if (command.kind === "update") {
        await bridge.location.updateSession({
          ...(command.profile ? { profile: command.profile } : {}),
          ...(command.token ? { uploadToken: command.token } : {}),
          ...(command.until ? { until: command.until as never } : {}),
        });
      } else {
        await bridge.location.stopSession();
        if (activityId) {
          await bridge.liveActivity.end(activityId);
          activityId = null;
        }
      }
      say(`location command ${command.kind} ok`);
      say(
        `location status ${JSON.stringify(await bridge.location.getStatus())}`,
      );
    } catch (error) {
      say(
        `location command ${command.kind} failed: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
  }
}
