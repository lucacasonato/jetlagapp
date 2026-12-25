// Native symbols (05 §9.4): upload of dSYMs and R8 mappings by the store
// release workflow, and offline symbolication of native crash reports.
//
// The spec resolves native stacks offline on demand, because native crashes
// are rare and that keeps Xcode tooling off Railway. So the api stores native
// reports unresolved and an admin runs `symbolicate resolve` on a machine with
// Xcode (iOS, `atos`) or nothing extra (Android, R8 mapping applied here).
import type { SymbolStore } from "./upload.ts";

const BUILD = /^[0-9]{1,9}$/;

function checkBuild(nativeBuild: string): string {
  if (!BUILD.test(nativeBuild)) {
    throw new Error(`invalid native build: ${JSON.stringify(nativeBuild)}`);
  }
  return nativeBuild;
}

/** Where the store-release lane puts each file (`symbols/{platform}/{nativeBuild}/`). */
export const iosDsymKey = (nativeBuild: string): string =>
  `ios/${checkBuild(nativeBuild)}/JetLag.app.dSYM.zip`;
export const androidMappingKey = (nativeBuild: string): string =>
  `android/${checkBuild(nativeBuild)}/mapping.txt`;
export const androidNativeSymbolsKey = (nativeBuild: string): string =>
  `android/${checkBuild(nativeBuild)}/native-debug-symbols.zip`;

/** Reads files back from the bucket. */
export interface SymbolSource {
  /** `null` if there is no such key. */
  get(key: string): Promise<Uint8Array | null>;
}

export interface NativeUpload {
  nativeBuild: string;
  store: SymbolStore;
  dryRun?: boolean;
}

async function putFile(
  options: NativeUpload,
  key: string,
  path: string,
  contentType: string,
): Promise<string> {
  const bytes = await Deno.readFile(path);
  if (bytes.length === 0) throw new Error(`${path} is empty`);
  if (options.dryRun !== true) await options.store.put(key, bytes, contentType);
  return key;
}

/** Uploads the dSYM archive Fastlane writes (`JetLag.app.dSYM.zip`). */
export function uploadIosSymbols(
  options: NativeUpload & { dsymZip: string },
): Promise<string[]> {
  return putFile(
    options,
    iosDsymKey(options.nativeBuild),
    options.dsymZip,
    "application/zip",
  ).then((key) => [key]);
}

/** Uploads `mapping.txt` and, if there is one, the native debug symbols zip. */
export async function uploadAndroidSymbols(
  options: NativeUpload & { mapping: string; nativeSymbols?: string },
): Promise<string[]> {
  const keys = [
    await putFile(
      options,
      androidMappingKey(options.nativeBuild),
      options.mapping,
      "text/plain",
    ),
  ];
  if (options.nativeSymbols !== undefined) {
    keys.push(
      await putFile(
        options,
        androidNativeSymbolsKey(options.nativeBuild),
        options.nativeSymbols,
        "application/zip",
      ),
    );
  }
  return keys;
}

// ---- Reports ----

/** The parts of a stored report that symbolication reads. */
export interface NativeFrame {
  image: string;
  uuid: string;
  offset: number;
}
export interface JvmFrame {
  file: string;
  line: number;
  col: number;
  fn?: string;
}
export interface ReportToResolve {
  platform: "ios" | "android" | "web";
  release: { nativeBuild: number };
  frames: (NativeFrame | JvmFrame)[];
}

/**
 * Takes a report as `GET /admin/errors/{fingerprint}` returns it (the report
 * is under `sample`), or a bare report.
 */
export function reportFromJson(value: unknown): ReportToResolve {
  const object = value as { sample?: unknown } | null;
  const report = (object !== null && typeof object === "object" &&
      "sample" in object
    ? object.sample
    : value) as ReportToResolve | undefined;
  if (
    report === undefined || report === null || !Array.isArray(report.frames) ||
    typeof report.release?.nativeBuild !== "number"
  ) {
    throw new Error("not an error report");
  }
  return report;
}

export interface ResolvedNativeFrame {
  /** What the report had, such as `JetLag+0x1a2b4` or `a.b.c:12`. */
  generated: string;
  /** Function, `null` when it could not be resolved. */
  fn: string | null;
  file: string | null;
  line: number | null;
}

// ---- R8 mapping ----

interface MappedMethod {
  obfuscated: string;
  original: string;
  /** Class that held the method before inlining, if not the mapped class. */
  originalClass: string | undefined;
  /** Range of obfuscated lines, `null` when the entry has none. */
  range: [number, number] | null;
  /** First original line of the range. */
  originalStart: number | null;
  /** Original lines are fixed (inlined frames keep the call site line). */
  fixedOriginal: boolean;
}

interface MappedClass {
  original: string;
  /** From the `sourceFile` metadata line R8 writes under the class. */
  sourceFile?: string;
  methods: MappedMethod[];
}

/** By obfuscated class name. */
export type Mapping = Map<string, MappedClass> & {
  /** Source file names by original class name, for inlined frames. */
  sourceFiles?: Map<string, string>;
};

const CLASS_LINE = /^(\S.*?) -> (\S+):$/;
const METHOD_LINE =
  /^\s+(?:(\d+):(\d+):)?(?:[^\s(]+ )?([^\s(]+)\([^)]*\)(?::(\d+)(?::(\d+))?)? -> (\S+)$/;

/** Parses `mapping.txt`. Fields, comments and R8 metadata lines are skipped. */
export function parseMapping(text: string): Mapping {
  const classes: Mapping = new Map();
  const sourceFiles = new Map<string, string>();
  classes.sourceFiles = sourceFiles;
  let current: MappedClass | undefined;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const meta = /^\s*# \{"id":"sourceFile","fileName":"([^"]+)"\}/.exec(line);
    if (meta !== null && current !== undefined) {
      current.sourceFile = meta[1]!;
      sourceFiles.set(current.original, meta[1]!);
      continue;
    }
    if (line.startsWith("#")) continue;
    const cls = CLASS_LINE.exec(line);
    if (cls !== null) {
      current = { original: cls[1]!, methods: [] };
      classes.set(cls[2]!, current);
      continue;
    }
    if (current === undefined || !line.includes("(")) continue;
    const m = METHOD_LINE.exec(line);
    if (m === null) continue;
    const name = m[3]!;
    const dot = name.lastIndexOf(".");
    const start = m[1] === undefined ? null : Number(m[1]);
    const end = m[2] === undefined ? null : Number(m[2]);
    current.methods.push({
      obfuscated: m[6]!,
      original: dot < 0 ? name : name.slice(dot + 1),
      originalClass: dot < 0 ? undefined : name.slice(0, dot),
      range: start === null || end === null ? null : [start, end],
      originalStart: m[4] === undefined ? null : Number(m[4]),
      // A single original line (`:40` or `:40:40`) stands for the whole range.
      fixedOriginal: m[4] !== undefined && start !== null &&
        (m[5] === undefined || m[5] === m[4]),
    });
  }
  return classes;
}

function simpleFile(className: string, mapping?: Mapping): string {
  const known = mapping?.sourceFiles?.get(className);
  if (known !== undefined) return known;
  const outer = className.split(".").at(-1)!.split("$")[0]!;
  return `${outer}.java`;
}

/**
 * Maps one JVM frame (`fn` is `obfuscated.Class.method`) to the original
 * frames. Inlining gives several, innermost first. Unmapped frames come back
 * unchanged, because library classes are not obfuscated.
 */
export function retraceFrame(
  mapping: Mapping,
  frame: JvmFrame,
): ResolvedNativeFrame[] {
  const generated = `${frame.fn ?? "?"}:${frame.line}`;
  const fn = frame.fn ?? "";
  const dot = fn.lastIndexOf(".");
  const unchanged: ResolvedNativeFrame = {
    generated,
    fn: fn === "" ? null : fn,
    file: frame.file === "" ? null : frame.file,
    line: frame.line > 0 ? frame.line : null,
  };
  if (dot < 0) return [unchanged];
  const cls = mapping.get(fn.slice(0, dot));
  if (cls === undefined) return [unchanged];
  const name = fn.slice(dot + 1);
  const candidates = cls.methods.filter((m) => m.obfuscated === name);
  const hits = candidates.filter((m) =>
    m.range !== null && frame.line >= m.range[0] && frame.line <= m.range[1]
  );
  // Without a line that matches a range, the entries with no range stand for
  // the method; failing that, the first one.
  const noRange = candidates.filter((m) => m.range === null);
  const chosen = hits.length > 0
    ? hits
    : noRange.length > 0
    ? noRange.slice(0, 1)
    : candidates.slice(0, 1);
  if (chosen.length === 0) {
    return [{
      ...unchanged,
      fn: `${cls.original}.${name}`,
      file: simpleFile(cls.original, mapping),
    }];
  }
  return chosen.map((m) => {
    const owner = m.originalClass ?? cls.original;
    let line: number | null = null;
    if (m.range !== null && m.originalStart !== null) {
      line = m.fixedOriginal
        ? m.originalStart
        : m.originalStart + (frame.line - m.range[0]);
    } else if (frame.line > 0) line = frame.line;
    return {
      generated,
      fn: `${owner}.${m.original}`,
      file: simpleFile(owner, mapping),
      line,
    };
  });
}

// ---- iOS (atos) ----

export type Runner = (command: string, args: string[]) => Promise<string>;

export const runCommand: Runner = async (command, args) => {
  const output = await new Deno.Command(command, {
    args,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) {
    throw new Error(
      `${command} ${args[0] ?? ""} failed: ${
        new TextDecoder().decode(output.stderr).slice(0, 300)
      }`,
    );
  }
  return new TextDecoder().decode(output.stdout);
};

const normalizeUuid = (uuid: string): string =>
  uuid.replaceAll("-", "").toUpperCase();

/** `UUID: 1234-… (arm64) /path/to/dSYM/…/JetLag` lines of `dwarfdump --uuid`. */
export function parseDwarfdumpUuids(
  output: string,
): { uuid: string; arch: string }[] {
  const found: { uuid: string; arch: string }[] = [];
  for (const line of output.split("\n")) {
    const m = /^UUID: ([0-9A-Fa-f-]{32,36}) \(([\w-]+)\)/.exec(line);
    if (m !== null) found.push({ uuid: normalizeUuid(m[1]!), arch: m[2]! });
  }
  return found;
}

/** `fn (in JetLag) (File.swift:12)`, or `fn (in JetLag) + 20`, or the bare address. */
export function parseAtosLine(line: string): Omit<
  ResolvedNativeFrame,
  "generated"
> {
  const located = /^(.*) \(in [^)]*\) \((.+):(\d+)\)$/.exec(line);
  if (located !== null) {
    return {
      fn: located[1]!,
      file: located[2]!,
      line: Number(located[3]),
    };
  }
  const bare = /^(.*) \(in [^)]*\)(?: \+ \d+)?$/.exec(line);
  if (bare !== null) return { fn: bare[1]!, file: null, line: null };
  return { fn: null, file: null, line: null };
}

/** Any address works as the load address, since offsets are relative to it. */
const LOAD_ADDRESS = 0x1_0000_0000n;

/**
 * Resolves iOS frames against one or more dSYM bundles. Frames of images the
 * dSYMs don't cover (system libraries) stay unresolved.
 */
export async function symbolicateIos(
  frames: NativeFrame[],
  dsyms: string[],
  run: Runner = runCommand,
): Promise<ResolvedNativeFrame[]> {
  const known = new Map<string, { dsym: string; arch: string }>();
  for (const dsym of dsyms) {
    const output = await run("dwarfdump", ["--uuid", dsym]);
    for (const { uuid, arch } of parseDwarfdumpUuids(output)) {
      known.set(uuid, { dsym, arch });
    }
  }
  const out: ResolvedNativeFrame[] = frames.map((f) => ({
    generated: `${f.image}+0x${f.offset.toString(16)}`,
    fn: null,
    file: null,
    line: null,
  }));
  const groups = new Map<string, number[]>();
  frames.forEach((frame, i) => {
    const key = normalizeUuid(frame.uuid);
    if (known.has(key)) groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const [uuid, indexes] of groups) {
    const { dsym, arch } = known.get(uuid)!;
    const addresses = indexes.map((i) =>
      `0x${(LOAD_ADDRESS + BigInt(frames[i]!.offset)).toString(16)}`
    );
    const output = await run("xcrun", [
      "atos",
      "-o",
      dsym,
      "-arch",
      arch,
      "-l",
      `0x${LOAD_ADDRESS.toString(16)}`,
      ...addresses,
    ]);
    const lines = output.split("\n").filter((l) => l !== "");
    indexes.forEach((frameIndex, n) => {
      const line = lines[n];
      if (line === undefined) return;
      const parsed = parseAtosLine(line);
      // `atos` echoes the address when it has nothing better.
      if (parsed.fn !== null) {
        out[frameIndex] = { ...out[frameIndex]!, ...parsed };
      }
    });
  }
  return out;
}

export interface Symbols {
  /** dSYM bundle paths (iOS). */
  dsyms?: string[];
  /** `mapping.txt` text (Android). */
  mapping?: string;
}

export function symbolicateReport(
  report: ReportToResolve,
  symbols: Symbols,
  run: Runner = runCommand,
): Promise<ResolvedNativeFrame[]> {
  if (report.platform === "ios") {
    const native = report.frames.filter((f): f is NativeFrame => "image" in f);
    return symbolicateIos(native, symbols.dsyms ?? [], run);
  }
  if (report.platform === "android") {
    const mapping = parseMapping(symbols.mapping ?? "");
    return Promise.resolve(
      report.frames.flatMap((frame): ResolvedNativeFrame[] =>
        "image" in frame
          ? [{
            generated: `${frame.image}+0x${frame.offset.toString(16)}`,
            fn: null,
            file: null,
            line: null,
          }]
          : retraceFrame(mapping, frame)
      ),
    );
  }
  return Promise.reject(new Error("web reports are resolved by the api"));
}

export function formatFrame(frame: ResolvedNativeFrame): string {
  if (frame.fn === null) return frame.generated;
  const where = frame.file === null
    ? ""
    : ` (${frame.file}${frame.line === null ? "" : `:${frame.line}`})`;
  return `${frame.fn}${where}`;
}

// ---- Fetching from the bucket ----

/** Downloads the symbols of one build into `dir` and returns what to resolve with. */
export async function fetchSymbols(
  report: ReportToResolve,
  source: SymbolSource,
  dir: string,
  run: Runner = runCommand,
): Promise<Symbols> {
  const build = String(report.release.nativeBuild);
  if (report.platform === "ios") {
    const zip = await source.get(iosDsymKey(build));
    if (zip === null) throw new Error(`no dSYM for build ${build}`);
    await Deno.writeFile(`${dir}/dsym.zip`, zip);
    await run("ditto", ["-x", "-k", `${dir}/dsym.zip`, `${dir}/dsym`]);
    const dsyms: string[] = [];
    for await (const entry of Deno.readDir(`${dir}/dsym`)) {
      if (entry.name.endsWith(".dSYM")) dsyms.push(`${dir}/dsym/${entry.name}`);
    }
    return { dsyms };
  }
  const mapping = await source.get(androidMappingKey(build));
  if (mapping === null) throw new Error(`no mapping for build ${build}`);
  return { mapping: new TextDecoder().decode(mapping) };
}
