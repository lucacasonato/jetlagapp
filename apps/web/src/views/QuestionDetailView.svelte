<!--
  One question's page (03 §2.9.4, §5.6, §9.4). A question that waits has one
  head (glyph, the question, one countdown), then what the hider reviews and
  the buttons that answer it; one that was answered has its card. The photo
  that arrives and the seekers' part of a Randomize follow. The page is one
  centred column. On a phone in the iOS or Android look the buttons are a bar
  at the bottom of the screen, above the home indicator; elsewhere they
  follow the content. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    AnswerExplanationVisual,
    Dialog,
    QuestionCard,
    Text,
    useLook,
    type AnswerView,
    type SendFlags,
  } from "@jetlag/ui";
  import { MediaQuery } from "svelte/reactivity";
  import { ref } from "../lib/screens.ts";
  import AnswerActions from "./AnswerActions.svelte";
  import AnswerBody from "./AnswerBody.svelte";
  import type { QuestionDetailView } from "./answer.ts";
  import { WIDE_QUERY } from "./onboarding-frame.ts";
  import PhotoAnswer from "./PhotoAnswer.svelte";
  import PhotoSheet from "./PhotoSheet.svelte";
  import QuestionHeader from "./QuestionHeader.svelte";
  import RandomizeStep from "./RandomizeStep.svelte";
  import type { RedactorActions } from "./redact.ts";

  interface Props {
    detail: QuestionDetailView;
    onSend: (answer: AnswerView, flags: SendFlags) => void;
    onCannotAnswer: () => void;
    onRefreshLocation: () => void;
    onRetryDelivery: () => void;
    onPlayCard: (card: "veto" | "randomize") => void;
    onPickPhoto: (file: File) => void;
    onConfirmPhoto: (confirmed: boolean) => void;
    onSendPhoto: () => void;
    /** The redactor, open on a picked photo. */
    redact: RedactorActions;
    /** Opens the redactor again on the photo that waits. */
    onEditPhoto: () => void;
    onRoll: (roll: number) => void;
    onRadius: (value: number) => void;
    onSendRadius: () => void;
    onReplacement: (id: string) => void;
  }

  const {
    detail,
    onSend,
    onCannotAnswer,
    onRefreshLocation,
    onRetryDelivery,
    onPlayCard,
    onPickPhoto,
    onConfirmPhoto,
    onSendPhoto,
    redact,
    onEditPhoto,
    onRoll,
    onRadius,
    onSendRadius,
    onReplacement,
  }: Props = $props();

  const look = useLook();
  const wide = new MediaQuery(WIDE_QUERY, false);
  const layout = $derived(
    !wide.current && look.value !== "web" ? "dock" : "inline",
  );

  const waiting = $derived(
    detail.card.state === "pending" || detail.card.state === "overdue" ||
      detail.card.state === "answerQueued",
  );
  const hasActions = $derived(
    detail.answer !== undefined || detail.randomize !== undefined,
  );

  // Which card the hider is asked about.
  let asking = $state<"veto" | "randomize">("veto");
  let confirming = $state(false);
  function ask(card: "veto" | "randomize"): void {
    asking = card;
    confirming = true;
  }
</script>

{#snippet actions()}
  {#if detail.answer !== undefined}
    <AnswerActions
      panel={detail.answer}
      {onSend}
      {onCannotAnswer}
      {onRefreshLocation}
      {onRetryDelivery}
      onVeto={() => ask("veto")}
      onRandomize={() => ask("randomize")}
      {onPickPhoto}
      {onSendPhoto}
    />
  {:else if detail.randomize !== undefined}
    <RandomizeStep
      step={detail.randomize}
      {onRoll}
      {onRadius}
      {onSendRadius}
    />
  {/if}
{/snippet}

<div
  class="page"
  data-testid="question-detail"
  data-viewer={detail.viewer}
  data-state={detail.card.state}
  data-layout={layout}
>
  <div class="main">
    {#if waiting}
      <QuestionHeader question={detail.card} />
      {#if detail.viewer !== "hider"}
        <Text msg={ref("ask.note.pending")} role="callout" tone="secondary" as="p" />
      {/if}
    {:else}
      <QuestionCard
        question={detail.card}
        variant="full"
        onJumpToReplacement={detail.replacementId === undefined
        ? undefined
        : () => onReplacement(detail.replacementId!)}
      />
    {/if}
    {#if detail.map !== undefined}
      <div
        class="map"
        data-testid="question-map"
        data-mode={detail.map.overlay.mode}
        data-variant={detail.map.overlay.geometry.variant}
      >
        <div data-testid="asked-from">
          <Text
            msg={ref("game.questions.preview.askedFrom", {
              time: detail.map.askedAt,
            })}
            role="callout"
            tone="secondary"
            as="p"
          />
        </div>
        <AnswerExplanationVisual
          scene={detail.map.scene}
          basemap={detail.map.basemap}
          overlay={detail.map.overlay}
          description={detail.map.description}
          excluded={detail.map.excluded}
        />
      </div>
    {/if}
    {#if detail.answer !== undefined}
      <AnswerBody panel={detail.answer} onRetryLocation={onRefreshLocation} />
    {/if}
    {#if detail.answer?.photo !== undefined}
      <PhotoSheet
        photo={detail.answer.photo}
        sending={detail.answer.status === "submitting"}
        onConfirm={onConfirmPhoto}
        {redact}
        onEdit={onEditPhoto}
      />

    {/if}
    {#if detail.receipt !== undefined}
      <div data-testid="answer-receipt" data-late={detail.receipt.late || undefined}>
        <Text
          msg={ref(
            detail.receipt.late
              ? "game.answer.receipt.late"
              : "game.answer.receipt.onTime",
            { time: detail.receipt.at },
          )}
          role="callout"
          tone="secondary"
          as="p"
        />
      </div>
    {/if}
    {#if detail.photo !== undefined}
      <PhotoAnswer photo={detail.photo} />
    {/if}
    {#if detail.randomizeWaiting}
      <div data-testid="randomize-waiting">
        <Text msg={ref("game.answer.waitingRoll")} role="callout" tone="secondary" as="p" />
      </div>
    {/if}
    {#if hasActions && layout !== "dock"}
      <div class="actions" data-testid="question-actions">
        {@render actions()}
      </div>
    {/if}
  </div>
  {#if hasActions && layout === "dock"}
    <div class="dock" data-testid="question-actions">
      {@render actions()}
    </div>
  {/if}
</div>

<Dialog
  bind:open={confirming}
  title={ref(
    asking === "randomize"
      ? "game.answer.card.randomizeTitle"
      : "game.answer.card.vetoTitle",
  )}
  body={ref(
    asking === "randomize"
      ? "game.answer.card.randomizeBody"
      : "game.answer.card.vetoBody",
  )}
  actions={[
    {
      label: ref("game.answer.card.keep"),
      cancel: true,
    },
    {
      label: ref(
        asking === "randomize"
          ? "game.answer.card.randomizeConfirm"
          : "game.answer.card.vetoConfirm",
      ),
      onPress: () => onPlayCard(asking),
    },
  ]}
/>

<style>
  .page {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    inline-size: 100%;
    max-inline-size: 40rem;
    min-block-size: 100%;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  .main {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .map {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .page[data-layout="dock"] {
    padding-block-end: 0;
  }

  /* A phone in the iOS or Android look: the buttons are a bar at the bottom of
     the screen, above the home indicator and the keyboard. Only the bar
     scrolls, when a lie and its choices are taller than the space left. */
  .dock {
    position: sticky;
    inset-block-end: 0;
    z-index: 1;
    box-sizing: border-box;
    margin-inline: calc(var(--wp-space-400) * -1);
    padding: var(--wp-space-300) var(--wp-space-400)
      calc(var(--wp-space-400) + env(safe-area-inset-bottom, 0px));
    max-block-size: 55dvh;
    overflow-y: auto;
    background: var(--wp-sys-surface-base);
    box-shadow: 0 calc(var(--wp-border-frame-chip) * -1) 0 var(--wp-sys-border-default);
  }
</style>
