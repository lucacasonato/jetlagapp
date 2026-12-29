// Android system back, walked on an emulator with gesture navigation. It
// checks what the shell and the page do with the back button
// (`KEYCODE_BACK`) and with the edge gesture (predictive back):
//
//   - the sign-in flow goes back one screen at a time, and the keyboard closes
//     before any screen does;
//   - a root screen (Welcome, the Games list, a game's Map) leaves the app;
//   - Maps, Rules and Profile go to Games, Feed, the third tab and Game go to
//     the Map, and only then does the app leave;
//   - Profile's sub-screens go back to Profile, never out of the app;
//   - a question page opened from the Feed (`?from=feed`) goes back to the
//     Feed, and never loops between two screens;
//   - the reaction focus layer closes before the screen goes back.
//
// It needs a stack (`pnpm dev:stack`), a debug build installed on an emulator
// (`pnpm native:build:android`), and the emulator's serial. It refuses any
// serial that is not an emulator's, so it never touches a phone. The emulator
// needs a `google_apis` image: the mkcert root goes into the user CA store
// with `adb root`.
//
//   deno run --allow-run --allow-net --allow-read --allow-write --allow-env \
//     tools/e2e/android-back/back-flow.ts --serial emulator-5554 \
//     [--apk apps/android/app/build/outputs/apk/debug/app-debug.apk] \
//     [--api https://localhost:8443] [--mailpit http://localhost:8025] \
//     [--local <the stack's .local directory>]
//
// The api limits sign-in codes (3 per address in 15 minutes, 10 per hour from one
// place). A run asks for four: the two bots', and two on the sign-in screens.
//
// The Games list needs a game the account is in: it makes one with the bots
// (`tools/simbot/src/seed-game.ts`) in the stack's data directory.
import { LOCAL_DIR, ROOT } from "../../dev-stack/src/config.ts";
import { adbPath, sdkRoot } from "../../dev-stack/src/android.ts";
import { capture, waitFor } from "../../dev-stack/src/proc.ts";

const APP = "dev.lcas.jetlagapp";

function parse(args: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const value = args[i + 1];
    if (value === undefined) throw new Error(`${args[i]} needs a value`);
    found.set(args[i]!.replace(/^--/, ""), value);
  }
  return found;
}

const args = parse(Deno.args);
const serial = args.get("serial") ?? "";
if (!/^emulator-\d+$/.test(serial)) {
  throw new Error("--serial must be an emulator, like emulator-5554");
}
const apk = args.get("apk") ??
  `${ROOT}apps/android/app/build/outputs/apk/debug/app-debug.apk`;
const apiUrl = args.get("api") ?? "https://localhost:8443";
const mailpitUrl = args.get("mailpit") ?? "http://localhost:8025";
// The stack's `.local` directory: its database, its blobs and the mkcert root.
const local = (args.get("local") ?? LOCAL_DIR).replace(/\/$/, "");
const rootCa = `${local}/tls/rootCA.pem`;
const devtoolsPort = Number(args.get("devtools-port") ?? 19_333);
const adbBin = adbPath(sdkRoot());

const seconds = (n: number) => Temporal.Duration.from({ seconds: n });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function adb(...rest: string[]): Promise<string> {
  return capture(adbBin, ["-s", serial, ...rest]);
}

// --- Reading the device ------------------------------------------------------

interface Node {
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

/** The labelled nodes of the screen (text or content description), with their centres. */
async function nodes(): Promise<Node[]> {
  await adb("shell", "uiautomator", "dump", "/sdcard/back-flow.xml");
  const xml = await adb("exec-out", "cat", "/sdcard/back-flow.xml");
  const found: Node[] = [];
  for (const match of xml.matchAll(/<node [^>]*>/g)) {
    const node = match[0];
    const text = / text="([^"]*)"/.exec(node)?.[1] ?? "";
    const desc = /content-desc="([^"]*)"/.exec(node)?.[1] ?? "";
    const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    const label = text !== "" ? text : desc;
    if (label === "" || b === null) continue;
    found.push({
      label: label.replaceAll(/[⁦-⁩]/g, ""),
      x: Math.round((Number(b[1]) + Number(b[3])) / 2),
      y: Math.round((Number(b[2]) + Number(b[4])) / 2),
    });
  }
  return found;
}

async function find(label: string): Promise<Node | undefined> {
  return (await nodes()).find((n) => n.label.includes(label));
}

async function tap(label: string): Promise<void> {
  let node: Node | undefined;
  await waitFor(`"${label}" on screen`, async () => {
    node = await find(label);
    if (node === undefined) throw new Error("not found");
  }, {
    timeout: seconds(20),
    interval: Temporal.Duration.from({ milliseconds: 500 }),
  });
  await adb("shell", "input", "tap", String(node!.x), String(node!.y));
}

async function typeInto(label: string, text: string): Promise<void> {
  const node = await find(label);
  if (node === undefined) throw new Error(`no field "${label}"`);
  // The label sits above or beside its field: a tap on it focuses the field.
  await adb("shell", "input", "tap", "540", String(node.y));
  await sleep(500);
  // Select what the field already holds (a screen keeps its draft) and replace it.
  await adb("shell", "input", "keycombination", "113", "29");
  await adb("shell", "input", "keyevent", "KEYCODE_DEL");
  await adb("shell", "input", "text", text.replaceAll(" ", "%s"));
}

async function appPid(): Promise<string | undefined> {
  const out = await adb("shell", "pidof", APP).catch(() => "");
  return out.split(/\s+/)[0] || undefined;
}

/** The web view's DevTools endpoint, which debug builds expose. */
async function pages(): Promise<
  { url: string; webSocketDebuggerUrl: string }[]
> {
  const pid = await appPid();
  if (pid === undefined) return [];
  await adb(
    "forward",
    `tcp:${devtoolsPort}`,
    `localabstract:webview_devtools_remote_${pid}`,
  );
  try {
    const list = await (await fetch(`http://localhost:${devtoolsPort}/json`))
      .json() as { type: string; url: string; webSocketDebuggerUrl: string }[];
    return list.filter((p) => p.type === "page");
  } catch {
    return [];
  }
}

async function route(): Promise<string | undefined> {
  const url = (await pages())[0]?.url;
  return url === undefined ? undefined : new URL(url).pathname +
    new URL(url).search;
}

/** Runs `expression` in the page. A page change in it is started after the reply. */
async function evaluate(expression: string): Promise<void> {
  const page = (await pages())[0];
  if (page === undefined) throw new Error("no page");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("DevTools socket failed"));
  });
  await new Promise<void>((resolve) => {
    socket.onmessage = () => resolve();
    socket.send(JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: { expression },
    }));
  });
  socket.close();
}

async function topActivity(): Promise<string> {
  const out = await adb("shell", "dumpsys", "activity", "activities");
  return /topResumedActivity=ActivityRecord\{\S+ \S+ (\S+)/.exec(out)?.[1] ??
    "";
}

async function keyboardShown(): Promise<boolean> {
  const out = await adb("shell", "dumpsys", "input_method");
  return out.includes("mInputShown=true");
}

// --- Steps and assertions ----------------------------------------------------

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    console.log(`ok   ${name}`);
    return result;
  } catch (error) {
    const where = await route().catch(() => undefined);
    const texts = (await nodes().catch(() => [])).slice(0, 12).map((n) =>
      n.label
    );
    console.error(`FAIL ${name}`);
    console.error(
      `     at ${where ?? "(no page)"}, top ${await topActivity()}`,
    );
    console.error(`     on screen: ${texts.join(" | ")}`);
    throw error;
  }
}

async function expectRoute(expected: string | RegExp): Promise<void> {
  await waitFor(`the route ${expected}`, async () => {
    const seen = await route();
    const same = expected instanceof RegExp
      ? expected.test(seen ?? "")
      : seen === expected;
    if (!same) throw new Error(`on ${seen}`);
  }, {
    timeout: seconds(15),
    interval: Temporal.Duration.from({ milliseconds: 500 }),
  });
}

async function expectInApp(inApp: boolean): Promise<void> {
  await waitFor(inApp ? "the app in front" : "the app left", async () => {
    const top = await topActivity();
    if (top.startsWith(APP) !== inApp) throw new Error(`top is ${top}`);
  }, {
    timeout: seconds(15),
    interval: Temporal.Duration.from({ milliseconds: 500 }),
  });
}

/** The system back button. */
const back = () => adb("shell", "input", "keyevent", "KEYCODE_BACK");

/** The back gesture from the start edge: the predictive back path. */
const edgeBack = () =>
  adb("shell", "input", "swipe", "2", "1200", "600", "1200", "250");

/**
 * An open keyboard takes the first back, as on a phone (the email field has
 * the focus when its screen opens): close it, and see that the screen stayed.
 */
async function closeKeyboard(): Promise<void> {
  if (!await keyboardShown()) return;
  const before = await route();
  await back();
  await waitFor("the keyboard to close", async () => {
    if (await keyboardShown()) throw new Error("still open");
  });
  await expectRoute(before ?? "");
  await expectInApp(true);
}

/** Back, and the route it ends on (the page stays in front). */
async function backTo(expected: string, how = back): Promise<void> {
  await closeKeyboard();
  await how();
  await expectRoute(expected);
  await expectInApp(true);
}

/** Back from a root screen: the app goes to the background, with its page kept. */
async function backLeaves(how = back): Promise<void> {
  await closeKeyboard();
  await how();
  await expectInApp(false);
}

async function launch(): Promise<void> {
  await adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
  await expectInApp(true);
}

// --- Setup -------------------------------------------------------------------

async function prepare(): Promise<void> {
  // A hardware keyboard on the emulator would hide the soft one.
  await adb(
    "shell",
    "settings",
    "put",
    "secure",
    "show_ime_with_hard_keyboard",
    "1",
  );
  await adb(
    "shell",
    "cmd",
    "overlay",
    "enable",
    "com.android.internal.systemui.navbar.gestural",
  );
  if (
    (await adb("shell", "settings", "get", "secure", "navigation_mode")) !== "2"
  ) {
    throw new Error("the emulator is not on gesture navigation");
  }
  const hash = await capture("openssl", [
    "x509",
    "-subject_hash_old",
    "-noout",
    "-in",
    rootCa,
  ]);
  const target = `/data/misc/user/0/cacerts-added/${hash}.0`;
  await adb("root");
  await waitFor("adbd as root", async () => {
    if ((await adb("shell", "id", "-u")) !== "0") throw new Error("not yet");
  });
  if (
    (await adb("shell", `[ -f ${target} ] && echo yes || echo no`)) === "no"
  ) {
    await adb("push", rootCa, "/data/local/tmp/back-flow-root.pem");
    await adb(
      "shell",
      [
        "mkdir -p /data/misc/user/0/cacerts-added",
        "chown system:system /data/misc/user/0/cacerts-added",
        "chmod 775 /data/misc/user/0/cacerts-added",
        `cp /data/local/tmp/back-flow-root.pem ${target}`,
        `chown system:system ${target}`,
        `chmod 644 ${target}`,
        "restorecon -R /data/misc/user/0/cacerts-added",
        "rm /data/local/tmp/back-flow-root.pem",
      ].join(" && "),
    );
  }
  await adb("unroot");
  await waitFor("adbd as shell", async () => {
    if ((await adb("shell", "id", "-u")) === "0") throw new Error("still root");
  });
  await adb(
    "reverse",
    `tcp:${new URL(apiUrl).port}`,
    `tcp:${new URL(apiUrl).port}`,
  );
  await adb("install", "-r", "-t", apk);
  await adb("shell", "pm", "clear", APP);
}

async function seedGame(emails: [string, string]): Promise<string> {
  const out = await capture("deno", [
    "run",
    "--allow-net",
    "--allow-read",
    "--allow-write",
    "--allow-env",
    `${ROOT}tools/simbot/src/seed-game.ts`,
    "--api",
    apiUrl,
    "--mailpit",
    mailpitUrl,
    "--data",
    `${local}/data`,
    "--blobs",
    `${local}/blobs`,
    "--ca",
    rootCa,
    ...emails.flatMap((e) => ["--email", e]),
  ]);
  const line = out.trim().split("\n").at(-1)!;
  return (JSON.parse(line) as { gameId: string }).gameId;
}

async function mailedCode(email: string): Promise<string> {
  let code = "";
  await waitFor("the sign-in code", async () => {
    const res = await fetch(
      `${mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const body = await res.json() as { messages: { Snippet: string }[] };
    const found = /\b(\d{6})\b/.exec(body.messages[0]?.Snippet ?? "");
    if (found === null) throw new Error("no mail yet");
    code = found[1]!;
  });
  return code;
}

// --- The walk ----------------------------------------------------------------

const run = crypto.randomUUID().slice(0, 8);
const email = `back-${run}@example.com`;
// The walk to the code screen sends its code to an address of its own: the api
// waits 60 s before it mails one address again, and the bots have just signed
// in as the account's.
const walkEmail = `walk-${run}@example.com`;

await step("emulator, gesture navigation, trust and build", prepare);
const gameId = await step(
  "a started game with the account in it",
  () => seedGame([email, `bot-${run}@example.com`]),
);
const seededAt = Date.now();
await adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
await expectInApp(true);

await step("Welcome is a root: back leaves the app", async () => {
  await expectRoute("/welcome");
  await backLeaves();
  await launch();
  await expectRoute("/welcome");
  await tap("I have an account");
  await expectRoute("/sign-in");
});

await step("sign-in screens go back one at a time", async () => {
  await tap("Continue with email");
  await expectRoute("/sign-in/email");
  await backTo("/sign-in");
  await tap("Continue with email");
  await expectRoute("/sign-in/email");
});

await step("the keyboard closes before the screen goes back", async () => {
  await typeInto("Email address", walkEmail);
  await waitFor("the keyboard", async () => {
    if (!await keyboardShown()) throw new Error("no keyboard");
  });
  await back();
  await waitFor("the keyboard to close", async () => {
    if (await keyboardShown()) throw new Error("still open");
  });
  await expectRoute("/sign-in/email");
  await expectInApp(true);
});

await step(
  "the code screen goes back to the email, then to Welcome",
  async () => {
    await tap("Send code");
    await expectRoute("/sign-in/code");
    await backTo("/sign-in/email");
    await backTo("/sign-in");
    await backTo("/welcome");
  },
);

await step("sign in with the code and finish the profile", async () => {
  await tap("I have an account");
  await tap("Continue with email");
  await typeInto("Email address", email);
  await back();
  await sleep(Math.max(0, seededAt + 61_000 - Date.now()));
  await tap("Send code");
  await expectRoute("/sign-in/code");
  await typeInto("Code from the email", await mailedCode(email));
  // A passkey is offered first where the device can make one.
  await waitFor("the next step", async () => {
    const at = await route();
    if (at === "/sign-in/passkey") await tap("Not now");
    else if (at !== "/sign-in/profile") throw new Error(`on ${at}`);
  });
  await expectRoute("/sign-in/profile");
  await typeInto("Display name", "Back walker");
  await back();
  await tap("Continue");
  await expectRoute("/sign-in/own");
  await tap("No, or not with me");
  await expectRoute("/sign-in/skipped");
  await tap("Got it");
  await expectRoute("/");
});

await step("the Games list is a root: back leaves the app", async () => {
  await backLeaves();
  await launch();
  await expectRoute("/");
});

await step("a screen opened from Games goes back to Games", async () => {
  await tap("Join with a code");
  await expectRoute("/join");
  await backTo("/");
  await tap("Join with a code");
  await expectRoute("/join");
  await backTo("/", edgeBack);
});

await step("Maps, Rules and Profile go to Games, then leave", async () => {
  for (const tab of ["Maps", "Rules", "Profile"]) {
    await tap(tab);
    await expectRoute(`/${tab.toLowerCase()}`);
    await backTo("/");
  }
  await backLeaves();
  await launch();
});

await step(
  "Profile's screens go back to Profile, with the button and the gesture",
  async () => {
    await tap("Profile");
    await expectRoute("/profile");
    await tap("Preferences");
    await expectRoute("/profile/preferences");
    await backTo("/profile");
    await tap("Unlocks");
    await expectRoute("/profile/unlocks");
    await backTo("/profile", edgeBack);
    await backTo("/");
    await backLeaves(edgeBack);
    await launch();
  },
);

await step("a game opens on its Map, a root", async () => {
  await tap("Return to game");
  await expectRoute(`/games/${gameId}`);
});

/**
 * A tab of the game's bar, by place: Map, Feed, the third (Hand, Questions or
 * Next run, by role and phase), Game. The labels follow the bar's own.
 */
async function tapGameTab(index: number): Promise<void> {
  const all = await nodes();
  const bar = all.findIndex((n) => n.label === "Game navigation");
  const tab = all[bar + 1 + index];
  if (bar < 0 || tab === undefined) throw new Error("no game tab bar");
  await adb("shell", "input", "tap", String(tab.x), String(tab.y));
}

const gameRoot = `/games/${gameId}`;
const TABS = [
  [1, new RegExp(`^${gameRoot}/feed$`)],
  [2, new RegExp(`^${gameRoot}/(questions|hand|next-run)$`)],
  [3, new RegExp(`^${gameRoot}/score$`)],
] as const;

await step(
  "Feed, the third tab and Game go to the Map, and the Map leaves",
  async () => {
    for (const [index, path] of TABS) {
      await tapGameTab(index);
      await expectRoute(path);
      await backTo(gameRoot);
    }
    // Two tabs in a row never loop: one back from the second goes to the Map.
    for (const [index, path] of TABS.slice(0, 2)) {
      await tapGameTab(index);
      await expectRoute(path);
    }
    await backTo(gameRoot);
    await backLeaves();
    await launch();
    // The app is where it was left: leaving moved it to the background.
    await expectRoute(gameRoot);
  },
);

await step(
  "a bottom sheet closes before the screen goes back",
  async () => {
    await tapGameTab(3);
    await expectRoute(TABS[2][1]);
    await tap("Pause game");
    await waitFor("the sheet", async () => {
      if (await find("Stops every clock") === undefined) {
        throw new Error("no sheet");
      }
    });
    await back();
    await waitFor("the sheet to close", async () => {
      if (await find("Stops every clock") !== undefined) {
        throw new Error("still open");
      }
    });
    await expectRoute(TABS[2][1]);
    await expectInApp(true);
    await backTo(gameRoot);
  },
);

await step(
  "the reaction focus layer closes before the Feed goes back",
  async () => {
    await tapGameTab(1);
    await expectRoute(`${gameRoot}/feed`);
    // The hider's first visit shows a notice about voice messages.
    const notice = await find("Got it");
    if (notice !== undefined) {
      await adb("shell", "input", "tap", String(notice.x), String(notice.y));
    }
    // The composer has no label of its own: it sits on the line of its Attach button.
    await typeInto("Attach", "hello back");
    await closeKeyboard();
    // The send button takes the place of the microphone, at the end of the line,
    // and has no label while the keyboard is closed.
    const line = await find("Attach");
    if (line === undefined) throw new Error("no composer");
    await adb("shell", "input", "tap", "988", String(line.y));
    const message = await (async () => {
      let found: Node | undefined;
      await waitFor("the sent message", async () => {
        found = (await nodes()).find((n) =>
          n.label === "hello back" && n.y < 1500
        );
        if (found === undefined) throw new Error("not shown");
      });
      return found!;
    })();
    await adb(
      "shell",
      "input",
      "swipe",
      String(message.x),
      String(message.y),
      String(message.x),
      String(message.y),
      "900",
    );
    await waitFor("the focus layer", async () => {
      if (await find("Quick reactions") === undefined) {
        throw new Error("no layer");
      }
    });
    await backTo(`${gameRoot}/feed`);
    if (await find("Quick reactions") !== undefined) {
      throw new Error("the layer is still open");
    }
    await backTo(gameRoot);
  },
);

await step(
  "a question page opened from the Feed goes back to the Feed",
  async () => {
    // As a notification opens it: a page load, so there is no history to go back in.
    await evaluate(
      `setTimeout(() => { location.href = "/games/${gameId}/feed" }, 50)`,
    );
    await expectRoute(`/games/${gameId}/feed`);
    await evaluate(
      `setTimeout(() => { location.href = "/games/${gameId}/questions/qst_none?from=feed" }, 50)`,
    );
    await expectRoute(`/games/${gameId}/questions/qst_none?from=feed`);
    await backTo(`/games/${gameId}/feed`);
    await backTo(`/games/${gameId}`);
    await backLeaves();
  },
);

console.log("\nthe back button walks as it should");
