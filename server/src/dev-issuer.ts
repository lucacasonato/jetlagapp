// Runs the dev OIDC issuer (05 §17.4): `deno run --allow-net --allow-env
// server/src/dev-issuer.ts`. `tools/dev-stack` starts it next to the api.
// It refuses to run with `APP_ENV` other than `local` or `test`.
import { systemClock } from "@jetlag/time";
import { DEFAULT_DEV_ISSUER_URL, DevIssuer } from "./drivers/identity-dev.ts";

if (import.meta.main) {
  const appEnv = Deno.env.get("APP_ENV");
  if (appEnv !== "local" && appEnv !== "test") {
    console.error("The dev issuer runs only with APP_ENV=local or test.");
    Deno.exit(1);
  }
  const baseUrl = Deno.env.get("DEV_IDP_URL") ?? DEFAULT_DEV_ISSUER_URL;
  const issuer = await DevIssuer.create({ clock: systemClock, baseUrl });
  const { port } = new URL(baseUrl);
  Deno.serve({
    hostname: "127.0.0.1",
    port: Number(port === "" ? 80 : port),
    onListen: ({ port }) => console.log(`dev issuer on ${baseUrl} (${port})`),
  }, (request) => issuer.handler(request));
}
