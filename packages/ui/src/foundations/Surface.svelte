<!--
  Background, elevation, radius and border (04 §2.6, §5.1). The tone sets the
  colour and the matching text colour. The level sets the elevation: a shadow
  in light themes, a tint in dark themes and a border in the sunlight theme,
  all from the elevation tokens. In the iOS look the lowest level is a
  hairline instead of a shadow.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { useLook } from "../context/look.ts";
  import { type Space, spaceVar } from "./space.ts";

  interface Props {
    level?: 0 | 1 | 2 | 3 | 4;
    tone?:
      | "base"
      | "raised"
      | "sunken"
      | "inverse"
      | "accent"
      | "accentContainer"
      | "success"
      | "warning"
      | "danger"
      | "info";
    radius?: "none" | "xs" | "sm" | "md" | "lg" | "xl" | "card" | "pill";
    border?: "none" | "subtle" | "default" | "strong";
    padding?: Space | undefined;
    as?: "div" | "section" | "article" | "header" | "footer" | "aside" | "li";
    role?: string | undefined;
    id?: string | undefined;
    labelledby?: string | undefined;
    children: Snippet;
  }

  const {
    level = 0,
    tone = "raised",
    radius = "md",
    border = "none",
    padding,
    as = "div",
    role,
    id,
    labelledby,
    children,
  }: Props = $props();

  const look = useLook();
</script>

<svelte:element
  this={as}
  {id}
  {role}
  aria-labelledby={labelledby}
  class="surface"
  data-look={look.value}
  data-level={level}
  data-tone={tone}
  data-radius={radius}
  data-border={border}
  style:--wp-surface-padding={spaceVar(padding)}
>
  {@render children()}
</svelte:element>

<style>
  .surface {
    box-sizing: border-box;
    min-inline-size: 0;
    padding: var(--wp-surface-padding, 0);
    border-style: solid;
    border-width: var(--wp-surface-border-width, var(--wp-surface-edge, 0));
    border-color: var(--wp-surface-border-color, var(--wp-sys-border-default));
    background-color: var(--wp-surface-bg);
    background-image: linear-gradient(var(--wp-surface-wash), var(--wp-surface-wash));
    box-shadow: var(--wp-surface-shadow, none);
    color: var(--wp-surface-fg);
    border-radius: var(--wp-surface-radius);
    --wp-surface-bg: var(--wp-sys-surface-raised);
    --wp-surface-fg: var(--wp-sys-text-primary);
    --wp-surface-radius: var(--wp-radius-md);
    /* The tint is a wash of the text colour: zero in light themes. */
    --wp-surface-wash: color-mix(
      in srgb,
      var(--wp-sys-text-primary) calc(var(--wp-surface-tint, 0) * 100%),
      transparent
    );
  }

  /* Tones */
  .surface[data-tone="base"] {
    --wp-surface-bg: var(--wp-sys-surface-base);
  }

  .surface[data-tone="sunken"] {
    --wp-surface-bg: var(--wp-sys-surface-sunken);
  }

  .surface[data-tone="inverse"] {
    --wp-surface-bg: var(--wp-sys-surface-inverse);
    --wp-surface-fg: var(--wp-sys-text-inverse);
  }

  .surface[data-tone="accent"] {
    --wp-surface-bg: var(--wp-accent-solid);
    --wp-surface-fg: var(--wp-on-accent-solid);
  }

  .surface[data-tone="accentContainer"] {
    --wp-surface-bg: var(--wp-accent-container);
    --wp-surface-fg: var(--wp-on-accent-container);
  }

  .surface[data-tone="success"] {
    --wp-surface-bg: var(--wp-sys-status-success-container);
    --wp-surface-fg: var(--wp-sys-status-success-fg);
  }

  .surface[data-tone="warning"] {
    --wp-surface-bg: var(--wp-sys-status-warning-container);
    --wp-surface-fg: var(--wp-sys-status-warning-fg);
  }

  .surface[data-tone="danger"] {
    --wp-surface-bg: var(--wp-sys-status-danger-container);
    --wp-surface-fg: var(--wp-sys-status-danger-fg);
  }

  .surface[data-tone="info"] {
    --wp-surface-bg: var(--wp-sys-status-info-container);
    --wp-surface-fg: var(--wp-sys-status-info-fg);
  }

  /* Radius */
  .surface[data-radius="none"] {
    --wp-surface-radius: 0;
  }

  .surface[data-radius="xs"] {
    --wp-surface-radius: var(--wp-radius-xs);
  }

  .surface[data-radius="sm"] {
    --wp-surface-radius: var(--wp-radius-sm);
  }

  .surface[data-radius="lg"] {
    --wp-surface-radius: var(--wp-radius-lg);
  }

  .surface[data-radius="xl"] {
    --wp-surface-radius: var(--wp-radius-xl);
  }

  .surface[data-radius="card"] {
    --wp-surface-radius: var(--wp-radius-card);
  }

  .surface[data-radius="pill"] {
    --wp-surface-radius: var(--wp-radius-pill);
  }

  /* An explicit border */
  .surface[data-border="subtle"] {
    --wp-surface-border-width: var(--wp-border-frame-chip);
    --wp-surface-border-color: var(--wp-sys-border-subtle);
  }

  .surface[data-border="default"] {
    --wp-surface-border-width: var(--wp-border-frame-chip);
  }

  .surface[data-border="strong"] {
    --wp-surface-border-width: var(--wp-border-frame-chip);
    --wp-surface-border-color: var(--wp-sys-border-strong);
  }

  /* Elevation: a shadow, a tint (dark themes) and an edge (sunlight theme). */
  .surface[data-level="1"] {
    --wp-surface-shadow: var(--wp-elevation-1-shadow);
    --wp-surface-tint: var(--wp-elevation-1-tint);
    --wp-surface-edge: var(--wp-elevation-1-border);
  }

  .surface[data-level="2"] {
    --wp-surface-shadow: var(--wp-elevation-2-shadow);
    --wp-surface-tint: var(--wp-elevation-2-tint);
    --wp-surface-edge: var(--wp-elevation-2-border);
  }

  .surface[data-level="3"] {
    --wp-surface-shadow: var(--wp-elevation-3-shadow);
    --wp-surface-tint: var(--wp-elevation-3-tint);
    --wp-surface-edge: var(--wp-elevation-3-border);
  }

  .surface[data-level="4"] {
    --wp-surface-shadow: var(--wp-elevation-4-shadow);
    --wp-surface-tint: var(--wp-elevation-4-tint);
    --wp-surface-edge: var(--wp-elevation-4-border);
  }

  /* The iOS look: the lowest level is a hairline, not a shadow. */
  .surface[data-look="ios"][data-level="1"] {
    --wp-surface-shadow: 0 0 0 1px var(--wp-sys-border-subtle);
  }
</style>
