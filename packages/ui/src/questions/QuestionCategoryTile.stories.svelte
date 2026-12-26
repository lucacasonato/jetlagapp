<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { questionMessages } from "@jetlag/fixtures/messages";
  import Grid from "../foundations/Grid.svelte";
  import QuestionCategoryTile from "./QuestionCategoryTile.svelte";

  const { Story } = defineMeta({
    title: "Questions/QuestionCategoryTile",
    component: QuestionCategoryTile,
    parameters: { status: "beta" },
  });
</script>

<!-- Available, selected, disabled by a curse with its reason, disabled by the game size, and all asked. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <Grid columns={3} gap="300" minColumn="tile">
      <QuestionCategoryTile category="matching" cost={{ draw: 3, keep: 1 }} remaining={22} total={22} onPress={() => {}} />
      <QuestionCategoryTile category="measuring" cost={{ draw: 3, keep: 1 }} remaining={14} total={16} selected onPress={() => {}} />
      <QuestionCategoryTile category="radar" cost={{ draw: 2, keep: 1 }} remaining={1} total={7} onPress={() => {}} />
      <QuestionCategoryTile category="thermometer" cost={{ draw: 2, keep: 1 }} remaining={2} total={2} state="disabled" disabledReason={questionMessages.reason.spotty} onPress={() => {}} />
      <QuestionCategoryTile category="tentacle" cost={{ draw: 4, keep: 2 }} remaining={0} total={0} state="disabled" disabledReason={questionMessages.reason.size} onPress={() => {}} />
      <QuestionCategoryTile category="photo" cost={{ draw: 1, keep: 1 }} remaining={0} total={25} state="allAsked" onPress={() => {}} />
    </Grid>
  {/snippet}
</Story>
