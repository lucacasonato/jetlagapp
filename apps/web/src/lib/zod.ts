// Zod compiles schemas with `new Function` when it can, and finds out by trying
// it. Under our Content Security Policy that try is a reported violation. The
// app turns the compiler off, before any schema is built, and takes the slower
// interpreted path. Imported by `hooks.client.ts`, ahead of the packages.
import { config } from "zod";

config({ jitless: true });
