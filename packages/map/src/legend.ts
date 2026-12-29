// The legend's contents: one entry per symbol on the map right now, so the
// legend explains what a player can see and nothing else. The text of an entry
// is a message key; the symbol is drawn by the UI from `shapes.ts`.

import type { PointCategoryKey } from "@jetlag/geo/format";
import type { DiagramOutcome, QuestionGeometry } from "./diagram.ts";
import type { MapLayerId } from "./layers.ts";
import { lookOf, type OverlayMode, shownInMode } from "./overlays.ts";
import { MODE_STYLES } from "./layers.ts";
import { DIAGRAM_OUTCOMES } from "./diagram.ts";
import type { PlayerGroup, PlayerRole } from "./players.ts";
import type { MapScene, StationState } from "./scene.ts";
import { POI_GLYPHS } from "./shapes.ts";
import type { StalenessTier } from "./staleness.ts";
import type { ZoneVariant } from "./zones.ts";

export type LegendSymbol =
  | { readonly kind: "diagram"; readonly outcome: DiagramOutcome }
  | { readonly kind: "askPoint"; readonly end: boolean }
  | { readonly kind: "feature" }
  | { readonly kind: "radius" }
  | { readonly kind: "eliminated" }
  | { readonly kind: "candidate" }
  | { readonly kind: "station"; readonly state: StationState }
  | {
    readonly kind: "player";
    readonly role: PlayerRole;
    readonly tier: StalenessTier;
    readonly self: boolean;
  }
  | { readonly kind: "poi"; readonly category: PointCategoryKey }
  | { readonly kind: "zone"; readonly variant: ZoneVariant }
  | { readonly kind: "border" }
  | { readonly kind: "exclusion" }
  | { readonly kind: "division"; readonly level: 1 | 2 | 3 | 4 }
  | { readonly kind: "line"; readonly mode: string; readonly color: string };

export interface LegendEntry {
  readonly id: string;
  /** The message key of the entry's text. */
  readonly key: string;
  readonly symbol: LegendSymbol;
}

export interface LegendSection {
  readonly id:
    | "stations"
    | "players"
    | "zones"
    | "transit"
    | "pois"
    | "areas"
    | "questions";
  readonly entries: readonly LegendEntry[];
}

export interface LegendInput {
  readonly scene: MapScene;
  readonly visible: ReadonlySet<MapLayerId>;
  /** The station states on the map now. */
  readonly stationStates: ReadonlySet<StationState>;
  /** The player marks on the map now. */
  readonly players: readonly {
    readonly role: PlayerRole;
    readonly group: PlayerGroup;
    readonly tier: StalenessTier;
  }[];
  readonly zones: readonly ZoneVariant[];
  /** The question overlays on the map now (DS-10b). */
  readonly questions?: readonly {
    readonly geometry: QuestionGeometry;
    readonly mode: OverlayMode;
  }[];
  /** Whether a ruled-out area / a possible-area edge is on the map. */
  readonly eliminated?: boolean;
  readonly candidates?: boolean;
}

const STATION_KEY: Readonly<Record<StationState, string>> = {
  default: "maps.legend.station.default",
  candidate: "maps.legend.station.candidate",
  eliminated: "maps.legend.station.eliminated",
  selected: "maps.legend.station.selected",
  revealed: "maps.legend.station.revealed",
  timeTrap: "maps.legend.station.timeTrap",
};

const TIER_KEY: Readonly<Record<StalenessTier, string>> = {
  fresh: "live",
  aging: "aging",
  stale: "stale",
  lost: "lost",
};

const ZONE_KEY: Readonly<Record<ZoneVariant, string>> = {
  own: "maps.legend.zone.own",
  preview: "maps.legend.zone.preview",
  revealed: "maps.legend.zone.revealed",
};

const ZONE_LAYER: Readonly<Record<ZoneVariant, MapLayerId>> = {
  own: "hider:zone",
  preview: "hider:candidates",
  revealed: "revealed",
};

/** Transit modes the legend knows a name for. */
const KNOWN_MODES = new Set(Object.keys(MODE_STYLES));

export function legendSections(input: LegendInput): readonly LegendSection[] {
  const { scene, visible } = input;
  const sections: LegendSection[] = [];

  if (visible.has("stations") && scene.counts.stations > 0) {
    const states = ([
      "default",
      "candidate",
      "eliminated",
      "selected",
      "revealed",
      "timeTrap",
    ] as const).filter((s) => s === "default" || input.stationStates.has(s));
    sections.push({
      id: "stations",
      entries: states.map((state) => ({
        id: `station:${state}`,
        key: STATION_KEY[state],
        symbol: { kind: "station", state },
      })),
    });
  }

  const players: LegendEntry[] = [];
  const seen = new Set<string>();
  const visiblePlayers = input.players.filter((p) =>
    visible.has(`players:${p.group}` as MapLayerId)
  );
  const push = (
    id: string,
    key: string,
    role: PlayerRole,
    tier: StalenessTier,
    self: boolean,
  ) => {
    if (seen.has(id)) return;
    seen.add(id);
    players.push({
      id,
      key,
      symbol: { kind: "player", role, tier, self },
    });
  };
  const own = visiblePlayers.find((p) => p.group === "self");
  if (own !== undefined) {
    push("self", "maps.legend.player.self", own.role, "fresh", true);
  }
  // Team and other seekers look the same: the marks tell the roles apart.
  const others = visiblePlayers.filter((p) => p.group !== "self");
  if (others.some((p) => p.role === "seeker")) {
    push("seeker", "maps.legend.player.seeker", "seeker", "fresh", false);
  }
  if (others.some((p) => p.role === "hider")) {
    push("hider", "maps.legend.player.hider", "hider", "fresh", false);
  }
  const tiers = new Set(visiblePlayers.map((p) => p.tier));
  for (const tier of ["aging", "stale", "lost"] as const) {
    if (!tiers.has(tier)) continue;
    const role = visiblePlayers.find((p) => p.tier === tier)!.role;
    push(
      `tier:${tier}`,
      `maps.legend.player.${TIER_KEY[tier]}`,
      role,
      tier,
      false,
    );
  }
  if (players.length > 0) sections.push({ id: "players", entries: players });

  const zones = input.zones.filter((z) => visible.has(ZONE_LAYER[z]));
  if (zones.length > 0) {
    sections.push({
      id: "zones",
      entries: zones.map((variant) => ({
        id: `zone:${variant}`,
        key: ZONE_KEY[variant],
        symbol: { kind: "zone", variant },
      })),
    });
  }

  const transit: LegendEntry[] = [];
  const seenModes = new Set<string>();
  for (const line of scene.lines) {
    const layer: MapLayerId = line.mode === "metro"
      ? "metroLines"
      : "transitLines";
    if (!visible.has(layer)) continue;
    if (seenModes.has(line.mode)) continue;
    seenModes.add(line.mode);
    transit.push({
      id: `mode:${line.mode}`,
      key: `maps.legend.mode.${
        KNOWN_MODES.has(line.mode) ? line.mode : "other"
      }`,
      symbol: { kind: "line", mode: line.mode, color: line.color },
    });
  }
  if (transit.length > 0) sections.push({ id: "transit", entries: transit });

  const pois: LegendEntry[] = [];
  for (const key of Object.keys(scene.counts.pois) as PointCategoryKey[]) {
    if (!visible.has(`pois:${key}`) || POI_GLYPHS[key] === undefined) continue;
    pois.push({
      id: `poi:${key}`,
      key: `maps.layer.pois.${key}`,
      symbol: { kind: "poi", category: key },
    });
  }
  if (pois.length > 0) sections.push({ id: "pois", entries: pois });

  const questions: LegendEntry[] = [];
  const asked = visible.has("questions") ? input.questions ?? [] : [];
  // What is drawn: an outcome, or the "no" side of a result, which is kept
  // (solid) and so is not the "no" side of a preview (hatched).
  const outcomes = new Set<DiagramOutcome | "noKept">();
  const lines = new Set<string>();
  const points = new Set<string>();
  for (const q of asked) {
    for (const r of q.geometry.regions) {
      if (shownInMode(q.mode, r) && r.polygons.length > 0) {
        outcomes.add(
          r.outcome === "no" && lookOf(q.mode, r) !== r.outcome
            ? "noKept"
            : r.outcome,
        );
      }
    }
    for (const l of q.geometry.lines) lines.add(l.kind);
    for (const p of q.geometry.points) points.add(p.kind);
  }
  for (const outcome of [...DIAGRAM_OUTCOMES, "noKept"] as const) {
    if (!outcomes.has(outcome)) continue;
    questions.push({
      id: `diagram:${outcome}`,
      key: `maps.legend.question.${outcome}`,
      symbol: {
        kind: "diagram",
        outcome: outcome === "noKept" ? "yes" : outcome,
      },
    });
  }
  if (lines.size > 0) {
    questions.push({
      id: "radius",
      key: "maps.legend.question.radius",
      symbol: { kind: "radius" },
    });
  }
  if (points.has("ask")) {
    questions.push({
      id: "ask",
      key: "maps.legend.question.ask",
      symbol: { kind: "askPoint", end: false },
    });
  }
  if (points.has("askEnd")) {
    questions.push({
      id: "askEnd",
      key: "maps.legend.question.askEnd",
      symbol: { kind: "askPoint", end: true },
    });
  }
  if (points.has("feature")) {
    questions.push({
      id: "feature",
      key: "maps.legend.question.feature",
      symbol: { kind: "feature" },
    });
  }
  if (visible.has("eliminated") && input.eliminated === true) {
    questions.push({
      id: "eliminated",
      key: "maps.legend.eliminated",
      symbol: { kind: "eliminated" },
    });
  }
  if (visible.has("candidates") && input.candidates === true) {
    questions.push({
      id: "candidate",
      key: "maps.legend.candidate",
      symbol: { kind: "candidate" },
    });
  }
  if (questions.length > 0) {
    sections.push({ id: "questions", entries: questions });
  }

  const areas: LegendEntry[] = [];
  if (visible.has("border")) {
    areas.push({
      id: "border",
      key: "maps.legend.border",
      symbol: { kind: "border" },
    });
  }
  if (visible.has("exclusions") && scene.counts.exclusions > 0) {
    areas.push({
      id: "exclusion",
      key: "maps.legend.exclusion",
      symbol: { kind: "exclusion" },
    });
  }
  for (const level of [1, 2, 3, 4] as const) {
    if (!visible.has(`adminDivisions:${level}`)) continue;
    if (scene.counts.divisions[level] === 0) continue;
    areas.push({
      id: `division:${level}`,
      key: `maps.layer.adminDivisions.level${level}`,
      symbol: { kind: "division", level },
    });
  }
  if (areas.length > 0) sections.push({ id: "areas", entries: areas });

  return sections;
}
