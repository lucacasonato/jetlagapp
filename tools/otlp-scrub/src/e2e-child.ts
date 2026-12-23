// Run by `e2e.test.ts` with OTEL_DENO=true. Makes Deno's own spans for an
// incoming and an outgoing request, with secrets in the URLs, then waits for
// the exporter to flush. Not a test itself.
const target = Deno.env.get("E2E_TARGET")!;

const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  async () => {
    const response = await fetch(
      `${target}/outbound/Ab3dEf6hIj9lMn2pQr5tUv8x?sig=OUTSECRET&lat=35.1234567`,
    );
    await response.body?.cancel();
    return new Response("ok");
  },
);

const url = `http://127.0.0.1:${server.addr.port}`;
const response = await fetch(
  `${url}/v1/x/Zz9yXx8wVv7uTt6sRr5qPp4o?token=INSECRET&lat=35.1234567&lng=139.7654321#frag`,
);
await response.body?.cancel();
await new Promise((resolve) => setTimeout(resolve, 1500));
await server.shutdown();
