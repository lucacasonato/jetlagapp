import { fuzzCases } from "@jetlag/api/scrub-fuzz";
import { describe, expect, test } from "vitest";
import {
  ErrorReporter,
  type ErrorReporterOptions,
  type EventTargetLike,
  MAX_QUEUED,
  parseStack,
  type ReportStorage,
  uuidv7,
} from "./errors.ts";

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");

class FakeTarget implements EventTargetLike {
  listeners = new Map<string, Set<(event: never) => void>>();
  addEventListener(type: string, listener: (event: never) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: never) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  fire(type: string, event: object) {
    for (const l of this.listeners.get(type) ?? []) l(event as never);
  }
  count(): number {
    return [...this.listeners.values()].reduce((n, s) => n + s.size, 0);
  }
}

interface Sent {
  headers: Record<string, string>;
  body: { deviceId: string; reports: Record<string, unknown>[] };
  keepalive: boolean | undefined;
}

function setup(
  options: {
    statuses?: (number | "offline")[];
    storage?: ReportStorage;
    sensitiveTerms?: () => readonly string[];
  } = {},
) {
  const sent: Sent[] = [];
  const timers: (() => void)[] = [];
  const statuses = [...(options.statuses ?? [])];
  const reporter = new ErrorReporter(
    {
      endpoint: "https://api.example/v1/telemetry/errors",
      deviceId: "device-0001",
      release: {
        bundleId: "web-abc123",
        nativeBuild: 0,
        bridge: { major: 1, minor: 0 },
      },
      platform: "web",
      os: "Android 15",
      modelClass: "phone",
      now: () => NOW,
      route: () => "/games/01HZX3G7K9ABCDEFGHJKMNPQRS/map?x=1",
      schedule: (run) => {
        timers.push(run);
        return () => {
          const i = timers.indexOf(run);
          if (i >= 0) timers.splice(i, 1);
        };
      },
      fetch: (_url, init) => {
        const status = statuses.shift() ?? 202;
        if (status === "offline") {
          return Promise.reject(new TypeError("offline"));
        }
        sent.push({
          headers: init?.headers as Record<string, string>,
          body: JSON.parse(String(init?.body)),
          keepalive: init?.keepalive,
        });
        return Promise.resolve(new Response(null, { status }));
      },
      ...(options.storage === undefined ? {} : { storage: options.storage }),
      ...(options.sensitiveTerms === undefined
        ? {}
        : { sensitiveTerms: options.sensitiveTerms }),
    } satisfies ErrorReporterOptions,
  );
  return { reporter, sent, timers };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("parseStack", () => {
  test("reads V8 and Gecko frames", () => {
    expect(
      parseStack(
        [
          "TypeError: x",
          "    at handle (https://app.example/assets/index-ab.js:1:2345)",
          "    at https://app.example/assets/index-ab.js:3:4",
          "run@https://app.example/assets/chunk-cd.js:5:6",
        ].join("\n"),
      ),
    ).toEqual([
      {
        file: "https://app.example/assets/index-ab.js",
        line: 1,
        col: 2345,
        fn: "handle",
      },
      { file: "https://app.example/assets/index-ab.js", line: 3, col: 4 },
      {
        file: "https://app.example/assets/chunk-cd.js",
        line: 5,
        col: 6,
        fn: "run",
      },
    ]);
  });
});

test("uuidv7 has the version and variant bits and carries the time", () => {
  const id = uuidv7(NOW);
  expect(id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  const ms = parseInt(id.replaceAll("-", "").slice(0, 12), 16);
  expect(ms).toBe(NOW.epochMilliseconds);
});

describe("capture", () => {
  test("window errors and rejections are reported", async () => {
    const { reporter, sent } = setup();
    const target = new FakeTarget();
    reporter.install(target);
    const error = new TypeError("boom");
    error.stack = "TypeError: boom\n    at f (https://app.example/a.js:1:2)";
    target.fire("error", { error });
    target.fire("unhandledrejection", { reason: new RangeError("late") });
    await settle();
    expect(reporter.pending.map((r) => [r["kind"], r["name"]])).toEqual([
      ["js_error", "TypeError"],
      ["unhandled_rejection", "RangeError"],
    ]);
    await reporter.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.keepalive).toBe(true);
    expect(sent[0]!.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[0]!.body.deviceId).toBe("device-0001");
    expect(sent[0]!.body.reports[0]).toMatchObject({
      occurredAt: "2026-12-23T10:00:00.000Z",
      frames: [{ file: "https://app.example/a.js", line: 1, col: 2, fn: "f" }],
      route: "/games/:id/map",
      count: 1,
    });
    expect(reporter.pending).toHaveLength(0);
  });

  test("a rejection with a non-error reason is reported", async () => {
    const { reporter } = setup();
    reporter.report("just a string", { kind: "unhandled_rejection" });
    await settle();
    expect(reporter.pending[0]).toMatchObject({
      name: "Error",
      message: "just a string",
    });
  });

  test("script errors without an error object keep their location", async () => {
    const { reporter } = setup();
    const target = new FakeTarget();
    reporter.install(target);
    target.fire("error", {
      message: "Script error.",
      filename: "https://cdn.example/x.js?sig=abcdef",
      lineno: 3,
      colno: 9,
    });
    await settle();
    expect(reporter.pending[0]!["frames"]).toEqual([
      { file: "https://cdn.example/x.js", line: 3, col: 9 },
    ]);
  });

  test("uninstall removes every listener", () => {
    const { reporter } = setup();
    const target = new FakeTarget();
    const off = reporter.install(target);
    expect(target.count()).toBe(3);
    off();
    expect(target.count()).toBe(0);
  });

  test("repeats are merged into one report with a count", async () => {
    const { reporter } = setup();
    for (let i = 0; i < 3; i++) reporter.report(new Error("same"));
    await settle();
    expect(reporter.pending).toHaveLength(1);
    expect(reporter.pending[0]!.count).toBe(3);
  });

  test("breadcrumbs keep event names only, 20 at most", async () => {
    const { reporter } = setup();
    for (let i = 0; i < 25; i++) reporter.addBreadcrumb(`step.${i}`);
    reporter.addBreadcrumb("Shinjuku Gyoen");
    reporter.addBreadcrumb("a@b.example");
    reporter.report(new Error("x"));
    await settle();
    const crumbs = reporter.pending[0]!.breadcrumbs;
    expect(crumbs).toHaveLength(20);
    expect(crumbs.at(-1)).toBe("step.24");
  });
});

describe("scrubbing before sending", () => {
  test("messages, urls and station names are scrubbed", async () => {
    const { reporter } = setup({ sensitiveTerms: () => ["Shinjuku Gyoen"] });
    const error = new Error(
      "no station Shinjuku Gyoen at 35.68123,139.76 for luca@example.com token=abcdefghijkl",
    );
    error.stack = "Error\n    at f (https://app.example/a.js?t=1#x:1:2)";
    reporter.report(error);
    await settle();
    const text = JSON.stringify(reporter.pending);
    for (
      const secret of [
        "Shinjuku",
        "35.68123",
        "139.76",
        "luca@example.com",
        "abcdefghijkl",
        "t=1",
      ]
    ) expect(text).not.toContain(secret);
  });

  test("the fuzzer corpus does not survive a report", async () => {
    const names = ["Shinjuku Gyoen", "Tokyo Tower", "Meiji Jingu"];
    const { reporter } = setup({ sensitiveTerms: () => names });
    const cases = fuzzCases(21, 40, names);
    for (const c of cases) reporter.report(new Error(c.text));
    await settle();
    const text = JSON.stringify(reporter.pending);
    for (const c of cases) {
      for (const secret of c.secrets) {
        expect(text, c.text).not.toContain(JSON.stringify(secret).slice(1, -1));
      }
    }
  });
});

describe("sending", () => {
  test("a flush is scheduled 10 s after the first report", async () => {
    const { reporter, sent, timers } = setup();
    reporter.report(new Error("x"));
    await settle();
    expect(timers).toHaveLength(1);
    timers[0]!();
    await settle();
    expect(sent).toHaveLength(1);
  });

  test("offline keeps reports and the next flush sends them", async () => {
    const { reporter, sent, timers } = setup({ statuses: ["offline"] });
    reporter.report(new Error("x"));
    await settle();
    await reporter.flush();
    expect(sent).toHaveLength(0);
    expect(reporter.pending).toHaveLength(1);
    expect(timers).toHaveLength(1);
    await reporter.flush();
    expect(sent).toHaveLength(1);
    expect(reporter.pending).toHaveLength(0);
  });

  test("429 and 5xx keep reports, other 4xx drop them", async () => {
    const { reporter } = setup({ statuses: [429, 503, 422] });
    reporter.report(new Error("x"));
    await settle();
    await reporter.flush();
    expect(reporter.pending).toHaveLength(1);
    await reporter.flush();
    expect(reporter.pending).toHaveLength(1);
    await reporter.flush();
    expect(reporter.pending).toHaveLength(0);
  });

  test("batches hold 20 reports", async () => {
    const { reporter, sent } = setup();
    for (let i = 0; i < 30; i++) reporter.report(new Error(`distinct ${i}`));
    await settle();
    await reporter.flush();
    expect(sent.map((s) => s.body.reports.length)).toEqual([20, 10]);
  });

  test("at most 50 reports are kept, the oldest are dropped", async () => {
    const { reporter } = setup({ statuses: Array(10).fill("offline") });
    for (let i = 0; i < 60; i++) reporter.report(new Error(`distinct ${i}`));
    await settle();
    expect(reporter.pending).toHaveLength(MAX_QUEUED);
    expect(reporter.pending[0]!.message).toBe("distinct 10");
  });

  test("unsent reports survive through the storage", async () => {
    let saved: unknown[] = [];
    const storage: ReportStorage = {
      load: () => Promise.resolve(saved as never),
      save: (reports) => {
        saved = JSON.parse(JSON.stringify(reports));
        return Promise.resolve();
      },
    };
    const first = setup({ statuses: ["offline"], storage });
    first.reporter.report(new Error("kept"));
    await settle();
    await first.reporter.flush();
    expect(saved).toHaveLength(1);

    const second = setup({ storage });
    await second.reporter.flush();
    expect(second.sent[0]!.body.reports[0]).toMatchObject({ message: "kept" });
    expect(saved).toHaveLength(0);
  });
});
