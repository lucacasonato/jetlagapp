// Hider-private map data (04 §5.7, D6). Layers that show where the hider is
// or may be (the hiding zone, the candidate zones) take this type, which a
// seeker's client has no way to produce: only the hider's own data store
// calls `hiderPrivate`.

declare const hiderPrivateBrand: unique symbol;

export type HiderPrivate<T> = T & { readonly [hiderPrivateBrand]: true };

/**
 * Marks data as hider-private. Only the hider's data store may call this
 * (the stores arrive with the client game state; until then the fixtures do).
 */
export function hiderPrivate<T>(value: T): HiderPrivate<T> {
  return value as HiderPrivate<T>;
}
