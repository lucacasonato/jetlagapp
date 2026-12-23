// Rebuilds reports from a device log written by the spike page.
// Usage: deno run --allow-read --allow-write extract.ts <log> <out-prefix>
// Writes <out-prefix>-auto.json and <out-prefix>-polyfill.json.

const [logPath, prefix] = Deno.args;
if (logPath === undefined || prefix === undefined) {
  throw new Error("usage: extract.ts <log> <out-prefix>");
}
const log = await Deno.readTextFile(logPath);

const chunks = new Map<string, Map<number, string>>();
const totals = new Map<string, number>();
for (const m of log.matchAll(/S7\|(\w+)\|(\d+)\/(\d+)\|([A-Za-z0-9+/=]+)/g)) {
  const [, name, i, n, data] = m;
  let parts = chunks.get(name!);
  if (parts === undefined) chunks.set(name!, parts = new Map());
  parts.set(Number(i), data!);
  totals.set(name!, Number(n));
}
for (const m of log.matchAll(/S7ERROR\|(\w+)\|([A-Za-z0-9+/=]+)/g)) {
  console.error(`page error (${m[1]}): ${atob(m[2]!)}`);
}

function fromBase64(text: string): string {
  const binary = atob(text);
  return new TextDecoder().decode(
    Uint8Array.from(binary, (c) => c.charCodeAt(0)),
  );
}

for (const [name, parts] of chunks) {
  const total = totals.get(name)!;
  const missing = [];
  for (let i = 1; i <= total; i++) if (!parts.has(i)) missing.push(i);
  if (missing.length > 0) {
    console.error(`${name}: missing chunks ${missing.join(",")} of ${total}`);
    continue;
  }
  const text = fromBase64(
    Array.from({ length: total }, (_, i) => parts.get(i + 1)!).join(""),
  );
  await Deno.writeTextFile(`${prefix}-${name}.json`, text);
  console.log(`${prefix}-${name}.json (${total} chunks)`);
}
