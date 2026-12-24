// A stand-in for the game routes, which do not exist yet (SRV-13). It keeps
// the one property the offline scenarios depend on: an intent is applied once
// per idempotency key, and a retry gets the first outcome (01 §8.6).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

interface Outcome {
  status: number;
  body: unknown;
}

export class FakeGameApi {
  /** The intents the server applied, in order. */
  applied: { key: string; type: string; text?: string }[] = [];
  /** Every request that reached the server, applied or not. */
  requests: string[] = [];
  /** The stream the clients read: what the server projected. */
  readonly stream: {
    seq: number;
    at: string;
    type: string;
    view: "full";
    data: unknown;
  }[] = [];
  /** Chat texts the server refuses, with the problem code. */
  refuse = new Map<string, { status: number; code: string }>();
  /** The next n intents are applied, and then the connection is cut. */
  dropAfterApply = 0;
  readonly #outcomes = new Map<string, Outcome>();
  #server: Server | undefined;
  origin = "";

  async start(): Promise<void> {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://x");
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader(
        "access-control-allow-headers",
        "content-type, idempotency-key",
      );
      if (request.method === "OPTIONS") {
        response.writeHead(204).end();
        return;
      }
      if (request.method === "GET" && url.pathname.endsWith("/streams/s")) {
        const from = Number(url.searchParams.get("from") ?? "0");
        const items = this.stream.filter((i) => i.seq > from);
        json(response, 200, {
          stream: "s",
          items,
          head: this.stream.length,
          nextFrom: null,
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/v1/intents") {
        const chunks: Buffer[] = [];
        request.on("data", (c: Buffer) => chunks.push(c));
        request.on("end", () => {
          const key = String(request.headers["idempotency-key"] ?? "");
          this.requests.push(key);
          const body = JSON.parse(Buffer.concat(chunks).toString()) as {
            type: string;
            payload: { text?: string };
          };
          const outcome = this.#judge(key, body);
          if (this.dropAfterApply > 0) {
            this.dropAfterApply--;
            request.socket.destroy();
            return;
          }
          json(response, outcome.status, outcome.body);
        });
        return;
      }
      json(response, 404, { error: "not found" });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    this.#server = server;
    this.origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  }

  #judge(
    key: string,
    body: { type: string; payload: { text?: string } },
  ): Outcome {
    const prior = this.#outcomes.get(key);
    if (prior !== undefined) return prior;
    const text = body.payload.text;
    const refusal = text === undefined ? undefined : this.refuse.get(text);
    let outcome: Outcome;
    if (refusal !== undefined) {
      outcome = {
        status: refusal.status,
        body: {
          type: "about:blank",
          status: refusal.status,
          code: refusal.code,
          params: {},
          requestId: "r",
        },
      };
    } else {
      const at = new Date().toISOString();
      this.applied.push({
        key,
        type: body.type,
        ...(text === undefined ? {} : { text }),
      });
      const seq = this.stream.length + 1;
      this.stream.push({
        seq,
        at,
        type: body.type === "Chat" ? "Chat" : "Answered",
        view: "full",
        data: { text, intentId: key },
      });
      outcome = { status: 200, body: { receivedAt: at, streamSeq: seq } };
    }
    this.#outcomes.set(key, outcome);
    return outcome;
  }

  count(type: string): number {
    return this.applied.filter((a) => a.type === type).length;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    if (server === undefined) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function json(
  response: import("node:http").ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
