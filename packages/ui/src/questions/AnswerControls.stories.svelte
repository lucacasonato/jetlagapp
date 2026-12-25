<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Grid from "../foundations/Grid.svelte";
  import ClockStage from "../time/ClockStage.svelte";
  import AnswerControls from "./AnswerControls.svelte";
  import AnswerDemo from "./AnswerDemo.svelte";
  import DeliveryStub from "./DeliveryStub.svelte";
  import ExplanationStub from "./ExplanationStub.svelte";
  import { storyProposal, storyQuestionClock, storyRef } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/AnswerControls",
    component: AnswerControls,
    parameters: { status: "beta" },
  });

  const noop = () => {};
</script>

{#snippet explanation()}
  <ExplanationStub />
{/snippet}

{#snippet delivery()}
  <DeliveryStub urgent />
{/snippet}

{#snippet camera()}
  <ExplanationStub compact />
{/snippet}

<!-- The computed answer is the only one that can be sent. Sending needs no confirmation here so the tests can press it. -->
<Story name="Computed">
  {#snippet template()}
    <AnswerDemo mode="computed" hand={{ veto: true, randomize: true }} />
  {/snippet}
</Story>

<!-- Location missing: no proposal, so the hider refreshes or asserts. The answer is flagged to seekers. -->
<Story name="AssertedMissing">
  {#snippet template()}
    <AnswerDemo mode="asserted" locationState="missing" withProposal={false} />
  {/snippet}
</Story>

<!-- Location stale: the proposal is shown with the stale flag; refresh comes first, asserting is the other way out. -->
<Story name="AssertedStale">
  {#snippet template()}
    <AnswerDemo mode="asserted" locationState="stale" />
  {/snippet}
</Story>

<!-- Curse of the Trickster with uses left: the override opens under the proposal and asks for a private confirmation. -->
<Story name="Trickster">
  {#snippet template()}
    <AnswerDemo mode="trickster" />
  {/snippet}
</Story>

<!-- Every mode and status at a fixed time. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <Grid columns={2} gap="400" minColumn="card">
        <AnswerControls mode="computed" question={storyRef("radar")} proposal={storyProposal({ kind: "yes" })} mapVersion="12" hand={{ veto: true, randomize: true }} {explanation} onSend={noop} onVeto={noop} onRandomize={noop} onWhatCounts={noop} />
        <AnswerControls mode="computed" question={storyRef("matching")} proposal={storyProposal({ kind: "yes" }, { borderline: true })} mapVersion="12" preview onRefreshLocation={noop} onSend={noop} />
        <AnswerControls mode="computed" question={storyRef("radar")} status="computing" mapVersion="12" onSend={noop} />
        <AnswerControls mode="computed" question={storyRef("radar")} status="error" proposal={storyProposal({ kind: "yes" })} mapVersion="12" onRetry={noop} onSend={noop} />
        <AnswerControls mode="computed" question={storyRef("matching")} status="submitted" proposal={storyProposal({ kind: "yes" })} mapVersion="12" onSend={noop} />
        <AnswerControls mode="computed" question={storyRef("matching")} proposal={storyProposal({ kind: "null" })} mapVersion="12" trickster={{ usesLeft: 1, total: 3 }} onSend={noop} />
        <AnswerControls mode="asserted" question={storyRef("radar")} locationState="stale" proposal={storyProposal({ kind: "yes" })} mapVersion="12" fixAge={Temporal.Duration.from({ minutes: 6 })} onRefreshLocation={noop} onSend={noop} />
        <AnswerControls mode="asserted" question={storyRef("thermometer")} locationState="missing" mapVersion="12" onRefreshLocation={noop} onSend={noop} />
        <AnswerControls mode="trickster" question={storyRef("radar")} proposal={storyProposal({ kind: "yes" })} mapVersion="12" trickster={{ usesLeft: 2, total: 3 }} onSend={noop} />
        <AnswerControls mode="computed" question={storyRef("photo")} mapVersion="12" photo={camera} onCannotAnswer={noop} hand={{ veto: true, randomize: false }} onVeto={noop} onSend={noop} />
        <AnswerControls
          mode="computed"
          question={storyRef("radar")}
          status="queued"
          queuedAnswer={{ kind: "yes" }}
          deadline={{ startedAt: storyQuestionClock().subtract({ minutes: 2 }), deadline: storyQuestionClock().add({ minutes: 3 }) }}
          now={storyQuestionClock()}
          mapVersion="12"
          {delivery}
          onRetryDelivery={noop}
          onSend={noop}
        />
      </Grid>
    </ClockStage>
  {/snippet}
</Story>
