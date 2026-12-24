import { assert, assertEquals } from "@std/assert";
import { type Json, scrubOtlp } from "./scrub.ts";

const str = (key: string, value: string): Json => ({
  key,
  value: { stringValue: value },
});

/** The shape Deno exports for a `Deno.serve` span, as seen against a collector. */
function payload(attributes: Json[], name = "GET"): Json {
  return {
    resourceSpans: [{
      resource: {
        attributes: [
          str("service.name", "api"),
          str("host.name", "a@b.example"),
        ],
      },
      scopeSpans: [{
        scope: { name: "deno" },
        spans: [{
          traceId: "0af7651916cd43dd8448eb211c80319c",
          spanId: "b7ad6b7169203331",
          name,
          kind: 2,
          attributes,
          events: [{
            name: "exception",
            attributes: [str("exception.message", "bad token=abcdefghijkl")],
          }],
        }],
      }],
    }],
  };
}

type Out = {
  resourceSpans: {
    resource: { attributes: Json[] };
    scopeSpans: {
      spans: {
        name: string;
        attributes: Json[];
        events: { attributes: Json[] }[];
      }[];
    }[];
  }[];
};

const attrs = (out: Json) =>
  Object.fromEntries(
    ((out as Out).resourceSpans[0]!.scopeSpans[0]!.spans[0]!.attributes as {
      key: string;
      value: { stringValue: string };
    }[]).map((a) => [a.key, a.value.stringValue]),
  );

Deno.test("url.query and url.fragment are dropped, url.full and url.path are cleaned", () => {
  const out = scrubOtlp(payload([
    str("http.request.method", "GET"),
    str("url.full", "http://api.example/v1/x?token=SECRET&lat=35.1234567#frag"),
    str("url.scheme", "http"),
    str("url.path", "/v1/join/Ab3dEf6hIj9lMn2pQr5tUv8x"),
    str("url.query", "token=SECRET&lat=35.1234567"),
    str("url.fragment", "access_token=SECRET"),
  ]));
  assertEquals(attrs(out), {
    "http.request.method": "GET",
    "url.full": "http://api.example/v1/x",
    "url.scheme": "http",
    "url.path": "/v1/join/[token]",
  });
});

Deno.test("coordinates keys go, other strings are scrubbed", () => {
  const out = scrubOtlp(payload([
    str("geo.lat", "35.1"),
    str("point.lng", "139.7"),
    str("client.address", "203.0.113.7"),
    str("user.email", "luca@example.com"),
    str("note", "at 35.68123, 139.76"),
    str("http.route", "/games/{gameId}"),
  ]));
  assertEquals(attrs(out), {
    "client.address": "[ip]",
    "user.email": "[email]",
    note: "at [geo]",
    "http.route": "/games/{gameId}",
  });
});

Deno.test("span names, events and array values are scrubbed, resources are left alone", () => {
  const raw = payload([
    {
      key: "list",
      value: {
        arrayValue: {
          values: [{ stringValue: "a@b.example" }, { intValue: "3" }],
        },
      },
    },
  ], "GET /x?token=SECRET123");
  const out = scrubOtlp(raw) as unknown as Out;
  const span = out.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
  assertEquals(span.name, "GET /x");
  assertEquals(
    JSON.stringify(span.attributes[0]),
    '{"key":"list","value":{"arrayValue":{"values":[{"stringValue":"[email]"},{"intValue":"3"}]}}}',
  );
  assert(!JSON.stringify(span.events).includes("abcdefghijkl"));
  // Resource attributes are ours and are not touched.
  assert(
    JSON.stringify(out.resourceSpans[0]!.resource).includes("a@b.example"),
  );
});

Deno.test("ids, kinds and numbers pass through unchanged", () => {
  const raw = payload([str("a", "b")]);
  const out = scrubOtlp(raw) as unknown as Out;
  const span = out.resourceSpans[0]!.scopeSpans[0]!
    .spans[0]! as unknown as Record<string, unknown>;
  assertEquals(span["traceId"], "0af7651916cd43dd8448eb211c80319c");
  assertEquals(span["spanId"], "b7ad6b7169203331");
  assertEquals(span["kind"], 2);
});
