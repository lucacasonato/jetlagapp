<!--
  What the hider reviews before answering (03 §2.9.4, §9.4): the answer the
  phone worked out and how close the position is, or why the position cannot
  be checked, or the answer that waits in the outbox and why it has not gone.
  It sits in the scrolling part of the page. The buttons are `AnswerActions`.
  A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { Banner, Spinner, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { AnswerPanelView } from "./answer.ts";
  import LocationNote from "./LocationNote.svelte";

  interface Props {
    panel: AnswerPanelView;
    onRetryLocation: () => void;
  }

  const { panel, onRetryLocation }: Props = $props();

  const needsLocationHelp = $derived(
    panel.question.category !== "photo" &&
      (panel.location.kind === "denied" ||
        panel.location.kind === "unavailable"),
  );
</script>

<div
  class="body"
  data-testid="answer-panel"
  data-mode={panel.mode}
  data-status={panel.status}
>
  {#if panel.overdue}
    <div data-testid="answer-overdue">
      <Banner
        tone="danger"
        title={ref("game.answer.overdue.title")}
        body={ref("game.answer.overdue.body")}
        urgent
      />
    </div>
  {/if}
  {#if panel.notice !== undefined}
    <div data-testid="answer-notice">
      <Banner
        tone="warning"
        title={ref("game.answer.notice.title")}
        body={panel.notice}
        urgent
      />
    </div>
  {/if}
  {#if needsLocationHelp}
    <LocationNote location={panel.location} onRetry={onRetryLocation} />
  {/if}

  {#if panel.status === "queued"}
    <section class="answer" data-testid="answer-queued">
      <Text msg={ref("game.answer.yours")} role="label" tone="secondary" as="p" />
      {#if panel.queuedAnswer !== undefined}
        <Text msg={panel.queuedAnswer} role="display" as="p" />
      {/if}
      <Banner
        tone="warning"
        title={ref("game.answer.unsent.title")}
        body={ref("game.answer.unsent.body")}
        urgent
      />
    </section>
  {:else if panel.photo !== undefined}
    <!-- The rule and the picture are `PhotoSheet`. -->
  {:else if panel.status === "computing"}
    <div class="wait">
      <Spinner size="sm" label={ref("ask.panel.computing")} />
      <Text msg={ref("ask.panel.computing")} role="callout" tone="secondary" />
    </div>
  {:else if panel.mode === "asserted"}
    <section class="answer" data-testid="answer-reason">
      <Text
        msg={ref(
          panel.reason === "missing"
            ? "game.answer.reason.missing"
            : "game.answer.reason.stale",
        )}
        role="headline"
        as="p"
      />
      <Text msg={ref("game.answer.reason.hint")} role="callout" tone="secondary" as="p" />
    </section>
  {:else if panel.proposal !== undefined}
    <section class="answer" data-testid="answer-proposal">
      <Text msg={ref("game.answer.yours")} role="label" tone="secondary" as="p" />
      <Text msg={panel.proposal.label} role="display" as="p" />
      <Text
        msg={ref("game.answer.basis", {
          accuracy: { metres: Math.round(panel.proposal.accuracyM) },
        })}
        role="caption"
        tone="secondary"
        as="p"
      />
      {#if panel.proposal.borderline}
        <Text msg={ref("ask.panel.borderline")} role="callout" tone="warning" as="p" />
      {/if}
    </section>
  {/if}
</div>

<style>
  .body,
  .answer {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .answer {
    gap: var(--wp-space-100);
  }

  .wait {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }
</style>
