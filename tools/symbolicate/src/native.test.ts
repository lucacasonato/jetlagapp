import { assertEquals, assertRejects } from "@std/assert";
import {
  androidMappingKey,
  formatFrame,
  iosDsymKey,
  parseAtosLine,
  parseDwarfdumpUuids,
  parseMapping,
  reportFromJson,
  retraceFrame,
  type Runner,
  symbolicateReport,
  uploadAndroidSymbols,
  uploadIosSymbols,
} from "./native.ts";
import type { SymbolStore } from "./upload.ts";

class RecordingStore implements SymbolStore {
  puts: { key: string; size: number; contentType: string }[] = [];
  put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    this.puts.push({ key, size: body.length, contentType });
    return Promise.resolve();
  }
}

const MAPPING = `# compiler: R8
# {"id":"com.android.tools.r8.mapping","version":"2.0"}
dev.lcas.jetlagapp.push.PushHandler -> a.b:
# {"id":"sourceFile","fileName":"PushHandler.kt"}
    int count -> a
    1:4:void <init>():10:13 -> <init>
    5:9:void handle(java.lang.String):20:24 -> c
    20:21:void same(java.lang.String):50:50 -> e
    10:12:void log(java.lang.String):7 -> c
    void plain() -> d
dev.lcas.jetlagapp.Util -> a.c:
    3:3:void dev.lcas.jetlagapp.Other.helper():40 -> a
`;

Deno.test("keys follow symbols/{platform}/{nativeBuild}/", () => {
  assertEquals(iosDsymKey("42"), "ios/42/JetLag.app.dSYM.zip");
  assertEquals(androidMappingKey("42"), "android/42/mapping.txt");
});

Deno.test("native build numbers are validated", async () => {
  assertEquals(
    (() => {
      try {
        iosDsymKey("../x");
      } catch (error) {
        return (error as Error).message;
      }
    })(),
    'invalid native build: "../x"',
  );
  const dir = await Deno.makeTempDir();
  await Deno.writeTextFile(`${dir}/m.txt`, "x");
  await assertRejects(() =>
    uploadAndroidSymbols({
      mapping: `${dir}/m.txt`,
      nativeBuild: "1/2",
      store: new RecordingStore(),
    })
  );
});

Deno.test("uploads put the dSYM, the mapping and the native symbols", async () => {
  const dir = await Deno.makeTempDir();
  await Deno.writeFile(`${dir}/JetLag.app.dSYM.zip`, new Uint8Array(5));
  await Deno.writeTextFile(`${dir}/mapping.txt`, MAPPING);
  await Deno.writeFile(`${dir}/native.zip`, new Uint8Array(3));
  const store = new RecordingStore();
  assertEquals(
    await uploadIosSymbols({
      dsymZip: `${dir}/JetLag.app.dSYM.zip`,
      nativeBuild: "7",
      store,
    }),
    ["ios/7/JetLag.app.dSYM.zip"],
  );
  assertEquals(
    await uploadAndroidSymbols({
      mapping: `${dir}/mapping.txt`,
      nativeSymbols: `${dir}/native.zip`,
      nativeBuild: "7",
      store,
    }),
    ["android/7/mapping.txt", "android/7/native-debug-symbols.zip"],
  );
  assertEquals(store.puts.map((p) => p.key), [
    "ios/7/JetLag.app.dSYM.zip",
    "android/7/mapping.txt",
    "android/7/native-debug-symbols.zip",
  ]);
  assertEquals(store.puts[0]!.contentType, "application/zip");
});

Deno.test("a dry run uploads nothing, an empty file is refused", async () => {
  const dir = await Deno.makeTempDir();
  await Deno.writeFile(`${dir}/empty.zip`, new Uint8Array(0));
  await Deno.writeFile(`${dir}/ok.zip`, new Uint8Array(2));
  const store = new RecordingStore();
  await assertRejects(
    () =>
      uploadIosSymbols({
        dsymZip: `${dir}/empty.zip`,
        nativeBuild: "1",
        store,
      }),
    Error,
    "is empty",
  );
  await uploadIosSymbols({
    dsymZip: `${dir}/ok.zip`,
    nativeBuild: "1",
    store,
    dryRun: true,
  });
  assertEquals(store.puts, []);
});

Deno.test("retrace maps names and lines, and expands inlined frames", () => {
  const mapping = parseMapping(MAPPING);
  // Line 6 is the third line of `handle`, which starts at original line 20.
  assertEquals(
    retraceFrame(mapping, { file: "", line: 6, col: 0, fn: "a.b.c" }),
    [{
      generated: "a.b.c:6",
      fn: "dev.lcas.jetlagapp.push.PushHandler.handle",
      file: "PushHandler.kt",
      line: 21,
    }],
  );
  // Line 11 is inlined `log`, with a fixed original line.
  assertEquals(
    retraceFrame(mapping, { file: "", line: 11, col: 0, fn: "a.b.c" })[0]!.fn,
    "dev.lcas.jetlagapp.push.PushHandler.log",
  );
  // An inlined method of another class keeps its own class name.
  assertEquals(
    retraceFrame(mapping, { file: "", line: 3, col: 0, fn: "a.c.a" }),
    [{
      generated: "a.c.a:3",
      fn: "dev.lcas.jetlagapp.Other.helper",
      file: "Other.java",
      line: 40,
    }],
  );
  // A range that maps to one original line maps every line of it there.
  assertEquals(
    retraceFrame(mapping, { file: "", line: 21, col: 0, fn: "a.b.e" })[0]!.line,
    50,
  );
  // No line ranges: the entry without one stands for the method.
  assertEquals(
    retraceFrame(mapping, { file: "", line: 0, col: 0, fn: "a.b.d" })[0]!.fn,
    "dev.lcas.jetlagapp.push.PushHandler.plain",
  );
});

Deno.test("retrace leaves library frames alone and names unknown methods by class", () => {
  const mapping = parseMapping(MAPPING);
  assertEquals(
    retraceFrame(mapping, {
      file: "Looper.java",
      line: 201,
      col: 0,
      fn: "android.os.Looper.loop",
    }),
    [{
      generated: "android.os.Looper.loop:201",
      fn: "android.os.Looper.loop",
      file: "Looper.java",
      line: 201,
    }],
  );
  assertEquals(
    retraceFrame(mapping, { file: "", line: 5, col: 0, fn: "a.b.zz" })[0]!.fn,
    "dev.lcas.jetlagapp.push.PushHandler.zz",
  );
});

Deno.test("reports are read from the admin detail or bare", () => {
  const report = {
    platform: "ios",
    release: { nativeBuild: 9 },
    frames: [],
  };
  assertEquals(reportFromJson(report).release.nativeBuild, 9);
  assertEquals(
    reportFromJson({ fingerprint: "x", sample: report }).platform,
    "ios",
  );
  try {
    reportFromJson({ nope: true });
    throw new Error("should have thrown");
  } catch (error) {
    assertEquals((error as Error).message, "not an error report");
  }
});

Deno.test("atos and dwarfdump output are parsed", () => {
  assertEquals(
    parseAtosLine(
      "closure #1 in PushCenter.start() (in JetLag) (PushCenter.swift:44)",
    ),
    {
      fn: "closure #1 in PushCenter.start()",
      file: "PushCenter.swift",
      line: 44,
    },
  );
  assertEquals(parseAtosLine("main (in JetLag) + 20"), {
    fn: "main",
    file: null,
    line: null,
  });
  assertEquals(parseAtosLine("0x100000a14"), {
    fn: null,
    file: null,
    line: null,
  });
  assertEquals(
    parseDwarfdumpUuids(
      "UUID: 3E1F2A04-1111-2222-3333-444455556666 (arm64) /x/JetLag.app.dSYM/Contents/Resources/DWARF/JetLag\n",
    ),
    [{ uuid: "3E1F2A04111122223333444455556666", arch: "arm64" }],
  );
});

Deno.test("iOS frames are grouped by image and sent to atos with one load address", async () => {
  const calls: string[][] = [];
  const run: Runner = (command, args) => {
    calls.push([command, ...args]);
    if (command === "dwarfdump") {
      return Promise.resolve(
        "UUID: 3E1F2A04-1111-2222-3333-444455556666 (arm64) /d/JetLag\n",
      );
    }
    return Promise.resolve(
      "crash() (in JetLag) (Crash.swift:7)\n" +
        "caller() (in JetLag) (Main.swift:3)\n",
    );
  };
  const frames = await symbolicateReport(
    {
      platform: "ios",
      release: { nativeBuild: 3 },
      frames: [
        {
          image: "JetLag",
          uuid: "3e1f2a04-1111-2222-3333-444455556666",
          offset: 0x10,
        },
        {
          image: "libsystem_kernel.dylib",
          uuid: "AAAAAAAA-1111-2222-3333-444455556666",
          offset: 0x99,
        },
        {
          image: "JetLag",
          uuid: "3E1F2A04-1111-2222-3333-444455556666",
          offset: 0x20,
        },
      ],
    },
    { dsyms: ["/d/JetLag.app.dSYM"] },
    run,
  );
  assertEquals(frames.map(formatFrame), [
    "crash() (Crash.swift:7)",
    "libsystem_kernel.dylib+0x99",
    "caller() (Main.swift:3)",
  ]);
  assertEquals(calls[1], [
    "xcrun",
    "atos",
    "-o",
    "/d/JetLag.app.dSYM",
    "-arch",
    "arm64",
    "-l",
    "0x100000000",
    "0x100000010",
    "0x100000020",
  ]);
});

Deno.test("Android reports resolve JVM frames and leave native frames", async () => {
  const frames = await symbolicateReport(
    {
      platform: "android",
      release: { nativeBuild: 3 },
      frames: [
        { file: "", line: 6, col: 0, fn: "a.b.c" },
        { image: "libfoo.so", uuid: "abcdef0123456789abcd", offset: 0x40 },
      ],
    },
    { mapping: MAPPING },
  );
  assertEquals(frames.map(formatFrame), [
    "dev.lcas.jetlagapp.push.PushHandler.handle (PushHandler.kt:21)",
    "libfoo.so+0x40",
  ]);
});
