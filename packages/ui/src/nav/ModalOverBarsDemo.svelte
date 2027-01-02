<!--
  Story harness for modal layers over the navigation: an app shell with its
  in-game tabs, and a sheet (the map's layer list, a plain sheet) or a dialog
  open over it. The bottom bar must be out of the picture while the layer is
  open and back when it is put away, and the layer's last row must be
  reachable. `chrome="native"` stands in for the iOS shell's native tab bar,
  which the page cannot draw over: it hides when the layer opens, as the real
  one does. The page is the app's: it gives the shell the registry the layers
  count in.
-->
<script lang="ts">
  import { displayMessages, navMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import LayerToggleDemo from "../map/LayerToggleDemo.svelte";
  import StoryMap from "../map/StoryMap.svelte";
  import Dialog from "../overlays/Dialog.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import AppShell from "./AppShell.svelte";
  import { FullScreenOverlays, setFullScreenOverlays } from "./full-screen.ts";
  import NativeShellSimulation from "./NativeShellSimulation.svelte";
  import { gameTabs } from "./navdata.ts";
  import type { NavChrome } from "./types.ts";

  interface Props {
    kind?: "layers" | "sheet" | "dialog";
    chrome?: NavChrome;
  }

  const { kind = "layers", chrome = "web" }: Props = $props();

  const overlays = new FullScreenOverlays();
  setFullScreenOverlays(overlays);

  const nav = gameTabs();
  let value = $state("map");
  let open = $state(true);
  // The stand-in for the native bar follows the registry, as the shell does.
  // svelte-ignore state_referenced_locally
  let barHidden = $state(overlays.bottomBarHidden);
  $effect(() => overlays.onBottomBarChange((hidden) => (barHidden = hidden)));
</script>

{#snippet main()}
  <div class="page">
    <Stack gap="300" align="start" padding="400">
      <Text msg={navMessages.tab.map} role="title2" as="h2" />
      {#if kind === "layers"}
        <StoryMap>
          {#snippet children(map)}
            <LayerToggleDemo {map} />
          {/snippet}
        </StoryMap>
      {:else}
        <Button label={displayMessages.action.open} onPress={() => (open = true)} />
        {#if kind === "sheet"}
          <Sheet bind:open title={displayMessages.sheet.title} size="large">
            <Stack gap="300">
              {#each Array.from({ length: 24 }, (_, index) => index) as index (index)}
                <Text msg={displayMessages.sheet.body} as="p" />
              {/each}
              <span data-testid="last-row">
                <Button label={displayMessages.action.cancel} onPress={() => (open = false)} />
              </span>
            </Stack>
          </Sheet>
        {:else}
          <Dialog
            bind:open
            title={displayMessages.dialog.infoTitle}
            body={displayMessages.dialog.infoBody}
            actions={[{ label: displayMessages.action.cancel, cancel: true }, {
              label: displayMessages.action.send,
              variant: "primary",
            }]}
          />
        {/if}
      {/if}
    </Stack>
  </div>
{/snippet}

{#snippet shell()}
  <AppShell
    {nav}
    {value}
    variant="game"
    {chrome}
    windowClass="compact"
    content={main}
    onChange={(id) => (value = id)}
  />
{/snippet}

<div class="stage">
  {#if chrome === "native"}
    <NativeShellSimulation
      items={nav}
      {value}
      visible={!barHidden}
      label={navMessages.simulation}
      onChange={(id) => (value = id)}
    >
      {@render shell()}
    </NativeShellSimulation>
  {:else}
    {@render shell()}
  {/if}
</div>

<style>
  .stage {
    position: relative;
    block-size: 100%;
  }

  .page {
    overflow: auto;
    block-size: 100%;
  }
</style>
