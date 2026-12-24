<!--
  Story harness for QuestionCatalog: holds the selected category and reports
  the question that was asked. It is not part of the library.
-->
<script lang="ts">
  import type { QuestionCategory } from "@jetlag/rules";
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import QuestionCatalog from "./QuestionCatalog.svelte";
  import { storyCatalog } from "./storydata.ts";

  const catalog = storyCatalog({ spotty: "thermometer", repeat: "radar.choose" });
  let selected = $state<QuestionCategory | undefined>(undefined);
  let asked = $state("");
</script>

<Stack gap="300">
  <QuestionCatalog
    categories={catalog.categories}
    entries={catalog.entries}
    {selected}
    onSelect={(category) => (selected = category)}
    onAsk={(id) => (asked = id)}
    onWhatCounts={(id) => (asked = id)}
  />
  <p data-testid="asked"><Text msg={value(asked)} role="caption" /></p>
</Stack>
