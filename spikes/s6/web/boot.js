// SPIKE S6 (throwaway). Boot self-check plus update check, shared by every
// bundle variant. `globalThis.S6` is set per variant by publish.ts.
//
// The production version lives in the SvelteKit app (NAT-02): it imports
// `@capawesome/capacitor-live-update` and `BRIDGE_VERSION` instead of reading
// them from globals.

const S6 = globalThis.S6;
const logEl = document.getElementById("log");

function log(message) {
  const line = `[s6 ${S6.variant}] ${message}`;
  console.log(line);
  if (logEl) logEl.textContent += `${line}\n`;
}

function lsGet(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

async function check(LiveUpdate) {
  const { versionCode } = await LiveUpdate.getVersionCode();
  const { deviceId } = await LiveUpdate.getDeviceId();
  const { bundleId: current } = await LiveUpdate.getCurrentBundle();
  const { bundleIds: downloaded } = await LiveUpdate.getDownloadedBundles();
  const bad = lsGet("s6.bad", []);
  const query = new URLSearchParams({
    platform: globalThis.Capacitor.getPlatform(),
    native: versionCode,
    bridge: S6.shellBridge,
    channel: S6.channel,
    device: deviceId,
    exclude: bad.join(","),
  });
  const url = `${S6.manifest}/v1/app/bundle?${query}`;
  log(`manifest ${url}`);
  const response = await fetch(url);
  if (response.status === 204) return log("manifest: 204, nothing to apply");
  const offer = await response.json();
  log(`manifest offers ${offer.bundleId} (current ${current ?? "built-in"})`);
  if (offer.bundleId === current) return log("already running it");
  if (!downloaded.includes(offer.bundleId)) {
    const started = performance.now();
    await LiveUpdate.downloadBundle({
      url: offer.url,
      bundleId: offer.bundleId,
      checksum: offer.sha256,
      signature: offer.signature,
    });
    log(
      `downloaded and verified ${offer.bundleId} in ${
        Math.round(performance.now() - started)
      } ms`,
    );
  }
  await LiveUpdate.setNextBundle({ bundleId: offer.bundleId });
  log(`next bundle set to ${offer.bundleId}; applies on next cold start`);
}

async function boot() {
  const LiveUpdate = globalThis.Capacitor.Plugins.LiveUpdate;
  const { bundleId } = await LiveUpdate.getCurrentBundle();
  log(
    `running bundle ${
      bundleId ?? "built-in"
    } (variant ${S6.variant}, ${S6.label})`,
  );

  if (S6.skipReady) {
    log("FORCED BOOT FAILURE: ready() is never called");
    return;
  }

  // Stand-in for the boot self-check (bridge hello, store open, ...).
  const ready = await LiveUpdate.ready();
  log(`ready() -> ${JSON.stringify(ready)}`);
  if (ready.rollback) {
    const bad = lsGet("s6.bad", []);
    if (ready.previousBundleId && !bad.includes(ready.previousBundleId)) {
      bad.push(ready.previousBundleId);
      localStorage.setItem("s6.bad", JSON.stringify(bad));
    }
    log(`ROLLED BACK from ${ready.previousBundleId}; remembering it as bad`);
    const blocked = await LiveUpdate.getBlockedBundles();
    log(`plugin getBlockedBundles() -> ${JSON.stringify(blocked)}`);
  }

  try {
    await check(LiveUpdate);
  } catch (error) {
    log(`update check failed: ${error?.code ?? ""} ${error?.message ?? error}`);
  }
}

document.getElementById("version").textContent = S6.label;
boot().catch((error) => log(`boot error: ${error?.message ?? error}`));
