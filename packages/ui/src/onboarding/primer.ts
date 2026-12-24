// What a permission primer says (04 §5.2 PermissionPrimer; 03 §3.4). The copy
// lives in the catalog (`primer.*`); this file picks which messages a kind and
// a platform get. Pure, so a test can check that the location primer always
// carries the points the plan requires.

export const PRIMER_KINDS = [
  "locationWhileUsing",
  "locationRun",
  "notifications",
  "camera",
  "motion",
  "pwaInstall",
] as const;
export type PrimerKind = (typeof PRIMER_KINDS)[number];

export const PRIMER_PLATFORMS = ["ios", "android", "web"] as const;
export type PrimerPlatform = (typeof PRIMER_PLATFORMS)[number];

export const PRIMER_STATES = [
  "notAsked",
  "denied",
  "limited",
  "granted",
] as const;
export type PrimerState = (typeof PRIMER_STATES)[number];

export interface PrimerCopy {
  readonly head: string;
  readonly why: string;
  /** The points under the reason, in order. */
  readonly points: readonly string[];
  /** Whether the system shows a prompt after the button (`locationRun` has none). */
  readonly prompts: boolean;
  readonly icon:
    | "permission.location"
    | "permission.bell"
    | "permission.camera"
    | "permission.motion"
    | "permission.install";
}

const CHOOSE: Record<PrimerPlatform, string> = {
  ios: "primer.location.choose.ios",
  android: "primer.location.choose.android",
  web: "primer.location.choose.web",
};

const INDICATOR: Record<PrimerPlatform, string> = {
  ios: "primer.location.indicator.ios",
  android: "primer.location.indicator.android",
  web: "primer.location.indicator.web",
};

/** The messages for a kind on a platform. */
export function primerCopy(
  kind: PrimerKind,
  platform: PrimerPlatform,
): PrimerCopy {
  switch (kind) {
    case "locationWhileUsing":
      return {
        head: "primer.location.title",
        why: "primer.location.reason",
        points: [
          CHOOSE[platform],
          ...(platform === "web" ? [] : ["primer.location.precise"]),
          "primer.location.screenOff",
        ],
        prompts: true,
        icon: "permission.location",
      };
    case "locationRun":
      return {
        head: "primer.run.title",
        why: "primer.run.reason",
        points: [
          "primer.location.screenOff",
          INDICATOR[platform],
          "primer.run.stops",
          "primer.run.switcher",
        ],
        prompts: false,
        icon: "permission.location",
      };
    case "notifications":
      return {
        head: "primer.notifications.title",
        why: "primer.notifications.reason",
        points: [],
        prompts: true,
        icon: "permission.bell",
      };
    case "camera":
      return {
        head: "primer.camera.title",
        why: "primer.camera.reason",
        points: [],
        prompts: true,
        icon: "permission.camera",
      };
    case "motion":
      return {
        head: "primer.motion.title",
        why: "primer.motion.reason",
        points: [],
        prompts: true,
        icon: "permission.motion",
      };
    case "pwaInstall":
      return {
        head: "primer.install.title",
        why: "primer.install.reason",
        points: platform === "ios" ? ["primer.install.ios"] : [],
        prompts: platform !== "ios",
        icon: "permission.install",
      };
  }
}

/** The message that explains a state the person cannot fix in the app. */
export function primerStateNote(
  state: PrimerState,
  platform: PrimerPlatform,
): string | undefined {
  if (state === "denied") {
    return platform === "web" ? "primer.denied.web" : "primer.denied.native";
  }
  if (state === "limited") return "primer.limited";
  return undefined;
}
