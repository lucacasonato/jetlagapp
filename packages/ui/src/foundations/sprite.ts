import sprite from "@jetlag/tokens/icons/sprite.svg?raw";

// The icon sprite from `@jetlag/tokens` is put into the page once, so icons
// reference it by fragment (`#wp-icon-…`). Inline beats an external file: no
// extra request, no cross-origin rules, and it works the same in the shells.

const SPRITE_HOST_ID = "wp-icon-sprite";

/** Adds the sprite to the document if it is not there yet. */
export function ensureIconSprite(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(SPRITE_HOST_ID) !== null) return;
  const host = document.createElement("div");
  host.id = SPRITE_HOST_ID;
  host.hidden = true;
  host.setAttribute("aria-hidden", "true");
  host.innerHTML = sprite;
  document.body.append(host);
}
