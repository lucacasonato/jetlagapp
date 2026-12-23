// Tests for the native subset lint and the native string generator (05 §15.4).

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { type CatalogDir, loadCatalogDir } from "./catalog.ts";
import { lintCatalog } from "./lint.ts";
import { generateNative, NativeError } from "./native.ts";

const ROOT = new URL("../../../", import.meta.url);

/** A catalog with the required Info.plist messages and extra messages. */
function catalog(extra: Record<string, unknown> = {}): CatalogDir {
  const base: Record<string, string> = {
    "native.app.name": "Jet Lag",
    "native.permission.location": "Location text.",
    "native.permission.camera": "Camera text.",
    "native.permission.microphone": "Microphone text.",
    "native.permission.photoLibrary": "Photo text.",
  };
  const messages = { ...base, ...extra };
  return {
    dir: "messages/en",
    locale: "en",
    entries: Object.entries(messages).map(([key, source], i) => ({
      key,
      source,
      file: "messages/en/native.json",
      area: "native",
      line: i + 2,
    })),
    reviewPath: "messages/en/_review.json",
    review: {},
    diagnostics: [],
  };
}

function nativeProblems(extra: Record<string, unknown>): string[] {
  return lintCatalog(catalog(extra))
    .filter((d) => d.rule === "native")
    .map((d) => `${d.key}: ${d.message}`);
}

Deno.test("native lint accepts the subset", () => {
  assertEquals(
    nativeProblems({
      "native.channel.chat": "Chat",
      "native.run.player": "Hello {$name} and {$other :string}.",
      "native.run.score": "Score {$points :integer}, {$ratio :number}.",
      "native.run.players":
        ".input {$count :integer} .match $count one {{{$count} player in {$game}}} * {{{$count} players in {$game}}}",
    }),
    [],
  );
});

Deno.test("native lint rejects everything outside the subset", () => {
  const problems = nativeProblems({
    "native.bad.duration": "Left: {$d :jl:duration}",
    "native.bad.markup": "Press {#b}this{/b}.",
    "native.bad.select":
      ".input {$role :string} .match $role hider {{Hider}} * {{Seeker}}",
    "native.bad.two":
      ".input {$a :integer} .input {$b :integer} .match $a $b one one {{x}} * * {{y}}",
    "native.bad.nested": ".local $x = {$n :integer} {{{$x}}}",
    "native.bad.percent": "{$p :percent}",
    "native.bad.option": "{$n :number minimumFractionDigits=2}",
    "native.bad.literal": "{|text|}",
    "native.bad.exact": ".input {$n :integer} .match $n 1 {{One}} * {{Many}}",
    "native.bad.other":
      ".input {$n :integer} .match $n one {{One}} other {{Few}} * {{Many}}",
    "native.bad.conflict": "{$n :integer} and {$n :number}",
    "native.bad.sign": "Get 50% off",
  });
  const text = problems.join("\n");
  for (
    const key of [
      "duration",
      "markup",
      "select",
      "two",
      "nested",
      "percent",
      "option",
      "literal",
      "exact",
      "other",
      "conflict",
      "sign",
    ]
  ) {
    assert(
      problems.some((p) => p.startsWith(`native.bad.${key}:`)),
      `native.bad.${key} should fail:\n${text}`,
    );
  }
  assertStringIncludes(text, "Format the value natively");
});

Deno.test("native lint only applies to native.json", () => {
  const other = catalog();
  const diagnostics = lintCatalog({
    ...other,
    entries: [{
      key: "game.lobby.left",
      source: "{$d :jl:duration}",
      file: "messages/en/game.json",
      area: "game",
      line: 2,
    }],
  });
  assertEquals(diagnostics.filter((d) => d.rule === "native"), []);
});

Deno.test("Info.plist messages take no arguments", () => {
  const c = catalog({ "native.permission.camera": "Hi {$name}" });
  assertEquals(
    nativeProblems({ "native.permission.camera": "Hi {$name}" }).length,
    1,
  );
  try {
    generateNative(c);
    assert(false, "should throw");
  } catch (error) {
    assert(error instanceof NativeError);
  }
});

Deno.test("generation fails when an Info.plist message is missing", () => {
  const c = catalog();
  const without = {
    ...c,
    entries: c.entries.filter((e) => e.key !== "native.permission.camera"),
  };
  try {
    generateNative(without);
    assert(false, "should throw");
  } catch (error) {
    assert(error instanceof NativeError);
    assertStringIncludes(error.message, "native.permission.camera");
  }
});

Deno.test("generated files for plain, argument and plural messages", () => {
  const files = generateNative(catalog({
    "native.channel.chat": "Chat",
    "native.run.status": "{$name} is at {$stop}, {$ratio :number}.",
    "native.quote": 'Don\'t say "hi" & <go>',
  }));
  assertStringIncludes(
    files.androidStrings,
    '<string name="native_channel_chat">Chat</string>',
  );
  assertStringIncludes(
    files.androidStrings,
    'Don\\\'t say \\"hi\\" &amp; &lt;go>',
  );
  assertStringIncludes(
    files.androidStrings,
    '<string name="native_run_status">%1$s is at %2$s, %3$f.</string>',
  );
  assertStringIncludes(files.localizable, "%1$@ is at %2$@, %3$f.");
  assertEquals(
    JSON.parse(files.args)["native.run.status"],
    ["name: string", "stop: string", "ratio: number"],
  );
});

Deno.test("plural messages become plural variations and <plurals>", () => {
  const files = generateNative(catalog({
    "native.run.players":
      ".input {$count :integer} .match $count one {{{$count} player in {$game}}} * {{{$count} players in {$game}}}",
  }));
  // The selector is argument 1, the other argument follows.
  assertEquals(JSON.parse(files.args)["native.run.players"], [
    "count: integer",
    "game: string",
  ]);
  const entry = JSON.parse(files.localizable).strings["native.run.players"]
    .localizations.en;
  assertEquals(entry.stringUnit.value, "%#@count@");
  const sub = entry.substitutions.count;
  assertEquals([sub.argNum, sub.formatSpecifier], [1, "lld"]);
  assertEquals(
    sub.variations.plural.one.stringUnit.value,
    "%1$lld player in %2$@",
  );
  assertEquals(
    sub.variations.plural.other.stringUnit.value,
    "%1$lld players in %2$@",
  );
  assertStringIncludes(
    files.androidStrings,
    '<plurals name="native_run_players">\n' +
      '    <item quantity="one">%1$d player in %2$s</item>\n' +
      '    <item quantity="other">%1$d players in %2$s</item>\n' +
      "  </plurals>",
  );
});

Deno.test("Info.plist messages go to InfoPlist.xcstrings only on iOS", () => {
  const files = generateNative(catalog({ "native.channel.chat": "Chat" }));
  const plist = JSON.parse(files.infoPlist).strings;
  assertEquals(Object.keys(plist), [
    "CFBundleDisplayName",
    "NSCameraUsageDescription",
    "NSLocationWhenInUseUsageDescription",
    "NSMicrophoneUsageDescription",
    "NSPhotoLibraryUsageDescription",
  ]);
  assertEquals(Object.keys(JSON.parse(files.localizable).strings), [
    "native.channel.chat",
  ]);
  // Android has every message.
  assertStringIncludes(files.androidStrings, "native_permission_camera");
  assertStringIncludes(files.androidStrings, "native_app_name");
});

Deno.test("review context becomes the String Catalog comment", () => {
  const c = catalog({ "native.channel.chat": "Chat" });
  const files = generateNative({
    ...c,
    review: {
      "native.channel.chat": {
        hash: "0".repeat(64),
        status: "draft",
        context: "Name of the chat channel.",
      },
    },
  });
  assertEquals(
    JSON.parse(files.localizable).strings["native.channel.chat"].comment,
    "Name of the chat channel.",
  );
});

Deno.test("committed native files are up to date with messages/en/native.json", async () => {
  const dir = new URL("messages/en", ROOT).pathname;
  const files = generateNative(await loadCatalogDir(dir));
  const read = (path: string) => Deno.readTextFile(new URL(path, ROOT));
  assertEquals(
    await read("apps/ios/App/App/Localizable.xcstrings"),
    files.localizable,
  );
  assertEquals(
    await read("apps/ios/App/App/InfoPlist.xcstrings"),
    files.infoPlist,
  );
  assertEquals(
    await read("apps/android/app/src/main/res/values/strings.xml"),
    files.androidStrings,
  );
  assertEquals(await read("apps/native/native-args.json"), files.args);
});

Deno.test("Info.plist purpose strings equal the English native messages", async () => {
  const dir = new URL("messages/en", ROOT).pathname;
  const catalog = await loadCatalogDir(dir);
  const plist = await Deno.readTextFile(
    new URL("apps/ios/App/App/Info.plist", ROOT),
  );
  const { INFO_PLIST_KEYS } = await import("./native.ts");
  for (const [key, plistKey] of Object.entries(INFO_PLIST_KEYS)) {
    const expected = catalog.entries.find((e) => e.key === key)?.source;
    const match = plist.match(
      new RegExp(`<key>${plistKey}</key>\\s*<string>([^<]*)</string>`),
    );
    assert(match, `${plistKey} is missing from Info.plist`);
    assertEquals(match[1], expected, plistKey);
  }
});
