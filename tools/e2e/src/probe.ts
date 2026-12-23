// What clients report about themselves through `POST /internal/dev/probe`
// (`server/src/dev.ts`). It reads a WebView's state when its console can't be
// read, which is the case on the iOS simulator.
import { expectOk, type Fetch, poll } from "./env.ts";

export interface Probe {
  seq: number;
  platform: string;
  state: string;
  receivedAt: string;
}

export class ProbeClient {
  readonly #url: string;
  readonly #fetch: Fetch;

  constructor(apiUrl: string, fetchFn: Fetch = fetch) {
    this.#url = `${apiUrl.replace(/\/$/, "")}/internal/dev/probe`;
    this.#fetch = fetchFn;
  }

  async list(): Promise<Probe[]> {
    const response = await expectOk(
      await this.#fetch(this.#url),
      "list probes",
    );
    return (await response.json() as { probes: Probe[] }).probes;
  }

  async clear(): Promise<void> {
    await expectOk(
      await this.#fetch(this.#url, { method: "DELETE" }),
      "clear probes",
    );
  }

  /** Waits for a report from `platform` whose state is `state`. */
  async waitFor(
    platform: string,
    state: string,
    timeoutMs = 30_000,
  ): Promise<Probe> {
    return await poll(`${platform} probe "${state}"`, async () => {
      return (await this.list()).find((p) =>
        p.platform === platform && p.state === state
      );
    }, { timeoutMs, intervalMs: 500 });
  }
}
