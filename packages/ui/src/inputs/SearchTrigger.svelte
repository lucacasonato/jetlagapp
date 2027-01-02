<!--
  A button that looks like a search field (04 §5.2). It opens a
  `SearchOverlay`, where the typing and the results are: a page never holds
  a search's list. It shows the placeholder, or `value` (what was chosen).

  It is a button for assistive technology, named by `label`, that says it
  opens a dialog. A tap focuses a hidden field at once, so iOS brings the
  keyboard up for the overlay's field (`keyboard-primer.ts`).

  iOS: the grey rounded search bar. Android: the Material 3 search bar, a
  filled pill. Web: an outlined field.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { primeKeyboard } from "../overlays/keyboard-primer.ts";
  import ControlGlyph from "./ControlGlyph.svelte";

  interface Props {
    /** The name of the search, as the overlay is named. */
    label: TextContent;
    placeholder?: TextContent | undefined;
    /** What was chosen, shown in place of the placeholder. */
    value?: TextContent | undefined;
    disabled?: boolean;
    onPress: () => void;
    element?: HTMLButtonElement | undefined;
  }

  let {
    label,
    placeholder,
    value,
    disabled = false,
    onPress,
    element = $bindable(),
  }: Props = $props();

  const look = useLook();
  const shown = $derived(value ?? placeholder ?? label);
  // The name is the label, then the text shown (the value or the
  // placeholder), so what is seen is what is heard. A placeholder that is
  // the label is not said twice.
  const messages = getMessagesContext();
  const ids = $props.id();
  const same = $derived(
    messages.resolve(shown) === messages.resolve(label),
  );
  const labelledBy = $derived(
    same ? `${ids}-text` : `${ids}-label ${ids}-text`,
  );

  function press(): void {
    if (disabled) return;
    if (element !== undefined) primeKeyboard(element);
    onPress();
  }
</script>

<button
  bind:this={element}
  type="button"
  class="trigger"
  data-look={look.value}
  data-value={value !== undefined || undefined}
  aria-haspopup="dialog"
  aria-labelledby={labelledBy}
  {disabled}
  onclick={press}
>
  <StateLayer look={look.value} inert={disabled} ios="highlight" />
  <span class="glyph"><ControlGlyph name="search" /></span>
  <VisuallyHidden id={`${ids}-label`}><Text msg={label} /></VisuallyHidden>
  <span class="text" id={`${ids}-text`}>
    <Text msg={shown} role="body" tone="inherit" maxLines={1} />
  </span>
</button>

<style>
  .trigger {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-inline: var(--wp-space-300);
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, var(--wp-sys-text-primary) 8%, transparent);
    color: var(--wp-sys-text-tertiary);
    font: inherit;
    text-align: start;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .trigger[data-value] {
    color: var(--wp-sys-text-primary);
  }

  .trigger:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  .trigger:disabled {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  .glyph {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    inline-size: var(--wp-size-icon-lg);
    block-size: var(--wp-size-icon-lg);
    color: var(--wp-sys-text-secondary);
  }

  .text {
    flex: 1;
    min-inline-size: 0;
  }

  /* iOS: the search bar, a little shorter than a row. */
  .trigger[data-look="ios"] {
    min-block-size: 2.5rem;
    padding-inline: var(--wp-space-200);
  }

  /* Android: the M3 search bar, a tall filled pill. */
  .trigger[data-look="android"] {
    min-block-size: 3.5rem;
    padding-inline: var(--wp-space-400);
    gap: var(--wp-space-300);
  }

  /* Web: an outlined field. */
  .trigger[data-look="web"] {
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
  }

  @media (hover: hover) {
    .trigger[data-look="web"]:not(:disabled):hover {
      box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-text-primary);
    }
  }
</style>
