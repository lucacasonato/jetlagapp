import { getOptionalThemeContext, type Look } from "./theme.ts";

/**
 * The look of the nearest provider, read when used. Components write it as
 * `data-look` on their own root and style on that, never on an ancestor's
 * `data-look`: with nested providers every ancestor look would match and the
 * outermost rules would leak into the inner subtree. Outside a provider the
 * look is `web`.
 */
export function useLook(): { readonly value: Look } {
  const theme = getOptionalThemeContext();
  return {
    get value() {
      return theme?.look ?? "web";
    },
  };
}
