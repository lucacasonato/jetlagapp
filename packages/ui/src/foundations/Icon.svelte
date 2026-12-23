<!--
  An icon from the `@jetlag/tokens` sprite (04 §2.7, §5.1). It is decorative
  unless it has a `label`, which names it for assistive technology. Icons
  that point a direction mirror in right-to-left text; clocks, maps, dice and
  category glyphs never do.
-->
<script lang="ts">
  import { iconSymbolId, type IconName } from "@jetlag/tokens";
  import { getMessagesContext } from "../context/messages.ts";
  import type { TextContent } from "../msg.ts";
  import { DIRECTIONAL_ICONS } from "./icons.ts";
  import { ensureIconSprite } from "./sprite.ts";

  interface Props {
    name: IconName;
    size?: "sm" | "md" | "lg" | "xl";
    /** Names the icon. Without it the icon is hidden from screen readers. */
    label?: TextContent | undefined;
    /** `auto` mirrors the icons listed in `DIRECTIONAL_ICONS`. */
    mirrorInRtl?: boolean | "auto";
    container?: "none" | "hexagon";
  }

  const {
    name,
    size = "md",
    label,
    mirrorInRtl = "auto",
    container = "none",
  }: Props = $props();

  const messages = getMessagesContext();

  $effect.pre(() => {
    ensureIconSprite();
  });

  const mirror = $derived(
    mirrorInRtl === "auto" ? DIRECTIONAL_ICONS.has(name) : mirrorInRtl,
  );
  const accessibleName = $derived(
    label === undefined ? undefined : messages.resolve(label),
  );
</script>

<span
  class={["icon", mirror && "mirror", container === "hexagon" && "hexagon"]}
  data-size={size}
  role={accessibleName === undefined ? undefined : "img"}
  aria-label={accessibleName}
  aria-hidden={accessibleName === undefined ? "true" : undefined}
>
  <svg class="glyph" focusable="false" aria-hidden="true">
    <use href={`#${iconSymbolId(name)}`} />
  </svg>
</span>

<style>
  .icon {
    --icon: var(--wp-size-icon-md);
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    inline-size: var(--icon);
    block-size: var(--icon);
    color: inherit;
  }

  .icon[data-size="sm"] {
    --icon: var(--wp-size-icon-sm);
  }

  .icon[data-size="lg"] {
    --icon: var(--wp-size-icon-lg);
  }

  .icon[data-size="xl"] {
    --icon: var(--wp-size-icon-xl);
  }

  .glyph {
    inline-size: 100%;
    block-size: 100%;
  }

  .mirror:dir(rtl) .glyph {
    transform: scaleX(-1);
  }

  /* The glyph sits in a hexagon that is wider than the icon. */
  .hexagon {
    inline-size: calc(var(--icon) * 1.75);
    block-size: calc(var(--icon) * 1.75);
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    clip-path: polygon(25% 6.7%, 75% 6.7%, 100% 50%, 75% 93.3%, 25% 93.3%, 0 50%);
  }

  .hexagon .glyph {
    inline-size: var(--icon);
    block-size: var(--icon);
  }
</style>
