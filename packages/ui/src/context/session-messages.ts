import type { MsgRef } from "../msg.ts";

// Default texts of the flow, media, scan and session components (04 §4.7,
// DS-04c). A component asks for one by name, so no component writes a key of
// its own. Texts with parameters are references, resolved where they show.

export const SESSION_KEYS = {
  back: "common.action.back",
  previous: "common.action.previous",
  next: "common.action.next",
  gotIt: "common.action.gotIt",
  share: "common.action.share",
  save: "common.action.save",
  dismiss: "common.action.dismiss",
  close: "common.action.close",
  zoomIn: "common.action.zoomIn",
  zoomOut: "common.action.zoomOut",
  withheld: "common.media.withheld",
  scanAllow: "common.scan.allow",
  scanEnterCode: "common.scan.enterCode",
  scanTorch: "common.scan.torch",
  scanPermissionTitle: "common.scan.permissionTitle",
  scanPermissionBody: "common.scan.permissionBody",
  scanDeniedTitle: "common.scan.deniedTitle",
  scanDeniedBody: "common.scan.deniedBody",
  scanUnsupportedTitle: "common.scan.unsupportedTitle",
  scanUnsupportedBody: "common.scan.unsupportedBody",
  scanHint: "common.scan.hint",
  scanFound: "common.scan.found",
  sharingSharing: "common.sharing.sharing",
  sharingStale: "common.sharing.stale",
  sharingStaleUnknown: "common.sharing.staleUnknown",
  sharingNotSharing: "common.sharing.notSharing",
  sharingPrivate: "common.sharing.private",
  sharingPaused: "common.sharing.paused",
  sharingBuffered: "common.sharing.buffered",
  flowStep: "a11y.flow.step",
  flowSteps: "a11y.flow.steps",
  flowStepLabel: "a11y.flow.stepLabel",
  flowGoToStep: "a11y.flow.goToStep",
  coachStep: "a11y.coach.step",
  mediaPosition: "a11y.media.position",
  mediaPhoto: "a11y.media.photo",
  mediaVideo: "a11y.media.video",
  mediaViewer: "a11y.media.viewer",
  scanViewfinder: "a11y.scan.viewfinder",
  returnOpen: "game.returnBar.open",
  returnLive: "game.returnBar.live",
  returnPaused: "game.returnBar.paused",
  returnResting: "game.returnBar.resting",
  returnPendingQuestion: "game.returnBar.pendingQuestion",
  returnNotDelivered: "game.returnBar.notDelivered",
} as const;

export type SessionMessage = keyof typeof SESSION_KEYS;

/** A reference to a default text, with its parameters. */
export function sessionRef(
  name: SessionMessage,
  params?: Readonly<Record<string, unknown>>,
): MsgRef {
  const key = SESSION_KEYS[name];
  return params === undefined ? { key } : { key, params };
}
