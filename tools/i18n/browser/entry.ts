// Browser run of the golden suite. Serve the repo with Vite and open
// `/tools/i18n/browser/index.html` (add `?polyfill=1` to force the Temporal
// polyfill). The result is written to `#result` as JSON and `document.title`
// becomes `pass` or `fail`.

const force = new URLSearchParams(location.search).get("polyfill") === "1";

// Temporal must exist before @jetlag/time loads, so everything else is
// imported afterwards.
const { loadTemporal } = await import("../../../packages/time/src/polyfill.ts");
const temporal = await loadTemporal({ force });

const [{ formatReference }, catalog, golden, compiled, { goldenCases }] =
  await Promise.all([
    import("../../../packages/i18n/src/reference.ts"),
    import("../fixtures/sample.en.json"),
    import("../fixtures/golden.json"),
    import("../fixtures/sample.generated.ts"),
    import("../fixtures/cases.ts"),
  ]);

type Message = (args: unknown, ctx: unknown) => string;
const messages = compiled as unknown as Record<string, Message>;
const sources = catalog.default as Record<string, string>;
const expected = golden.default as Record<string, string>;

const mismatches: { id: string; compiled: string; reference: string }[] = [];
let goldenDiffers = 0;
const cases = goldenCases();
for (const { id, key, args, ctx } of cases) {
  const name = key.replace(/[^A-Za-z0-9_$]/g, "_");
  const actual = messages[name]!(args, ctx);
  const reference = formatReference(sources[key]!, args, ctx);
  if (actual !== reference) {
    mismatches.push({ id, compiled: actual, reference });
  }
  if (reference !== expected[id]) goldenDiffers++;
}

// Deno type-checks this file without the DOM lib.
const doc = (globalThis as unknown as {
  document: {
    title: string;
    getElementById(id: string): { textContent: string | null } | null;
  };
}).document;

const result = {
  temporal,
  userAgent: navigator.userAgent,
  cases: cases.length,
  // Compiled output differs from the reference runtime in this browser.
  mismatches: mismatches.slice(0, 10),
  mismatchCount: mismatches.length,
  // Reference output differs from the Deno golden file (Intl data).
  goldenDiffers,
};
doc.getElementById("result")!.textContent = JSON.stringify(
  result,
  null,
  2,
);
doc.title = mismatches.length === 0 ? "pass" : "fail";
