<!--
  A shared location pin in the feed (04 §5.6, 03 §6.2): thermometer start
  and end, "we are here". It shows a static map picture, the label and how
  accurate the fix was. It never writes coordinates as text: the point is on
  the picture and on the map tab, which `onOpen` goes to. "Directions" hands
  the point to the device's navigation app for walking directions and is never
  a source for answers (V2-1).
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatDistance } from "../format/formatters.ts";
  import type { UserText } from "../msg.ts";
  import type { MessageFrameProps } from "./frame.ts";
  import MessageBubble from "./MessageBubble.svelte";

  interface Props extends MessageFrameProps {
    label?: UserText | undefined;
    /** Metres, the radius of the fix. */
    accuracy?: number | undefined;
    /** A picture of the map around the pin. */
    staticMap?: string | undefined;
    onOpen?: (() => void) | undefined;
    onDirections?: (() => void) | undefined;
  }

  const { label, accuracy, staticMap, onOpen, onDirections, ...frame }: Props = $props();

  const messages = getMessagesContext();
  const accuracyText = $derived(
    accuracy === undefined
      ? undefined
      : {
        key: "feed.location.accuracy",
        params: { distance: formatDistance(messages.formatContext, accuracy) },
      },
  );
</script>

<MessageBubble {...frame}>
  <div class="pin">
    <div class="map">
      {#if staticMap !== undefined}
        <img class="picture" src={staticMap} alt={messages.resolve({ key: "feed.location.mapAlt" })} draggable="false" />
      {/if}
      <span class="marker"><Icon name="ui.locationPin" size="xl" /></span>
    </div>
    <div class="text">
      <Text msg={label ?? { key: "feed.location.title" }} role="bodyStrong" tone="inherit" />
      {#if accuracyText !== undefined}
        <Text msg={accuracyText} role="caption" tone="inherit" numeric />
      {/if}
    </div>
    {#if onOpen !== undefined || onDirections !== undefined}
      <div class="actions">
        {#if onOpen !== undefined}
          <Button label={{ key: "feed.location.open" }} variant="secondary" icon="ui.locationPin" fullWidth onPress={onOpen} />
        {/if}
        {#if onDirections !== undefined}
          <Button label={{ key: "feed.location.directions" }} variant="secondary" icon="feed.navigate" fullWidth onPress={onDirections} />
        {/if}
      </div>
    {/if}
  </div>
</MessageBubble>

<style>
  .pin {
    display: grid;
    gap: var(--wp-space-200);
    inline-size: min(18rem, 70vw);
  }

  .map {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-accent);
  }

  .picture {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .marker {
    position: relative;
    display: inline-flex;
    color: var(--wp-sys-status-danger-fg);
  }

  .text {
    display: grid;
    gap: var(--wp-space-050);
  }

  /* Equal buttons in a row; one under the other when they don't fit. */
  .actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr));
    gap: var(--wp-space-200);
  }

  .actions:empty {
    display: none;
  }
</style>
