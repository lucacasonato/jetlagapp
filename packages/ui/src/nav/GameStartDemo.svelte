<!--
  Story harness for the top inset of a game that has just started (04 §3.5).
  The iOS shell gives the page a status bar of `--wp-inset-top` (here a fixed
  54px, as `env(safe-area-inset-top)` is on a phone with a notch). The game
  shell opens on its own spinner; when "Start the game" is pressed the game
  has loaded and the role strip joins, above a map screen that draws no bar.
  Whoever is at the top takes the inset once: the screen before the strip
  arrives, the strip after it.
-->
<script lang="ts">
  import { navMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import RoleBanner from "../game/RoleBanner.svelte";
  import Spinner from "../display/Spinner.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import AppShell from "./AppShell.svelte";
  import NativeShellSimulation from "./NativeShellSimulation.svelte";
  import { gameTabs } from "./navdata.ts";
  import StackHost from "./StackHost.svelte";
  import StackScreen from "./StackScreen.svelte";

  interface Props {
    /** The game has loaded when the story opens. */
    started?: boolean;
  }

  const { started: opened = false }: Props = $props();

  const nav = gameTabs();
  let value = $state("map");
  // svelte-ignore state_referenced_locally
  let started = $state(opened);
  const titles = {
    map: navMessages.tab.map,
    cards: navMessages.tab.cards,
    chat: navMessages.tab.chat,
    me: navMessages.tab.me,
  } as const;
  const title = $derived(titles[value as keyof typeof titles] ?? navMessages.tab.map);
</script>

{#snippet strip()}
  <RoleBanner role="hider" phase="hidingPeriod" runIndex={1} runCount={2} />
{/snippet}

{#snippet main()}
  <StackHost>
    {#if started}
      {#key value}
        <StackScreen id={`game-${value}`} {title} bar={false} animateEnter={false}>
          <Stack gap="300" padding="400">
            <Text msg={title} role="headline" as="h1" />
            <Text msg={navMessages.demo.mapBody} as="p" />
          </Stack>
        </StackScreen>
      {/key}
    {:else}
      <Stack gap="300" padding="400" align="center">
        <Spinner size="lg" label={navMessages.demo.loadingGame} />
      </Stack>
    {/if}
  </StackHost>
{/snippet}

<div class="stage" data-testid="stage">
  <div class="start">
    <Button
      variant="primary"
      label={navMessages.demo.startGame}
      onPress={() => (started = true)}
    />
  </div>
  <div class="phone">
    <NativeShellSimulation items={nav} {value} label={navMessages.simulation} onChange={(id) => (value = id)}>
      <AppShell
        {nav}
        {value}
        variant="game"
        chrome="native"
        windowClass="compact"
        activeStripSlot={started ? strip : undefined}
        content={main}
        onChange={(id) => (value = id)}
      />
    </NativeShellSimulation>
  </div>
</div>

<style>
  .stage {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  /* The phone: the status bar the web view lies under. */
  .phone {
    --wp-inset-top: 54px;
    position: relative;
    block-size: 46rem;
    border: 1px solid var(--wp-sys-border-subtle);
  }
</style>
