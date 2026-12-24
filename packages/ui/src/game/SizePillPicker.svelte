<!--
  Story harness for SizePill: three pills that toggle, the large one not
  offered, for the interaction tests.
-->
<script lang="ts">
  import { gameMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import type { SizeName } from "./game.ts";
  import SizePill from "./SizePill.svelte";

  let chosen = $state<SizeName>("small");
</script>

<Inline gap="200">
  <SizePill size="small" tone="outline" selected={chosen === "small"} onPress={() => (chosen = "small")} />
  <SizePill size="medium" tone="outline" selected={chosen === "medium"} onPress={() => (chosen = "medium")} />
  <SizePill size="large" tone="outline" disabled disabledReason={gameMessages.reason.notOffered} onPress={() => (chosen = "large")} />
</Inline>
