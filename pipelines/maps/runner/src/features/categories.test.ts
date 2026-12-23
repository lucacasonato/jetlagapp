import { assert, assertEquals } from "@std/assert";
import { POINT_CATEGORY_KEYS } from "@jetlag/geo/format";
import {
  CATEGORY_DEFS,
  classifyOsm,
  FEATURE_CATEGORY_KEYS,
  type FeatureCategoryKey,
  osmFilters,
  resolveOptions,
  speedKmh,
} from "./categories.ts";
import { node } from "./fixtures.ts";
import type {
  AirportIndex,
  CategoryOptions,
  ClassifyContext,
} from "./types.ts";

function rate(
  key: FeatureCategoryKey,
  tags: Record<string, string>,
  extra: Partial<ClassifyContext> & { options?: CategoryOptions } = {},
) {
  const def = CATEGORY_DEFS[key];
  const { options, ...ctx } = extra;
  const v = classifyOsm(def, node(1, tags, 0, 0), {
    options: resolveOptions(def, options),
    ...ctx,
  });
  return v && { c: v.confidence, s: v.signals, r: v.suggestReject === true };
}

Deno.test("every point category and the high-speed line have a definition", () => {
  for (const key of POINT_CATEGORY_KEYS) {
    assert(
      (FEATURE_CATEGORY_KEYS as readonly string[]).includes(key),
      `missing ${key}`,
    );
  }
  assert(FEATURE_CATEGORY_KEYS.includes("high_speed_line"));
  for (const key of FEATURE_CATEGORY_KEYS) {
    assertEquals(CATEGORY_DEFS[key].key, key);
    assert(CATEGORY_DEFS[key].filters.length > 0);
  }
});

Deno.test("filters include the lifecycle forms once, sorted", () => {
  const filters = osmFilters(["museum"]);
  assertEquals(filters, [
    "nwr/abandoned:tourism=gallery",
    "nwr/abandoned:tourism=museum",
    "nwr/disused:tourism=gallery",
    "nwr/disused:tourism=museum",
    "nwr/tourism=gallery",
    "nwr/tourism=museum",
    "nwr/was:tourism=gallery",
    "nwr/was:tourism=museum",
  ]);
  // Rail stations are excluded when disused: no lifecycle filters.
  assertEquals(
    osmFilters(["rail_station"]).some((f) => f.includes("disused")),
    false,
  );
  // Shared filters appear once.
  const both = osmFilters(["rail_station", "any_transit_stop"]);
  assertEquals(both.length, new Set(both).size);
});

Deno.test("speeds in km/h and mph", () => {
  assertEquals(speedKmh("250"), 250);
  assertEquals(speedKmh("250 km/h"), 250);
  assertEquals(Math.round(speedKmh("155 mph")!), 249);
  assertEquals(speedKmh("signals"), undefined);
  assertEquals(speedKmh(undefined), undefined);
});

Deno.test("airports: IATA and scheduled service make an airport high", () => {
  const airports: AirportIndex = {
    byIata: new Map([
      ["ZRH", {
        id: "1",
        name: "Zurich",
        lon: 0,
        lat: 0,
        iata: "ZRH",
        scheduledService: true,
        type: "large_airport",
      }],
      ["XXX", {
        id: "2",
        name: "Field",
        lon: 0,
        lat: 0,
        iata: "XXX",
        scheduledService: false,
        type: "small_airport",
      }],
    ]),
    all: [],
  };
  const a = { aeroway: "aerodrome", name: "Zürich", iata: "ZRH" };
  assertEquals(rate("commercial_airport", a, { airports }), {
    c: "high",
    s: [],
    r: false,
  });
  assertEquals(
    rate("commercial_airport", { ...a, iata: "XXX" }, { airports })?.s,
    ["no_scheduled_service"],
  );
  assertEquals(
    rate("commercial_airport", { ...a, iata: "QQQ" }, { airports })?.s,
    ["airport_not_in_ourairports"],
  );
  assertEquals(
    rate("commercial_airport", { ...a, military: "airfield" }, { airports }),
    { c: "medium", s: ["military_or_private"], r: false },
  );
  // Without OurAirports data the OSM tags decide, and say so.
  assertEquals(rate("commercial_airport", a)?.s, ["airport_unverified"]);
  // No IATA code: airstrip.
  assertEquals(
    rate("commercial_airport", { aeroway: "aerodrome", name: "Strip" }),
    null,
  );
  assertEquals(
    rate("commercial_airport", { aeroway: "heliport", iata: "A" }),
    null,
  );
});

Deno.test("high-speed lines by tag and by speed", () => {
  const rail = { railway: "rail" };
  assertEquals(
    rate("high_speed_line", { ...rail, highspeed: "yes" })?.c,
    "high",
  );
  assertEquals(
    rate("high_speed_line", { ...rail, maxspeed: "300" })?.c,
    "high",
  );
  assertEquals(
    rate("high_speed_line", { ...rail, maxspeed: "200" }),
    { c: "medium", s: ["speed_upgraded"], r: false },
  );
  assertEquals(rate("high_speed_line", { ...rail, maxspeed: "160" }), null);
  assertEquals(
    rate("high_speed_line", { ...rail, highspeed: "yes", service: "siding" }),
    null,
  );
  assertEquals(
    rate("high_speed_line", { ...rail, maxspeed: "230" }, {
      options: { minUpgradedSpeedKmh: 240 },
    }),
    null,
  );
  // Disused lines are always excluded, not queued.
  assertEquals(
    rate("high_speed_line", { ...rail, highspeed: "yes", disused: "yes" }),
    null,
  );
});

Deno.test("rail stations", () => {
  assertEquals(
    rate("rail_station", { railway: "station", name: "A" })?.c,
    "high",
  );
  assertEquals(rate("rail_station", { railway: "halt", name: "A" })?.c, "high");
  assertEquals(rate("rail_station", { railway: "station" })?.s, [
    "name_missing",
  ]);
  assertEquals(
    rate("rail_station", {
      railway: "station",
      station: "funicular",
      name: "A",
    })
      ?.s,
    ["kind_funicular"],
  );
  assertEquals(
    rate("rail_station", { railway: "station", usage: "tourism", name: "A" })
      ?.s,
    ["kind_heritage"],
  );
  assertEquals(
    rate("rail_station", { railway: "tram_stop", name: "A" })?.c,
    "medium",
  );
  assertEquals(
    rate("rail_station", { railway: "tram_stop", name: "A" }, {
      options: { tramsCount: true },
    })?.c,
    "high",
  );
  assertEquals(
    rate("rail_station", { railway: "station", name: "A", disused: "yes" }),
    null,
  );
});

Deno.test("mountains", () => {
  const peak = { natural: "peak", name: "Berg" };
  assertEquals(rate("mountain", { ...peak, wikidata: "Q1" })?.c, "high");
  assertEquals(rate("mountain", { ...peak, prominence: "150" })?.c, "high");
  assertEquals(rate("mountain", { ...peak, prominence: "50" })?.s, [
    "peak_without_prominence",
  ]);
  assertEquals(rate("mountain", peak)?.c, "medium");
  assertEquals(rate("mountain", { natural: "peak" }), null);
  assertEquals(rate("mountain", { natural: "volcano", name: "V" })?.s, [
    "volcano",
  ]);
  assertEquals(
    rate("mountain", { ...peak, prominence: "50" }, {
      options: { minProminenceM: 40 },
    })?.c,
    "high",
  );
});

Deno.test("parks by name and size", () => {
  const park = { leisure: "park", name: "Park" };
  assertEquals(rate("park", park, { areaHa: 2 })?.c, "high");
  assertEquals(rate("park", park, { areaHa: 0.2 })?.s, [
    "below_size_threshold",
  ]);
  assertEquals(rate("park", park)?.s, ["area_unknown"]);
  assertEquals(rate("park", { leisure: "park" }, { areaHa: 9 })?.s, [
    "name_missing",
  ]);
  assertEquals(
    rate("park", { ...park, access: "private" }, { areaHa: 9 }),
    null,
  );
  assertEquals(
    rate("park", { boundary: "national_park", name: "NP" })?.c,
    "high",
  );
  assertEquals(rate("park", { leisure: "garden", name: "G" })?.s, [
    "kind_garden",
  ]);
  assertEquals(
    rate("park", { leisure: "garden", "garden:type": "residential" }),
    null,
  );
  assertEquals(
    rate("park", { boundary: "protected_area", name: "R" })?.s,
    ["kind_protected_area"],
  );
  assertEquals(
    rate("park", park, { areaHa: 0.2, options: { minParkAreaHa: 0.1 } })?.c,
    "high",
  );
  assertEquals(rate("park", { leisure: "playground", name: "P" }), null);
});

Deno.test("amusement parks, zoos and aquariums", () => {
  assertEquals(
    rate("amusement_park", { tourism: "theme_park", name: "T" })?.c,
    "high",
  );
  assertEquals(
    rate("amusement_park", { leisure: "water_park", name: "W" })?.s,
    [
      "kind_water_park",
    ],
  );
  assertEquals(rate("amusement_park", { leisure: "amusement_arcade" }), null);
  assertEquals(rate("zoo", { tourism: "zoo", name: "Z" })?.c, "high");
  assertEquals(
    rate("zoo", { tourism: "zoo", zoo: "petting_zoo", name: "Z" })?.c,
    "medium",
  );
  assertEquals(
    rate("zoo", { tourism: "zoo", zoo: "aquarium", name: "Z" }),
    null,
  );
  assertEquals(rate("aquarium", { tourism: "aquarium", name: "A" })?.c, "high");
  assertEquals(
    rate("aquarium", { tourism: "zoo", zoo: "aquarium", name: "A" })?.c,
    "high",
  );
  assertEquals(rate("aquarium", { tourism: "zoo", name: "A" }), null);
});

Deno.test("golf courses", () => {
  const golf = { leisure: "golf_course", name: "G" };
  assertEquals(rate("golf_course", golf, { areaHa: 40 })?.c, "high");
  assertEquals(rate("golf_course", golf, { areaHa: 2 })?.s, [
    "below_size_threshold",
  ]);
  assertEquals(
    rate("golf_course", { ...golf, golf: "driving_range" }, { areaHa: 40 }),
    null,
  );
  assertEquals(
    rate("golf_course", { leisure: "miniature_golf" }, { areaHa: 1 }),
    null,
  );
  assertEquals(
    rate("golf_course", { ...golf, indoor: "yes" }, { areaHa: 40 })?.s,
    [
      "indoor",
    ],
  );
  assertEquals(
    rate("golf_course", golf, { areaHa: 2, options: { minGolfAreaHa: 1 } })?.c,
    "high",
  );
});

Deno.test("museums", () => {
  assertEquals(rate("museum", { tourism: "museum", name: "M" })?.c, "high");
  assertEquals(rate("museum", { tourism: "museum" })?.s, ["name_missing"]);
  assertEquals(
    rate("museum", { tourism: "museum", name: "M", shop: "art" })?.s,
    [
      "conflicting_tags",
    ],
  );
  assertEquals(rate("museum", { tourism: "gallery", name: "G" })?.c, "medium");
  assertEquals(
    rate("museum", { tourism: "gallery", name: "G" }, {
      options: { galleriesCount: true },
    })?.c,
    "high",
  );
});

Deno.test("cinemas, hospitals and libraries", () => {
  assertEquals(
    rate("movie_theater", { amenity: "cinema", name: "C" })?.c,
    "high",
  );
  assertEquals(
    rate("movie_theater", { amenity: "cinema", name: "C", drive_in: "yes" })?.s,
    ["kind_drive_in"],
  );
  assertEquals(rate("hospital", { amenity: "hospital", name: "H" })?.c, "high");
  assertEquals(rate("hospital", { healthcare: "hospital" })?.s, [
    "name_missing",
  ]);
  assertEquals(
    rate("hospital", { healthcare: "clinic", name: "Praxis" }),
    null,
  );
  assertEquals(rate("hospital", { amenity: "doctors", name: "Doc" }), null);
  assertEquals(
    rate("hospital", { healthcare: "clinic", name: "Hôpital du Lac" })?.s,
    ["kind_clinic_named_hospital"],
  );
  assertEquals(rate("library", { amenity: "library", name: "L" })?.c, "high");
  assertEquals(
    rate("library", { amenity: "library", name: "L", access: "private" })?.s,
    ["access_restricted"],
  );
  assertEquals(rate("library", { amenity: "public_bookcase" }), null);
});

Deno.test("consulates: honorary ones never count, embassies by option", () => {
  const consulate = {
    office: "diplomatic",
    diplomatic: "consulate",
    country: "FR",
    name: "Consulat",
  };
  assertEquals(rate("foreign_consulate", consulate)?.c, "high");
  assertEquals(
    rate("foreign_consulate", { ...consulate, diplomatic: "consulate_general" })
      ?.c,
    "high",
  );
  assertEquals(
    rate("foreign_consulate", {
      amenity: "embassy",
      diplomatic: "consulate",
      country: "FR",
      name: "C",
    })
      ?.c,
    "high",
  );
  assertEquals(
    rate("foreign_consulate", { ...consulate, consulate: "honorary_consul" }),
    null,
  );
  assertEquals(
    rate("foreign_consulate", {
      ...consulate,
      diplomatic: "honorary_consulate",
    }),
    null,
  );
  const { country: _, ...noCountry } = consulate;
  assertEquals(rate("foreign_consulate", noCountry)?.s, ["country_missing"]);
  const embassy = { ...consulate, diplomatic: "embassy" };
  assertEquals(rate("foreign_consulate", embassy)?.c, "medium");
  assertEquals(
    rate("foreign_consulate", embassy, { options: { embassiesCount: true } })
      ?.c,
    "high",
  );
  assertEquals(
    rate("foreign_consulate", { ...consulate, diplomatic: "liaison" }),
    null,
  );
});

Deno.test("post offices, transit stops and bridges", () => {
  assertEquals(
    rate("post_office", {
      amenity: "post_office",
      opening_hours: "Mo-Fr 08:00-17:00",
    }),
    {
      c: "high",
      s: [],
      r: false,
    },
  );
  assertEquals(rate("post_office", { amenity: "post_office" })?.s, [
    "opening_hours_unknown",
  ]);
  assertEquals(
    rate("post_office", { amenity: "post_office", post_office: "post_partner" })
      ?.c,
    "medium",
  );
  assertEquals(
    rate(
      "post_office",
      { amenity: "post_office", post_office: "post_partner" },
      {
        options: { postAgenciesCount: true },
      },
    )?.c,
    "high",
  );

  assertEquals(
    rate("any_transit_stop", { railway: "tram_stop", name: "T" })?.c,
    "high",
  );
  assertEquals(
    rate("any_transit_stop", { highway: "bus_stop", name: "B" }),
    null,
  );
  assertEquals(
    rate("any_transit_stop", { highway: "bus_stop", name: "B" }, {
      options: { includeBusStops: true },
    })?.c,
    "high",
  );

  assertEquals(
    rate("bridge", { bridge: "yes", highway: "primary" })?.c,
    "high",
  );
  assertEquals(
    rate("bridge", { bridge: "viaduct", railway: "rail" })?.c,
    "high",
  );
  assertEquals(rate("bridge", { man_made: "bridge", name: "B" })?.c, "high");
  assertEquals(rate("bridge", { bridge: "culvert", highway: "path" }), null);
  assertEquals(
    rate("bridge", { bridge: "yes", highway: "path", layer: "-1" }),
    null,
  );
  assertEquals(rate("bridge", { bridge: "yes", waterway: "canal" }), null);
  assertEquals(
    rate("bridge", { bridge: "yes", highway: "construction" }),
    null,
  );
  assertEquals(rate("bridge", { bridge: "no", highway: "path" }), null);
});

Deno.test("lifecycle: disused forms and closed places go to the queue with reject suggested", () => {
  assertEquals(
    rate("museum", { "disused:tourism": "museum", name: "Old" }),
    { c: "medium", s: ["primary_tag_named", "lifecycle_prefix"], r: true },
  );
  assertEquals(
    rate("museum", { "was:tourism": "museum" })?.r,
    true,
  );
  assertEquals(
    rate("museum", { tourism: "museum", name: "M", opening_hours: "closed" }),
    { c: "medium", s: ["primary_tag_named", "closed"], r: true },
  );
  assertEquals(
    rate("library", { amenity: "library", name: "L", abandoned: "yes" })?.r,
    true,
  );
  // A plain tag wins over a prefixed one.
  assertEquals(
    rate("museum", {
      tourism: "museum",
      "disused:tourism": "gallery",
      name: "M",
    })
      ?.c,
    "high",
  );
});
