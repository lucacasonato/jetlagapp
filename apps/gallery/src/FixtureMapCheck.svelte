<!--
  Gallery check: the synthetic fixture map generates and loads in the
  browser (TEST-01a). It shows the counts through the fixture "value"
  message, so it holds no text of its own.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import { Grid, Text } from "@jetlag/ui";
  import { galleryFixtureMap } from "./fixture-map.ts";

  const map = galleryFixtureMap();
</script>

{#await map then loaded}
  <Grid columns={1} gap="100">
    <Text msg={value(String(loaded.index.stations.count))} numeric as="div" role="timerM" />
    <Text msg={value(String(loaded.index.lines.length))} numeric as="div" role="timerM" />
    <Text msg={value(loaded.index.primaryTimeZone)} as="div" role="code" />
  </Grid>
{/await}
