// Message fixtures for the display, feedback and container components
// (DS-04b). Same rules as `messages.ts`: stories take text from here only,
// each entry is a message reference, and the texts are in
// `messages/en/fixture-display.json`.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string): FixtureRef => ({ key });

export const displayMessages = {
  tab: {
    hand: ref("fixture.display.tabHand"),
    discard: ref("fixture.display.tabDiscard"),
    asked: ref("fixture.display.tabAsked"),
    long: ref("fixture.display.tabLong"),
  },
  crumb: {
    settings: ref("fixture.display.crumbSettings"),
    maps: ref("fixture.display.crumbMaps"),
    map: ref("fixture.display.crumbMap"),
  },
  key: {
    map: ref("fixture.display.keyMap"),
    size: ref("fixture.display.keySize"),
    rotations: ref("fixture.display.keyRotations"),
    units: ref("fixture.display.keyUnits"),
  },
  value: {
    map: ref("fixture.display.valueMap"),
    size: ref("fixture.display.valueSize"),
    rotations: ref("fixture.display.valueRotations"),
    units: ref("fixture.display.valueUnits"),
  },
  tag: {
    expansion: ref("fixture.display.tagExpansion"),
    computed: ref("fixture.display.tagComputed"),
    asserted: ref("fixture.display.tagAsserted"),
    long: ref("fixture.display.tagLong"),
  },
  chip: {
    radar: ref("fixture.display.chipRadar"),
    thermometer: ref("fixture.display.chipThermometer"),
    matching: ref("fixture.display.chipMatching"),
    long: ref("fixture.display.chipLong"),
  },
  unread: {
    text: ref("fixture.display.unread"),
  },
  action: {
    undo: ref("fixture.display.actionUndo"),
    open: ref("fixture.display.actionOpen"),
    rename: ref("fixture.display.actionRename"),
    share: ref("fixture.display.actionShare"),
    delete: ref("fixture.display.actionDelete"),
    cancel: ref("fixture.display.actionCancel"),
    leave: ref("fixture.display.actionLeave"),
    keep: ref("fixture.display.actionKeep"),
    unlock: ref("fixture.display.actionUnlock"),
    send: ref("fixture.display.actionSend"),
  },
  toast: {
    saved: ref("fixture.display.toastSaved"),
    answerQueued: ref("fixture.display.toastAnswerQueued"),
    failed: ref("fixture.display.toastFailed"),
  },
  banner: {
    offlineTitle: ref("fixture.display.bannerOfflineTitle"),
    offlineBody: ref("fixture.display.bannerOfflineBody"),
    infoTitle: ref("fixture.display.bannerInfoTitle"),
    infoBody: ref("fixture.display.bannerInfoBody"),
    successTitle: ref("fixture.display.bannerSuccessTitle"),
    warningTitle: ref("fixture.display.bannerWarningTitle"),
    warningBody: ref("fixture.display.bannerWarningBody"),
    dangerTitle: ref("fixture.display.bannerDangerTitle"),
    dangerBody: ref("fixture.display.bannerDangerBody"),
  },
  dialog: {
    leaveTitle: ref("fixture.display.dialogLeaveTitle"),
    leaveBody: ref("fixture.display.dialogLeaveBody"),
    deleteTitle: ref("fixture.display.dialogDeleteTitle"),
    deleteBody: ref("fixture.display.dialogDeleteBody"),
    infoTitle: ref("fixture.display.dialogInfoTitle"),
    infoBody: ref("fixture.display.dialogInfoBody"),
  },
  sheet: {
    title: ref("fixture.display.sheetTitle"),
    body: ref("fixture.display.sheetBody"),
    row: ref("fixture.display.sheetRow"),
  },
  popover: {
    title: ref("fixture.display.popoverTitle"),
    body: ref("fixture.display.popoverBody"),
  },
  tooltip: {
    text: ref("fixture.display.tooltip"),
  },
  empty: {
    title: ref("fixture.display.emptyTitle"),
    body: ref("fixture.display.emptyBody"),
  },
  locked: {
    title: ref("fixture.display.lockedTitle"),
    body: ref("fixture.display.lockedBody"),
  },
  error: {
    title: ref("fixture.display.errorTitle"),
    body: ref("fixture.display.errorBody"),
    details: ref("fixture.display.errorDetails"),
  },
  list: {
    header: ref("fixture.display.listHeader"),
    footer: ref("fixture.display.listFooter"),
  },
  row: {
    title: ref("fixture.display.rowTitle"),
    subtitle: ref("fixture.display.rowSubtitle"),
    trailing: ref("fixture.display.rowTrailing"),
    long: ref("fixture.display.rowLong"),
  },
  card: {
    title: ref("fixture.display.cardTitle"),
    body: ref("fixture.display.cardBody"),
  },
  disclosure: {
    title: ref("fixture.display.disclosureTitle"),
    body: ref("fixture.display.disclosureBody"),
  },
  progress: {
    uploading: ref("fixture.display.progressUploading"),
    value: ref("fixture.display.progressValue"),
  },
  skeleton: {
    label: ref("fixture.display.skeletonLabel"),
  },
} as const;
