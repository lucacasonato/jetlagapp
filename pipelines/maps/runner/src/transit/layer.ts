// The transit layer of a build (02 §1.5-1.7, §2.9): sources in, stations,
// lines and stop patterns out, with the author's overrides applied.
import type {
  AttributionEntry,
  FeedVersionRef,
  TransitMode,
} from "@jetlag/geo/format";
import type { BuildInputs } from "@jetlag/maps-protocol";
import { clipAreaOf } from "../area.ts";
import { BuildFailure } from "../errors.ts";
import type { LoadedFeed } from "./feeds.ts";
import { GtfsError, readGtfs } from "./gtfs.ts";
import { gtfsSource } from "./gtfs-source.ts";
import { modeBit } from "./modes.ts";
import { osmSource, readOpl } from "./osm.ts";
import { ZipError } from "./zip.ts";
import { buildNetwork, type Network } from "./patterns.ts";
import {
  mergeStations,
  type Orphan,
  type ReviewItem,
  type StationDraft,
  type StationResult,
} from "./stations.ts";
import type { SourceData } from "./types.ts";

export interface TransitLayer {
  stations: StationDraft[];
  network: Network;
  attribution: AttributionEntry[];
  feeds: FeedVersionRef[];
  /** For the curation API (MAP-06b): what the author still has to decide. */
  reviewQueue: ReviewItem[];
  /** Author decisions that matched nothing in this build. */
  orphans: Orphan[];
  /** Groups of stops left out because none has a name. */
  unnamed: number;
  /** Stations the drawn border and the exclusion zones took out (02 §1.4). */
  dropped: StationResult["dropped"];
}

/** Progress codes of the layer step. Counts only, never places. */
export type LayerProgress = (
  code: string,
  extra?: { count?: number },
) => void;

/** Reads every source down to candidates, lines and patterns. */
export async function readSources(
  inputs: BuildInputs,
  feeds: readonly LoadedFeed[],
  oplPath: string | null,
  progress: LayerProgress,
): Promise<{ sources: SourceData[]; attribution: AttributionEntry[] }> {
  const bbox = inputs.border.bbox;
  const modes = new Set<TransitMode>(inputs.transit.modes);
  const sources: SourceData[] = [];
  const attribution: AttributionEntry[] = [];

  for (const feed of feeds) {
    const selection = feed.selection;
    let data;
    try {
      data = await readGtfs(feed.path, {
        bbox,
        modes,
        excludeRoutes: new Set(selection.excludeRoutes),
        agencies: selection.agencies ? new Set(selection.agencies) : undefined,
        dropAgencyNames: new Set(feed.info.dropAgencyNames),
        dropShapes: feed.info.dropShapes,
      });
    } catch (error) {
      if (error instanceof GtfsError || error instanceof ZipError) {
        throw new BuildFailure("input.invalid", {
          reason: error instanceof GtfsError ? `gtfs.${error.reason}` : "zip",
          feed: selection.feedId,
        }, { cause: error });
      }
      throw error;
    }
    progress("layers.feed_read", { count: data.stats.stopTimes });
    const source = gtfsSource(selection.feedId, data, {
      bbox,
      fallbackTimeZone: inputs.primaryTimeZone,
    });
    sources.push(source);
    if (source.candidates.length === 0 && source.patterns.length === 0) {
      continue;
    }
    const license = feed.info.license;
    const publisher = license.publisher ??
      (data.agencyNames.length > 0 ? data.agencyNames.join(", ") : undefined);
    const url = license.publisherUrl ?? license.url;
    attribution.push({
      id: `feed:${selection.feedId}`,
      kind: "feed",
      text: license.attributionText ?? publisher ?? selection.feedId,
      ...(url ? { url } : {}),
      ...(license.spdx ? { license: license.spdx } : {}),
    });
  }

  if (oplPath !== null) {
    sources.push(osmSource(await readOpl(oplPath), { bbox, modes }));
  }
  return { sources, attribution };
}

/** Merges stops into stations and builds lines and patterns. Pure: no I/O. */
export function deriveTransit(
  inputs: BuildInputs,
  sources: readonly SourceData[],
): Omit<TransitLayer, "attribution" | "feeds"> {
  const overrides = inputs.transit.overrides;
  const area = clipAreaOf(inputs);
  const merged = mergeStations(sources, overrides, {
    bbox: inputs.border.bbox,
    primaryTimeZone: inputs.primaryTimeZone,
    place: (lon, lat) => area.stationPlace(lon, lat),
  });
  const network = buildNetwork(
    sources,
    merged.stations,
    merged.stationOf,
    overrides,
  );
  // A station is served by the modes of the lines that stop there, too.
  const stations = merged.stations.map((s) => ({ ...s }));
  for (const p of network.patterns) {
    const bit = modeBit(network.lines[p.line]!.mode);
    p.stations.forEach((s, i) => {
      if (p.stops[i] === "1") stations[s]!.modes |= bit;
    });
  }
  return {
    stations,
    network,
    reviewQueue: merged.reviewQueue,
    orphans: [...merged.orphans, ...network.orphans],
    unnamed: merged.unnamed,
    dropped: merged.dropped,
  };
}
