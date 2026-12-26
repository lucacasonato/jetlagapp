<!--
  Story harness: waits for a fixture map and hands it to the story.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Spinner from "../display/Spinner.svelte";
  import { type StoryMap, storyLargeMap, storyMonaco } from "../storydata-map.ts";

  interface Props {
    which?: "monaco" | "large";
    children: Snippet<[StoryMap]>;
  }

  const { which = "monaco", children }: Props = $props();

  const loading = $derived(which === "large" ? storyLargeMap() : storyMonaco());
</script>

{#await loading}
  <Spinner size="lg" />
{:then map}
  {@render children(map)}
{/await}
