<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { durationText } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import SizeValue from "./SizeValue.svelte";

  const { Story } = defineMeta({
    title: "Game/SizeValue",
    component: SizeValue,
    parameters: { status: "beta" },
  });

  const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
  const values = () => ({ small: minutes(10), medium: minutes(20), large: minutes(30) });
</script>

<!-- A card's value for the size of the game (toolbar: not a game shows medium). -->
<Story name="Current">
  {#snippet template()}
    <Stack gap="300" align="start">
      <SizeValue values={values()} format={durationText} current="small" />
      <SizeValue values={values()} format={durationText} current="large" />
    </Stack>
  {/snippet}
</Story>

<!-- All three, the current one emphasised. -->
<Story name="ShowAll">
  {#snippet template()}
    <Stack gap="300" align="start">
      <SizeValue values={values()} format={durationText} current="small" showAll />
      <SizeValue values={values()} format={durationText} current="medium" showAll />
      <SizeValue values={values()} format={durationText} current="large" showAll />
    </Stack>
  {/snippet}
</Story>
