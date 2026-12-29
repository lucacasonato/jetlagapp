// TODO(CLI-01): goes away with the placeholder. A check that the page's own
// position comes from the shell and not from the web view: it reads the
// position the way the web app does in a shell (`nativeLocation`, through
// `bridge.location`), and counts every call that reaches
// `navigator.geolocation`, which would make WKWebView ask for the page's origin
// ("localhost") on top of the app's own prompt. Built in with
// `JETLAG_FOREGROUND_LOCATION_CHECK=1`. Every result is a line of text on the
// page that the iOS UI test reads (`ForegroundLocationUITests`).
import type { JetlagBridge } from "@jetlag/bridge";
import { nativeLocation } from "../../web/src/lib/controllers/native-location.ts";

function line(id: string, text: string): HTMLElement {
  const node = document.createElement("p");
  node.id = id;
  node.textContent = text;
  return node;
}

export async function runForegroundLocationCheck(
  bridge: JetlagBridge,
  say: (line: string) => void,
): Promise<void> {
  const root = document.createElement("section");
  root.id = "foreground-location-check";
  const permission = line("fg-permission", "foreground permission: unknown");
  const fix = line("fg-fix", "foreground fix: none");
  const watch = line("fg-watch", "foreground watch fixes: 0");
  const web = line("fg-web", "web geolocation calls: 0");
  const done = line("fg-state", "foreground check: starting");
  root.append(permission, fix, watch, web, done);
  document.body.prepend(root);

  // Whatever reaches the web view's own geolocation is counted, and still
  // passed on, so the OS would ask if it were called.
  let webCalls = 0;
  const geolocation = navigator.geolocation;
  for (const name of ["getCurrentPosition", "watchPosition"] as const) {
    const original = geolocation[name].bind(geolocation) as (
      ...args: unknown[]
    ) => unknown;
    Object.defineProperty(geolocation, name, {
      configurable: true,
      value: (...args: unknown[]) => {
        webCalls++;
        web.textContent = `web geolocation calls: ${webCalls}`;
        return original(...args);
      },
    });
  }

  const source = nativeLocation({
    location: bridge.location,
    serverNow: () => Temporal.Now.instant(),
    localNow: () => Temporal.Now.instant(),
  });
  const describe = (event: Awaited<ReturnType<typeof source.current>>) =>
    event.kind === "fix"
      ? `${event.fix.lat.toFixed(4)},${event.fix.lon.toFixed(4)} acc ${
        Math.round(event.fix.accuracyM)
      }`
      : event.kind;

  // The first read asks the OS once, through the shell's own flow.
  done.textContent = "foreground check: reading";
  const first = await source.current(0);
  permission.textContent = `foreground permission: ${
    (await bridge.location.permissionStatus()).authorization
  }`;
  fix.textContent = `foreground fix: ${describe(first)}`;
  say(`foreground fix ${describe(first)}`);

  let fixes = 0;
  source.watch((event) => {
    if (event.kind !== "fix") return;
    fixes++;
    watch.textContent = `foreground watch fixes: ${fixes}`;
  });
  done.textContent = "foreground check: watching";
}
