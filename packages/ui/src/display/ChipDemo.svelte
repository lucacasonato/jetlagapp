<!--
  Story harness for Chip: a filter chip that toggles and an input chip that
  removes itself, for the interaction tests.
-->
<script lang="ts">
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Chip from "./Chip.svelte";

  let selected = $state(false);
  let present = $state(true);
</script>

<Inline gap="200">
  <Chip label={displayMessages.chip.radar} {selected} onPress={() => (selected = !selected)} />
  {#if present}
    <Chip variant="input" label={displayMessages.chip.matching} onRemove={() => (present = false)} />
  {/if}
</Inline>
