// Prints the Android part of the api's `PASSKEY_ORIGINS`: one
// `android:apk-key-hash:` origin per certificate in `app-association.json`.
//
//   node scripts/apk-key-hash.ts
//
// Append the output to the web origins (`https://app.<domain>`), comma
// separated, in the api's variables.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { androidPasskeyOrigins, parseAssociation } from "../src/association.ts";

const file = fileURLToPath(new URL("../app-association.json", import.meta.url));
const association = parseAssociation(JSON.parse(await readFile(file, "utf8")));
console.log(androidPasskeyOrigins(association).join(","));
