// Message fixtures for the map components (DS-10a). Same rules as
// `messages.ts`: stories take text from here only, and the texts are in
// `messages/en/fixture-map.json`.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string, params?: Record<string, unknown>): FixtureRef =>
  params === undefined ? { key } : { key, params };

export const mapMessages = {
  action: {
    advance: ref("fixture.map.advance"),
    reset: ref("fixture.map.reset"),
    measure: ref("fixture.map.measure"),
    measuring: ref("fixture.map.measuring"),
    hiderView: ref("fixture.map.hiderView"),
    seekerView: ref("fixture.map.seekerView"),
    offline: ref("fixture.map.offline"),
    online: ref("fixture.map.online"),
    noBasemap: ref("fixture.map.noBasemap"),
    basemap: ref("fixture.map.basemap"),
  },
  question: {
    preview: ref("fixture.map.question.preview"),
    result: ref("fixture.map.question.result"),
    next: ref("fixture.map.question.next"),
    again: ref("fixture.map.question.again"),
    radar: ref("fixture.map.question.radar", { radius: { metres: 450 } }),
    thermometer: ref("fixture.map.question.thermometer"),
    voronoi: ref("fixture.map.question.voronoi"),
    measuring: ref("fixture.map.question.measuring"),
    tentacle: ref("fixture.map.question.tentacle", { radius: { metres: 700 } }),
    divisionMatch: ref("fixture.map.question.divisionMatch"),
    kept: ref("fixture.map.question.kept"),
  },
  annotation: {
    open: ref("fixture.map.annotation.open"),
  },
  state: {
    following: ref("fixture.map.following"),
    notFollowing: ref("fixture.map.notFollowing"),
    tapNone: ref("fixture.map.tapNone"),
  },
} as const;

/** What a yes and a no to a radar of `metres` would keep. */
export const askPreview = (metres: number): FixtureRef =>
  ref("fixture.map.question.askPreview", { radius: { metres } });

/** Where and when the seekers asked. */
export const askedFrom = (time: Temporal.Instant): FixtureRef =>
  ref("fixture.map.question.askedFrom", { time });

/** The result of a frame-rate measurement. */
export const frameRate = (
  fps: number,
  worst: number,
  longest: number,
): FixtureRef => ref("fixture.map.result", { fps, worst, longest });

/** How big the large-game fixture is. */
export const mapScale = (counts: {
  stations: number;
  pois: number;
  lines: number;
  players: number;
}): FixtureRef => ref("fixture.map.scale", counts);

/** What the last tap hit. */
export const tapped = (kind: string, id: string): FixtureRef =>
  ref("fixture.map.tapped", { kind, id });
