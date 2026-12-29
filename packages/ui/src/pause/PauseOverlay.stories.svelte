<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages } from "@jetlag/fixtures/messages";
  import { storyNames, storyPause } from "../storydata-cards.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import PauseDemo from "./PauseDemo.svelte";
  import PauseOverLayerDemo from "./PauseOverLayerDemo.svelte";
  import PauseShellDemo from "./PauseShellDemo.svelte";
  import PauseOverlay from "./PauseOverlay.svelte";

  const { Story } = defineMeta({
    title: "Pause/PauseOverlay",
    component: PauseOverlay,
    parameters: { status: "beta" },
  });
</script>

<!-- A player's view: request resume, wait for the seekers (nudge them), then the countdown. -->
<Story name="Player">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseDemo />
    </ClockStage>
  {/snippet}
</Story>

<!-- The host can resume at once. It asks first and says who is missing. -->
<Story name="Host">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseDemo host />
    </ClockStage>
  {/snippet}
</Story>

<!-- The overlay as it opens, for the visual baseline: who paused, why and what is needed. -->
<Story name="Open">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseOverlay
        reason={storyPause().reason}
        pausedBy={storyNames().first}
        pausedAt={storyPause().pausedAt}
        clocks={[{ id: "hiding", kind: "generic", label: cardMessages.clock.hiding, remaining: Temporal.Duration.from({ minutes: 74 }) }]}
        requirements={[
          { id: "pauser", label: storyNames().first, done: true },
          { id: "hider", label: storyNames().teamA, done: true, detail: storyNames().second },
          { id: "seekers", label: storyNames().teamB, done: false, onNudge: () => {} },
        ]}
        onRequestResume={() => {}}
        onOpenChat={() => {}}
      />
    </ClockStage>
  {/snippet}
</Story>

<!-- Over the shell: the tab bar is out of the picture while the pause is open, and back when it is put away. -->
<Story name="OverTabBar">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseShellDemo windowClass="compact" />
    </ClockStage>
  {/snippet}
</Story>

<!-- The same on a wide window, with the sidebar. -->
<Story name="OverSidebar">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseShellDemo windowClass="expanded" />
    </ClockStage>
  {/snippet}
</Story>

<!-- A pause that starts while a menu is open: the menu closes and the pause is above it. -->
<Story name="OverMenu">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseOverLayerDemo layer="menu" />
    </ClockStage>
  {/snippet}
</Story>

<Story name="OverPopover">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseOverLayerDemo layer="popover" />
    </ClockStage>
  {/snippet}
</Story>

<Story name="OverSheet">
  {#snippet template()}
    <ClockStage start={storyPause().now} scrub={false}>
      <PauseOverLayerDemo layer="sheet" />
    </ClockStage>
  {/snippet}
</Story>
