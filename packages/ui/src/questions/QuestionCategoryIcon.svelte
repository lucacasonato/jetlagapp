<!--
  A question category's glyph in its colour (04 §5.6): a disc, a band that runs
  across the top of a card, or the bare glyph. The glyph and the name are the
  signal; the colour only backs them up (the book's colours are provisional).
  A disabled icon (Spotty Memory, a size lock) is struck through and dashed.
  It is decorative unless it has a `label`.
-->
<script lang="ts">
  import type { QuestionCategory } from "@jetlag/rules";
  import type { IconName } from "@jetlag/tokens";
  import Icon from "../foundations/Icon.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    category: QuestionCategory;
    size?: "sm" | "md" | "lg";
    variant?: "disc" | "band" | "plain";
    disabled?: boolean;
    label?: TextContent | undefined;
  }

  const { category, size = "md", variant = "disc", disabled = false, label }: Props = $props();

  const ICONS: Record<QuestionCategory, IconName> = {
    matching: "category.matching",
    measuring: "category.measuring",
    radar: "category.radar",
    thermometer: "category.thermometer",
    photo: "category.photo",
    tentacle: "category.tentacle",
  };
</script>

<span class="mark" data-category={category} data-variant={variant} data-size={size} data-disabled={disabled || undefined}>
  <Icon name={ICONS[category]} size={size === "lg" ? "xl" : size === "md" ? "lg" : "md"} {label} />
</span>

<style>
  .mark {
    --solid: var(--wp-sys-cat-matching-solid);
    --on: var(--wp-sys-cat-matching-on-solid);
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    background: var(--solid);
    color: var(--on);
  }

  .mark[data-category="measuring"] {
    --solid: var(--wp-sys-cat-measuring-solid);
    --on: var(--wp-sys-cat-measuring-on-solid);
  }

  .mark[data-category="radar"] {
    --solid: var(--wp-sys-cat-radar-solid);
    --on: var(--wp-sys-cat-radar-on-solid);
  }

  .mark[data-category="thermometer"] {
    --solid: var(--wp-sys-cat-thermometer-solid);
    --on: var(--wp-sys-cat-thermometer-on-solid);
  }

  .mark[data-category="photo"] {
    --solid: var(--wp-sys-cat-photo-solid);
    --on: var(--wp-sys-cat-photo-on-solid);
  }

  .mark[data-category="tentacle"] {
    --solid: var(--wp-sys-cat-tentacle-solid);
    --on: var(--wp-sys-cat-tentacle-on-solid);
  }

  .mark[data-variant="disc"] {
    padding: var(--wp-space-100);
    border-radius: var(--wp-radius-pill);
  }

  .mark[data-variant="band"] {
    inline-size: 100%;
    padding: var(--wp-space-200);
    border-radius: var(--wp-radius-sm) var(--wp-radius-sm) 0 0;
  }

  .mark[data-variant="plain"] {
    background: transparent;
    color: var(--solid);
  }

  .mark[data-disabled] {
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-disabled);
    outline: var(--wp-border-frame-chip) dashed var(--wp-sys-border-default);
    outline-offset: -2px;
  }

  .mark[data-disabled]::after {
    content: "";
    position: absolute;
    inset: 15%;
    background: linear-gradient(to top right, transparent calc(50% - 1px), currentColor calc(50% - 1px), currentColor calc(50% + 1px), transparent calc(50% + 1px));
  }
</style>
