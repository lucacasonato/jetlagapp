<!--
  The head of the page of a question that waits for its answer (03 §5.6): the
  category glyph, the question in full and one countdown. It is the only place
  the question and its time are written on the page; the answer sheet below
  does not say them again. A view: props in, nothing out (V2-17).
-->
<script lang="ts">
  import {
    getMessagesContext,
    QuestionCategoryIcon,
    Text,
    TimerChip,
    type QuestionView,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import { sentenceOf } from "./sentence.ts";

  interface Props {
    question: QuestionView;
  }

  const { question }: Props = $props();

  const messages = getMessagesContext();
  const sentence = $derived(
    sentenceOf((r) => messages.resolve(r), question.question),
  );
  const deadline = $derived(question.deadline);
</script>

<header class="header" data-testid="question-header" data-category={question.question.category}>
  <QuestionCategoryIcon category={question.question.category} size="md" />
  <div class="text">
    <Text msg={sentence} role="cardTitle" as="h2" />
    <Text
      msg={ref("game.answer.cost", {
        draw: question.cost.draw,
        keep: question.cost.keep,
      })}
      role="caption"
      tone="secondary"
      as="p"
      numeric
    />
  </div>
  {#if deadline !== undefined}
    <span class="timer">
      <TimerChip
        kind={question.question.category === "photo" ? "photoAnswer" : "answer"}
        label={ref("ask.strip.timerQuestion")}
        startedAt={deadline.startedAt}
        deadline={deadline.deadline}
        pausedAt={deadline.pausedAt}
        pausedReason={deadline.pausedReason}
        remainingAtPause={deadline.remainingAtPause}
      />
    </span>
  {/if}
</header>

<style>
  .header {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-300);
  }

  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .timer {
    flex: none;
  }
</style>
