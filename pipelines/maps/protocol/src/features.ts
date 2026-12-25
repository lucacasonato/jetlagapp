// Build inputs for admin divisions and point categories (02 §1.8, §1.9).
// `mod.ts` puts them into `BuildInputs`.
import { z } from "zod";
import {
  CATEGORY_KEYS,
  InstantString,
  PlainDateString,
} from "@jetlag/geo/format";

const OsmRelationId = z.int().positive();

const Position = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-90).max(90),
]);
const Ring = z.array(Position).min(4);
const PolygonCoords = z.array(Ring).min(1);

/** Polygons an author imported for a division level (rule `custom`). */
export const CustomDivisionFeatures = z.object({
  type: z.literal("FeatureCollection"),
  features: z.array(z.object({
    type: z.literal("Feature"),
    properties: z.object({ name: z.string().min(1).optional() }).nullable()
      .optional(),
    geometry: z.discriminatedUnion("type", [
      z.object({ type: z.literal("Polygon"), coordinates: PolygonCoords }),
      z.object({
        type: z.literal("MultiPolygon"),
        coordinates: z.array(PolygonCoords).min(1),
      }),
    ]),
  })).max(10_000),
});
export type CustomDivisionFeatures = z.infer<typeof CustomDivisionFeatures>;

/**
 * One rule of a game division level (02 §1.8). The rules of a level are
 * evaluated in order and the polygons they select are united. `none` ends the
 * list: later rules are ignored, and a list that starts with `none` marks the
 * level "not applicable".
 */
export const AdminLevelRule = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("osmLevel"),
    level: z.int().min(2).max(12),
    /** Only boundaries inside this OSM relation, for example level 6 in NYC. */
    within: OsmRelationId.optional(),
  }),
  z.object({
    kind: z.literal("osmRelations"),
    ids: z.array(OsmRelationId).min(1).max(1_000),
  }),
  z.object({ kind: z.literal("custom"), features: CustomDivisionFeatures }),
  z.object({ kind: z.literal("none") }),
]);
export type AdminLevelRule = z.infer<typeof AdminLevelRule>;

export const AdminLevelConfig = z.object({
  /** The author's name for the level ("canton"). User content. */
  name: z.string().min(1).max(80).optional(),
  rules: z.array(AdminLevelRule).max(20),
});
export type AdminLevelConfig = z.infer<typeof AdminLevelConfig>;

export const ADMIN_GAME_LEVELS = ["1", "2", "3", "4"] as const;
export const AdminLevels = z.partialRecord(
  z.enum(ADMIN_GAME_LEVELS),
  AdminLevelConfig,
);
export type AdminLevels = z.infer<typeof AdminLevels>;

/** The parts of `CategoryConfig` (02 §1.1) that change what a build selects. */
export const CategoryConfigInput = z.object({
  enabled: z.boolean().optional(),
  /**
   * balanced: the table of 02 §1.9. strict: low-confidence suggestions are not
   * kept. inclusive: medium-confidence candidates are included, not queued.
   */
  reviewPolicy: z.enum(["strict", "balanced", "inclusive"]).optional(),
  options: z.record(z.string(), z.union([z.boolean(), z.number()])).optional(),
  /** The author's sentences after the default definition (user content, 02 §1.9). */
  authorDefinition: z.string().max(1000).optional(),
});
export type CategoryConfigInput = z.infer<typeof CategoryConfigInput>;

export const CategoryConfigs = z.partialRecord(
  z.enum(CATEGORY_KEYS),
  CategoryConfigInput,
);
export type CategoryConfigs = z.infer<typeof CategoryConfigs>;

/**
 * Pinned optional signal sources (02 §2.2). Each names a prepared file in the
 * source cache (`features/signals.ts` documents the layout). Leaving one out
 * means the build runs on OSM tags and the Wikidata ids inside OSM only.
 */
export const SignalSources = z.object({
  wikidataDumpAt: InstantString.optional(),
  overtureRelease: z.string().regex(/^[0-9A-Za-z._-]{1,40}$/).optional(),
  ourAirportsDate: PlainDateString.optional(),
});
export type SignalSources = z.infer<typeof SignalSources>;
