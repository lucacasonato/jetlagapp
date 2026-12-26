// The symbol that stands for a layer in the layer list.

import type { LegendSymbol, MapLayerId, PointCategoryKey } from "@jetlag/map";

export function layerSymbol(id: MapLayerId): LegendSymbol {
  switch (id) {
    case "stations":
      return { kind: "station", state: "default" };
    case "players:self":
      return { kind: "player", role: "seeker", tier: "fresh", self: true };
    case "players:team":
    case "players:seekers":
      return { kind: "player", role: "seeker", tier: "fresh", self: false };
    case "hider:zone":
      return { kind: "zone", variant: "own" };
    case "hider:candidates":
      return { kind: "zone", variant: "preview" };
    case "revealed":
      return { kind: "zone", variant: "revealed" };
    case "transitLines":
      return { kind: "line", mode: "rail", color: "" };
    case "metroLines":
      return { kind: "line", mode: "metro", color: "" };
    case "questions":
      return { kind: "diagram", outcome: "no" };
    case "eliminated":
      return { kind: "eliminated" };
    case "candidates":
      return { kind: "candidate" };
    case "border":
      return { kind: "border" };
    case "exclusions":
      return { kind: "exclusion" };
    case "adminDivisions:1":
      return { kind: "division", level: 1 };
    case "adminDivisions:2":
      return { kind: "division", level: 2 };
    case "adminDivisions:3":
      return { kind: "division", level: 3 };
    case "adminDivisions:4":
      return { kind: "division", level: 4 };
    default:
      return {
        kind: "poi",
        category: id.slice("pois:".length) as PointCategoryKey,
      };
  }
}
