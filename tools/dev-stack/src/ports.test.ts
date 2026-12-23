import { assertEquals, assertRejects } from "@std/assert";
import { assertPortsFree, portsInUse } from "./ports.ts";

Deno.test("portsInUse names listening ports only", async () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const { port } = listener.addr as Deno.NetAddr;
  const spare = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const freePort = (spare.addr as Deno.NetAddr).port;
  spare.close();
  try {
    assertEquals(
      await portsInUse({ api: port, mailpit: freePort }),
      [`api (${port})`],
    );
    await assertRejects(
      () => assertPortsFree({ api: port }),
      Error,
      "JETLAG_PORT_OFFSET",
    );
    await assertPortsFree({ mailpit: freePort });
  } finally {
    listener.close();
  }
});
