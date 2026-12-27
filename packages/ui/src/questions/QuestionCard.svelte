<!--
  A question, everywhere it shows: the feed, the history and the strip
  (04 §5.9.3). The parent passes the state; the card draws it and reports
  actions. Anatomy: a category band with the cost, the question as a sentence
  in heavy uppercase (from the content template, with the number as a
  DynamicUnit-style value in the game's units), who asked and when, shared
  pins, the deadline, the answer with its provenance, a tilted status stamp and
  the actions.

  The view is a seeker's or a hider's, and the types differ. A seeker's view has
  no computation, no true provenance and no Trickster override, so a seeker's
  card cannot show them. Every answer in a Trickster window gets the same
  marker whatever the hider sent.

  One accessible summary names the whole card ("Radar question from Ben, 14:02.
  Are you within 1 kilometre of me? Answered: No. Computed from map version
  12."). The drawn text is hidden from assistive technology so it is not read
  twice; the deadline, the delivery slot and the actions stay available.

  `variant`: `full` (feed and detail), `compact` (history and strip: one row,
  pressable as a whole), `mini` (a chip).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../actions/Button.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import Countdown from "../time/Countdown.svelte";
  import TimerChip from "../time/TimerChip.svelte";
  import AnswerProvenance from "./AnswerProvenance.svelte";
  import { answerMsg, answerText, CATEGORY_NAME_KEYS, sentenceRef, SUMMARY_STATE_KEYS } from "./keys.ts";
  import QuestionCategoryIcon from "./QuestionCategoryIcon.svelte";
  import StaleLocationFlag from "./StaleLocationFlag.svelte";
  import type { QuestionState, QuestionView } from "./questions.ts";

  interface Props {
    question: QuestionView;
    variant?: "full" | "compact" | "mini";
    /** Catalog: ask this question. */
    onAsk?: (() => void) | undefined;
    /** Draft: send it. */
    onSend?: (() => void) | undefined;
    /** Draft and queued. */
    onCancel?: (() => void) | undefined;
    /** Queued and answerQueued: try the intent again now. */
    onRetry?: (() => void) | undefined;
    /** Hider, pending or overdue, without embedded controls. */
    onAnswer?: (() => void) | undefined;
    onViewOnMap?: (() => void) | undefined;
    onViewExplanation?: (() => void) | undefined;
    onViewHistory?: (() => void) | undefined;
    onWhatCounts?: (() => void) | undefined;
    onJumpToReplacement?: (() => void) | undefined;
    /** The whole card, in the compact and mini variants. */
    onPress?: (() => void) | undefined;
    /** DeliveryStatus, for queued and answerQueued. */
    delivery?: Snippet | undefined;
    /** The explanation diagram, as a thumbnail. */
    explanation?: Snippet | undefined;
    /** The hider's AnswerControls, embedded in a pending card. */
    controls?: Snippet | undefined;
    /** A fixed server time, for pictures and tests. */
    now?: Temporal.Instant | undefined;
  }

  const {
    question: view,
    variant = "full",
    onAsk,
    onSend,
    onCancel,
    onRetry,
    onAnswer,
    onViewOnMap,
    onViewExplanation,
    onViewHistory,
    onWhatCounts,
    onJumpToReplacement,
    onPress,
    delivery,
    explanation,
    controls,
    now,
  }: Props = $props();

  const messages = getMessagesContext();
  const resolve = (ref: Parameters<typeof messages.resolve>[0]) => messages.resolve(ref);

  const state = $derived(view.state);
  const q = $derived(view.question);
  const sentence = $derived(sentenceRef(resolve, q));
  const category = $derived({ key: CATEGORY_NAME_KEYS[q.category] });
  const priv = $derived(view.viewer === "hider" ? view.private : undefined);

  const OPEN: readonly QuestionState[] = ["pending", "overdue", "answerQueued"];
  const ANSWERED: readonly QuestionState[] = ["answered", "cannotAnswer", "notWithinReach", "null"];
  const isOpen = $derived(OPEN.includes(state));
  const hasAnswer = $derived(ANSWERED.includes(state) && view.answer !== undefined);
  const repeat = $derived(view.repetition > 1);

  const STAMP: Partial<Record<QuestionState, string>> = {
    answered: "ask.stamp.answered",
    vetoed: "ask.stamp.vetoed",
    randomized: "ask.stamp.randomized",
    overdue: "ask.stamp.overdue",
    cannotAnswer: "ask.stamp.cannotAnswer",
    notWithinReach: "ask.stamp.notWithinReach",
    null: "ask.stamp.null",
    autoVetoed: "ask.stamp.autoVetoed",
    queued: "ask.stamp.queued",
    answerQueued: "ask.stamp.answerQueued",
    blocked: "ask.stamp.blocked",
  };
  const stamp = $derived.by(() => {
    const key = STAMP[state];
    return key === undefined ? undefined : { key };
  });

  const NOTE: Partial<Record<QuestionState, string>> = {
    vetoed: "ask.note.vetoed",
    overdue: "ask.note.overdue",
    null: "ask.note.null",
    notWithinReach: "ask.note.notWithinReach",
    cannotAnswer: "ask.note.cannotAnswer",
    queued: "ask.note.queued",
  };
  const note = $derived.by(() => {
    if (state === "pending") return view.viewer === "seeker" ? { key: "ask.note.pending" } : undefined;
    if (state === "autoVetoed") {
      return view.curse === undefined
        ? { key: "ask.note.autoVetoed" }
        : { key: "ask.note.autoVetoedBy", params: { curse: resolve(view.curse) } };
    }
    if (state === "blocked") return view.blockedReason;
    const key = NOTE[state];
    return key === undefined ? undefined : { key };
  });

  const countdownLabel = { key: "ask.card.answerDue" } as const;
  const kind = $derived(q.category === "photo" ? ("photoAnswer" as const) : ("answer" as const));
  const deadline = $derived(view.deadline);
  const showTimer = $derived(isOpen && deadline !== undefined);

  const asked = $derived.by(() => {
    if (view.askedAt === undefined) return undefined;
    return view.askedBy === undefined
      ? { key: "ask.card.askedAt", params: { time: view.askedAt } }
      : { key: "ask.card.askedBy", params: { asker: view.askedBy.userText, time: view.askedAt } };
  });

  const costRef = $derived({ key: "ask.card.cost", params: { draw: view.cost.draw, keep: view.cost.keep } });
  const repeatRef = $derived({ key: "ask.card.repeat", params: { times: view.repetition } });

  const summary = $derived.by(() => {
    const head = view.askedBy === undefined || view.askedAt === undefined
      ? resolve({ key: "ask.summary.head", params: { category: resolve(category) } })
      : resolve({
        key: "ask.summary.headBy",
        params: { category: resolve(category), asker: view.askedBy.userText, time: view.askedAt },
      });
    const parts = [head, resolve(sentence)];
    const answer = view.answer === undefined ? undefined : answerText(resolve, view.answer);
    if (hasAnswer && answer !== undefined) {
      parts.push(resolve({ key: "ask.summary.answered", params: { answer } }));
    } else {
      parts.push(resolve({ key: SUMMARY_STATE_KEYS[state] }));
    }
    const p = view.provenance;
    if (hasAnswer && p !== undefined) {
      if (view.tricksterWindow && p.kind !== "asserted") {
        parts.push(resolve({ key: "ask.summary.trickster" }));
      } else if (p.kind === "computed") {
        parts.push(
          view.mapVersion === undefined
            ? resolve({ key: "ask.summary.computedPlain" })
            : resolve({ key: "ask.summary.computed", params: { version: view.mapVersion } }),
        );
      } else if (p.kind === "asserted") {
        parts.push(resolve({ key: "ask.summary.asserted" }));
        if (view.tricksterWindow) parts.push(resolve({ key: "ask.summary.trickster" }));
      } else {
        parts.push(resolve({ key: "ask.summary.human" }));
      }
    }
    if (view.audit !== undefined) {
      parts.push(resolve({ key: view.audit === "corrected" ? "ask.summary.corrected" : "ask.summary.disputed" }));
    }
    if (priv?.tricksterUsed === true) parts.push(resolve({ key: "ask.summary.tricksterUsed" }));
    return parts.join(" ");
  });

  // The name of a pressable row starts with what it shows, so the visible text
  // is part of the name, then the whole summary follows.
  const rowLabel = $derived.by(() => {
    const shown = hasAnswer && view.answer !== undefined
      ? answerText(resolve, view.answer)
      : stamp === undefined
      ? undefined
      : resolve(stamp);
    return [resolve(sentence), shown].filter((part) => part !== undefined).join(" ") + ". " + summary;
  });

  const summaryId = $props.id();
  const frame = $derived(
    state === "queued" ? "queued" : state === "answerQueued" ? "urgent" : state === "vetoed" || state === "autoVetoed" ? "danger" : state === "blocked" || (state === "catalog" && view.blockedReason !== undefined) ? "blocked" : "default",
  );
  const struck = $derived(state === "randomized");
</script>

{#snippet band()}
  <span class="band">
    <QuestionCategoryIcon category={q.category} size="md" disabled={state === "blocked"} />
    <Text msg={category} role="banner" tone="inherit" />
    <span class="cost">
      <Text msg={costRef} role="label" tone="inherit" numeric />
      {#if repeat}
        <Text msg={repeatRef} role="label" tone="inherit" numeric />
      {/if}
    </span>
  </span>
{/snippet}

{#snippet stampView()}
  {#if stamp !== undefined && variant !== "mini"}
    <span class="stamp" data-state={state} aria-hidden="true"><Text msg={stamp} role="banner" tone="inherit" /></span>
  {/if}
{/snippet}

{#if variant === "mini"}
  <span class="mini" data-state={state} data-category={q.category}>
    {#if onPress !== undefined}
      <Pressable {onPress} label={{ key: "ask.card.open", params: { summary } }} radius="pill">
        <span class="mini-inner" aria-hidden="true">
          <QuestionCategoryIcon category={q.category} size="sm" />
          <Text msg={stamp ?? category} role="label" tone="inherit" />
        </span>
      </Pressable>
    {:else}
      <span class="mini-inner" role="img" aria-label={summary}>
        <QuestionCategoryIcon category={q.category} size="sm" />
        <Text msg={stamp ?? category} role="label" tone="inherit" />
      </span>
    {/if}
  </span>
{:else if variant === "compact"}
  <article class="card compact" data-state={state} data-frame={frame} data-category={q.category} aria-labelledby={summaryId}>
    <VisuallyHidden id={summaryId}>{summary}</VisuallyHidden>
    {#snippet row()}
      <span class="row" aria-hidden="true">
        <QuestionCategoryIcon category={q.category} size="md" disabled={state === "blocked"} />
        <span class="row-text">
          <Text msg={sentence} role="cardBody" maxLines={2} tone="inherit" />
          {#if hasAnswer && view.answer !== undefined}
            <Text
              msg={answerMsg(view.answer)}
              role="bodyStrong"
              tone="inherit"
            />
          {:else if stamp !== undefined}
            <Text msg={stamp} role="label" tone="secondary" />
          {:else if isOpen && note !== undefined}
            <Text msg={note} role="label" tone="secondary" />
          {/if}
        </span>
        {#if onPress !== undefined}
          <span class="chevron"><Icon name="ui.chevronRight" size="sm" /></span>
        {/if}
      </span>
    {/snippet}
    {#if onPress !== undefined}
      <Pressable {onPress} label={{ key: "ask.card.open", params: { summary: rowLabel } }} radius="md">{@render row()}</Pressable>
    {:else}
      {@render row()}
    {/if}
    {#if showTimer && deadline !== undefined}
      <span class="timer">
        <TimerChip
          {kind}
          label={countdownLabel}
          startedAt={deadline.startedAt}
          deadline={deadline.deadline}
          pausedAt={deadline.pausedAt}
          pausedReason={deadline.pausedReason}
          remainingAtPause={deadline.remainingAtPause}
          {now}
        />
      </span>
    {/if}
  </article>
{:else}
  <article class="card" data-state={state} data-frame={frame} data-category={q.category} aria-labelledby={summaryId}>
    <VisuallyHidden id={summaryId}>{summary}</VisuallyHidden>
    <div aria-hidden="true" class="visual">
      {@render band()}
      <div class="body">
        {#if state === "catalog" && repeat}
          <Text msg={{ key: "ask.card.askedBefore", params: { times: view.repetition } }} role="label" tone="warning" as="p" numeric />
        {/if}
        <div class="title" data-struck={struck || undefined}>
          <Text msg={sentence} role="cardTitle" tone="inherit" as="p" />
        </div>
        {#if asked !== undefined}
          <Text msg={asked} role="caption" tone="secondary" as="p" numeric />
        {/if}
        {#if view.pins !== undefined && view.pins.length > 0}
          <ul class="pins">
            {#each view.pins as pin (pin.id)}
              <li class="pin">
                <Icon name="ui.locationPin" size="sm" />
                <Text
                  msg={{ key: pin.kind === "start" ? (pin.manual ? "ask.card.pinStartManual" : "ask.card.pinStart") : pin.kind === "end" ? (pin.manual ? "ask.card.pinEndManual" : "ask.card.pinEnd") : (pin.manual ? "ask.card.pinAskManual" : "ask.card.pinAsk") }}
                  role="caption"
                  tone="secondary"
                />
              </li>
            {/each}
          </ul>
        {/if}
        {#if hasAnswer && view.answer !== undefined}
          <div class="answer" data-kind={view.answer.kind}>
            {#if view.answer.kind === "photo"}
              <span class="photos">
                {#each view.answer.photos as photo (photo.id)}
                  <img class="photo" src={photo.src} alt="" />
                {/each}
              </span>
            {/if}
            <Text
              msg={answerMsg(view.answer)}
              role="display"
              tone="inherit"
              as="p"
            />
          </div>
          {#if view.provenance !== undefined && state !== "cannotAnswer"}
            <div class="provenance">
              <AnswerProvenance
                provenance={view.provenance}
                mapVersion={view.mapVersion}
                tricksterWindow={view.tricksterWindow}
                tricksterUsed={priv?.tricksterUsed ?? false}
                basis={priv?.basis}
              />
              {#if view.provenance.kind === "asserted"}
                <StaleLocationFlag reason={priv?.asserted?.reason ?? "unavailable"} age={priv?.asserted?.age} />
              {/if}
            </div>
          {/if}
          {#if explanation !== undefined}
            <div class="explanation">{@render explanation()}</div>
          {/if}
          {#if priv?.reward !== undefined}
            <Text msg={{ key: "ask.card.reward", params: { drew: priv.reward.drew, kept: priv.reward.kept } }} role="callout" tone="secondary" as="p" numeric />
          {/if}
          {#if view.audit !== undefined}
            <span class="audit">
              <Icon name="ui.info" size="sm" />
              <Text msg={{ key: view.audit === "corrected" ? "ask.card.corrected" : "ask.card.disputed" }} role="label" tone="inherit" />
            </span>
          {/if}
        {/if}
        {#if note !== undefined}
          <Text msg={note} role="callout" tone="secondary" as="p" />
        {/if}
        {#if state === "catalog" && view.blockedReason !== undefined}
          <Text msg={view.blockedReason} role="callout" tone="warning" as="p" />
        {/if}
        {@render stampView()}
      </div>
    </div>

    {#if showTimer && deadline !== undefined}
      <div class="deadline">
        <Countdown
          {kind}
          label={countdownLabel}
          startedAt={deadline.startedAt}
          deadline={deadline.deadline}
          pausedAt={deadline.pausedAt}
          pausedReason={deadline.pausedReason}
          remainingAtPause={deadline.remainingAtPause}
          extendedBy={deadline.extendedBy}
          deliveryPending={state === "answerQueued"}
          size="l"
          {now}
        />
      </div>
    {/if}

    {#if delivery !== undefined && (state === "queued" || state === "answerQueued")}
      <div class="delivery">{@render delivery()}</div>
    {/if}

    {#if controls !== undefined && view.viewer === "hider" && (state === "pending" || state === "overdue")}
      <div class="controls">{@render controls()}</div>
    {/if}

    <div class="actions">
      {#if state === "catalog" && onAsk !== undefined}
        <Button label={{ key: "ask.card.ask" }} onPress={onAsk} disabled={view.blockedReason !== undefined} disabledReason={view.blockedReason} />
      {/if}
      {#if state === "draft"}
        {#if onSend !== undefined}
          <Button label={{ key: "ask.card.send" }} onPress={onSend} />
        {/if}
        {#if onCancel !== undefined}
          <Button label={{ key: "ask.card.cancel" }} variant="tertiary" onPress={onCancel} />
        {/if}
      {/if}
      {#if state === "queued"}
        {#if onRetry !== undefined}
          <Button label={{ key: "ask.card.retry" }} onPress={onRetry} />
        {/if}
        {#if onCancel !== undefined}
          <Button label={{ key: "ask.card.cancelQueued" }} variant="tertiary" onPress={onCancel} />
        {/if}
      {/if}
      {#if state === "answerQueued" && onRetry !== undefined}
        <Button label={{ key: "ask.card.retryNow" }} size="lg" onPress={onRetry} />
      {/if}
      {#if (state === "pending" || state === "overdue") && view.viewer === "hider" && controls === undefined && onAnswer !== undefined}
        <Button label={{ key: "ask.card.answer" }} size="lg" onPress={onAnswer} />
      {/if}
      {#if hasAnswer}
        {#if onViewOnMap !== undefined && (state === "answered" || state === "notWithinReach")}
          <Button label={{ key: "ask.card.viewOnMap" }} variant="secondary" onPress={onViewOnMap} />
        {/if}
        {#if onViewExplanation !== undefined && (state === "answered" || state === "notWithinReach")}
          <Button label={{ key: "ask.card.viewExplanation" }} variant="tertiary" onPress={onViewExplanation} />
        {/if}
        {#if view.audit !== undefined && onViewHistory !== undefined}
          <Button label={{ key: "ask.card.viewHistory" }} variant="tertiary" onPress={onViewHistory} />
        {/if}
      {/if}
      {#if state === "randomized" && onJumpToReplacement !== undefined}
        <Button label={{ key: "ask.card.jumpToReplacement" }} variant="secondary" onPress={onJumpToReplacement} />
      {/if}
      {#if onWhatCounts !== undefined && state !== "randomized" && state !== "autoVetoed"}
        <Button label={{ key: "ask.card.whatCounts" }} variant="ghost" onPress={onWhatCounts} />
      {/if}
    </div>
  </article>
{/if}

<style>
  .card {
    --frame: var(--wp-sys-border-strong);
    position: relative;
    box-sizing: border-box;
    border: var(--wp-border-frame-card) solid var(--frame);
    border-radius: var(--wp-shape-badge-outer-radius);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    overflow: hidden;
  }

  .card[data-frame="queued"] {
    --frame: var(--wp-sys-status-pending-outline);
    border-style: dashed;
  }

  .card[data-frame="urgent"] {
    --frame: var(--wp-sys-status-pending-urgent-outline);
  }

  .card[data-frame="danger"] {
    --frame: var(--wp-sys-status-danger-fg);
  }

  .card[data-frame="blocked"] {
    border-style: dashed;
    background: var(--wp-sys-surface-sunken);
  }

  .visual {
    position: relative;
  }

  .band {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    padding: var(--wp-space-200) var(--wp-space-300);
    background: var(--wp-sys-cat-matching-solid);
    color: var(--wp-sys-cat-matching-on-solid);
  }

  .card[data-category="measuring"] .band { background: var(--wp-sys-cat-measuring-solid); color: var(--wp-sys-cat-measuring-on-solid); }
  .card[data-category="radar"] .band { background: var(--wp-sys-cat-radar-solid); color: var(--wp-sys-cat-radar-on-solid); }
  .card[data-category="thermometer"] .band { background: var(--wp-sys-cat-thermometer-solid); color: var(--wp-sys-cat-thermometer-on-solid); }
  .card[data-category="photo"] .band { background: var(--wp-sys-cat-photo-solid); color: var(--wp-sys-cat-photo-on-solid); }
  .card[data-category="tentacle"] .band { background: var(--wp-sys-cat-tentacle-solid); color: var(--wp-sys-cat-tentacle-on-solid); }

  .band :global(.mark) {
    background: transparent;
    color: inherit;
    padding: 0;
  }

  .cost {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--wp-space-100) var(--wp-space-200);
    margin-inline-start: auto;
    text-align: end;
    white-space: nowrap;
  }

  .body {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
  }

  .title[data-struck] {
    text-decoration: line-through;
  }

  .pins {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100) var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .pin {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .answer {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding-block: var(--wp-space-100);
  }

  .photos {
    display: flex;
    gap: var(--wp-space-200);
  }

  .photo {
    inline-size: 5rem;
    block-size: 5rem;
    object-fit: cover;
    border-radius: var(--wp-radius-sm);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
  }

  .provenance {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .explanation {
    max-inline-size: 16rem;
  }

  .audit {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    align-self: flex-start;
    padding: var(--wp-space-050) var(--wp-space-200);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-status-info-container);
    color: var(--wp-sys-status-info-fg);
  }

  .stamp {
    display: inline-block;
    align-self: flex-end;
    margin-block-start: calc(var(--wp-space-200) * -1);
    padding: var(--wp-space-100) var(--wp-space-300);
    border: var(--wp-border-frame-card) solid currentColor;
    border-radius: var(--wp-shape-banner-radius);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-status-success-fg);
    transform: rotate(-4deg);
    transform-origin: right center;
    pointer-events: none;
  }

  .stamp:dir(rtl) {
    transform: rotate(4deg);
  }

  .stamp[data-state="vetoed"],
  .stamp[data-state="autoVetoed"],
  .stamp[data-state="overdue"],
  .stamp[data-state="blocked"] {
    color: var(--wp-sys-status-danger-fg);
  }

  .stamp[data-state="queued"] {
    color: var(--wp-sys-status-pending-fg);
    border-style: dashed;
  }

  .stamp[data-state="answerQueued"] {
    background: var(--wp-sys-status-pending-urgent-solid);
    color: var(--wp-sys-status-pending-urgent-on-solid);
  }

  .stamp[data-state="randomized"],
  .stamp[data-state="null"],
  .stamp[data-state="notWithinReach"],
  .stamp[data-state="cannotAnswer"] {
    color: var(--wp-sys-text-secondary);
  }

  .deadline,
  .delivery,
  .controls {
    padding-inline: var(--wp-space-300);
    padding-block-end: var(--wp-space-200);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    padding-block-start: 0;
  }

  .actions:empty {
    display: none;
  }

  .compact {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    border-width: var(--wp-border-frame-chip);
    border-radius: var(--wp-radius-md);
  }

  .compact :global(.pressable) {
    display: flex;
    flex: 1;
    inline-size: 100%;
    justify-content: flex-start;
    text-align: start;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    padding: var(--wp-space-200) var(--wp-space-300);
  }

  .row-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }

  .chevron {
    display: inline-flex;
    color: var(--wp-sys-text-tertiary);
  }

  .timer {
    padding-inline-end: var(--wp-space-300);
  }

  .mini {
    display: inline-flex;
  }

  .mini-inner {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    padding: var(--wp-space-050) var(--wp-space-200);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }
</style>
