<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import TricksterDemo from "./TricksterDemo.svelte";
  import TricksterOverride from "./TricksterOverride.svelte";

  const { Story } = defineMeta({
    title: "Questions/TricksterOverride",
    component: TricksterOverride,
    parameters: { status: "beta" },
  });
</script>

<!-- Open, with the options showing. Picking one arms it and asks for a private confirmation. -->
<Story name="Available">
  {#snippet template()}
    <TricksterDemo />
  {/snippet}
</Story>

<!-- Used on this question, and no uses left. -->
<Story name="UsedAndExhausted">
  {#snippet template()}
    <Stack gap="300">
      <TricksterOverride usesLeft={1} total={3} options={[{ kind: "no" }]} phase="used" onOverride={() => {}} />
      <TricksterOverride usesLeft={0} total={3} options={[{ kind: "no" }]} phase="exhausted" onOverride={() => {}} />
    </Stack>
  {/snippet}
</Story>
