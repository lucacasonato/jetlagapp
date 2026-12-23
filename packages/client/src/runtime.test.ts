import { describe, expect, test } from "vitest";
import { ApiProblemError, problemOfResponse } from "./problems.ts";
import { backoffDelay, DEFAULT_BACKOFF, sleep } from "./runtime.ts";
import { fixedRandom, ManualTime, seconds } from "./testing.ts";

describe("backoffDelay", () => {
  const delays = (unit: number) =>
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 40].map((attempt) =>
      backoffDelay(DEFAULT_BACKOFF, attempt, fixedRandom(unit)).toString()
    );

  test("doubles from 0.5 s and stops at 30 s", () => {
    expect(delays(1)).toEqual([
      "PT0.5S",
      "PT1S",
      "PT2S",
      "PT4S",
      "PT8S",
      "PT16S",
      "PT30S",
      "PT30S",
      "PT30S",
      "PT30S",
    ]);
  });

  test("jitter takes it down to half at most", () => {
    expect(delays(0)[0]).toBe("PT0.25S");
    expect(delays(0)[9]).toBe("PT15S");
  });
});

test("sleep waits on the timers and stops when aborted", async () => {
  const time = new ManualTime();
  let done = false;
  const waiting = sleep(time, seconds(5)).then(() => {
    done = true;
  });
  time.advance(seconds(4));
  await Promise.resolve();
  expect(done).toBe(false);
  time.advance(seconds(1));
  await waiting;
  expect(done).toBe(true);

  const abort = new AbortController();
  const stopped = sleep(time, seconds(5), abort.signal);
  abort.abort(new Error("stop"));
  await expect(stopped).rejects.toThrow("stop");
  expect(time.pending).toBe(0);
});

describe("problemOfResponse", () => {
  test("reads the RFC 9457 body and Retry-After", async () => {
    const response = new Response(
      JSON.stringify({
        type: "/problems/rate-limit",
        status: 429,
        code: "rate_limit.exceeded",
        params: { retryAfter: 3 },
        requestId: "r1",
      }),
      {
        status: 429,
        headers: {
          "content-type": "application/problem+json",
          "retry-after": "3",
        },
      },
    );
    const error = await problemOfResponse(response);
    expect(error).toBeInstanceOf(ApiProblemError);
    expect(error.code).toBe("rate_limit.exceeded");
    expect(error.problem.params).toEqual({ retryAfter: 3 });
    expect(error.retryAfter?.toString()).toBe("PT3S");
  });

  test("a body that is not a problem becomes one from the status", async () => {
    const error = await problemOfResponse(
      new Response("<html>bad gateway</html>", { status: 502 }),
    );
    expect(error.code).toBe("server.unavailable");
    expect(error.status).toBe(502);
  });
});
