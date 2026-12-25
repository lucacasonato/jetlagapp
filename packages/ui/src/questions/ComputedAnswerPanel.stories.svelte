<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { questionMessages } from "@jetlag/fixtures/messages";
  import Grid from "../foundations/Grid.svelte";
  import ComputedAnswerPanel from "./ComputedAnswerPanel.svelte";
  import ExplanationStub from "./ExplanationStub.svelte";
  import { storyProposal, storyRef } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/ComputedAnswerPanel",
    component: ComputedAnswerPanel,
    parameters: { status: "beta" },
  });

  const noop = () => {};
</script>

{#snippet explanation()}
  <ExplanationStub />
{/snippet}

<!-- Fresh, stale and missing location; computing; a borderline result; and the null answer, which nothing overrides. -->
<Story name="LocationStates">
  {#snippet template()}
    <Grid columns={2} gap="400" minColumn="card">
      <ComputedAnswerPanel question={storyRef("radar")} proposal={storyProposal({ kind: "yes" })} mapVersion="12" reason={questionMessages.explain.inside} {explanation} confirm="none" onSend={noop} />
      <ComputedAnswerPanel question={storyRef("radar")} proposal={storyProposal({ kind: "no" }, { borderline: true })} mapVersion="12" onRefreshLocation={noop} confirm="none" onSend={noop} />
      <ComputedAnswerPanel question={storyRef("radar")} proposal={storyProposal({ kind: "yes" })} locationState="stale" fixAge={Temporal.Duration.from({ minutes: 6 })} mapVersion="12" onRefreshLocation={noop} onSend={noop} />
      <ComputedAnswerPanel question={storyRef("radar")} locationState="missing" mapVersion="12" onRefreshLocation={noop} onSend={noop} />
      <ComputedAnswerPanel question={storyRef("radar")} status="computing" mapVersion="12" onSend={noop} />
      <ComputedAnswerPanel question={storyRef("photo")} status="notComputable" mapVersion="12" onSend={noop} />
      <ComputedAnswerPanel question={storyRef("matching")} proposal={storyProposal({ kind: "null" })} mapVersion="12" trickster={{ usesLeft: 1, total: 3 }} onSend={noop} />
      <ComputedAnswerPanel question={storyRef("tentacle")} proposal={storyProposal({ kind: "not_within_reach" })} mapVersion="12" hand={{ veto: true, randomize: true }} onVeto={noop} onRandomize={noop} onSend={noop} />
    </Grid>
  {/snippet}
</Story>
