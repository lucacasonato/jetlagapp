<!--
  The game size marker S, M or L (04 §5.4), modelled on the printed pill.
  `display` picks the letter, the short word or the long form. Assistive
  technology always reads the long form ("Small game"); the letter is hidden.
  With `onPress` it is a toggle button (room creation); `selected` fills the
  pill with the accent and adds a check (the letter display has no room for
  one), and `disabled` with `disabledReason` says why a size is not offered.
  The check has a slot of its own, so the pill does not change size when it
  is selected, and the frame has the same width in every state. `tone` is `solid` (navy field) or `outline`.
-->
<script lang="ts">
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import {
    SIZE_LETTER_KEYS,
    SIZE_LONG_KEYS,
    SIZE_SHORT_KEYS,
    type SizeName,
  } from "./game.ts";

  interface Props {
    size: SizeName;
    display?: "letter" | "short" | "long";
    tone?: "solid" | "outline";
    selected?: boolean;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    onPress?: (() => void) | undefined;
  }

  const {
    size,
    display = "short",
    tone = "solid",
    selected = false,
    disabled = false,
    disabledReason,
    onPress,
  }: Props = $props();

  const messages = getMessagesContext();
  const keys = $derived(
    display === "letter" ? SIZE_LETTER_KEYS : display === "long" ? SIZE_LONG_KEYS : SIZE_SHORT_KEYS,
  );
  const name = $derived({ key: SIZE_LONG_KEYS[size] });
</script>

{#snippet face()}
  <span class="pill" data-slot={(onPress !== undefined && display !== "letter") || undefined} data-tone={tone} data-selected={selected || undefined} data-disabled={disabled || undefined} data-display={display}>
    {#if onPress !== undefined && display !== "letter"}
      <span class="tick" data-on={selected || undefined}><Icon name="ui.check" size="sm" /></span>
    {/if}
    <span aria-hidden={onPress === undefined || display === "letter" ? "true" : undefined}>
      <Text msg={{ key: keys[size] }} role="label" tone="inherit" />
    </span>
    <!-- The name of a button is its text; a letter alone gets the long form as hidden text. -->
    {#if onPress !== undefined && display === "letter"}
      <VisuallyHidden>{messages.resolve(name)}</VisuallyHidden>
    {/if}
  </span>
{/snippet}

{#if onPress === undefined}
  <span class="static" role="img" aria-label={messages.resolve(name)}>
    {@render face()}
  </span>
{:else}
  <Pressable {onPress} {disabled} {disabledReason} pressed={selected} radius="pill" hitSlop="outset">
    {@render face()}
  </Pressable>
{/if}

<style>
  .static {
    display: inline-flex;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-inline-size: 2rem;
    min-block-size: 2rem;
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    /* The off-white frame of the badge keeps the navy field visible on a
       dark raised surface, where the field and the surface are one colour. */
    border: var(--wp-border-frame-chip) solid var(--wp-sys-surface-badge-frame);
    background: var(--wp-sys-surface-badge-field);
    color: var(--wp-sys-surface-badge-frame);
  }

  .pill[data-display="letter"] {
    padding-inline: var(--wp-space-200);
    aspect-ratio: 1;
  }

  .pill[data-tone="outline"] {
    background: transparent;
    color: var(--wp-sys-text-primary);
    border-color: var(--wp-sys-border-strong);
  }

  /* Selected: the accent fill and a check. The frame keeps its width. */
  .pill[data-selected],
  .pill[data-tone="outline"][data-selected] {
    background: var(--wp-accent-solid);
    border-color: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  /* The label stays centred: the room of the check is mirrored at the end. */
  .pill[data-slot] {
    padding-inline-end: calc(var(--wp-space-300) + var(--wp-size-icon-sm));
  }

  /* The slot of the check: always there on a button, so nothing moves. */
  .tick {
    display: inline-flex;
    flex: none;
    margin-inline-start: calc(var(--wp-space-100) * -1);
    opacity: 0;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .tick[data-on] {
    opacity: 1;
  }

  .pill[data-disabled] {
    opacity: 0.55;
    border-style: dashed;
  }
</style>
