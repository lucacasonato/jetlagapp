<!--
  Story harness for MapRulesView: holds the selected definition. It is not
  part of the library.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import MapRulesView from "./MapRulesView.svelte";
  import { STORY_MAP_VERSION, storyDefinitions } from "./storydata.ts";

  let selected = $state<string | undefined>(undefined);
  let shown = $state("");
</script>

<Stack gap="300">
  <MapRulesView
    mapVersion={STORY_MAP_VERSION}
    categories={storyDefinitions()}
    {selected}
    onSelect={(id) => (selected = id)}
    onShowOnMap={(id) => (shown = id)}
  />
  <p data-testid="shown"><Text msg={value(shown)} role="caption" /></p>
</Stack>
