// Pages that the harness serves itself, until the web app exists, from a
// small server on `localhost`. Not `page.route`: Chromium treats a page it
// didn't load from the network as public and refuses its requests to the
// loopback api (local network access). The origin `http://localhost:<port>` is
// a secure context, which WebAuthn needs, and its host is the RP ID that the
// passkey flows will use.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export class FixtureServer {
  readonly #pages = new Map<string, string>();
  #server: Server | undefined;
  #origin = "";

  /** Starts on a free port. Pages can be added before and after. */
  async start(): Promise<void> {
    const server = createServer((request, response) => {
      const html = this.#pages.get(request.url ?? "");
      response.writeHead(html === undefined ? 404 : 200, {
        "content-type": "text/html",
      });
      response.end(html ?? "not found");
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    this.#server = server;
    this.#origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  }

  /** Serves `html` at `path` and returns its URL. */
  add(path: string, html: string): string {
    this.#pages.set(path, html);
    return `${this.#origin}${path}`;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/**
 * Stands in for the shell's placeholder page (`apps/native/placeholder`): it
 * checks that the api is reachable and reports that to the api's probe route.
 * The web specs use the real app now (`app.spec.ts`); the mixed suite still
 * uses this page for its browser participant until it signs in (SCR-01).
 */
export function probeHtml(apiUrl: string): string {
  return `<!doctype html>
<html lang="en"><body>
<p id="api">api: checking</p>
<script>
const API = ${JSON.stringify(apiUrl)};
function report(text) {
  document.getElementById("api").textContent = "api: " + text;
  fetch(API + "/internal/dev/probe", {
    method: "POST",
    mode: "no-cors",
    body: JSON.stringify({ platform: "web", state: text }),
  });
}
fetch(API + "/readyz", { mode: "no-cors" }).then(
  () => report("api reachable"),
  (error) => report("api unreachable: " + error),
);
</script>
</body></html>`;
}

/** A page with `register()` and `authenticate()` that use WebAuthn for RP ID `localhost`. */
export const WEBAUTHN_HTML = `<!doctype html>
<html lang="en"><body>
<script>
const challenge = () => crypto.getRandomValues(new Uint8Array(32));
window.register = async () => {
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { name: "E2E", id: "localhost" },
      user: { id: new Uint8Array([1, 2, 3, 4]), name: "e2e", displayName: "E2E" },
      challenge: challenge(),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    },
  });
  return credential.id;
};
window.authenticate = async () => {
  const assertion = await navigator.credentials.get({
    publicKey: { rpId: "localhost", challenge: challenge(), userVerification: "required" },
  });
  return assertion.id;
};
</script>
</body></html>`;
