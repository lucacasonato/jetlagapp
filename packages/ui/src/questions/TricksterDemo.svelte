<!--
  Story harness for TricksterOverride: reports the answer that was sent in a
  readout for the interaction tests. It is not part of the library.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import TricksterOverride from "./TricksterOverride.svelte";

  let sent = $state("");
</script>

<Stack gap="300">
  <TricksterOverride usesLeft={1} total={3} options={[{ kind: "no" }]} expanded onOverride={(answer) => (sent = answer.kind)} />
  <p data-testid="override"><Text msg={value(sent)} role="caption" /></p>
</Stack>
