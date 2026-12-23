// Reads one GTFS feed down to what the map needs (02 §2.9): the stops that
// are served inside the border, the routes, and the distinct stop sequences
// (raw patterns) of the trips of the selected routes. Files are streamed, so
// a national feed does not have to fit in memory; only the stops, routes,
// trips and the distinct patterns do.
import type { TransitMode } from "@jetlag/geo/format";
import { csvRows } from "./csv.ts";
import { inBBox, type LonLat } from "./geo.ts";
import { gtfsMode, modeBit } from "./modes.ts";
import { ZipArchive } from "./zip.ts";

export interface GtfsOptions {
  bbox: readonly [number, number, number, number];
  modes: ReadonlySet<TransitMode>;
  /** `route_id`s to leave out. */
  excludeRoutes: ReadonlySet<string>;
  /** Only these `agency_id`s. Undefined: all. */
  agencies: ReadonlySet<string> | undefined;
  /** Agencies named in the catalog's `drop-agency-names`. */
  dropAgencyNames: ReadonlySet<string>;
  /** The catalog's `drop-shapes`. */
  dropShapes: boolean;
}

export interface GtfsStop {
  id: string;
  name: string;
  lon: number;
  lat: number;
  /** `parent_station`, or "". */
  parent: string;
  locationType: number;
  code: string;
  /** Mode bits of the trips that pick up or drop off here. */
  served: number;
  inBox: boolean;
}

export interface GtfsRoute {
  id: string;
  short: string;
  long: string;
  /** 0xRRGGBB, or null when the feed has none. */
  color: number | null;
  mode: TransitMode;
}

/** A distinct stop sequence of one route's trips, with stops still as GTFS ids. */
export interface RawPattern {
  route: string;
  stops: string[];
  /** One char per stop: "1" the service stops, "0" it passes through. */
  flags: string;
  tripCount: number;
  services: Set<string>;
  headsigns: Map<string, number>;
  shapeId: string;
}

/** Days the trips of a service run, as day numbers (see `dayNumber`). */
export interface ServiceDays {
  /** Bit 0 = Monday ... bit 6 = Sunday. */
  weekdayMask: number;
  first: number;
  last: number;
}

export interface GtfsData {
  timezone: string | null;
  agencyNames: string[];
  stops: Map<string, GtfsStop>;
  routes: Map<string, GtfsRoute>;
  patterns: RawPattern[];
  services: Map<string, ServiceDays>;
  shapes: Map<string, LonLat[]>;
  /** Counts for the build's progress events. */
  stats: { trips: number; stopTimes: number };
}

export class GtfsError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = "GtfsError";
    this.reason = reason;
  }
}

// ---- Dates (proleptic Gregorian, no Date object) ----

/** Days since 1970-01-01 of a civil date. */
export function dayNumber(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** `YYYY-MM-DD` of a day number. */
export function dayString(days: number): string {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) -
      Math.floor(doe / 146096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}

/** Monday = 0 ... Sunday = 6. 1970-01-01 was a Thursday. */
export function weekdayOf(days: number): number {
  return (((days + 3) % 7) + 7) % 7;
}

/** `YYYYMMDD` to a day number, or null. */
function parseGtfsDate(text: string): number | null {
  if (!/^\d{8}$/.test(text)) return null;
  return dayNumber(
    Number(text.slice(0, 4)),
    Number(text.slice(4, 6)),
    Number(text.slice(6, 8)),
  );
}

/** Longest calendar range that is expanded day by day (about 7 years). */
const MAX_RANGE_DAYS = 2600;

async function readServices(
  zip: ZipArchive,
): Promise<Map<string, ServiceDays>> {
  const active = new Map<string, Set<number>>();
  const get = (id: string) => {
    let set = active.get(id);
    if (!set) active.set(id, set = new Set());
    return set;
  };
  const removed = new Map<string, Set<number>>();
  if (zip.has("calendar.txt")) {
    const names = [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ];
    for await (const row of csvRows(await zip.stream("calendar.txt"))) {
      const start = parseGtfsDate(row("start_date"));
      const end = parseGtfsDate(row("end_date"));
      const set = get(row("service_id"));
      if (start === null || end === null) continue;
      const flags = names.map((n) => row(n) === "1");
      for (let d = start; d <= Math.min(end, start + MAX_RANGE_DAYS); d++) {
        if (flags[weekdayOf(d)]) set.add(d);
      }
    }
  }
  if (zip.has("calendar_dates.txt")) {
    for await (const row of csvRows(await zip.stream("calendar_dates.txt"))) {
      const date = parseGtfsDate(row("date"));
      if (date === null) continue;
      const id = row("service_id");
      if (row("exception_type") === "1") get(id).add(date);
      else if (row("exception_type") === "2") {
        let set = removed.get(id);
        if (!set) removed.set(id, set = new Set());
        set.add(date);
      }
    }
  }
  const out = new Map<string, ServiceDays>();
  for (const [id, days] of active) {
    for (const d of removed.get(id) ?? []) days.delete(d);
    if (days.size === 0) continue;
    let mask = 0;
    let first = Infinity;
    let last = -Infinity;
    for (const d of days) {
      mask |= 1 << weekdayOf(d);
      if (d < first) first = d;
      if (d > last) last = d;
    }
    out.set(id, { weekdayMask: mask, first, last });
  }
  return out;
}

function parseColor(text: string): number | null {
  return /^[0-9a-fA-F]{6}$/.test(text) ? parseInt(text, 16) : null;
}

interface TripInfo {
  route: string;
  service: string;
  headsign: string;
  shape: string;
}

interface StopTimeRow {
  stop: string;
  seq: number;
  flag: string;
}

export async function readGtfs(
  path: string,
  options: GtfsOptions,
): Promise<GtfsData> {
  const zip = await ZipArchive.open(path);
  for (
    const name of ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt"]
  ) {
    if (!zip.has(name)) throw new GtfsError(`missing ${name}`);
  }

  // agency.txt
  let timezone: string | null = null;
  const agencyNames: string[] = [];
  const agencyIds: string[] = [];
  const droppedAgencies = new Set<string>();
  if (zip.has("agency.txt")) {
    for await (const row of csvRows(await zip.stream("agency.txt"))) {
      const id = row("agency_id");
      const name = row("agency_name");
      timezone ??= row("agency_timezone") || null;
      if (options.dropAgencyNames.has(name)) {
        droppedAgencies.add(id);
        continue;
      }
      if (options.agencies && !options.agencies.has(id)) continue;
      agencyIds.push(id);
      if (name !== "") agencyNames.push(name);
    }
  }
  const agencyOk = (id: string) =>
    !droppedAgencies.has(id) &&
    (options.agencies === undefined ||
      options.agencies.has(id) ||
      // A feed with one agency may leave `agency_id` out of its routes.
      (id === "" && agencyIds.length > 0));

  // routes.txt
  const routes = new Map<string, GtfsRoute>();
  for await (const row of csvRows(await zip.stream("routes.txt"))) {
    const id = row("route_id");
    if (options.excludeRoutes.has(id) || !agencyOk(row("agency_id"))) continue;
    const mode = gtfsMode(Number(row("route_type")));
    if (mode === null || !options.modes.has(mode)) continue;
    routes.set(id, {
      id,
      short: row("route_short_name"),
      long: row("route_long_name"),
      color: parseColor(row("route_color")),
      mode,
    });
  }

  const services = await readServices(zip);

  // trips.txt
  const trips = new Map<string, TripInfo>();
  for await (const row of csvRows(await zip.stream("trips.txt"))) {
    const route = row("route_id");
    if (!routes.has(route)) continue;
    trips.set(row("trip_id"), {
      route,
      service: row("service_id"),
      headsign: row("trip_headsign"),
      shape: row("shape_id"),
    });
  }

  // stops.txt
  const stops = new Map<string, GtfsStop>();
  for await (const row of csvRows(await zip.stream("stops.txt"))) {
    const id = row("stop_id");
    stops.set(id, {
      id,
      name: row("stop_name"),
      lon: row("stop_lon") === "" ? NaN : Number(row("stop_lon")),
      lat: row("stop_lat") === "" ? NaN : Number(row("stop_lat")),
      parent: row("parent_station"),
      locationType: Number(row("location_type") || "0"),
      code: row("stop_code"),
      served: 0,
      inBox: false,
    });
  }
  for (const stop of stops.values()) {
    // A child without coordinates sits where its station sits.
    if (Number.isNaN(stop.lon) || Number.isNaN(stop.lat)) {
      const parent = stops.get(stop.parent);
      if (parent && !Number.isNaN(parent.lon)) {
        stop.lon = parent.lon;
        stop.lat = parent.lat;
      }
    }
    stop.inBox = !Number.isNaN(stop.lon) && !Number.isNaN(stop.lat) &&
      inBBox(stop.lon, stop.lat, options.bbox);
  }

  // stop_times.txt: one pass when the file is grouped by trip (it nearly
  // always is), a second collecting pass when it is not.
  const patternsByKey = new Map<string, RawPattern>();
  let stopTimes = 0;

  const finishTrip = (tripId: string, rows: StopTimeRow[]) => {
    const trip = trips.get(tripId)!;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i]!.seq < rows[i - 1]!.seq) {
        rows.sort((a, b) => a.seq - b.seq);
        break;
      }
    }
    if (rows.length < 2) return;
    const ids = rows.map((r) => r.stop);
    const flags = rows.map((r) => r.flag).join("");
    const key = `${trip.route}\u0000${ids.join("\u0001")}\u0000${flags}`;
    let pattern = patternsByKey.get(key);
    if (!pattern) {
      pattern = {
        route: trip.route,
        stops: ids,
        flags,
        tripCount: 0,
        services: new Set(),
        headsigns: new Map(),
        shapeId: trip.shape,
      };
      patternsByKey.set(key, pattern);
    }
    pattern.tripCount++;
    pattern.services.add(trip.service);
    if (trip.headsign !== "") {
      pattern.headsigns.set(
        trip.headsign,
        (pattern.headsigns.get(trip.headsign) ?? 0) + 1,
      );
    }
  };

  const readStopTimes = async (collect: boolean): Promise<boolean> => {
    patternsByKey.clear();
    for (const stop of stops.values()) stop.served = 0;
    stopTimes = 0;
    const done = new Set<string>();
    const all = new Map<string, StopTimeRow[]>();
    let current = "";
    let rows: StopTimeRow[] = [];
    for await (const row of csvRows(await zip.stream("stop_times.txt"))) {
      const tripId = row("trip_id");
      const trip = trips.get(tripId);
      if (trip === undefined) continue;
      stopTimes++;
      if (!collect && tripId !== current) {
        if (current !== "") {
          finishTrip(current, rows);
          done.add(current);
        }
        if (done.has(tripId)) return false;
        current = tripId;
        rows = [];
      }
      const stop = stops.get(row("stop_id"));
      if (stop === undefined || !stop.inBox) continue;
      const flag = row("pickup_type") === "1" && row("drop_off_type") === "1"
        ? "0"
        : "1";
      const entry: StopTimeRow = {
        stop: stop.id,
        seq: Number(row("stop_sequence")),
        flag,
      };
      if (collect) {
        const list = all.get(tripId);
        if (list) list.push(entry);
        else all.set(tripId, [entry]);
      } else rows.push(entry);
      if (flag === "1") stop.served |= modeBit(routes.get(trip.route)!.mode);
    }
    if (collect) { for (const [id, list] of all) finishTrip(id, list); }
    else if (current !== "") finishTrip(current, rows);
    return true;
  };
  if (!await readStopTimes(false)) await readStopTimes(true);

  const patterns = [...patternsByKey.values()];

  // shapes.txt, for the shapes the patterns use
  const shapes = new Map<string, LonLat[]>();
  const wanted = new Set(
    patterns.map((p) => p.shapeId).filter((s) => s !== ""),
  );
  if (!options.dropShapes && wanted.size > 0 && zip.has("shapes.txt")) {
    const points = new Map<string, { seq: number; p: LonLat }[]>();
    for await (const row of csvRows(await zip.stream("shapes.txt"))) {
      const id = row("shape_id");
      if (!wanted.has(id)) continue;
      const lon = Number(row("shape_pt_lon"));
      const lat = Number(row("shape_pt_lat"));
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      const entry = {
        seq: Number(row("shape_pt_sequence")),
        p: [lon, lat] as LonLat,
      };
      const list = points.get(id);
      if (list) list.push(entry);
      else points.set(id, [entry]);
    }
    for (const [id, list] of points) {
      list.sort((a, b) => a.seq - b.seq);
      shapes.set(id, list.map((e) => e.p));
    }
  }

  return {
    timezone,
    agencyNames,
    stops,
    routes,
    patterns,
    services,
    shapes,
    stats: { trips: trips.size, stopTimes },
  };
}
