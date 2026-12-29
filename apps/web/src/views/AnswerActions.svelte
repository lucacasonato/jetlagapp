<!--
  The hider's buttons for a question that waits (03 §2.9.4, §9.4): send the
  answer the phone worked out, or the Trickster lie, or name the answer when
  the position cannot be checked, or take the photo, or try the send again; and
  the Veto and Randomize cards, which show as cards in hand. On a phone in the
  iOS or Android look this is the bar at the bottom of the screen. A view:
  props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Button,
    Chip,
    getMessagesContext,
    TricksterOverride,
    type AnswerView,
    type SendFlags,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { AnswerPanelView } from "./answer.ts";
  import PhotoCapture from "./PhotoCapture.svelte";

  interface Props {
    panel: AnswerPanelView;
    onSend: (answer: AnswerView, flags: SendFlags) => void;
    onCannotAnswer: () => void;
    onRefreshLocation: () => void;
    onRetryDelivery: () => void;
    onVeto: () => void;
    onRandomize: () => void;
    onPickPhoto: (file: File) => void;
    onSendPhoto: () => void;
  }

  const {
    panel,
    onSend,
    onCannotAnswer,
    onRefreshLocation,
    onRetryDelivery,
    onVeto,
    onRandomize,
    onPickPhoto,
    onSendPhoto,
  }: Props = $props();

  const messages = getMessagesContext();
  const busy = $derived(panel.status === "submitting");
  // The lie is any answer but the one the phone worked out.
  const others = $derived(
    panel.choices.filter((c) => {
      const given = panel.proposal?.answer;
      return given === undefined || c.answer.kind !== given.kind ||
        (c.answer.kind === "place" && given.kind === "place" &&
          c.answer.name.userText !== given.name.userText);
    }).map((c) => c.answer),
  );
</script>

<div class="actions" data-testid="answer-actions">
  {#if panel.status === "queued"}
    <Button
      label={ref("feed.delivery.retryNow")}
      variant="secondary"
      size="lg"
      fullWidth
      onPress={onRetryDelivery}
    />
  {:else if panel.photo !== undefined}
    <PhotoCapture
      photo={panel.photo}
      sending={busy}
      onPick={onPickPhoto}
      onSend={onSendPhoto}
    />
    {#if panel.photo.draft.kind !== "ready"}
      <Button
        label={ref("ask.controls.cannotAnswer")}
        variant="ghost"
        fullWidth
        confirm="hold"
        consequence={ref("ask.controls.cannotAnswerHint")}
        onPress={onCannotAnswer}
      />
    {/if}
  {:else if panel.mode === "asserted"}
    {#each panel.choices as choice, index (index)}
      <Button
        label={choice.label}
        variant="primary"
        size="lg"
        fullWidth
        disabled={busy}
        onPress={() => onSend(choice.answer, { asserted: true })}
      />
    {/each}
    <Button
      label={ref("game.answer.retryLocation")}
      variant="ghost"
      fullWidth
      onPress={onRefreshLocation}
    />
  {:else if panel.proposal !== undefined}
    <Button
      label={ref("game.answer.send", {
        answer: messages.resolve(panel.proposal.label),
      })}
      size="hero"
      fullWidth
      confirm="hold"
      consequence={ref("game.answer.sendHint")}
      loading={busy}
      onPress={() => onSend(panel.proposal!.answer, {})}
    />
    {#if panel.proposal.borderline}
      <Button
        label={ref("ask.panel.refresh")}
        variant="ghost"
        fullWidth
        onPress={onRefreshLocation}
      />
    {/if}
    {#if panel.mode === "trickster" && panel.trickster !== undefined}
      <TricksterOverride
        usesLeft={panel.trickster.usesLeft}
        total={panel.trickster.total}
        options={others}
        expanded
        onOverride={(answer) => onSend(answer, { tricksterOverride: true })}
      />
    {/if}
  {/if}

  {#if panel.status !== "queued" && (panel.hand.veto > 0 || panel.hand.randomize > 0)}
    <div class="cards" data-testid="answer-cards" role="group" aria-label={messages.resolve(ref("game.answer.card.group"))}>
      {#if panel.hand.veto > 0}
        <Chip
          icon="card.veto"
          label={ref("game.answer.card.vetoChip", { count: panel.hand.veto })}
          onPress={onVeto}
        />
      {/if}
      {#if panel.hand.randomize > 0}
        <Chip
          icon="card.randomize"
          label={ref("game.answer.card.randomizeChip", { count: panel.hand.randomize })}
          onPress={onRandomize}
        />
      {/if}
    </div>
  {/if}
</div>

<style>
  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .cards {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
