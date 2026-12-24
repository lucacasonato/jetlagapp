<!--
  Story harness for AppShell: a shell with the in-game tabs, a root screen
  that names the selected tab, and optional slots and second pane.
-->
<script lang="ts">
  import {
    fixtureMessages,
    navMessages,
    navRow,
    navSelected,
  } from "@jetlag/fixtures/messages";
  import Banner from "../feedback/Banner.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import AppShell from "./AppShell.svelte";
  import NativeShellSimulation from "./NativeShellSimulation.svelte";
  import { gameTabs } from "./navdata.ts";
  import StackHost from "./StackHost.svelte";
  import StackScreen from "./StackScreen.svelte";
  import type { NavChrome, WindowClass } from "./types.ts";

  interface Props {
    windowClass?: WindowClass | undefined;
    chrome?: NavChrome;
    variant?: "app" | "game";
    slots?: boolean;
    twoPane?: boolean;
  }

  const {
    windowClass,
    chrome = "web",
    variant = "game",
    slots = false,
    twoPane = false,
  }: Props = $props();

  const nav = gameTabs();
  let value = $state("map");
  const titles = {
    map: navMessages.tab.map,
    cards: navMessages.tab.cards,
    chat: navMessages.tab.chat,
    me: navMessages.tab.me,
  } as const;
  const title = $derived(titles[value as keyof typeof titles] ?? navMessages.tab.map);
</script>

{#snippet strip()}
  <Banner tone="warning" title={navMessages.stripText} />
{/snippet}

{#snippet back()}
  <Banner tone="info" title={navMessages.returnText} />
{/snippet}

{#snippet side()}
  <Stack gap="300">
    <Text msg={navMessages.secondaryTitle} role="headline" as="h2" />
    <Text msg={fixtureMessages.text.body} as="p" />
  </Stack>
{/snippet}

{#snippet main()}
  <StackHost>
    <StackScreen id="root" {title} animateEnter={false}>
      <Stack gap="300" padding="400">
        <span data-testid="selected"><Text msg={navSelected(value)} /></span>
        {#each Array.from({ length: 30 }, (_, index) => index + 1) as index (index)}
          <Text msg={navRow(index)} as="p" />
        {/each}
      </Stack>
    </StackScreen>
  </StackHost>
{/snippet}

{#snippet shell()}
  <AppShell
    {nav}
    {value}
    {variant}
    {chrome}
    {windowClass}
    content={main}
    secondary={twoPane ? side : undefined}
    activeStripSlot={slots ? strip : undefined}
    returnToGameSlot={slots ? back : undefined}
    onChange={(id) => (value = id)}
  />
{/snippet}

<div class="stage">
  {#if chrome === "native"}
    <NativeShellSimulation items={nav} {value} label={navMessages.simulation} onChange={(id) => (value = id)}>
      {@render shell()}
    </NativeShellSimulation>
  {:else}
    {@render shell()}
  {/if}
</div>

<style>
  .stage {
    position: relative;
    block-size: 36rem;
    border: 1px solid var(--wp-sys-border-subtle);
  }
</style>
