<!--
  The hider's input for a pending question (04 §5.9.4). Since V2-1 the default
  is to review and send the computed answer, not to choose one.

  `mode`:
  - `computed`: the computed answer is the only one that can be sent.
  - `asserted`: the location is stale or missing. All options show, the
    answer is flagged to seekers as asserted.
  - `trickster`: Curse of the Trickster has uses left. The override control is
    open under the proposal. Hider only.
  A photo question ignores `mode`: it is always a human answer, with the
  camera in the `photo` slot and "Cannot answer" as the other way out. A null
  answer (no such feature on the map) is a map fact and cannot be overridden.

  `status`: `computing`, `ready`, `submitting`, `submitted`, `error` and
  `queued` (sent while offline). A queued answer shows the delivery status
  next to the running deadline, because the server judges by when it
  receives the answer.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../actions/Button.svelte";
  import type { ConfirmMode } from "../actions/button.ts";
  import Banner from "../feedback/Banner.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import Countdown from "../time/Countdown.svelte";
  import { answerMsg, sentenceRef } from "./keys.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import ComputedAnswerPanel from "./ComputedAnswerPanel.svelte";
  import type {
    AnswerView,
    ComputedProposal,
    DeadlineView,
    LocationState,
    QuestionRef,
    SendFlags,
  } from "./questions.ts";

  interface Props {
    mode: "computed" | "asserted" | "trickster";
    question: QuestionRef;
    proposal?: ComputedProposal | undefined;
    /** For `asserted`: stale (a proposal from an old fix) or missing. */
    locationState?: Exclude<LocationState, "fresh">;
    status?: "computing" | "ready" | "submitting" | "submitted" | "error" | "queued";
    mapVersion: string;
    fixAge?: Temporal.Duration | undefined;
    trickster?: { readonly usesLeft: number; readonly total: number } | undefined;
    choices?: readonly AnswerView[] | undefined;
    hand?: { readonly veto: boolean; readonly randomize: boolean };
    confirm?: ConfirmMode;
    preview?: boolean;
    reason?: TextContent | undefined;
    /** The answer in the outbox, when `status` is `queued`. */
    queuedAnswer?: AnswerView | undefined;
    deadline?: DeadlineView | undefined;
    now?: Temporal.Instant | undefined;
    /** DeliveryStatus, shown while queued. */
    delivery?: Snippet | undefined;
    /** The camera, for a photo question. */
    photo?: Snippet | undefined;
    explanation?: Snippet | undefined;
    onSend: (answer: AnswerView, flags: SendFlags) => void;
    onCannotAnswer?: (() => void) | undefined;
    onRefreshLocation?: (() => void) | undefined;
    onVeto?: (() => void) | undefined;
    onRandomize?: (() => void) | undefined;
    onRetry?: (() => void) | undefined;
    onRetryDelivery?: (() => void) | undefined;
    onWhatCounts?: (() => void) | undefined;
  }

  const {
    mode,
    question,
    proposal,
    locationState = "missing",
    status = "ready",
    mapVersion,
    fixAge,
    trickster,
    choices,
    hand = { veto: false, randomize: false },
    confirm = "hold",
    preview = false,
    reason,
    queuedAnswer,
    deadline,
    now,
    delivery,
    photo,
    explanation,
    onSend,
    onCannotAnswer,
    onRefreshLocation,
    onVeto,
    onRandomize,
    onRetry,
    onRetryDelivery,
    onWhatCounts,
  }: Props = $props();

  const messages = getMessagesContext();
  const isPhoto = $derived(question.category === "photo");
  const effectiveLocation = $derived<LocationState>(mode === "asserted" ? locationState : "fresh");
  const panelStatus = $derived(
    status === "submitted" ? "sent" : status === "queued" ? "ready" : status,
  );
  const title = $derived(sentenceRef((ref) => messages.resolve(ref), question));
</script>

<div class="controls" data-mode={mode} data-status={status}>
  {#if status === "queued"}
    <section class="queued" aria-label={messages.resolve(title)}>
      <Text msg={title} role="cardTitle" as="h3" />
      {#if queuedAnswer !== undefined}
        <Text msg={{ key: "ask.controls.queuedAnswer", params: { answer: messages.resolve(answerMsg(queuedAnswer)) } }} role="headline" as="p" />
      {/if}
      {#if deadline !== undefined}
        <Countdown
          kind={isPhoto ? "photoAnswer" : "answer"}
          label={{ key: "ask.card.answerDue" }}
          startedAt={deadline.startedAt}
          deadline={deadline.deadline}
          pausedAt={deadline.pausedAt}
          pausedReason={deadline.pausedReason}
          remainingAtPause={deadline.remainingAtPause}
          deliveryPending
          size="l"
          {now}
        />
      {/if}
      {#if delivery !== undefined}{@render delivery()}{/if}
      {#if onRetryDelivery !== undefined}
        <Button label={{ key: "ask.card.retryNow" }} size="hero" fullWidth onPress={onRetryDelivery} />
      {/if}
    </section>
  {:else if isPhoto}
    <section class="photo" aria-label={messages.resolve(title)}>
      <Text msg={title} role="cardTitle" as="h3" />
      {#if status === "error"}
        <Banner
          tone="danger"
          title={{ key: "ask.panel.errorTitle" }}
          body={{ key: "ask.panel.errorBody" }}
          actions={onRetry === undefined ? [] : [{ label: { key: "ask.panel.retry" }, onPress: onRetry }]}
          urgent
        />
      {/if}
      {#if status === "submitted"}
        <Banner tone="success" title={{ key: "ask.controls.photoSent" }} />
      {:else}
        {#if photo !== undefined}{@render photo()}{/if}
        <div class="row">
          {#if onCannotAnswer !== undefined}
            <Button label={{ key: "ask.controls.cannotAnswer" }} variant="secondary" confirm="hold" consequence={{ key: "ask.controls.cannotAnswerHint" }} onPress={onCannotAnswer} />
          {/if}
          {#if hand.veto && onVeto !== undefined}
            <Button label={{ key: "ask.panel.veto" }} variant="tertiary" onPress={onVeto} />
          {/if}
          {#if hand.randomize && onRandomize !== undefined}
            <Button label={{ key: "ask.panel.randomize" }} variant="tertiary" onPress={onRandomize} />
          {/if}
          {#if onWhatCounts !== undefined}
            <Button label={{ key: "ask.panel.whatCounts" }} variant="ghost" onPress={onWhatCounts} />
          {/if}
        </div>
      {/if}
    </section>
  {:else}
    <ComputedAnswerPanel
      {question}
      {proposal}
      locationState={effectiveLocation}
      status={panelStatus}
      {mapVersion}
      {fixAge}
      trickster={mode === "trickster" ? trickster : undefined}
      tricksterOpen={mode === "trickster"}
      {choices}
      {hand}
      {confirm}
      {preview}
      {reason}
      {explanation}
      {onSend}
      {onRefreshLocation}
      {onVeto}
      {onRandomize}
      {onRetry}
      {onWhatCounts}
    />
  {/if}
</div>

<style>
  .controls {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .queued,
  .photo {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    padding: var(--wp-space-400);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-shape-badge-outer-radius);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .queued {
    border-color: var(--wp-sys-status-pending-urgent-outline);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
