// Message fixtures for the flow, reference, media and session components
// (DS-04c). Same rules as `messages.ts`: stories take text from here only,
// each entry is a message reference, and the texts are in
// `messages/en/fixture-flow.json`.

import type { PairedLength } from "@jetlag/rules";
import type { FixtureRef } from "./messages.ts";

const ref = (key: string): FixtureRef => ({ key });

export const flowMessages = {
  step: {
    map: ref("fixture.flow.stepMap"),
    size: ref("fixture.flow.stepSize"),
    teams: ref("fixture.flow.stepTeams"),
    invite: ref("fixture.flow.stepInvite"),
    next: ref("fixture.flow.nextStep"),
  },
  takeover: {
    roleTitle: ref("fixture.flow.roleTitle"),
    roleBody: ref("fixture.flow.roleBody"),
    roleAction: ref("fixture.flow.roleAction"),
    overTitle: ref("fixture.flow.overTitle"),
    overBody: ref("fixture.flow.overBody"),
    overAction: ref("fixture.flow.overAction"),
    pauseTitle: ref("fixture.flow.pauseTitle"),
    pauseBody: ref("fixture.flow.pauseBody"),
  },
  coach: {
    title: ref("fixture.flow.coachTitle"),
    body: ref("fixture.flow.coachBody"),
    titleTwo: ref("fixture.flow.coachTitleTwo"),
    bodyTwo: ref("fixture.flow.coachBodyTwo"),
    anchor: ref("fixture.flow.coachAnchor"),
  },
  rules: {
    title: ref("fixture.flow.rulesTitle"),
    heading: ref("fixture.flow.rulesHeading"),
    paragraph: ref("fixture.flow.rulesParagraph"),
    stepOne: ref("fixture.flow.rulesStepOne"),
    stepTwo: ref("fixture.flow.rulesStepTwo"),
    stepThree: ref("fixture.flow.rulesStepThree"),
  },
  media: {
    altPlate: ref("fixture.flow.mediaAltPlate"),
    captionPlate: ref("fixture.flow.mediaCaptionPlate"),
    altStreet: ref("fixture.flow.mediaAltStreet"),
    captionStreet: ref("fixture.flow.mediaCaptionStreet"),
    altBridge: ref("fixture.flow.mediaAltBridge"),
    altClip: ref("fixture.flow.mediaAltClip"),
    altWithheld: ref("fixture.flow.mediaAltWithheld"),
    captionWithheld: ref("fixture.flow.mediaCaptionWithheld"),
    open: ref("fixture.flow.openMedia"),
  },
  redact: {
    alt: ref("fixture.flow.redactAlt"),
    reminderTitle: ref("fixture.flow.redactReminderTitle"),
    reminderBody: ref("fixture.flow.redactReminderBody"),
    confirm: ref("fixture.flow.redactConfirm"),
    rule: ref("fixture.flow.redactRule"),
    send: ref("fixture.flow.redactSend"),
    skip: ref("fixture.flow.redactSkip"),
    done: ref("fixture.flow.redactDone"),
    open: ref("fixture.flow.redactOpen"),
    hint: ref("fixture.flow.redactHint"),
  },
} as const;

/** "The radius is {radius}." with a rules value, shown in the game's units. */
export const rulesRadius = (radius: PairedLength): FixtureRef => ({
  key: "fixture.flow.rulesRadius",
  params: { radius },
});
