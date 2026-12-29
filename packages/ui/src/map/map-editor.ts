// Types and helpers of the map authoring components (DS-11, 02 §1.2–1.12):
// the editor shell, the border editor, the transit picker, the station editor
// and the draft status. The components take props and report through
// callbacks; the screen (SCR-04a, SCR-04b) holds the draft, its op log and the
// undo history, and talks to the API.

import type {
  BorderPart,
  BorderPartMode,
  EditorStationState,
  MultiPoly,
  Position,
  TransitMode,
} from "@jetlag/map";
import type { MsgRef, TextContent } from "../msg.ts";

export type { BorderPart, BorderPartMode, EditorStationState, TransitMode };

// ---- Shell ----

/** How a step stands: nothing yet, fine, with warnings, with errors (02 §1.2). */
export type StepStatus = "none" | "ok" | "warning" | "error";

export interface EditorStep {
  readonly id: string;
  readonly label: TextContent;
  readonly status?: StepStatus | undefined;
  /** Open review-queue items in the step. */
  readonly badge?: number | undefined;
}

/**
 * Where the draft is (02 §1.12): `saved`, `saving` (an edit is on its way),
 * `offline` (edits wait on this device), `conflict` (the draft changed on the
 * server: reload), `readOnly` (another session holds the lock).
 */
export type DraftSaveState =
  | "saved"
  | "saving"
  | "offline"
  | "conflict"
  | "readOnly";

// ---- Exclusion zones ----

/** A zone nobody should enter (02 §1.4): its outline and the author's label. */
export interface ExclusionView {
  readonly id: string;
  /** The outer ring, without repeating the first point. */
  readonly ring: readonly Position[];
  /** Author content: "Construction site". */
  readonly label?: string | undefined;
}

// ---- Versions ----

/** A published version of a map, as the version list shows it (02 §1.12). */
export interface MapVersionRow {
  readonly id: string;
  readonly number: number;
  readonly lifecycle: "current" | "superseded" | "deprecated";
  readonly publishedAt: Temporal.Instant | undefined;
  /** Author content, required on publish. */
  readonly changelog: string;
  readonly stationCount: number;
  readonly areaM2: number;
}

// ---- Border ----

/** What a press on the map does in the border step. */
export type BorderTool = "select" | "draw";

/** A part of the border with what the list says about it. */
export interface BorderPartView extends BorderPart {
  /** An imported boundary's name (data). Drawn parts are numbered. */
  readonly name?: string | undefined;
}

/** A boundary the search found (an OSM admin area, 02 §1.3). */
export interface BoundaryResult {
  readonly id: string;
  /** The boundary's name (data). */
  readonly name: string;
  /** Its kind: "Country", "Canton", "Municipality" (a catalog message). */
  readonly level: TextContent;
  /** Where it is, to tell two of the same name apart (data). */
  readonly context?: string | undefined;
  readonly areaM2: number;
  readonly geometry: MultiPoly;
}

export type BoundarySearchState = "idle" | "searching" | "done" | "error";

// ---- Transit ----

/** Where a transit system comes from (02 §1.5). */
export type TransitSource = "gtfs" | "osm" | "manual";

export interface TransitLineView {
  readonly id: string;
  /** The line's name or number (data). */
  readonly name: string;
  /** The operator's colour, `#rrggbb` (data, not a token). */
  readonly colour: string;
  readonly mode: TransitMode;
  readonly stationCount: number;
  readonly included: boolean;
}

export interface TransitSystemView {
  readonly id: string;
  /** Network or feed name (data): "SBB", "Tokyo Metro". */
  readonly name: string;
  readonly source: TransitSource;
  readonly lines: readonly TransitLineView[];
  /** The feed is older than 90 days or its calendar has run out. */
  readonly stale?: boolean | undefined;
}

// ---- Stations ----

export interface StationIssue {
  readonly severity: "error" | "warning";
  readonly text: TextContent;
}

export interface StationView {
  readonly id: string;
  /** The curated name (data): the official name on this map. */
  readonly name: string;
  readonly at: Position;
  readonly state: EditorStationState;
  readonly modes: readonly TransitMode[];
  /** Why it is excluded, a reason code (`EXCLUDE_REASONS`). */
  readonly reason?: ExcludeReason | undefined;
  readonly issue?: StationIssue | undefined;
}

/** Why an author takes a station out (02 §1.6 "remove, with a reason code"). */
export const EXCLUDE_REASONS = [
  "duplicate",
  "closed",
  "unsafe",
  "notTransit",
  "other",
] as const;
export type ExcludeReason = (typeof EXCLUDE_REASONS)[number];

export type StationFilter = "all" | "included" | "excluded" | "issues";

/** Graphemes of a name, as Station name's length counts them (02 §1.6). */
export function nameLength(name: string, locale?: string): number {
  const segmenter = new Intl.Segmenter(locale, { granularity: "grapheme" });
  let count = 0;
  for (const _ of segmenter.segment(name)) count++;
  return count;
}

// ---- Draft status ----

export type ValidationSeverity = "error" | "warning" | "info";

/** One entry of the validation report (`zValidationEntry` of the maps API). */
export interface ValidationEntry {
  readonly code: string;
  readonly severity: ValidationSeverity;
  readonly params: Readonly<Record<string, string | number | boolean>>;
  /** Stations and features it is about: "Show on map" goes there. */
  readonly featureRefs: readonly string[];
  readonly fix?: string | undefined;
}

/** The steps of a build, in order (`BUILD_STEPS` of the maps protocol). */
export const BUILD_STEPS = [
  "snapshot",
  "extract",
  "clip",
  "layers",
  "bundle",
  "basemap",
  "publish",
  "pack",
] as const;
export type BuildStep = (typeof BUILD_STEPS)[number];

/**
 * A build of the draft (`zMapBuild`): `none` (never built), `running` (at
 * `step`), `succeeded`, `failed` (with `failure`, a failure code), and
 * `stale` when it succeeded but the draft changed since.
 */
export interface BuildView {
  /**
   * `queued`: started and waiting for a builder; `running`: a step is under
   * way (`step`); `failed` with the server's reason (`failure`).
   */
  readonly state:
    | "none"
    | "queued"
    | "running"
    | "succeeded"
    | "failed"
    | "stale";
  readonly step?: BuildStep | undefined;
  readonly failure?: string | undefined;
  /** When a finished build finished. */
  readonly finishedAt?: Temporal.Instant | undefined;
}

export type PublishState = "idle" | "publishing" | "published" | "failed";

export const MAX_CHANGELOG_CHARS = 500;

/**
 * The message key of a validation code and part: `BORDER_INVALID` reads
 * `maps.validation.borderInvalid.title` and `.body`.
 */
export function validationKey(code: string, part: "title" | "body"): string {
  const [first = "", ...rest] = code.toLowerCase().split("_");
  const name = first +
    rest.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
  return `maps.validation.${name}.${part}`;
}

/** Severity first (errors, warnings, info), then the report's order. */
export function sortedEntries(
  entries: readonly ValidationEntry[],
): { entry: ValidationEntry; index: number }[] {
  const rank: Record<ValidationSeverity, number> = {
    error: 0,
    warning: 1,
    info: 2,
  };
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) =>
      rank[a.entry.severity] - rank[b.entry.severity] || a.index - b.index
    );
}

/** What stops the publish button, first reason first; `undefined` when it can go. */
export function publishBlocker(input: {
  readonly build: BuildView;
  readonly entries: readonly ValidationEntry[];
  readonly acknowledged: ReadonlySet<number>;
  readonly changelog: string;
}): MsgRef | undefined {
  if (input.build.state === "failed") {
    return { key: "maps.editor.publish.blocked.failed" };
  }
  if (input.build.state !== "succeeded") {
    return { key: "maps.editor.publish.blocked.build" };
  }
  const errors = input.entries.filter((e) => e.severity === "error").length;
  if (errors > 0) {
    return {
      key: "maps.editor.publish.blocked.errors",
      params: { count: errors },
    };
  }
  const open =
    input.entries.filter((e, i) =>
      e.severity === "warning" && !input.acknowledged.has(i)
    ).length;
  if (open > 0) {
    return {
      key: "maps.editor.publish.blocked.warnings",
      params: { count: open },
    };
  }
  if (input.changelog.trim() === "") {
    return { key: "maps.editor.publish.blocked.changelog" };
  }
  return undefined;
}
