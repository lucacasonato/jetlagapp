<!--
  One heading that shows or hides its content (04 §5.3). The heading is a real
  heading with a button inside it, the button carries `aria-expanded` and
  `aria-controls`, and the hidden content is out of the page for everyone, not
  just invisible. Use `Accordion` for a set where one opens at a time.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    expanded?: boolean;
    title: TextContent;
    /** Heading level of the title, 2 to 4. */
    level?: 2 | 3 | 4;
    children: Snippet;
    onToggle?: ((expanded: boolean) => void) | undefined;
  }

  let { expanded = $bindable(false), title, level = 3, children, onToggle }: Props =
    $props();

  const theme = getThemeContext();
  const ios = $derived(theme.look === "ios");
  const ids = $props.id();
  const panelId = `${ids}-panel`;

  function toggle(): void {
    expanded = !expanded;
    onToggle?.(expanded);
  }
</script>

<div class="disclosure" data-expanded={expanded || undefined} data-look={theme.look}>
  <svelte:element this={`h${level}`} class="heading">
    <button
      type="button"
      class="trigger"
      aria-expanded={expanded}
      aria-controls={panelId}
      onclick={toggle}
    >
      <StateLayer look={theme.look} ios="highlight" focus />
      <Text msg={title} role="bodyStrong" tone="inherit" />
      <!-- iOS: a chevron that turns a quarter, as in a native disclosure. -->
      <span class="chevron">
        <Icon name={ios ? "ui.chevronRight" : "ui.chevronDown"} size={ios ? "sm" : "md"} />
      </span>
    </button>
  </svelte:element>
  <div class="panel" id={panelId} hidden={!expanded}>
    <div class="content">{@render children()}</div>
  </div>
</div>

<style>
  .heading {
    margin: 0;
    font: inherit;
  }

  .trigger {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-block: var(--wp-space-200);
    padding-inline: var(--wp-space-400);
    border: 0;
    background: transparent;
    color: var(--wp-sys-text-primary);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .trigger:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
    box-shadow: inset 0 0 0 calc(var(--wp-focus-width) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  .chevron {
    display: inline-flex;
    flex: none;
    transition: rotate var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .disclosure[data-expanded] .chevron {
    rotate: 180deg;
  }

  .disclosure[data-look="ios"] .chevron {
    color: var(--wp-sys-text-tertiary);
  }

  .disclosure[data-look="ios"][data-expanded] .chevron {
    rotate: 90deg;
  }

  /* The chevron points to the start (left) in right-to-left text. */
  .disclosure[data-look="ios"][data-expanded] .chevron:dir(rtl) {
    rotate: -90deg;
  }

  .content {
    padding-block: var(--wp-space-100) var(--wp-space-400);
    padding-inline: var(--wp-space-400);
    color: var(--wp-sys-text-secondary);
  }
</style>
