<!--
  Story harness for the pause over the navigation: an app shell with its tab
  bar or sidebar, and the pause open over it. The bars must be out of the
  picture while the pause is open and back when it is put away. The page is the
  app's: it gives the shell the registry the overlays count in.
-->
<script lang="ts">
  import { cardMessages, navMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Text from "../foundations/Text.svelte";
  import { FullScreenOverlays, setFullScreenOverlays } from "../nav/full-screen.ts";
  import AppShell from "../nav/AppShell.svelte";
  import { gameTabs } from "../nav/navdata.ts";
  import type { WindowClass } from "../nav/types.ts";
  import { storyNames, storyPause } from "../storydata-cards.ts";
  import PauseOverlay from "./PauseOverlay.svelte";

  interface Props {
    windowClass?: WindowClass | undefined;
  }

  const { windowClass }: Props = $props();

  setFullScreenOverlays(new FullScreenOverlays());

  const { reason, pausedAt } = storyPause();
  const names = storyNames();
  const nav = gameTabs();
  let open = $state(true);
</script>

{#snippet main()}
  <div class="page">
    <Text msg={navMessages.tab.map} role="title2" as="h2" />
    <Button label={cardMessages.action.open} onPress={() => (open = true)} />
  </div>
{/snippet}

<div class="stage">
  <AppShell {nav} value="map" {windowClass} content={main} />
  <PauseOverlay
    bind:open
    {reason}
    pausedBy={names.first}
    {pausedAt}
    clocks={[{ id: "hiding", kind: "generic", label: cardMessages.clock.hiding, remaining: Temporal.Duration.from({ minutes: 74 }) }]}
    requirements={[{ id: "pauser", label: names.first, done: true }]}
    onRequestResume={() => {}}
    onOpenChat={() => (open = false)}
  />
</div>

<style>
  .stage {
    position: relative;
    block-size: 36rem;
    border: 1px solid var(--wp-sys-border-subtle);
  }

  .page {
    padding: var(--wp-space-400);
  }
</style>
