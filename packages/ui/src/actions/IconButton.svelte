<!--
  An action with only an icon (04 §5.2). `label` is required: it is the
  accessible name and, on devices with a pointer, a tooltip on hover and
  focus (Escape hides it). With `selected` it is a toggle button. Variants:
  standard (no container), filled, tonal and outlined. The target is 48 px
  (56 for `lg`) in every variant.

  A toggle is clearly different on, off and hovered: off is quiet (plain icon,
  or a neutral container for `filled`), on is the solid accent container with
  the on-colour icon. Hover is a faint overlay on either, so it is never
  mistaken for on.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    icon: IconName;
    label: TextContent;
    onPress: () => void;
    variant?: "standard" | "filled" | "tonal" | "outlined";
    size?: "md" | "lg";
    /** Makes it a toggle. `true` is on. */
    selected?: boolean | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    loading?: boolean;
    element?: HTMLButtonElement | undefined;
  }

  let {
    icon,
    label,
    onPress,
    variant = "standard",
    size = "md",
    selected,
    disabled = false,
    disabledReason,
    loading = false,
    element = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const name = $derived(messages.resolve(label));
  let dismissed = $state(false);

  $effect(() => {
    const target = element;
    if (target === undefined) return;
    const key = (event: KeyboardEvent): void => {
      if (event.key === "Escape") dismissed = true;
    };
    const reset = (): void => {
      dismissed = false;
    };
    target.addEventListener("keydown", key);
    target.addEventListener("blur", reset);
    target.addEventListener("pointerleave", reset);
    return () => {
      target.removeEventListener("keydown", key);
      target.removeEventListener("blur", reset);
      target.removeEventListener("pointerleave", reset);
    };
  });
</script>

<span
  class="wp-icon-button"
  data-look={look.value}
  data-variant={variant}
  data-size={size}
  data-toggle={selected !== undefined || undefined}
  data-selected={selected || undefined}
  data-disabled={disabled || undefined}
  data-dismissed={dismissed || undefined}
>
  <Pressable
    bind:element
    {label}
    radius="inherit"
    morph
    {disabled}
    {disabledReason}
    busy={loading}
    pressed={selected}
    {onPress}
  >
    <span class="box">
      <Icon name={icon} size={size === "lg" ? "lg" : "md"} />
    </span>
  </Pressable>
  <span class="tooltip" aria-hidden="true">{name}</span>
</span>

<style>
  .wp-icon-button {
    --wp-button-bg: transparent;
    --wp-button-fg: var(--wp-sys-text-primary);
    --wp-button-edge: transparent;
    --wp-pressable-bg: var(--wp-button-bg);
    --wp-pressable-fg: var(--wp-button-fg);
    --wp-state-layer-z: -1;
    position: relative;
    display: inline-grid;
    border-radius: var(--wp-radius-pill);
  }

  .wp-icon-button::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-button-edge);
    pointer-events: none;
  }

  .box {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
  }

  .wp-icon-button[data-size="lg"] .box {
    min-inline-size: var(--wp-size-target-primary);
    min-block-size: var(--wp-size-target-primary);
  }

  .wp-icon-button[data-variant="filled"] {
    --wp-button-bg: var(--wp-accent-solid);
    --wp-button-fg: var(--wp-on-accent-solid);
  }

  .wp-icon-button[data-variant="tonal"] {
    --wp-button-bg: var(--wp-accent-container);
    --wp-button-fg: var(--wp-on-accent-container);
  }

  .wp-icon-button[data-variant="outlined"] {
    --wp-button-edge: var(--wp-sys-border-default);
  }

  /* A toggle: off is quiet, on is the solid accent container. The toggle's
     state is its container, so the state layer adds nothing for it. */
  .wp-icon-button[data-toggle] {
    --wp-state-selected: 0;
  }

  .wp-icon-button[data-toggle][data-variant="standard"] {
    --wp-button-fg: var(--wp-sys-text-secondary);
  }

  .wp-icon-button[data-toggle][data-variant="filled"] {
    --wp-button-bg: var(--wp-sys-surface-sunken);
    --wp-button-fg: var(--wp-sys-text-primary);
  }

  .wp-icon-button[data-toggle][data-selected] {
    --wp-button-bg: var(--wp-accent-solid);
    --wp-button-fg: var(--wp-on-accent-solid);
    --wp-button-edge: transparent;
  }

  /* A solid container darkens on the web, as a filled Button does. */
  .wp-icon-button[data-look="web"][data-variant="filled"]:not([data-toggle]),
  .wp-icon-button[data-look="web"][data-toggle][data-selected] {
    --wp-state-layer-color: var(--wp-ref-black);
    --wp-state-hover: 0.16;
    --wp-state-press: 0.26;
  }

  .wp-icon-button[data-disabled] {
    --wp-button-bg: transparent;
    --wp-button-edge: transparent;
  }

  .wp-icon-button[data-disabled][data-variant="filled"],
  .wp-icon-button[data-disabled][data-variant="tonal"] {
    --wp-button-bg: color-mix(in srgb, var(--wp-sys-text-primary) 10%, transparent);
  }

  .tooltip {
    position: absolute;
    inset-block-start: calc(100% + var(--wp-space-100));
    inset-inline-start: 50%;
    z-index: 1;
    translate: -50% 0;
    inline-size: max-content;
    max-inline-size: 16rem;
    padding: var(--wp-space-100) var(--wp-space-200);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    font: var(--wp-type-caption-size) / var(--wp-type-caption-line) var(--wp-type-caption-family);
    pointer-events: none;
    visibility: hidden;
    opacity: 0;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .tooltip:dir(rtl) {
    translate: 50% 0;
  }

  .wp-icon-button:focus-within:has(:focus-visible):not([data-dismissed]) .tooltip {
    visibility: visible;
    opacity: 1;
  }

  @media (hover: hover) {
    .wp-icon-button:hover:not([data-dismissed]) .tooltip {
      visibility: visible;
      opacity: 1;
    }
  }
</style>
