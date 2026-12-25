import { assertEquals, assertThrows } from "@std/assert";
import {
  type AllowEntry,
  evaluate,
  type Finding,
  parseAllowlist,
  parseDenoAudit,
  parsePnpmAudit,
} from "./audit.ts";

const DENO_OUTPUT = `╭ domutils: Deeply nested documents overflow the call stack
│ Severity:   moderate
│ Package:    domutils
│ Vulnerable: >=1.3.0 <=4.0.2
╰ Info:       https://github.com/advisories/GHSA-aaaa-bbbb-cccc

╭ domutils: Nested feed items multiply media objects in getFeed()
│ Severity:   high
│ Package:    domutils
│ Vulnerable: >=2.8.0 <=4.0.2
╰ Info:       https://github.com/advisories/GHSA-67qx-9g9r-35qr

Found 2 vulnerabilities
Severity: 0 low, 1 moderate, 1 high, 0 critical
`;

Deno.test("parseDenoAudit reads each advisory box", () => {
  const found = parseDenoAudit(DENO_OUTPUT);
  assertEquals(found.map((f) => [f.id, f.severity, f.package]), [
    ["GHSA-aaaa-bbbb-cccc", "moderate", "domutils"],
    ["GHSA-67qx-9g9r-35qr", "high", "domutils"],
  ]);
});

Deno.test("parseDenoAudit accepts a clean report", () => {
  assertEquals(parseDenoAudit("No known vulnerabilities found\n"), []);
});

Deno.test("parseDenoAudit fails closed when the count and boxes differ", () => {
  assertThrows(
    () => parseDenoAudit("Found 3 vulnerabilities\n"),
    Error,
    "parsed 0 advisories",
  );
  assertThrows(
    () => parseDenoAudit("╭ x\n│ Severity: high\n╰ Info: nothing\n"),
    Error,
    "cannot parse",
  );
});

Deno.test("parsePnpmAudit reads the advisory list", () => {
  const found = parsePnpmAudit(JSON.stringify({
    advisories: {
      "1": {
        id: 1,
        github_advisory_id: "GHSA-xxxx-yyyy-zzzz",
        severity: "critical",
        module_name: "left-pad",
        title: "bad",
      },
    },
  }));
  assertEquals(found, [{
    tool: "pnpm",
    id: "GHSA-xxxx-yyyy-zzzz",
    severity: "critical",
    package: "left-pad",
    title: "bad",
  }]);
  assertEquals(
    parsePnpmAudit(JSON.stringify({ advisories: {} })),
    [],
  );
  assertThrows(() => parsePnpmAudit("{}"), Error, "no advisories");
});

const finding = (over: Partial<Finding>): Finding => ({
  tool: "deno",
  id: "GHSA-1",
  severity: "high",
  package: "p",
  title: "t",
  ...over,
});
const entry = (over: Partial<AllowEntry>): AllowEntry => ({
  id: "GHSA-1",
  tools: ["deno"],
  package: "p",
  reason: "r",
  expires: "2027-01-01",
  ...over,
});
const TODAY = Temporal.PlainDate.from("2026-12-25");

Deno.test("evaluate fails on findings at or above the threshold", () => {
  const r = evaluate(
    [
      finding({ id: "GHSA-1" }),
      finding({ id: "GHSA-2", severity: "critical" }),
      finding({ id: "GHSA-3", severity: "moderate" }),
    ],
    [],
    "high",
    TODAY,
  );
  assertEquals(r.failures.map((f) => f.id), ["GHSA-1", "GHSA-2"]);
  assertEquals(r.below.map((f) => f.id), ["GHSA-3"]);
});

Deno.test("evaluate allows a listed advisory for the listed tool only", () => {
  const entries = [entry({})];
  const denoRun = evaluate([finding({})], entries, "high", TODAY);
  assertEquals(denoRun.failures, []);
  assertEquals(denoRun.allowed.length, 1);
  const pnpmRun = evaluate(
    [finding({ tool: "pnpm" })],
    entries,
    "high",
    TODAY,
  );
  assertEquals(pnpmRun.failures.length, 1);
  assertEquals(pnpmRun.unused, entries);
});

Deno.test("evaluate treats an expired entry as absent and reports it", () => {
  const entries = [entry({ expires: "2026-12-24" })];
  const r = evaluate([finding({})], entries, "high", TODAY);
  assertEquals(r.failures.length, 1);
  assertEquals(r.expired, entries);
  // The expiry day itself still counts.
  const last = evaluate(
    [finding({})],
    [entry({ expires: "2026-12-25" })],
    "high",
    TODAY,
  );
  assertEquals(last.failures, []);
});

Deno.test("parseAllowlist requires a reason, tools and a real date", () => {
  const ok = { entries: [entry({})] };
  assertEquals(parseAllowlist(JSON.stringify(ok)).length, 1);
  for (
    const bad of [
      entry({ reason: " " }),
      entry({ tools: [] }),
      entry({ expires: "2027-02-30" }),
      entry({ expires: "soon" }),
    ]
  ) {
    assertThrows(() => parseAllowlist(JSON.stringify({ entries: [bad] })));
  }
});

Deno.test("the committed allow-list parses", async () => {
  const text = await Deno.readTextFile(
    new URL("../allowlist.json", import.meta.url),
  );
  parseAllowlist(text);
});
