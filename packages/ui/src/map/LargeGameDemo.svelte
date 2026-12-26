<!--
  Story harness: the large synthetic map with a dozen players, and a button
  that measures the frame rate of the renderer on the device it runs on.
-->
<script lang="ts">
  import StoryMap from "./StoryMap.svelte";
  import LargeGameBody from "./LargeGameBody.svelte";
</script>

<StoryMap which="large">
  {#snippet children(map)}
    <LargeGameBody {map} />
  {/snippet}
</StoryMap>
