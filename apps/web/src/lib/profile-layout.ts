import { getContext, setContext } from "svelte";

/**
 * What the Profile layout tells its screens: from a wide window the settings
 * are a list beside the page, so a page needs no bar and no back button of
 * its own, and the Profile tab itself opens on Account.
 */
export interface ProfileLayout {
  readonly wide: boolean;
}

const KEY = Symbol("jetlag.profile-layout");

export function setProfileLayout(value: ProfileLayout): void {
  setContext(KEY, value);
}

/** Outside the Profile layout nothing is wide. */
export function getProfileLayout(): ProfileLayout {
  return getContext<ProfileLayout | undefined>(KEY) ?? { wide: false };
}
