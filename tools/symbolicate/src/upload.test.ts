import { assert, assertEquals, assertRejects } from "@std/assert";
import { type SymbolStore, uploadSourceMaps } from "./upload.ts";

class RecordingStore implements SymbolStore {
  puts: { key: string; text: string; contentType: string }[] = [];
  failOn: string | undefined;

  put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    if (key === this.failOn) return Promise.reject(new Error("bucket down"));
    this.puts.push({ key, text: new TextDecoder().decode(body), contentType });
    return Promise.resolve();
  }
}

async function build(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "symbols-test-" });
  await Deno.mkdir(`${dir}/assets`);
  await Deno.writeTextFile(
    `${dir}/assets/index-ab12.js`,
    "console.log(1);\n//# sourceMappingURL=index-ab12.js.map\n",
  );
  await Deno.writeTextFile(`${dir}/assets/index-ab12.js.map`, '{"version":3}');
  await Deno.writeTextFile(`${dir}/assets/chunk-cd34.js`, "export {};\n");
  await Deno.writeTextFile(
    `${dir}/assets/chunk-cd34.js.map`,
    '{"version":3,"x":1}',
  );
  await Deno.writeTextFile(`${dir}/index.html`, "<html></html>");
  return dir;
}

const exists = async (path: string) =>
  await Deno.stat(path).then(() => true, () => false);

Deno.test("maps go to js/{bundleId}/{path} and leave the build", async () => {
  const dir = await build();
  try {
    const store = new RecordingStore();
    const result = await uploadSourceMaps({
      dir,
      bundleId: "web-abc123",
      store,
    });
    assertEquals(result.uploaded, [
      "js/web-abc123/assets/chunk-cd34.js.map",
      "js/web-abc123/assets/index-ab12.js.map",
    ]);
    assertEquals(store.puts[1]!.text, '{"version":3}');
    assertEquals(store.puts[0]!.contentType, "application/json");
    // Nothing public is left: no maps, no comments pointing at them.
    assertEquals(await exists(`${dir}/assets/index-ab12.js.map`), false);
    assertEquals(await exists(`${dir}/assets/chunk-cd34.js.map`), false);
    assertEquals(result.stripped, ["assets/index-ab12.js"]);
    assertEquals(
      await Deno.readTextFile(`${dir}/assets/index-ab12.js`),
      "console.log(1);\n",
    );
    assert(await exists(`${dir}/index.html`));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("--keep and --dry-run leave the build as it is", async () => {
  const dir = await build();
  try {
    const store = new RecordingStore();
    await uploadSourceMaps({ dir, bundleId: "b1", store, remove: false });
    assertEquals(store.puts.length, 2);
    assert(await exists(`${dir}/assets/index-ab12.js.map`));
    const dry = new RecordingStore();
    const result = await uploadSourceMaps({
      dir,
      bundleId: "b1",
      store: dry,
      dryRun: true,
    });
    assertEquals(dry.puts.length, 0);
    assertEquals(result.uploaded.length, 2);
    assert(await exists(`${dir}/assets/index-ab12.js.map`));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a failed upload leaves the build untouched", async () => {
  const dir = await build();
  try {
    const store = new RecordingStore();
    store.failOn = "js/b1/assets/index-ab12.js.map";
    await assertRejects(
      () => uploadSourceMaps({ dir, bundleId: "b1", store }),
      Error,
      "bucket down",
    );
    assert(await exists(`${dir}/assets/index-ab12.js.map`));
    assert(
      (await Deno.readTextFile(`${dir}/assets/index-ab12.js`)).includes(
        "sourceMappingURL",
      ),
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a build without maps and a bad bundle id are errors", async () => {
  const dir = await Deno.makeTempDir({ prefix: "symbols-test-" });
  try {
    await Deno.writeTextFile(`${dir}/a.js`, "x");
    await assertRejects(
      () =>
        uploadSourceMaps({ dir, bundleId: "b1", store: new RecordingStore() }),
      Error,
      "no source maps",
    );
    await assertRejects(
      () =>
        uploadSourceMaps({
          dir,
          bundleId: "../evil",
          store: new RecordingStore(),
        }),
      Error,
      "invalid bundle id",
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
