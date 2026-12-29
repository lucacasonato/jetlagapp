// What a tab keeps in `sessionStorage` for the person who is signed in, and
// the way to drop it when they leave (`UserScope`). Keys that name the account
// (`jetlag.reactions.<userId>`) are left alone: they are the account's own on
// this device and nobody else reads them.

/** The invite made for a room, kept so that a reload reuses it. */
export const INVITE_KEY = "jl.invite.";

type Store = Pick<Storage, "key" | "length" | "removeItem">;

/** Removes the invites that this tab kept: they name rooms of the account. */
export function forgetInvites(store: Store | undefined): void {
  try {
    if (store === undefined) return;
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key !== null && key.startsWith(INVITE_KEY)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // Blocked storage keeps nothing.
  }
}
