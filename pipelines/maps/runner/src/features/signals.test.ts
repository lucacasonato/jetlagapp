import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { BuildFailure } from "../errors.ts";
import { MemoryStore } from "../store.ts";
import {
  loadSignals,
  nameSimilarity,
  normalizeName,
  parseCsv,
  parseOurAirports,
  parseOverture,
  parseWikidata,
  signalKeys,
} from "./signals.ts";

const enc = (s: string) => new TextEncoder().encode(s);

Deno.test("names are compared without accents, case and punctuation", () => {
  assertEquals(
    normalizeName("Musée d'Océanographie!"),
    "musee d oceanographie",
  );
  assertEquals(nameSimilarity("Kunsthaus Zürich", "kunsthaus zurich"), 1);
  assert(nameSimilarity("Musée de Monaco", "Musée Monaco") >= 0.6);
  assert(nameSimilarity("Musée de Monaco", "Bibliothèque Louis Notari") < 0.3);
  assertEquals(nameSimilarity("", "x"), 0);
});

Deno.test("CSV with quotes and newlines in fields", () => {
  assertEquals(
    parseCsv('a,b,c\n1,"x, y",3\r\n"q ""z""","line\nbreak",\n'),
    [["a", "b", "c"], ["1", "x, y", "3"], ['q "z"', "line\nbreak", ""]],
  );
});

Deno.test("OurAirports rows: commercial types only, IATA index", () => {
  const csv = [
    "id,ident,type,name,latitude_deg,longitude_deg,scheduled_service,icao_code,iata_code",
    '1,LFMN,large_airport,"Nice Côte d\'Azur",43.66,7.21,yes,LFMN,NCE',
    "2,XX01,heliport,Pad,43.7,7.4,no,,",
    "3,LFMD,medium_airport,Cannes,43.54,6.95,no,LFMD,CEQ",
    "4,ZZ01,small_airport,Strip,1,2,no,,",
  ].join("\n");
  const index = parseOurAirports(csv);
  assertEquals(index.all.map((a) => a.id), ["1", "3", "4"]);
  assertEquals(index.byIata.get("NCE")?.scheduledService, true);
  assertEquals(index.byIata.get("CEQ")?.scheduledService, false);
  assertEquals(index.byIata.has(""), false);
  assertEquals(parseOurAirports("").all, []);
  assertThrows(
    () => parseOurAirports("id,name\n1,x"),
    Error,
    "misses columns",
  );
});

Deno.test("Wikidata and Overture lines", () => {
  const wd = parseWikidata(
    '{"qid":"Q1","categories":["museum"],"sitelinks":5,"name":"M","lon":1,"lat":2}\n\n{"qid":"Q2","categories":["park","zoo"]}\n',
  );
  assertEquals(wd.get("Q1")?.sitelinks, 5);
  assertEquals(wd.get("Q2"), {
    qid: "Q2",
    categories: ["park", "zoo"],
    sitelinks: 0,
  });
  const ov = parseOverture(
    '{"id":"a","name":"A","category":"museum","confidence":0.9,"sources":2,"lon":1,"lat":2}\n',
  );
  assertEquals(ov.length, 1);
  assertThrows(() =>
    parseWikidata('{"qid":"Q1","categories":["not_a_category"]}')
  );
});

Deno.test("signal files are read from the source cache; a missing one fails the build", async () => {
  const store = new MemoryStore();
  assertEquals(await loadSignals(store, undefined, "europe/monaco"), {});

  store.objects.set(
    signalKeys.wikidata("2026-12-20T00:00:00Z", "europe/monaco"),
    enc('{"qid":"Q1","categories":["museum"],"sitelinks":1}\n'),
  );
  store.objects.set(
    signalKeys.overture("2026-12-17.0", "europe/monaco"),
    enc(
      '{"id":"a","name":"A","category":"museum","confidence":0.9,"sources":2,"lon":1,"lat":2}\n',
    ),
  );
  store.objects.set(
    signalKeys.ourAirports("2026-12-01"),
    enc(
      "id,type,name,latitude_deg,longitude_deg,scheduled_service,iata_code\n1,large_airport,N,1,2,yes,NCE\n",
    ),
  );
  const all = await loadSignals(store, {
    wikidataDumpAt: "2026-12-20T00:00:00Z",
    overtureRelease: "2026-12-17.0",
    ourAirportsDate: "2026-12-01",
  }, "europe/monaco");
  assertEquals(all.wikidata?.size, 1);
  assertEquals(all.overture?.length, 1);
  assertEquals(all.airports?.byIata.get("NCE")?.name, "N");

  const error = await assertRejects(() =>
    loadSignals(store, { overtureRelease: "2099" }, "europe/monaco")
  );
  assert(error instanceof BuildFailure);
  assertEquals(error.code, "source.unavailable");
  assertEquals(error.params, { source: "overture" });

  store.objects.set(
    signalKeys.overture("bad", "europe/monaco"),
    enc("not json"),
  );
  const bad = await assertRejects(() =>
    loadSignals(store, { overtureRelease: "bad" }, "europe/monaco")
  );
  assert(bad instanceof BuildFailure);
  assertEquals(bad.params, { source: "overture" });
});
