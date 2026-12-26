// Web Push in the worker (05 §7, 03 §7.1). The server renders the text from
// the catalog for this device's locale, from the projected event, and sends
// `{ title, body, tag, requireInteraction, data }` (`buildWebPayload`). The
// worker shows exactly that and nothing else:
//
//   - Only `title`, `body`, `tag`, `requireInteraction` and four id fields of
//     `data` are read. An image, icon, action or any other field in a payload
//     is dropped, so a payload can't put a picture or a link on a lock screen.
//   - A payload that is missing, not JSON or not shaped like this shows the
//     generic text. A pushed notification must always be shown.
//   - The payload carries a route and ids. The page fetches the content when
//     it opens, so a tap on a stale notification shows the current state.
import type { PushTap } from "@jetlag/bridge";
import catalog from "../../../../messages/en/push.json" with { type: "json" };
import { tapRoute } from "../../../../packages/client/src/notifications/route.ts";
import { type FromWorker, PACKS_PATH } from "./messages.ts";
import type {
  ClientLike,
  ClientsLike,
  NotificationShape,
  WorkerScope,
} from "./scope.ts";

const MAX_TITLE = 120;
const MAX_BODY = 400;
const MAX_TAG = 128;
const MAX_ID = 256;
/** The `data` fields the server sends (`service.ts`). Nothing else is kept. */
const DATA_KEYS = ["route", "gameId", "subject", "notification"] as const;

export interface ShownPush {
  title: string;
  options: NotificationShape;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A non-empty string without control characters, cut to `max`. */
function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  // deno-lint-ignore no-control-regex
  const clean = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  return clean === "" ? undefined : clean.slice(0, max);
}

/** The id fields of a payload or a shown notification, and a safe route. */
export function readData(value: unknown): Record<string, string> {
  const data: Record<string, string> = {};
  if (!isRecord(value)) return data;
  for (const key of DATA_KEYS) {
    const item = text(value[key], MAX_ID);
    if (item !== undefined) data[key] = item;
  }
  // The pack files are the worker's own: a push may not point there either.
  const route = tapRoute({ data });
  if (route === null || route.startsWith(PACKS_PATH)) delete data["route"];
  return data;
}

/** What to show for a push event's data. */
export function readPush(
  data: { json(): unknown } | null,
): ShownPush {
  let raw: unknown;
  try {
    raw = data?.json();
  } catch {
    raw = undefined;
  }
  const body = isRecord(raw) ? raw : {};
  const title = text(body["title"], MAX_TITLE);
  const message = text(body["body"], MAX_BODY);
  const tag = text(body["tag"], MAX_TAG);
  const shown = title !== undefined && message !== undefined;
  return {
    title: shown ? title : catalog["push.generic.title"],
    options: {
      body: shown ? message : catalog["push.generic.body"],
      // A second push with the same tag replaces the first. `renotify` makes
      // it sound again, which a deadline reminder needs.
      ...(tag === undefined ? {} : { tag, renotify: true }),
      requireInteraction: body["requireInteraction"] === true,
      data: readData(body["data"]),
    },
  };
}

/** The bridge's tap payload for a notification's data. */
export function tapOf(data: Record<string, string>): PushTap {
  return {
    id: data["notification"] ?? null,
    category: null,
    threadId: data["gameId"] ?? null,
    data,
  };
}

async function windows(clients: ClientsLike): Promise<readonly ClientLike[]> {
  return await clients.matchAll({ type: "window", includeUncontrolled: true });
}

function post(
  clients: readonly ClientLike[],
  event: "tap" | "received",
  data: Record<string, string>,
  only?: ClientLike,
): void {
  const message: FromWorker = {
    type: "jetlag.push",
    event,
    payload: tapOf(data),
  };
  for (const client of only === undefined ? clients : [only]) {
    client.postMessage(message);
  }
}

/** Shows the push and tells the open pages about it. */
export async function onPush(
  scope: Pick<WorkerScope, "registration" | "clients">,
  data: { json(): unknown } | null,
): Promise<void> {
  const { title, options } = readPush(data);
  await scope.registration.showNotification(title, options);
  post(await windows(scope.clients), "received", options.data);
}

/**
 * A tap opens the app at the route of the payload. An open window is focused
 * and told to navigate (its state and sockets stay); otherwise a new one opens
 * at the route. A payload without a usable route opens the app's start.
 */
export async function onNotificationClick(
  scope: Pick<WorkerScope, "clients">,
  shown: unknown,
): Promise<void> {
  const data = readData(isRecord(shown) ? shown : undefined);
  const route = tapRoute({ data }) ?? "/";
  const open = await windows(scope.clients);
  // A visible window first, then one the user used last (the list order).
  const target = open.find((c) => c.visibilityState === "visible") ?? open[0];
  if (target === undefined) {
    await scope.clients.openWindow(route);
    return;
  }
  await target.focus?.();
  post(open, "tap", data, target);
}
