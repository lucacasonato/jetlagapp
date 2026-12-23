// Browser entry. Runs the workload with whatever Temporal the WebView has, then
// again in a fresh iframe realm with the polyfill forced, and prints both
// reports to the console in base64 chunks so a host script can collect them
// from the device log (`S7|<label>|<i>/<n>|<chunk>`).
import { type Report, runWorkload } from "./workload.ts";

const params = new URLSearchParams(location.search);
const isFrame = params.get("frame") === "1";
const label = isFrame ? "polyfill" : "auto";

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function emit(
  name: string,
  report: Report & { userAgent: string },
): Promise<void> {
  const data = toBase64(JSON.stringify(report));
  const size = 800;
  const total = Math.ceil(data.length / size);
  for (let i = 0; i < total; i++) {
    console.log(
      `S7|${name}|${i + 1}/${total}|${data.slice(i * size, (i + 1) * size)}`,
    );
    // Pace the lines: logcat drops bursts.
    if (i % 8 === 7) await new Promise((r) => setTimeout(r, 20));
  }
  console.log(`S7END|${name}|${report.digest}|${report.env.temporal}`);
}

function show(text: string): void {
  const pre = document.getElementById("out");
  if (pre !== null) pre.textContent += `${text}\n`;
}

function summary(name: string, r: Report): string {
  return [
    `[${name}] temporal=${r.env.temporal} (native present: ${r.env.nativeTemporalPresent})`,
    `  portable ${r.portableDigest.slice(0, 16)}  all ${r.digest.slice(0, 16)}`,
    `  rules ${r.rules.digest.slice(0, 12)}  temporal ${
      r.temporal.digest.slice(0, 12)
    }`,
    `  i18n compiled ${r.i18nCompiled.digest.slice(0, 12)}  reference ${
      r.i18nReference.digest.slice(0, 12)
    }`,
    `  compiled == reference: ${r.compiledEqualsReference}`,
  ].join("\n");
}

async function main(): Promise<void> {
  const report = await runWorkload({ forcePolyfill: isFrame });
  const full = { ...report, userAgent: navigator.userAgent };
  if (isFrame) {
    parent.postMessage({ s7: full }, "*");
    return;
  }
  show(navigator.userAgent);
  show(summary("auto", report));
  await emit("auto", full);

  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.src = `${location.pathname}?frame=1`;
  const forced = new Promise<Report & { userAgent: string }>((resolve) => {
    addEventListener("message", (e) => {
      if (e.data?.s7) resolve(e.data.s7);
    });
  });
  document.body.append(frame);
  const second = await forced;
  show(summary("polyfill (forced)", second));
  await emit("polyfill", second);
  const same = second.digest === report.digest;
  show(`auto == polyfill: ${same}`);
  console.log(`S7DONE|${same}`);
}

main().catch((error) => {
  const text = error instanceof Error
    ? `${error.name}: ${error.message}\n${error.stack}`
    : String(error);
  show(`ERROR ${text}`);
  console.log(`S7ERROR|${label}|${toBase64(text)}`);
  if (isFrame) parent.postMessage({ s7error: text }, "*");
});
