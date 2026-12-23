import { fixtureTests } from "../testing.ts";

const SERVER = "server/src/x.ts";

fixtureTests("no-geo-in-logs", [
  {
    name: "fails: lat/lng fields",
    file: SERVER,
    source: 'log.info("moved", { lat: 1, lng: 2 });',
    count: 2,
  },
  {
    name: "fails: shorthand fields",
    file: SERVER,
    source: 'log.info("moved", { lat, lon });',
    count: 2,
  },
  {
    name: "fails: latitude/longitude",
    file: SERVER,
    source: 'logger.warn("x", { latitude: p.y, longitude: p.x });',
    count: 2,
  },
  {
    name: "fails: coords and position",
    file: SERVER,
    source: 'log.debug("x", { coords }); log.debug("y", { position });',
    count: 2,
  },
  {
    name: "fails: camelCase words",
    file: SERVER,
    source: 'log.info("x", { seekerLat: a, hider_position: b });',
    count: 2,
  },
  {
    name: "fails: coordinate passed as a value",
    file: SERVER,
    source: 'log.info("x", position);',
    count: 1,
  },
  {
    name: "fails: member access",
    file: SERVER,
    source: 'log.info("x", { n: update.coords.lat });',
    count: 1,
  },
  {
    name: "fails: template literal",
    file: SERVER,
    source: "log.info(`at ${lat},${lng}`);",
    count: 2,
  },
  {
    name: "fails: console",
    file: SERVER,
    source: 'console.log("x", { lng });',
    count: 1,
  },
  {
    name: "fails: chained logger",
    file: SERVER,
    source: 'ctx.log.child({ gameId }).info("x", { lat });',
    count: 1,
  },
  {
    name: "fails: span attribute key",
    file: SERVER,
    source: 'span.setAttribute("geo.lat", 1);',
    count: 1,
  },
  {
    name: "fails in a package",
    file: "packages/client/src/x.ts",
    source: 'log.error("x", { lat });',
    count: 1,
  },
  {
    name: "passes: opaque ids",
    file: SERVER,
    source: 'log.info("moved", { gameId, userId, route, status: 200 });',
    count: 0,
  },
  {
    name: "passes: coordinates outside log calls",
    file: SERVER,
    source: "const p = { lat, lng }; distance(position, other);",
    count: 0,
  },
  {
    name: "passes: similar-looking names",
    file: SERVER,
    source:
      'log.info("x", { latency, plate, longest, translation, delay: 1 }); span.setAttribute("game.id", id);',
    count: 0,
  },
  {
    name: "passes outside server and packages",
    file: "tools/admin-cli/src/x.ts",
    source: 'console.log("x", { lat, lng });',
    count: 0,
  },
]);
