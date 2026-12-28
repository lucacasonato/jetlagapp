import { assertEquals, assertThrows } from "@std/assert";
import { externalServicesFrom, managedServices } from "./config.ts";
import { parseArgs } from "./main.ts";

Deno.test("parseArgs defaults", () => {
  assertEquals(parseArgs(["stack"]), {
    command: "stack",
    seed: "demo",
    skipTrust: false,
    skipImages: false,
    pipeline: false,
    mediaWorker: true,
    maps: {},
    devices: {
      ios: false,
      android: false,
      headless: false,
      keepDevices: false,
    },
    route: { route: "", speed: 1 },
  });
  assertEquals(parseArgs(["stack", "--pipeline"]).pipeline, true);
  assertEquals(
    parseArgs(["stack", "--no-media-worker"]).mediaWorker,
    false,
  );
  assertEquals(parseArgs(["maps", "--region", "europe/monaco"]).maps, {
    region: "europe/monaco",
  });
  assertEquals(
    parseArgs([
      "maps",
      "--feeds",
      "mc/x,mdb:tdg-1",
      "--modes",
      "bus",
      "--no-osm",
    ])
      .maps,
    { feeds: "mc/x,mdb:tdg-1", modes: "bus", "no-osm": "1" },
  );
  assertEquals(parseArgs(["stack", "--no-seed"]).seed, null);
  assertEquals(parseArgs(["stack", "--seed", "empty"]).seed, "empty");
  assertEquals(parseArgs(["setup", "--skip-trust"]).skipTrust, true);
  assertEquals(parseArgs(["setup", "--skip-images"]).skipImages, true);
});

Deno.test("parseArgs device flags", () => {
  assertEquals(parseArgs(["stack", "--ios"]).devices.ios, true);
  assertEquals(parseArgs(["stack", "--ios"]).devices.android, false);
  const all = parseArgs(["stack", "--all", "--headless", "--keep-devices"]);
  assertEquals(all.devices, {
    ios: true,
    android: true,
    headless: true,
    keepDevices: true,
  });
});

Deno.test("parseArgs route", () => {
  const walking = parseArgs(["route", "walking"]);
  assertEquals(walking.route, { route: "walking", speed: 1 });
  assertEquals(walking.devices.ios && walking.devices.android, true);
  const android = parseArgs(["route", "train", "--android", "--speed", "10"]);
  assertEquals(android.route, { route: "train", speed: 10 });
  assertEquals(android.devices.ios, false);
  assertEquals(android.devices.android, true);
});

Deno.test("parseArgs rejects unknown and incomplete options", () => {
  assertThrows(() => parseArgs([]));
  assertThrows(() => parseArgs(["stack", "--wat"]));
  assertThrows(() => parseArgs(["route"]), Error, "missing route");
  assertThrows(() => parseArgs(["route", "walking", "--speed", "0"]));
  assertThrows(() => parseArgs(["setup", "--ios", "extra"]));
});

Deno.test("external services come from the environment", () => {
  const from = (env: Record<string, string>) =>
    externalServicesFrom((name) => env[name]);
  assertEquals(from({}), {});
  assertEquals(managedServices(from({})), ["s3", "mailpit"]);

  const both = from({
    JETLAG_S3_ENDPOINT: "http://s3:9000/",
    JETLAG_MAILPIT_URL: "http://mailpit:8025",
    JETLAG_MAILPIT_SMTP: "mailpit:1025",
  });
  assertEquals(both, {
    s3: "http://s3:9000",
    mailpit: {
      url: "http://mailpit:8025",
      smtpHost: "mailpit",
      smtpPort: 1025,
    },
  });
  assertEquals(managedServices(both), []);
  assertEquals(
    managedServices(from({ JETLAG_S3_ENDPOINT: "http://s3:9000" })),
    ["mailpit"],
  );

  assertThrows(() => from({ JETLAG_MAILPIT_URL: "http://mailpit:8025" }));
  assertThrows(() => from({ JETLAG_MAILPIT_SMTP: "mailpit:1025" }));
  assertThrows(() => from({ JETLAG_S3_ENDPOINT: "s3:9000" }));
  assertThrows(() =>
    from({
      JETLAG_MAILPIT_URL: "http://mailpit:8025",
      JETLAG_MAILPIT_SMTP: "mailpit",
    })
  );
});
