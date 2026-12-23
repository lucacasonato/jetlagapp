// The Deno side of `/v1/ws`: upgrades the request and hands the socket to the
// gateway. Everything protocol-shaped lives in `gateway.ts`.
import type { RealtimeGateway, SocketHandle } from "./gateway.ts";

/** `true` for a request that asks for a WebSocket upgrade. */
export function isUpgrade(request: Request): boolean {
  return request.headers.get("upgrade")?.toLowerCase() === "websocket";
}

export function upgradeToGateway(
  request: Request,
  gateway: RealtimeGateway,
): Response {
  const { socket, response } = Deno.upgradeWebSocket(request);
  let handle: SocketHandle | undefined;
  socket.onopen = () => {
    handle = gateway.accept(socket);
  };
  socket.onmessage = (event) => handle?.message(event.data);
  socket.onclose = () => handle?.closed();
  socket.onerror = () => handle?.closed();
  return response;
}
