// Fakes for the worker tests: a cache storage, a network that can go offline,
// and a worker scope that records its listeners.
import type {
  CacheLike,
  CacheStorageLike,
  ClientLike,
  ClientsLike,
  NotificationShape,
  WorkerScope,
} from "./scope.ts";

export const ORIGIN = "https://app.example";

class FakeCache implements CacheLike {
  readonly entries = new Map<
    string,
    { body: ArrayBuffer; init: ResponseInit }
  >();

  match(key: string): Promise<Response | undefined> {
    const found = this.entries.get(key);
    return Promise.resolve(
      found === undefined
        ? undefined
        : new Response(found.body.slice(0), found.init),
    );
  }

  async put(key: string, response: Response): Promise<void> {
    this.entries.set(key, {
      body: await response.arrayBuffer(),
      init: { status: response.status, headers: [...response.headers] },
    });
  }
}

export class FakeCaches implements CacheStorageLike {
  readonly caches = new Map<string, FakeCache>();

  open(name: string): Promise<CacheLike> {
    let cache = this.caches.get(name);
    if (cache === undefined) {
      cache = new FakeCache();
      this.caches.set(name, cache);
    }
    return Promise.resolve(cache);
  }

  keys(): Promise<string[]> {
    return Promise.resolve([...this.caches.keys()]);
  }

  delete(name: string): Promise<boolean> {
    return Promise.resolve(this.caches.delete(name));
  }

  /** The paths in one cache. */
  paths(name: string): string[] {
    return [...(this.caches.get(name)?.entries.keys() ?? [])].sort();
  }
}

/** Files by path. `online = false` makes every request fail. */
export class FakeNetwork {
  readonly files = new Map<string, string>();
  readonly requests: string[] = [];
  online = true;
  /** Paths that answer with an error status. */
  readonly broken = new Set<string>();

  fetch = (request: Request | string): Promise<Response> => {
    const url = new URL(typeof request === "string" ? request : request.url);
    this.requests.push(url.pathname);
    if (!this.online) return Promise.reject(new TypeError("Failed to fetch"));
    if (this.broken.has(url.pathname)) {
      return Promise.resolve(new Response("error", { status: 500 }));
    }
    const body = this.files.get(url.pathname);
    return Promise.resolve(
      body === undefined
        ? new Response("not found", { status: 404 })
        : new Response(body),
    );
  };
}

export class FakeClient implements ClientLike {
  readonly messages: unknown[] = [];
  focused = 0;
  readonly url: string;
  readonly visibilityState: string;
  constructor(url = `${ORIGIN}/`, visibilityState = "hidden") {
    this.url = url;
    this.visibilityState = visibilityState;
  }
  focus(): Promise<unknown> {
    this.focused++;
    return Promise.resolve(this);
  }
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
}

export class FakeClients implements ClientsLike {
  windows: FakeClient[] = [];
  readonly opened: string[] = [];
  claimed = 0;

  matchAll(): Promise<readonly ClientLike[]> {
    return Promise.resolve(this.windows);
  }

  openWindow(url: string): Promise<ClientLike | null> {
    this.opened.push(url);
    return Promise.resolve(new FakeClient(url, "visible"));
  }

  claim(): Promise<void> {
    this.claimed++;
    return Promise.resolve();
  }
}

type Listener = (event: never) => void;

/** A worker scope. `dispatch` runs the listeners and waits for `waitUntil`. */
export class FakeScope {
  readonly location = { origin: ORIGIN };
  readonly caches = new FakeCaches();
  readonly clients = new FakeClients();
  readonly network = new FakeNetwork();
  readonly shown: { title: string; options: NotificationShape }[] = [];
  updates = 0;
  skipped = 0;
  readonly #listeners = new Map<string, Listener[]>();

  readonly registration = {
    showNotification: (title: string, options: NotificationShape) => {
      this.shown.push({ title, options });
      return Promise.resolve();
    },
    update: () => {
      this.updates++;
      return Promise.resolve();
    },
  };

  skipWaiting(): Promise<void> {
    this.skipped++;
    return Promise.resolve();
  }

  fetch(request: Request | string): Promise<Response> {
    return this.network.fetch(request);
  }

  addEventListener(type: string, listener: Listener): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  /** Runs the listeners of `type` and returns what they passed to `waitUntil`. */
  async dispatch(type: string, event: object = {}): Promise<void> {
    const pending: Promise<unknown>[] = [];
    const full = {
      ...event,
      waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
    };
    for (const listener of this.#listeners.get(type) ?? []) {
      listener(full as never);
    }
    await Promise.all(pending);
  }

  /** A `fetch` event. Returns the response, or `undefined` if the worker passed. */
  async fetchEvent(request: Request): Promise<Response | undefined> {
    let answer: Promise<Response> | undefined;
    for (const listener of this.#listeners.get("fetch") ?? []) {
      listener({
        request,
        waitUntil() {},
        respondWith: (response: Promise<Response>) => void (answer = response),
      } as never);
    }
    return await answer;
  }

  asScope(): WorkerScope {
    return this as unknown as WorkerScope;
  }
}

/** A navigation request, as the browser makes it for a typed address. */
export function navigation(path: string): Request {
  const request = new Request(`${ORIGIN}${path}`);
  Object.defineProperty(request, "mode", { value: "navigate" });
  return request;
}
