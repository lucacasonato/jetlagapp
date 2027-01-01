// Message fixtures for the navigation components (DS-05). Same rules as
// `messages.ts`: stories take text from here only, and the texts are in
// `messages/en/fixture-nav.json`.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string, params?: Record<string, unknown>): FixtureRef =>
  params === undefined ? { key } : { key, params };

export const navMessages = {
  tab: {
    map: ref("fixture.nav.tabMap"),
    cards: ref("fixture.nav.tabCards"),
    chat: ref("fixture.nav.tabChat"),
    me: ref("fixture.nav.tabMe"),
    long: ref("fixture.nav.tabLong"),
    games: ref("fixture.nav.tabGames"),
    maps: ref("fixture.nav.tabMaps"),
    profile: ref("fixture.nav.tabProfile"),
  },
  title: {
    settings: ref("fixture.nav.titleSettings"),
    questions: ref("fixture.nav.titleQuestions"),
    detail: ref("fixture.nav.titleDetail"),
    long: ref("fixture.nav.titleLong"),
    form: ref("fixture.nav.titleForm"),
  },
  subtitle: ref("fixture.nav.subtitle"),
  backTitle: ref("fixture.nav.backTitle"),
  action: {
    search: ref("fixture.nav.actionSearch"),
    share: ref("fixture.nav.actionShare"),
    more: ref("fixture.nav.actionMore"),
  },
  confirm: {
    title: ref("fixture.nav.confirmTitle"),
    body: ref("fixture.nav.confirmBody"),
    leave: ref("fixture.nav.confirmLeave"),
    stay: ref("fixture.nav.confirmStay"),
  },
  simulation: ref("fixture.nav.simulation"),
  stripText: ref("fixture.nav.stripText"),
  returnText: ref("fixture.nav.returnText"),
  secondaryTitle: ref("fixture.nav.secondaryTitle"),
  demo: {
    next: ref("fixture.nav.demoNext"),
    hideBar: ref("fixture.nav.demoHideBar"),
    showBar: ref("fixture.nav.demoShowBar"),
    preview: ref("fixture.nav.demoPreview"),
    commit: ref("fixture.nav.demoCommit"),
    cancel: ref("fixture.nav.demoCancel"),
    openDialog: ref("fixture.nav.demoOpenDialog"),
    dirty: ref("fixture.nav.demoDirty"),
    sendBack: ref("fixture.nav.demoSendBack"),
    dialogTitle: ref("fixture.nav.demoDialogTitle"),
    dialogClose: ref("fixture.nav.demoDialogClose"),
    startGame: ref("fixture.nav.demoStartGame"),
    loadingGame: ref("fixture.nav.demoLoadingGame"),
    mapBody: ref("fixture.nav.demoMapBody"),
  },
} as const;

/** "Row 3", for filling a scrolling screen. */
export const navRow = (number: number): FixtureRef =>
  ref("fixture.nav.row", { number });

/** "Screen 2": the depth of the demo stack. */
export const navDepth = (n: number): FixtureRef =>
  ref("fixture.nav.demoDepth", { depth: n });

/** "Selected: map", the readout the interaction tests read. */
export const navSelected = (id: string): FixtureRef =>
  ref("fixture.nav.demoSelected", { id });

export const navReselected = (id: string): FixtureRef =>
  ref("fixture.nav.demoReselected", { id });

/** "Back: handled", the result of the last back request. */
export const navBackResult = (result: string): FixtureRef =>
  ref("fixture.nav.demoBackResult", { result });

/** "Vetoes: 2", how often a handler said no. */
export const navVetoes = (count: number): FixtureRef =>
  ref("fixture.nav.demoVetoes", { count });

/** "Unsent changes: on". */
export const navDirty = (state: string): FixtureRef =>
  ref("fixture.nav.demoDirtyState", { state });
