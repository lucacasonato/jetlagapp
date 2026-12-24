<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages } from "@jetlag/fixtures/messages";
  import { storyNames, storyPause } from "../storydata-cards.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import PauseDemo from "./PauseDemo.svelte";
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
