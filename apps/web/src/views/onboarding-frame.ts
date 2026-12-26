// What the screen tells the onboarding frame about its header. On the web look
// and on wide windows the sign-in screens have no top bar: the frame draws the
// title (and the way back) inside its own panel instead.
import { themes } from "@jetlag/tokens";
import type { TextContent } from "@jetlag/ui";
import { getContext, setContext } from "svelte";

export interface OnboardingHeader {
  /** The frame draws the title: there is no top bar. */
  readonly own: boolean;
  /** The screen draws a top bar, which keeps clear of the status bar. */
  readonly bar: boolean;
  readonly title: TextContent;
  readonly onBack: (() => void) | undefined;
}

const KEY = Symbol("onboarding-header");

/** `header` is read when the frame renders, so its getters may be reactive. */
export function setOnboardingHeader(header: OnboardingHeader): void {
  setContext(KEY, header);
}

export function getOnboardingHeader(): OnboardingHeader | undefined {
  return getContext<OnboardingHeader | undefined>(KEY);
}

/** Wide enough for the panel layout: a tablet or a desktop window. */
export const WIDE_QUERY =
  `(min-width: ${themes.light.layout.breakpoint.medium}px)`;
