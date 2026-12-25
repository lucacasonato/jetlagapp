// Runs after `vite build`: writes `_headers` and `config.json` into `build/`
// (the adapter's output) and checks that the page carries its policy.
//
//   node scripts/finish-build.ts            after `vite build`
//   node scripts/finish-build.ts --release  after the source maps were uploaded
//                                           (`symbols:upload-js`): fails if any
//                                           map is still in `build/`
//
// Settings come from the environment:
//
//   JETLAG_PUBLIC_API_URL   origin of the api, such as https://api.example.com.
//                           Unset: the page calls its own origin (`pnpm dev`
//                           and `pnpm preview` proxy `/v1` to the local api).
//   JETLAG_BUCKET_ORIGINS   comma separated bucket origins, for the CSP.
//   JETLAG_BUNDLE_ID        names the build (source maps, error reports).
//   JETLAG_CHANNEL          live-update channel, default `internal`.
//
// The Content Security Policy itself is written into the fallback page by
// SvelteKit from the same variables (`vite.config.ts`).
import { readdir, readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { headersFile, runtimeConfig } from "../src/build/deploy.ts";

const out = fileURLToPath(new URL("../build/", import.meta.url));
const release = process.argv.includes("--release");

async function* files(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) yield* files(`${path}/`);
    else yield path;
  }
}

if (release) {
  // Source maps are never deployed to the Website or zipped into the bundle
  // (05 §9.4). A leftover map, or a script that still points at one, fails.
  const bad: string[] = [];
  for await (const path of files(out)) {
    if (path.endsWith(".map")) bad.push(path);
    else if (/\.(js|css)$/.test(path)) {
      const text = await readFile(path, "utf8");
      if (/\/[/*][#@] sourceMappingURL=/.test(text)) bad.push(path);
    }
  }
  if (bad.length > 0) {
    throw new Error(`source maps are still in the build:\n${bad.join("\n")}`);
  }
  console.log("web: no source maps in build/");
} else {
  await writeFile(`${out}_headers`, headersFile());
  await writeFile(
    `${out}config.json`,
    `${JSON.stringify(runtimeConfig(process.env), null, 2)}\n`,
  );
  // The fallback page is the whole app. A build without its policy must not ship.
  const page = await readFile(`${out}index.html`, "utf8");
  if (!page.includes('http-equiv="content-security-policy"')) {
    throw new Error("build/index.html has no Content-Security-Policy meta tag");
  }
  console.log("web: wrote build/_headers and build/config.json");
}
