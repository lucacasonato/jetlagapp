<!--
  Story harness for a pause that starts while something else is open: a menu,
  a popover or a sheet. "Pause arrives" is the server's word reaching the
  page. The takeover closes what was open and sits above every layer.
-->
<script lang="ts">
  import { cardMessages, displayMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { FullScreenOverlays, setFullScreenOverlays } from "../nav/full-screen.ts";
  import Menu from "../overlays/Menu.svelte";
  import type { MenuEntry } from "../overlays/menu.ts";
  import Popover from "../overlays/Popover.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import { storyNames, storyPause } from "../storydata-cards.ts";
  import PauseOverlay from "./PauseOverlay.svelte";

  interface Props {
    layer: "menu" | "popover" | "sheet";
  }

  const { layer }: Props = $props();

  setFullScreenOverlays(new FullScreenOverlays());

  const { reason, pausedAt } = storyPause();
  const names = storyNames();

  let paused = $state(false);
  let open = $state(true);
  let anchor = $state<HTMLElement>();

  const items: readonly MenuEntry[] = [
    { id: "rename", label: displayMessages.action.rename },
    { id: "share", label: displayMessages.action.share },
  ];
</script>

<Stack gap="300" align="start">
  <span bind:this={anchor} data-testid="layer-trigger">
    <Button label={displayMessages.action.open} onPress={() => (open = !open)} />
  </span>
  <span data-testid="pause-arrives">
    <Button label={cardMessages.action.open} onPress={() => (paused = true)} />
  </span>
</Stack>

{#if layer === "menu"}
  <Menu bind:open {anchor} label={displayMessages.action.open} {items} />
{:else if layer === "popover"}
  <Popover bind:open {anchor} title={displayMessages.popover.title}>
    <Text msg={displayMessages.popover.body} role="callout" tone="secondary" as="p" />
  </Popover>
{:else}
  <Sheet bind:open title={displayMessages.sheet.title}>
    <Text msg={displayMessages.sheet.body} as="p" />
  </Sheet>
{/if}

<PauseOverlay
  bind:open={paused}
  {reason}
  pausedBy={names.first}
  {pausedAt}
  clocks={[]}
  requirements={[{ id: "pauser", label: names.first, done: true }]}
  onRequestResume={() => {}}
/>
