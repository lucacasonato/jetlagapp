import { assert, assertEquals, assertRejects } from "@std/assert";
import { ZipError, ZipWriter } from "./zip.ts";
import { readZip } from "./zip-testing.ts";

const at = Temporal.Instant.from("2026-12-23T10:00:00Z");

async function build(
  fill: (zip: ZipWriter) => Promise<void>,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const writer = new WritableStream<Uint8Array>({
    write: (chunk) => void chunks.push(chunk.slice()),
  }).getWriter();
  const zip = new ZipWriter(writer, at);
  await fill(zip);
  const size = await zip.finish();
  await writer.close();
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  assertEquals(offset, size);
  return out;
}

Deno.test("zip entries read back with names, bytes and checksums", async () => {
  const photo = crypto.getRandomValues(new Uint8Array(60_000));
  const bytes = await build(async (zip) => {
    await zip.addBytes("profile.json", new TextEncoder().encode("{}"));
    await zip.addBytes("empty.txt", new Uint8Array());
    await zip.addBytes("media/Grüße ✓.jpg", photo);
  });
  const entries = readZip(bytes);
  assertEquals([...entries.keys()], [
    "profile.json",
    "empty.txt",
    "media/Grüße ✓.jpg",
  ]);
  assertEquals(new TextDecoder().decode(entries.get("profile.json")), "{}");
  assertEquals(entries.get("empty.txt")!.length, 0);
  assertEquals(entries.get("media/Grüße ✓.jpg"), photo);
});

Deno.test("a stream is written chunk by chunk", async () => {
  const parts = [
    new Uint8Array([1, 2]),
    new Uint8Array([3]),
    new Uint8Array([4, 5, 6]),
  ];
  const bytes = await build(async (zip) => {
    await zip.addStream(
      "a.bin",
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const part of parts) controller.enqueue(part);
          controller.close();
        },
      }),
    );
  });
  assertEquals([...readZip(bytes).get("a.bin")!], [1, 2, 3, 4, 5, 6]);
});

Deno.test("an empty archive is valid", async () => {
  assertEquals(readZip(await build(() => Promise.resolve())).size, 0);
});

Deno.test("names that could escape the folder or repeat are refused", async () => {
  await build(async (zip) => {
    for (const name of ["", "/etc/passwd", "../x", "a/../b", "a\\b", "./x"]) {
      const error = await assertRejects(() =>
        zip.addBytes(name, new Uint8Array())
      );
      assert(error instanceof ZipError);
    }
    await zip.addBytes("a", new Uint8Array());
    await assertRejects(() => zip.addBytes("a", new Uint8Array()), ZipError);
  });
});
