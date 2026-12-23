// Publishes a finished Monaco build to `@jetlag/fixtures`: copies the files
// of the map version listed in its manifest, under their content-addressed
// names, into `packages/fixtures/maps/monaco`, and sets the pin in
// `packages/fixtures/src/real-map.ts`. Used by `build.sh`.
//   deno run --allow-read --allow-write publish.ts <store dir> <run output>
// `<run output>` is the NDJSON that `maps-pipeline run` printed.
import { sha256Hex } from "@jetlag/geo/format";

const [storeDir, runOutput] = Deno.args;
if (storeDir === undefined || runOutput === undefined) {
  throw new Error("usage: publish.ts <store dir> <run output>");
}

const root = new URL("../../../../../", import.meta.url);
const target = new URL("packages/fixtures/maps/monaco/", root);
const pinFile = new URL("packages/fixtures/src/real-map.ts", root);

const lines = (await Deno.readTextFile(runOutput)).trim().split("\n");
const summary = JSON.parse(lines.at(-1)!) as {
  type: string;
  manifestPath: string;
  manifestSha256: string;
};
if (summary.type !== "summary") throw new Error("the build did not finish");

// Store keys are `maps/pm/...`; the store directory has them as `pm/...`.
const read = (path: string) =>
  Deno.readFile(`${storeDir}/${path.replace(/^maps\//, "")}`);
const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const manifestBytes = await read(summary.manifestPath);
if (await sha256Hex(manifestBytes) !== summary.manifestSha256) {
  throw new Error("the stored manifest does not match its hash");
}
const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as {
  files: { id: string; status: string; path?: string; sha256?: string }[];
};

for await (const entry of Deno.readDir(target)) {
  if (entry.isFile && /^[0-9a-f]{64}\./.test(entry.name)) {
    await Deno.remove(new URL(entry.name, target));
  }
}
await Deno.writeFile(
  new URL(name(summary.manifestPath), target),
  manifestBytes,
);
let total = manifestBytes.length;
for (const file of manifest.files) {
  if (file.status !== "present") continue;
  const bytes = await read(file.path!);
  if (await sha256Hex(bytes) !== file.sha256) {
    throw new Error(`${file.id} does not match the manifest`);
  }
  await Deno.writeFile(new URL(name(file.path!), target), bytes);
  total += bytes.length;
}

const source = await Deno.readTextFile(pinFile);
const pinned = source.replace(
  /(monaco: )"[0-9A-Za-z_]+"/,
  `$1"${summary.manifestSha256}"`,
);
if (pinned === source && !source.includes(summary.manifestSha256)) {
  throw new Error("the pin was not found in real-map.ts");
}
await Deno.writeTextFile(pinFile, pinned);
console.log(`published ${manifest.files.length} files, ${total} bytes`);
console.log(`pin ${summary.manifestSha256}`);
