// The reaction pill's defaults, the picker's "Frequently used" and the skin
// tone (03 §6.2), kept on the device for the signed-in user. The profile has
// no place for them, so they do not follow the user to another device. The
// screen keeps the store (`ReactionPrefsStore`); this says where it saves.
import type { PrefsStorage } from "@jetlag/ui";

/** Followed by the user id, so two accounts on one device keep their own. */
export const REACTION_PREFS_KEY = "jetlag.reactions";

export function prefsStorage(
  storage: Storage | undefined,
  userId: string,
): PrefsStorage {
  const key = `${REACTION_PREFS_KEY}.${userId}`;
  return {
    read: () => storage?.getItem(key),
    write: (text) => storage?.setItem(key, text),
  };
}

/**
 * Calls `use` with the user's storage once the profile says who they are.
 * Until then, and without a profile, the prefs live in memory.
 */
export async function linkReactionPrefs(
  account: { profile(): Promise<{ readonly userId: string }> },
  storage: Storage | undefined,
  use: (storage: PrefsStorage) => void,
): Promise<void> {
  try {
    const { userId } = await account.profile();
    use(prefsStorage(storage, userId));
  } catch {
    // Offline before the profile was read: nothing is saved this time.
  }
}
