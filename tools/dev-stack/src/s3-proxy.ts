import { createServer, request, type Server } from "node:https";
import { request as httpRequest } from "node:http";
import { EXTERNAL, PORTS, TLS } from "./config.ts";

/**
 * The bucket server of a CI container job is a service container on plain
 * http (`http://s3:9000`): it starts before the checkout, so it can't have the
 * mkcert certificate. A page on https can't call that host (mixed content, and
 * the CSP allows only the stack's own bucket origin), so a suite that uploads
 * from the page needs the bucket on `https://localhost:<s3 port>`, as the
 * compose service is locally. This forwards that origin to the service.
 *
 * The request goes on as it came, `Host` included: a presigned URL signs the
 * host it was made for, and the bucket server checks the signature against it
 * (`fetch` would replace the header, so this uses `node:http`).
 */
export async function startS3Proxy(
  upstream: string,
  port: number = PORTS.s3,
): Promise<Server> {
  const target = new URL(upstream);
  const send = target.protocol === "https:" ? request : httpRequest;
  const server = createServer({
    cert: await Deno.readTextFile(TLS.cert),
    key: await Deno.readTextFile(TLS.key),
  }, (incoming, outgoing) => {
    const forwarded = send({
      hostname: target.hostname,
      port: target.port,
      method: incoming.method,
      path: incoming.url,
      headers: incoming.headers,
    }, (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    forwarded.on("error", () => {
      outgoing.writeHead(502).end();
    });
    incoming.pipe(forwarded);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, resolve);
  });
  return server;
}

/** The proxy for the external bucket server, if the stack has one. */
export function startExternalS3Proxy(): Promise<Server> | undefined {
  return EXTERNAL.s3 === undefined ? undefined : startS3Proxy(EXTERNAL.s3);
}
