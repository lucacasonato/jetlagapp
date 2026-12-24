<!--
  Hosts the live regions that announcements go to and gives the components
  below it `getAnnouncer()` (04 §4.3, §5.1). Place it once, below the
  UiMessagesProvider. `onAnnounce` is where the shells hook in to use the
  platform's own announcement call.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import {
    type AnnouncementItem,
    createAnnouncer,
    type Politeness,
    setAnnouncer,
  } from "./announcer.ts";
  import LiveRegion from "./LiveRegion.svelte";

  interface Props {
    onAnnounce?: ((text: string, politeness: Politeness) => void) | undefined;
    children: Snippet;
  }

  const { onAnnounce, children }: Props = $props();

  const messages = getMessagesContext();

  const announcer = createAnnouncer({
    resolve: (content) => messages.resolve(content),
    onAnnounce: (text, politeness) => onAnnounce?.(text, politeness),
  });
  setAnnouncer(announcer);

  let polite = $state<readonly AnnouncementItem[]>([]);
  let assertive = $state<readonly AnnouncementItem[]>([]);

  $effect(() =>
    announcer.subscribe(() => {
      polite = announcer.items("polite");
      assertive = announcer.items("assertive");
    })
  );
</script>

{@render children()}

<div class="regions" data-wp-live>
  <LiveRegion politeness="polite">
    {#each polite as item (item.id)}
      <span>{item.text}</span>
    {/each}
  </LiveRegion>
  <LiveRegion politeness="assertive">
    {#each assertive as item (item.id)}
      <span>{item.text}</span>
    {/each}
  </LiveRegion>
</div>

<style>
  .regions {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
