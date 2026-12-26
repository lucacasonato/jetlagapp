// Player positions as GL features (02 §6.3, 04 §5.7). The input is already
// role-filtered: the map never decides who may see whom (D6). The staleness
// tier picks the marker image and the age chip.

import { circlePolygon } from "./geometry.ts";
import type {
  FeatureCollection,
  PointGeometry,
  PolygonGeometry,
  Position,
} from "./scene.ts";
import {
  defaultThresholds,
  fixAge,
  type StalenessThresholds,
  type StalenessTier,
  stalenessTier,
  TIER_OPACITY,
} from "./staleness.ts";

export type PlayerRole = "seeker" | "hider";

/** Which toggle a player belongs to (02 §3.1). */
export type PlayerGroup = "self" | "team" | "seekers";

export interface PlayerInput {
  readonly id: string;
  readonly role: PlayerRole;
  readonly group: PlayerGroup;
  /** First letter shown on the marker (user text, not translated). */
  readonly initial: string;
  readonly position: Position;
  /** Degrees clockwise from north. Absent: not moving or unknown. */
  readonly heading?: number | undefined;
  /** Horizontal accuracy in metres. */
  readonly accuracyM?: number | undefined;
  readonly fixAt: Temporal.Instant;
}

export interface PlayerProps {
  readonly id: string;
  readonly role: PlayerRole;
  readonly group: PlayerGroup;
  readonly layerId: string;
  readonly tier: StalenessTier;
  /** Name of the marker image. */
  readonly icon: string;
  readonly initial: string;
  /** The age chip text, empty for a fresh fix. Resolved by the caller. */
  readonly ageLabel: string;
  readonly opacity: number;
  /** Degrees, or -1 for none (also for aging fixes and older). */
  readonly heading: number;
}

export interface HaloProps {
  readonly id: string;
  readonly role: PlayerRole;
  readonly layerId: string;
}

export interface PlayerData {
  readonly points: FeatureCollection<PointGeometry, PlayerProps>;
  readonly halos: FeatureCollection<PolygonGeometry, HaloProps>;
}

export function playerIconName(
  role: PlayerRole,
  tier: StalenessTier,
  self: boolean,
): string {
  return `player:${role}:${tier}:${self ? 1 : 0}`;
}

export function playerLayerId(group: PlayerGroup): string {
  return `players:${group}`;
}

export interface PlayerOptions {
  readonly now: Temporal.Instant;
  readonly thresholds?: StalenessThresholds;
  /**
   * The age chip text for a tier and the age of the fix. Called for every
   * tier but fresh. The text comes from the message catalog.
   */
  readonly ageLabel: (tier: StalenessTier, age: Temporal.Duration) => string;
}

/** Minimum halo radius worth drawing, metres. Smaller is the marker itself. */
const MIN_HALO_M = 8;

export function playerData(
  players: readonly PlayerInput[],
  options: PlayerOptions,
): PlayerData {
  const thresholds = options.thresholds ?? defaultThresholds();
  const points = [];
  const halos = [];
  for (const p of players) {
    const tier = stalenessTier(p.fixAt, options.now, thresholds);
    const self = p.group === "self";
    const layerId = playerLayerId(p.group);
    points.push({
      type: "Feature" as const,
      id: p.id,
      geometry: { type: "Point" as const, coordinates: p.position },
      properties: {
        id: p.id,
        role: p.role,
        group: p.group,
        layerId,
        tier,
        icon: playerIconName(p.role, tier, self),
        initial: tier === "lost" ? "" : p.initial,
        ageLabel: tier === "fresh"
          ? ""
          : options.ageLabel(tier, fixAge(p.fixAt, options.now)),
        opacity: TIER_OPACITY[tier],
        // Heading is stale information after the first seconds.
        heading: p.heading === undefined || tier === "stale" || tier === "lost"
          ? -1
          : p.heading,
      },
    });
    if (
      p.accuracyM !== undefined && p.accuracyM >= MIN_HALO_M &&
      (tier === "fresh" || tier === "aging")
    ) {
      halos.push({
        type: "Feature" as const,
        id: p.id,
        geometry: circlePolygon(p.position, p.accuracyM, 48),
        properties: { id: p.id, role: p.role, layerId },
      });
    }
  }
  return {
    points: { type: "FeatureCollection", features: points },
    halos: { type: "FeatureCollection", features: halos },
  };
}
