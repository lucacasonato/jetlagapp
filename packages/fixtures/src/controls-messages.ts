// Message fixtures for the action and input components (04 §4.7, §6.5). The
// texts are in `messages/en/fixture-controls.json`. Same shape as
// `fixtureMessages`: each entry is a message reference, so it follows the
// locale the gallery shows.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string, params?: Record<string, unknown>): FixtureRef =>
  params === undefined ? { key } : { key, params };

const k = (name: string): FixtureRef => ref(`fixture.controls.${name}`);

export const controlMessages = {
  label: {
    name: k("label.name"),
    email: k("label.email"),
    notes: k("label.notes"),
    search: k("label.search"),
    radar: k("label.radar"),
    rotations: k("label.rotations"),
    code: k("label.code"),
    room: k("label.room"),
    dayStart: k("label.dayStart"),
    dayEnd: k("label.dayEnd"),
    rest: k("label.rest"),
    size: k("label.size"),
    units: k("label.units"),
    view: k("label.view"),
    station: k("label.station"),
    sound: k("label.sound"),
    hapticHints: k("label.hapticHints"),
    groupActions: k("label.groupActions"),
    team: k("label.team"),
    alerts: k("label.alerts"),
  },
  hint: {
    name: k("hint.name"),
    notes: k("hint.notes"),
    rest: k("hint.rest"),
    sound: k("hint.sound"),
  },
  error: {
    name: k("error.name"),
    code: k("error.code"),
    station: k("error.station"),
    date: k("error.date"),
    duration: k("error.duration"),
  },
  placeholder: {
    name: k("placeholder.name"),
    search: k("placeholder.search"),
    station: k("placeholder.station"),
  },
  affix: {
    at: k("affix.at"),
    points: k("affix.points"),
  },
  action: {
    send: k("action.send"),
    discard: k("action.discard"),
    endGame: k("action.endGame"),
    skip: k("action.skip"),
    addPhoto: k("action.addPhoto"),
    takePhoto: k("action.takePhoto"),
    fix: k("action.fix"),
    submitPhoto: k("action.submitPhoto"),
    invite: k("action.invite"),
    map: k("action.map"),
    feed: k("action.feed"),
  },
  option: {
    small: k("option.small"),
    medium: k("option.medium"),
    large: k("option.large"),
    metric: k("option.metric"),
    imperial: k("option.imperial"),
    map: k("option.map"),
    feed: k("option.feed"),
    hiders: k("option.hiders"),
    seekers: k("option.seekers"),
    hidersNote: k("option.hidersNote"),
    seekersNote: k("option.seekersNote"),
    long: k("option.long"),
  },
  station: {
    zurich: k("station.zurich"),
    bern: k("station.bern"),
    basel: k("station.basel"),
    luzern: k("station.luzern"),
    stGallen: k("station.stGallen"),
  },
  search: {
    nearest: k("search.nearest"),
    empty: k("search.empty"),
  },
  check: {
    within: k("check.within"),
    photo: k("check.photo"),
    curse: k("check.curse"),
    long: k("check.long"),
  },
  evidence: {
    photo: k("evidence.photo"),
  },
} as const;

/** "{count} rotation(s)", with plural rules. */
export const rotations = (count: number): FixtureRef =>
  ref("fixture.controls.count.rotations", { count });

/** A distance, as the end of a search row. */
export const searchDistance = (metres: number): FixtureRef =>
  ref("fixture.controls.search.distance", { distance: { metres } });

/** "Showing {shown} of {total}", under a search's results. */
export const searchMore = (shown: number, total: number): FixtureRef =>
  ref("fixture.controls.search.more", { shown, total });

/** "{count} rock(s)", with plural rules. */
export const rocks = (count: number): FixtureRef =>
  ref("fixture.controls.count.rocks", { count });
