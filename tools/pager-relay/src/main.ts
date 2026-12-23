import { createRelay, parseRelayConfig } from "./relay.ts";

if (import.meta.main) {
  const config = parseRelayConfig(Deno.env.toObject());
  const port = Number(Deno.env.get("PORT") ?? "8080");
  Deno.serve({ port }, createRelay(config));
}
