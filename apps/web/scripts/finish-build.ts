// Runs after `vite build`: moves the page's inline bootstrap script into a
// file, writes `_headers` and `config.json` into `build/` (the adapter's
// output) and checks that the page carries its policy and has no inline script
// (05 §13).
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
//   JETLAG_DEV_IDP_URL      local and staging: the dev issuer behind the Apple
//                           and Google buttons (05 §17.4).
//   JETLAG_APPLE_CLIENT_ID, JETLAG_GOOGLE_CLIENT_ID
//                           the web client ids of the providers.
//   JETLAG_APP_ENV          local, staging or production (unset: production).
//                           The test tools (the simulated location) are built
//                           into the first two; a production build that has
//                           them fails here.
//
// The Content Security Policy itself is written into the fallback page by
// SvelteKit from the same variables (`vite.config.ts`).
import { readdir, readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  dropScriptHashes,
  externalizeBootstrap,
} from "../src/build/bootstrap.ts";
import {
  allowsTestTools,
  appEnvOf,
  testToolMarksIn,
} from "../src/build/app-env.ts";
import { headersFile, runtimeConfig } from "../src/build/deploy.ts";
import {
  inlineScripts,
  metaPolicy,
  scriptAllowances,
} from "../src/build/security.ts";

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
  // The fallback page is the whole app. A build without its policy, or with an
  // inline script, must not ship.
  const indexPath = `${out}index.html`;
  const boot = externalizeBootstrap(await readFile(indexPath, "utf8"));
  await writeFile(`${out}${boot.path}`, boot.source);
  const page = dropScriptHashes(boot.html);
  await writeFile(indexPath, page);

  const policy = metaPolicy(page);
  if (policy === undefined) {
    throw new Error("build/index.html has no Content-Security-Policy meta tag");
  }
  const bad = [...scriptAllowances(policy), ...inlineScripts(page)];
  if (bad.length > 0) {
    throw new Error(
      `build/index.html allows inline script:\n${bad.join("\n")}`,
    );
  }

  // Test tools are for local and staging. A production build that still has
  // their code must not ship.
  if (!allowsTestTools(appEnvOf(process.env["JETLAG_APP_ENV"]))) {
    const leaked: string[] = [];
    for await (const path of files(out)) {
      if (!/\.(js|html)$/.test(path)) continue;
      const marks = testToolMarksIn(await readFile(path, "utf8"));
      if (marks.length > 0) leaked.push(`${path}: ${marks.join(", ")}`);
    }
    if (leaked.length > 0) {
      throw new Error(
        `a production build has test tools in it:\n${leaked.join("\n")}`,
      );
    }
  }

  await writeFile(`${out}_headers`, headersFile(process.env));
  await writeFile(
    `${out}config.json`,
    `${JSON.stringify(runtimeConfig(process.env), null, 2)}\n`,
  );
  console.log("web: wrote build/_headers and build/config.json");
}
