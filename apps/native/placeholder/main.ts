// TODO(CLI-01): replaced by the SvelteKit app, which calls `startNative` the
// same way. This page only shows what the shell and the live-update boot did,
// so the shells can be checked before the app exists.
import { startNative } from "@jetlag/client";

declare const __JETLAG_BOOT__: {
  manifestUrl: string;
  channel: string;
  variant: string;
  failBoot: boolean;
};

const config = __JETLAG_BOOT__;
const log = document.getElementById("log")!;
document.getElementById("variant")!.textContent = config.variant;

function say(line: string): void {
  const text = `[jetlag ${config.variant}] ${line}`;
  console.log(text);
  log.textContent += `${text}\n`;
}

const result = await startNative({
  manifestUrl: config.manifestUrl,
  channel: config.channel,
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
