// Builds the apex Website into `build/`: the static pages from `public/`, the
// two app association files from `app-association.json`, and `_headers`.
//
//   node scripts/build.ts             a local or staging build
//   node scripts/build.ts --release   fails while a placeholder is left in
//                                     `app-association.json`
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { inlineScripts } from "../../web/src/build/security.ts";
import {
  appleAppSiteAssociation,
  assetLinks,
  parseAssociation,
  placeholders,
} from "../src/association.ts";
import { headersFile } from "../src/headers.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const out = here("../build/");
const release = process.argv.includes("--release");

const association = parseAssociation(
  JSON.parse(await readFile(here("../app-association.json"), "utf8")),
);
const open = placeholders(association);
if (open.length > 0) {
  const message = `app-association.json still has placeholders: ${
    open.join(", ")
  }`;
  if (release) throw new Error(message);
  console.warn(`apex: ${message}`);
}

await rm(out, { recursive: true, force: true });
await mkdir(`${out}.well-known/`, { recursive: true });
await cp(here("../public/"), out, { recursive: true });

// The pages run no script, and the policy forbids it. Fail on one anyway.
const page = await readFile(`${out}index.html`, "utf8");
const bad = inlineScripts(page);
if (bad.length > 0) {
  throw new Error(`public/index.html has inline script:\n${bad.join("\n")}`);
}

const json = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
await writeFile(
  `${out}.well-known/apple-app-site-association`,
  json(appleAppSiteAssociation(association)),
);
await writeFile(
  `${out}.well-known/assetlinks.json`,
  json(assetLinks(association)),
);
await writeFile(`${out}_headers`, headersFile());
console.log("apex: wrote build/");
