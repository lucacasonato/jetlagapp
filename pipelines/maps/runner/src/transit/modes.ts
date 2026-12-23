import { TRANSIT_MODES, type TransitMode } from "@jetlag/geo/format";

/** Bit of a mode in the station table's `modes` mask. */
export function modeBit(mode: TransitMode): number {
  return 1 << TRANSIT_MODES.indexOf(mode);
}

export function maskOf(modes: Iterable<TransitMode>): number {
  let mask = 0;
  for (const m of modes) mask |= modeBit(m);
  return mask;
}

/** GTFS `route_type`, basic and extended (02 §1.5). Null for types that are not passenger transit here. */
export function gtfsMode(routeType: number): TransitMode | null {
  if (routeType >= 100 && routeType <= 117) return "rail";
  if (routeType >= 200 && routeType <= 209) return "bus"; // coach
  if (routeType >= 400 && routeType <= 404) return "metro";
  if (routeType === 405) return "monorail";
  if (routeType >= 700 && routeType <= 716) return "bus";
  if (routeType === 800) return "bus";
  if (routeType >= 900 && routeType <= 906) return "tram";
  if (routeType >= 1000 && routeType <= 1021) return "ferry";
  if (routeType >= 1300 && routeType <= 1400) return "funicular";
  switch (routeType) {
    case 0:
      return "tram";
    case 1:
      return "metro";
    case 2:
      return "rail";
    case 3:
    case 11:
      return "bus";
    case 4:
      return "ferry";
    case 5:
    case 6:
    case 7:
      return "funicular";
    case 12:
      return "monorail";
    default:
      return null;
  }
}

/** OSM `route=*` of a route relation. */
export function osmRouteMode(route: string | undefined): TransitMode | null {
  switch (route) {
    case "train":
      return "rail";
    case "subway":
      return "metro";
    case "light_rail":
      return "light_rail";
    case "tram":
      return "tram";
    case "bus":
    case "trolleybus":
      return "bus";
    case "ferry":
      return "ferry";
    case "monorail":
      return "monorail";
    case "funicular":
      return "funicular";
    default:
      return null;
  }
}

/** Modes of a stop-like OSM element, from its own tags. Empty when it isn't one. */
export function osmStopModes(tags: Record<string, string>): TransitMode[] {
  const out = new Set<TransitMode>();
  const yes = (key: string) => tags[key] === "yes";
  if (tags.railway === "station" || tags.railway === "halt") {
    switch (tags.station) {
      case "subway":
        out.add("metro");
        break;
      case "light_rail":
        out.add("light_rail");
        break;
      case "monorail":
        out.add("monorail");
        break;
      case "funicular":
        out.add("funicular");
        break;
      default:
        if (yes("subway") && !yes("train")) out.add("metro");
        else if (yes("light_rail") && !yes("train")) out.add("light_rail");
        else out.add("rail");
    }
  }
  if (tags.railway === "tram_stop") out.add("tram");
  if (tags.public_transport === "station") {
    if (yes("train")) out.add("rail");
    if (yes("subway")) out.add("metro");
    if (yes("light_rail")) out.add("light_rail");
    if (yes("tram")) out.add("tram");
    if (yes("bus") || yes("trolleybus")) out.add("bus");
    if (yes("ferry")) out.add("ferry");
    if (yes("monorail")) out.add("monorail");
    if (yes("funicular")) out.add("funicular");
  }
  if (tags.highway === "bus_stop" || tags.amenity === "bus_station") {
    out.add("bus");
  }
  if (tags.amenity === "ferry_terminal") out.add("ferry");
  if (tags.aerialway === "station") out.add("funicular");
  return [...out];
}

export function modesOfMask(mask: number): TransitMode[] {
  return TRANSIT_MODES.filter((_, i) => (mask & (1 << i)) !== 0);
}
