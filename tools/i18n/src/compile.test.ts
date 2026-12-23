import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { CatalogError, compileCatalog } from "./compile.ts";

const OPTIONS = { runtimeModule: "@jetlag/i18n", sourceName: "test.json" };

function compile(catalog: Record<string, unknown>): string {
  return compileCatalog(catalog, OPTIONS);
}

function problems(catalog: Record<string, unknown>): string[] {
  const error = assertThrows(() => compile(catalog), CatalogError);
  return error.problems.map((p) => `${p.key}: ${p.message}`);
}

Deno.test("types arguments from the functions that use them", () => {
  const out = compile({
    "a.duration": "{$d :jl:duration}",
    "a.distance": "{$d :jl:distance}",
    "a.when": "{$t :jl:datetime}",
    "a.plain": "{$x}",
    "a.count":
      ".input {$n :integer} .match $n one {{{$n} item}} * {{{$n} items}}",
    "a.kind": ".input {$k :string} .match $k yes {{Yes}} no {{No}} * {{Other}}",
  });
  assertStringIncludes(out, '"a.duration": { readonly d: Temporal.Duration }');
  assertStringIncludes(out, '"a.distance": { readonly d: DistanceOperand }');
  assertStringIncludes(out, '"a.when": { readonly t: DateTimeOperand }');
  assertStringIncludes(out, '"a.plain": { readonly x: MsgParam }');
  assertStringIncludes(out, '"a.count": { readonly n: number | bigint }');
  assertStringIncludes(out, '"a.kind": { readonly k: "yes" | "no" }');
});

Deno.test("only messages with markup get a parts function", () => {
  const out = compile({ "a.plain": "Hi", "a.rich": "{#b}Hi{/b}" });
  assert(!out.includes("a_plain$parts"));
  assertStringIncludes(out, "export const a_rich$parts =");
  assertStringIncludes(out, "type MsgParts");
});

Deno.test("imports only what the messages use", () => {
  const out = compile({ "a.plain": "Hi" });
  assertStringIncludes(
    out,
    "import { Out, plain, type FormatContext, type Msg }",
  );
  assert(!out.includes("pick"));
});

Deno.test("skips $schema and keeps catalog order", () => {
  const out = compile({ "$schema": "x.json", "b.one": "1", "a.two": "2" });
  assert(out.indexOf("b_one") < out.indexOf("a_two"));
  assert(!out.includes("schema"));
});

Deno.test("reports syntax and data-model errors with the key", () => {
  const found = problems({
    "ok": "fine",
    "syntax": "{$x",
    "nofallback": ".input {$n :integer} .match $n one {{One}}",
    "notstring": 3,
  });
  assertEquals(found.length, 3);
  assert(found.some((p) => p.startsWith("syntax: ")));
  assert(found.some((p) => p.startsWith("nofallback: ")));
  assert(found.includes("notstring: message must be a string"));
});

Deno.test("rejects unknown functions, options and bad option values", () => {
  assertEquals(problems({ "a": "{$x :date}" }), ["a: unknown function :date"]);
  assertEquals(problems({ "a": "{$x :jl:duration speed=fast}" }), [
    "a: unknown option speed for :jl:duration",
  ]);
  assertEquals(problems({ "a": "{$x :jl:duration style=huge}" }), [
    'a: option style must be one of long, short, narrow, digital, not "huge"',
  ]);
  assertEquals(problems({ "a": "{$x :number minimumFractionDigits=-1}" }), [
    'a: option minimumFractionDigits must be a non-negative integer, not "-1"',
  ]);
  assertEquals(problems({ "a": "{$x :number select=$s}" }), [
    "a: option select must be a literal",
  ]);
  assertEquals(problems({ "a": "{$x :string u:dir=rtl}" }), [
    "a: option u:dir is not supported",
  ]);
});

Deno.test("rejects selectors that can't select", () => {
  assertEquals(
    problems({ "a": ".input {$d :jl:duration} .match $d * {{x}}" }),
    ["a: :jl:duration can't be used as a selector"],
  );
});

Deno.test("rejects a variable used as two different types", () => {
  assertEquals(problems({ "a": "{$x :jl:duration} {$x :integer}" }), [
    "a: $x is used as both duration and number",
  ]);
});

Deno.test("rejects dotted variable names", () => {
  assertEquals(problems({ "a": "{$user.name}" }), [
    "a: $user.name: dotted variable names are not supported",
  ]);
});

Deno.test("rejects export name clashes and reserved names", () => {
  assertEquals(problems({ "a.b": "1", "a_b": "2" }), [
    'a_b: key and "a.b" both map to a_b',
  ]);
  assertEquals(problems({ "delete": "1", "Out": "2" }), [
    "delete: key maps to the reserved name delete",
    "Out: key maps to the reserved name Out",
  ]);
});

Deno.test("an empty catalog compiles", () => {
  assertStringIncludes(
    compile({}),
    "export type MessageKey = keyof MessageArgs;",
  );
});
