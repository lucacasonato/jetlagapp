import { describe, expect, test } from "vitest";
import {
  GEO_KEY,
  isEventName,
  scrubRoute,
  scrubText,
  scrubUrl,
  scrubValue,
} from "./scrub.ts";
import { fuzzCases, mixedCases } from "./scrub-fuzz.ts";

describe("scrubText", () => {
  test("drops query strings and fragments from URLs", () => {
    expect(
      scrubText("GET https://app.example/games/map?token=abc&x=1#top failed"),
    )
      .toBe("GET https://app.example/games/map failed");
    expect(scrubText("see /join?code=123456 now")).toBe("see /join now");
  });

  test("drops credentials from URLs", () => {
    expect(scrubText("https://user:secret@host.example/a")).toBe(
      "https://host.example/a",
    );
  });

  test("replaces tokens", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c3JfMSJ9.c2lnbmF0dXJlLWJ5dGVz";
    expect(scrubText(`bad ${jwt}`)).toBe("bad [token]");
    expect(scrubText("Authorization: Bearer abc123def456")).not.toContain(
      "abc123def456",
    );
    expect(scrubText("token=abcdef")).toBe("token=[redacted]");
  });

  test("removes user names from home directory paths", () => {
    expect(scrubText("at /Users/ada/Library/Caches/x.swift:3")).toBe(
      "at /Users/[user]/Library/Caches/x.swift:3",
    );
    expect(scrubText("open /home/ada.l/app/lib.so failed")).toBe(
      "open /home/[user]/app/lib.so failed",
    );
    expect(scrubText("C:\\Users\\ada\\x.dll")).toBe("C:\\Users\\[user]\\x.dll");
    expect(scrubText("/data/user/0/dev.lcas.jetlagapp/files/a")).toBe(
      "/data/user/0/dev.lcas.jetlagapp/files/a",
    );
  });

  test("replaces emails, phone numbers and IP addresses", () => {
    expect(scrubText("mail luca+x@example.com now")).toBe("mail [email] now");
    expect(scrubText("call +41 79 123 45 67")).toBe("call [phone]");
    expect(scrubText("from 203.0.113.77 failed")).toBe("from [ip] failed");
  });

  test("keeps typed ids' prefix only", () => {
    expect(scrubText("user usr_01HZX3G7K9ABCDEFGHJKMNPQRS missing")).toBe(
      "user usr_* missing",
    );
  });

  test("removes coordinates", () => {
    expect(scrubText("at 47.3779, 8.5403")).toBe("at [geo]");
    expect(scrubText("pos 47.37791234")).toBe("pos [num]");
    expect(scrubText('{"lat":47.37,"lng":8.54}')).not.toMatch(/47\.37|8\.54/);
    expect(scrubText("lat 47.3779")).toBe("lat [geo]");
  });

  test("leaves ordinary text, versions and timestamps alone", () => {
    for (
      const text of [
        "TypeError: Cannot read properties of undefined",
        "at 2026-12-23T10:00:00.000Z",
        "version 1.2.3 build 42",
        "retry in 1.5 s",
        "src/lib/MapSurface.svelte:12:4",
      ]
    ) expect(scrubText(text)).toBe(text);
  });

  test("removes given terms in any case and encoding", () => {
    const options = { terms: ["Shinjuku Gyoen"] };
    expect(scrubText("no SHINJUKU GYOEN here", options)).toBe("no [name] here");
    expect(scrubText("/s/Shinjuku%20Gyoen/x", options)).toBe("/s/[name]/x");
    expect(scrubText("ab", { terms: ["ab"] })).toBe("ab");
  });
});

describe("scrubUrl", () => {
  test("keeps the origin and path", () => {
    expect(scrubUrl("https://app.example/assets/index-ab12cd34.js?v=1#x"))
      .toBe("https://app.example/assets/index-ab12cd34.js");
  });

  test("drops tokens in the path", () => {
    expect(scrubUrl("https://app.example/magic/Ab3dEf6hIj9lMn2pQr5tUv8x/ok"))
      .toBe("https://app.example/magic/[token]/ok");
  });
});

describe("scrubRoute", () => {
  test("reduces paths to patterns", () => {
    expect(scrubRoute("/games/:id/map")).toBe("/games/:id/map");
    expect(scrubRoute("/games/01HZX3G7K9ABCDEFGHJKMNPQRS/map?x=1")).toBe(
      "/games/:id/map",
    );
    expect(scrubRoute("https://app.example/v1/rooms/42")).toBe("/v1/rooms/:id");
  });
});

describe("scrubValue", () => {
  test("drops geo keys and scrubs strings, deeply", () => {
    expect(
      scrubValue({
        lat: 1.5,
        message: "mail a@b.example",
        nested: [{ longitude: 2.5, ok: "fine" }],
        "geo.point": "x",
      }),
    ).toEqual({ message: "mail [email]", nested: [{ ok: "fine" }] });
  });

  test("geo key matcher", () => {
    for (
      const key of ["lat", "Lng", "latitude", "geo.point", "pos.lat", "latE6"]
    ) {
      expect(GEO_KEY.test(key)).toBe(true);
    }
    for (const key of ["message", "platform", "slate", "route"]) {
      expect(GEO_KEY.test(key)).toBe(false);
    }
  });
});

test("event names", () => {
  expect(isEventName("map.pan")).toBe(true);
  expect(isEventName("tap:station-sheet")).toBe(true);
  expect(isEventName("Shinjuku Gyoen")).toBe(false);
  expect(isEventName("a@b.example")).toBe(false);
});

// The scrubbing fuzzer (PLAT-09): seeded cases for every kind of secret, in
// sentences and combined. `@jetlag/client` runs the same cases with the
// station names of the fixture map.
describe("scrubbing fuzzer", () => {
  const names = [
    "Shinjuku Gyoen",
    "Tokyo Tower",
    "Zürich Hauptbahnhof",
    "São Paulo-Morumbi",
    "Gare de l'Est",
    "Hill",
  ];

  for (const seed of [1, 2, 3, 4, 5]) {
    test(`single secrets, seed ${seed}`, () => {
      for (const c of fuzzCases(seed, 150, names)) {
        const out = scrubText(c.text, { terms: names });
        for (const secret of c.secrets) {
          expect(out, `${c.kind}: ${c.text}`).not.toContain(secret);
        }
      }
    });

    test(`combined secrets, seed ${seed}`, () => {
      for (const c of mixedCases(seed, 100, names)) {
        const out = scrubText(c.text, { terms: names });
        for (const secret of c.secrets) {
          expect(out, c.text).not.toContain(secret);
        }
      }
    });
  }

  test("scrubbing is idempotent", () => {
    for (const c of fuzzCases(9, 100, names)) {
      const once = scrubText(c.text, { terms: names });
      expect(scrubText(once, { terms: names })).toBe(once);
    }
  });

  test("scrubUrl and scrubValue apply the same rules", () => {
    for (const c of fuzzCases(11, 100, names)) {
      const asUrl = scrubUrl(`https://app.example/x/${c.text}`, {
        terms: names,
      });
      const asValue = JSON.stringify(
        scrubValue({ a: [c.text], b: { c: c.text } }, { terms: names }),
      );
      for (const secret of c.secrets) {
        // A secret that is a query string is dropped by `scrubUrl` only when
        // it follows a URL, which the text of a case need not do.
        if (c.kind !== "url") expect(asUrl).not.toContain(secret);
        expect(asValue).not.toContain(JSON.stringify(secret).slice(1, -1));
      }
    }
  });
});
