<!--
  Story harness for the bottom bars: the bar at the bottom of a stage, a
  readout of the last change and re-press for the tests, and, with the
  native chrome, the simulated native bar and a button that hides it.
-->
<script lang="ts">
  import {
    fixtureMessages,
    navMessages,
    navReselected,
    navSelected,
  } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import TextField from "../inputs/TextField.svelte";
  import NativeShellSimulation from "./NativeShellSimulation.svelte";
  import NavigationBar from "./NavigationBar.svelte";
  import { gameTabs } from "./navdata.ts";
  import TabBar from "./TabBar.svelte";
  import type { NavChrome } from "./types.ts";

  interface Props {
    kind?: "tab" | "navigation";
    chrome?: NavChrome;
  }

  const { kind = "tab", chrome = "web" }: Props = $props();

  const items = gameTabs();
  let value = $state("map");
  let reselected = $state("none");
  let visible = $state(true);
</script>

{#snippet screen()}
  <div class="stage">
    <div class="content">
      <Stack gap="300" align="start">
        <span data-testid="selected"><Text msg={navSelected(value)} /></span>
        <span data-testid="reselected"><Text msg={navReselected(reselected)} /></span>
        <Text msg={fixtureMessages.text.body} as="p" />
        {#if chrome === "native"}
          <Button variant="secondary"
            label={visible ? navMessages.demo.hideBar : navMessages.demo.showBar}
            onPress={() => (visible = !visible)}
          />
        {/if}
        <TextField label={fixtureMessages.action.ask} />
      </Stack>
    </div>
    {#if kind === "navigation"}
      <NavigationBar {items} {value} onChange={(id) => (value = id)} onReselect={(id) => (reselected = id)} />
    {:else}
      <TabBar {items} {value} {chrome} onChange={(id) => (value = id)} onReselect={(id) => (reselected = id)} />
    {/if}
  </div>
{/snippet}

{#if chrome === "native"}
  <NativeShellSimulation {items} {value} {visible} label={navMessages.simulation} onChange={(id) => (value = id)}>
    {@render screen()}
  </NativeShellSimulation>
{:else}
  {@render screen()}
{/if}

<style>
  .stage {
    display: flex;
    flex-direction: column;
    block-size: 30rem;
    background: var(--wp-sys-surface-sunken);
  }

  .content {
    flex: 1;
    min-block-size: 0;
    overflow: auto;
    padding: var(--wp-space-400);
  }

</style>
