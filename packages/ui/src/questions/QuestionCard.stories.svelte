<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
    import Grid from "../foundations/Grid.svelte";
  import Stack from "../foundations/Stack.svelte";
  import ClockStage from "../time/ClockStage.svelte";
  import DeliveryStub from "./DeliveryStub.svelte";
  import ExplanationStub from "./ExplanationStub.svelte";
  import QuestionCard from "./QuestionCard.svelte";
  import { fromGame, hiderQuestion, seekerQuestion, STORY_STATES, storyPins, storyQuestionClock, storyStateCard } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/QuestionCard",
    component: QuestionCard,
    parameters: { status: "beta" },
  });

  const noop = () => {};
</script>

{#snippet delivery()}
  <DeliveryStub urgent />
{/snippet}

{#snippet queuedDelivery()}
  <DeliveryStub />
{/snippet}

{#snippet explanation()}
  <ExplanationStub compact />
{/snippet}

<!-- Every state as a seeker sees it. The visual baseline. -->
<Story name="SeekerStates">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <Grid columns={2} gap="400" minColumn="card">
        {#each STORY_STATES as state (state)}
          <QuestionCard
            question={storyStateCard(state)}
            now={storyQuestionClock()}
            onAsk={noop}
            onSend={noop}
            onCancel={noop}
            onRetry={noop}
            onViewOnMap={noop}
            onViewExplanation={noop}
            onWhatCounts={noop}
            onJumpToReplacement={noop}
            delivery={state === "queued" ? queuedDelivery : undefined}
            explanation={state === "answered" ? explanation : undefined}
          />
        {/each}
      </Grid>
    </ClockStage>
  {/snippet}
</Story>

<!-- The hider's side: a pending question, an answer waiting in the outbox, an answered one with the reward, and one sent with Trickster. -->
<Story name="HiderStates">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <Grid columns={2} gap="400" minColumn="card">
        <QuestionCard question={hiderQuestion("pending", "radar")} now={storyQuestionClock()} onAnswer={noop} />
        <QuestionCard question={hiderQuestion("pending", "radar", { paused: true })} now={storyQuestionClock()} onAnswer={noop} />
        <QuestionCard question={hiderQuestion("overdue", "measuring")} now={storyQuestionClock()} onAnswer={noop} />
        <QuestionCard question={hiderQuestion("answerQueued", "radar")} now={storyQuestionClock()} onRetry={noop} {delivery} />
        <QuestionCard question={hiderQuestion("answered", "radar")} now={storyQuestionClock()} onViewOnMap={noop} onViewExplanation={noop} {explanation} />
        <QuestionCard question={hiderQuestion("answered", "radar", { provenance: "asserted" })} now={storyQuestionClock()} onViewOnMap={noop} />
        <QuestionCard question={hiderQuestion("answered", "radar", { tricksterWindow: true, tricksterUsed: true })} now={storyQuestionClock()} onViewOnMap={noop} />
        <QuestionCard question={hiderQuestion("answered", "thermometer", { audit: "corrected", pins: storyPins() })} now={storyQuestionClock()} onViewHistory={noop} />
      </Grid>
    </ClockStage>
  {/snippet}
</Story>

<!-- Three answers in a Trickster window as a seeker sees them: the marker is the same on each, so none of them can be told apart. The asserted one keeps its own flag. -->
<Story name="TricksterWindow">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <Stack gap="400">
        <QuestionCard question={seekerQuestion("answered", "radar", { tricksterWindow: true, id: "t1" })} now={storyQuestionClock()} />
        <QuestionCard question={seekerQuestion("answered", "radar", { tricksterWindow: true, id: "t2", answer: { kind: "no" } })} now={storyQuestionClock()} />
        <QuestionCard question={seekerQuestion("answered", "photo", { tricksterWindow: true, id: "t3" })} now={storyQuestionClock()} />
        <QuestionCard question={seekerQuestion("answered", "radar", { tricksterWindow: true, id: "t4", provenance: "asserted" })} now={storyQuestionClock()} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The history row and the chip. -->
<Story name="Compact">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <Stack gap="200">
        {#each STORY_STATES as state (state)}
          <QuestionCard
            question={storyStateCard(state)}
            variant="compact"
            now={storyQuestionClock()}
            onPress={noop}
          />
        {/each}
        <Grid columns={4} gap="200">
          {#each STORY_STATES as state (state)}
            <QuestionCard question={seekerQuestion(state, "radar")} variant="mini" />
          {/each}
        </Grid>
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- Cards from the real question machine of the fixture game, folded and mapped to views: a seeker's and a hider's. -->
<Story name="FromGame">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <Grid columns={2} gap="400" minColumn="card">
        {#each ["questionPending", "questionAnswered", "questionAsserted", "questionOverdue"] as const as name (name)}
          <QuestionCard question={fromGame(name, "seeker")} variant="compact" now={fromGame(name, "seeker").askedAt!.add({ minutes: 2 })} />
          <QuestionCard question={fromGame(name, "hider")} variant="full" now={fromGame(name, "seeker").askedAt!.add({ minutes: 2 })} onAnswer={noop} />
        {/each}
      </Grid>
    </ClockStage>
  {/snippet}
</Story>
