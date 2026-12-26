// The parts of the service worker global scope the worker uses, as small
// structural types. The app's tsconfig has the DOM lib, which clashes with the
// `webworker` lib, so the worker never names `ServiceWorkerGlobalScope`. Tests
// pass plain fakes.

export interface CacheLike {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}

export interface CacheStorageLike {
  open(name: string): Promise<CacheLike>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

export interface ClientLike {
  readonly url: string;
  readonly visibilityState?: string;
  focus?(): Promise<unknown>;
  postMessage(message: unknown): void;
}

export interface ClientsLike {
  matchAll(
    options: { type: "window"; includeUncontrolled: boolean },
  ): Promise<readonly ClientLike[]>;
  openWindow(url: string): Promise<ClientLike | null>;
  claim(): Promise<void>;
}

export interface ExtendableEventLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

export interface PushEventLike extends ExtendableEventLike {
  readonly data: { json(): unknown } | null;
}

export interface NotificationEventLike extends ExtendableEventLike {
  readonly notification: {
    readonly data: unknown;
    close(): void;
  };
}

export interface MessageEventLike extends ExtendableEventLike {
  readonly data: unknown;
  readonly source: { postMessage(message: unknown): void } | null;
}

export interface NotificationShape {
  body: string;
  tag?: string;
  renotify?: boolean;
  requireInteraction: boolean;
  data: Record<string, string>;
}

export interface WorkerScope {
  readonly location: { readonly origin: string };
  readonly caches: CacheStorageLike;
  readonly clients: ClientsLike;
  readonly registration: {
    showNotification(title: string, options: NotificationShape): Promise<void>;
    update(): Promise<unknown>;
  };
  skipWaiting(): Promise<void>;
  fetch(
    request: Request | string,
    init?: { cache: "reload" },
  ): Promise<Response>;
  addEventListener(
    type: "install",
    listener: (e: ExtendableEventLike) => void,
  ): void;
  addEventListener(
    type: "activate",
    listener: (e: ExtendableEventLike) => void,
  ): void;
  addEventListener(type: "fetch", listener: (e: FetchEventLike) => void): void;
  addEventListener(type: "push", listener: (e: PushEventLike) => void): void;
  addEventListener(
    type: "notificationclick",
    listener: (e: NotificationEventLike) => void,
  ): void;
  addEventListener(
    type: "message",
    listener: (e: MessageEventLike) => void,
  ): void;
}
