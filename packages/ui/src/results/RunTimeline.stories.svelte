<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { storyKindEvents, storyRunEvents } from "../storydata-results.ts";
  import RunTimeline from "./RunTimeline.svelte";
  import TimelineDemo from "./TimelineDemo.svelte";

  const { Story } = defineMeta({
    title: "Results/RunTimeline",
    component: RunTimeline,
    parameters: { status: "beta" },
  });
</script>

<!-- A seeker's timeline of a played run. Switch to the hider, or reveal the run, to see what each gets. -->
<Story name="Interactive">
  {#snippet template()}
    <TimelineDemo />
  {/snippet}
</Story>

<!-- The hider's side sees its own events as they happened. -->
<Story name="Hider">
  {#snippet template()}
    {@const stream = storyRunEvents("hider", false)}
    <RunTimeline events={stream.events} startedAt={stream.startedAt} viewer="hider" />
  {/snippet}
</Story>

<!-- A seeker before the reveal: no station, no end game, no score. -->
<Story name="SeekerBeforeReveal">
  {#snippet template()}
    {@const stream = storyRunEvents("seeker", false)}
    <RunTimeline events={stream.events} startedAt={stream.startedAt} viewer="seeker" />
  {/snippet}
</Story>

<!-- After the reveal what became public shows, marked as such. -->
<Story name="SeekerAfterReveal">
  {#snippet template()}
    {@const stream = storyRunEvents("seeker", true)}
    <RunTimeline events={stream.events} startedAt={stream.startedAt} viewer="seeker" revealed />
  {/snippet}
</Story>

<!-- One of every kind of entry: questions by category, curses, a Move window, pauses, the score and a correction. The visual baseline. -->
<Story name="Kinds">
  {#snippet template()}
    {@const stream = storyKindEvents()}
    <RunTimeline events={stream.events} startedAt={stream.startedAt} viewer="hider" />
  {/snippet}
</Story>

<!-- Nothing has happened yet. -->
<Story name="Empty">
  {#snippet template()}
    <RunTimeline events={[]} viewer="hider" />
  {/snippet}
</Story>
