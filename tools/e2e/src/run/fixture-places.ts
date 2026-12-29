// A Nominatim for the e2e suites. The api's place search (the border step,
// 02 §1.3) asks Nominatim from the server; tests must not reach the real one,
// so the stack's `PLACE_SEARCH_URL` points here. It answers `/search` like
// Nominatim's `format=jsonv2&polygon_geojson=1`: Monaco, with an outline
// round the Monaco fixture, for any query that names it, and nothing else.

export interface FixturePlaces {
  url: string;
  stop(): Promise<void>;
}

/** Round the principality, as the fixture map covers it. Closed. */
const MONACO_RING = [
  [7.409, 43.7245],
  [7.4185, 43.7235],
  [7.4398, 43.7395],
  [7.4398, 43.7518],
  [7.4205, 43.7515],
  [7.409, 43.7380],
  [7.409, 43.7245],
];

const MONACO = {
  place_id: 1,
  licence: "Data © OpenStreetMap contributors, ODbL 1.0.",
  osm_type: "relation",
  osm_id: 1124039,
  lat: "43.7384",
  lon: "7.4246",
  category: "boundary",
  type: "administrative",
  place_rank: 4,
  addresstype: "country",
  name: "Monaco",
  display_name: "Monaco",
  boundingbox: ["43.7235", "43.7518", "7.409", "7.4398"],
  address: { country: "Monaco", country_code: "mc" },
  geojson: { type: "Polygon", coordinates: [MONACO_RING] },
};

/** Geofabrik's index of extracts, cut to the fixture's one. */
const GEOFABRIK_INDEX = {
  type: "FeatureCollection",
  features: [{
    type: "Feature",
    properties: {
      id: "monaco",
      parent: "europe",
      "iso3166-1:alpha2": ["MC"],
      urls: {
        pbf: "https://download.geofabrik.de/europe/monaco-latest.osm.pbf",
      },
    },
    geometry: null,
  }],
};

export function startFixturePlaces(): FixturePlaces {
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (request) => {
      const url = new URL(request.url);
      // Geofabrik's index, as the api reads it to name a place's region.
      if (url.pathname === "/index-v1-nogeom.json") {
        return Response.json(GEOFABRIK_INDEX);
      }
      if (url.pathname !== "/search") {
        return new Response("not found", { status: 404 });
      }
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      return Response.json(q.includes("monaco") ? [MONACO] : []);
    },
  );
  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    stop: () => server.shutdown(),
  };
}
