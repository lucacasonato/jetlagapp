<!--
  The hider's view of an answer the server computed (04 §5.9.13; V2-1). It
  shows the question, the proposed answer in a big banner, the explanation
  diagram (a slot: the diagram belongs to the map components), the
  provenance line, and one hero button that sends the proposal. Veto and
  Randomize are quieter buttons that only appear when the card is in hand.
  Hider only: it takes the fix, the borderline hint and Trickster, none of
  which a seeker may see.

  `locationState`:
  - `fresh`: only the proposal can be sent. A borderline result adds a hint.
  - `stale`: the proposal is shown with the stale flag. Refreshing the
    location comes first; asserting an answer is the other way out and flags
    the answer to seekers.
  - `missing`: no proposal. The hider refreshes or asserts.

  `status`: `computing`, `ready`, `submitting`, `sent`, `error`,
  `notComputable` (a photo question).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../actions/Button.svelte";
  import type { ConfirmMode } from "../actions/button.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Spinner from "../display/Spinner.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import AnswerProvenance from "./AnswerProvenance.svelte";
  import { answerMsg, assertable, sentenceRef, SEND_KEYS } from "./keys.ts";
  import StaleLocationFlag from "./StaleLocationFlag.svelte";
  import TricksterOverride from "./TricksterOverride.svelte";
  import type {
    AnswerView,
    ComputedProposal,
    LocationState,
    QuestionRef,
    SendFlags,
  } from "./questions.ts";

  interface Props {
    question: QuestionRef;
    proposal?: ComputedProposal | undefined;
    locationState?: LocationState;
    status?: "computing" | "ready" | "submitting" | "sent" | "error" | "notComputable";
    mapVersion: string;
    /** Age of the last usable fix, for the stale flag. */
    fixAge?: Temporal.Duration | undefined;
    /** Uses of Curse of the Trickster left, when it is active. */
    trickster?: { readonly usesLeft: number; readonly total: number } | undefined;
    /** Start with the Trickster options open. */
    tricksterOpen?: boolean;
    /** Answers to offer when asserting. Defaults to the category's own. */
    choices?: readonly AnswerView[] | undefined;
    /** Cards in hand. */
    hand?: { readonly veto: boolean; readonly randomize: boolean };
    confirm?: ConfirmMode;
    /** Shown as a preview that the server will confirm. */
    preview?: boolean;
    /** What the diagram says, for assistive technology and the banner. */
    reason?: TextContent | undefined;
    /** The explanation diagram. */
    explanation?: Snippet | undefined;
    onSend: (answer: AnswerView, flags: SendFlags) => void;
    onRefreshLocation?: (() => void) | undefined;
    onVeto?: (() => void) | undefined;
    onRandomize?: (() => void) | undefined;
    onRetry?: (() => void) | undefined;
    onWhatCounts?: (() => void) | undefined;
  }

  const {
    question,
    proposal,
    locationState = "fresh",
    status = "ready",
    mapVersion,
    fixAge,
    trickster,
    tricksterOpen = false,
    choices,
    hand = { veto: false, randomize: false },
    confirm = "hold",
    preview = false,
    reason,
    explanation,
    onSend,
    onRefreshLocation,
    onVeto,
    onRandomize,
    onRetry,
    onWhatCounts,
  }: Props = $props();

  const messages = getMessagesContext();
  const resolve = (ref: TextContent) => messages.resolve(ref);

  const title = $derived(sentenceRef(resolve, question));
  const proposed = $derived(proposal?.answer);
  const busy = $derived(status === "submitting");
  // Answers a hider may assert: both of a yes or no, or the supplied places.
  const options = $derived<readonly AnswerView[]>(choices ?? assertable(question.category));
  // A null answer is a map fact: nothing overrides it.
  const isNull = $derived(proposed?.kind === "null");
  const others = $derived(
    proposed === undefined
      ? options
      : options.filter((o) => o.kind !== proposed.kind || (o.kind === "place" && proposed.kind === "place" && o.name.userText !== proposed.name.userText)),
  );
  const canSendProposal = $derived(proposed !== undefined && locationState === "fresh" && status === "ready");
  const sendLabel = $derived.by(() => {
    if (proposed === undefined) return { key: "ask.panel.send" };
    return proposed.kind === "place"
      ? { key: SEND_KEYS.place, params: { place: proposed.name.userText } }
      : { key: SEND_KEYS[proposed.kind] };
  });
  const showTrickster = $derived(
    trickster !== undefined && !isNull && locationState === "fresh" && proposed !== undefined && status === "ready",
  );
</script>

<section class="panel" data-status={status} data-location={locationState} aria-label={resolve(title)}>
  <Text msg={title} role="cardTitle" as="h3" />

  {#if status === "computing"}
    <div class="computing">
      <Spinner label={{ key: "ask.panel.computing" }} />
      <Text msg={{ key: "ask.panel.computing" }} role="callout" tone="secondary" />
    </div>
  {:else if status === "notComputable"}
    <Text msg={{ key: "ask.panel.notComputable" }} role="callout" tone="secondary" as="p" />
  {:else}
    {#if status === "error"}
      <Banner
        tone="danger"
        title={{ key: "ask.panel.errorTitle" }}
        body={{ key: "ask.panel.errorBody" }}
        actions={onRetry === undefined ? [] : [{ label: { key: "ask.panel.retry" }, onPress: onRetry }]}
        urgent
      />
    {/if}

    {#if locationState !== "fresh"}
      <div class="flags">
        <StaleLocationFlag reason={locationState === "stale" ? "stale" : "missing"} age={fixAge} />
      </div>
    {/if}

    {#if proposed !== undefined}
      <div class="proposal" data-kind={proposed.kind} data-stale={locationState !== "fresh" || undefined}>
        {#if preview}
          <Text msg={{ key: "ask.panel.preview" }} role="label" tone="primary" as="p" />
        {/if}
        <Text msg={answerMsg(proposed)} role="display" tone="inherit" as="p" />
        {#if reason !== undefined}
          <Text msg={reason} role="callout" tone="secondary" as="p" />
        {/if}
      </div>
    {:else if locationState === "missing"}
      <Text msg={{ key: "ask.panel.noProposal" }} role="callout" tone="secondary" as="p" />
    {/if}

    {#if explanation !== undefined}
      <div class="explanation">{@render explanation()}</div>
    {/if}

    {#if proposal !== undefined && proposal.borderline && locationState === "fresh"}
      <Text msg={{ key: "ask.panel.borderline" }} role="callout" tone="warning" as="p" />
    {/if}

    {#if proposal !== undefined && locationState === "fresh"}
      <AnswerProvenance
        provenance={{ kind: question.category === "photo" ? "human" : "computed" }}
        {mapVersion}
        basis={{ fix: proposal.fix, computedAt: proposal.computedAt }}
      />
    {:else}
      <AnswerProvenance provenance={{ kind: "asserted" }} {mapVersion} />
    {/if}

    {#if status === "sent"}
      <Banner tone="success" title={{ key: "ask.panel.sent" }} />
    {:else}
      <div class="actions">
        {#if canSendProposal && proposed !== undefined}
          <Button
            label={sendLabel}
            size="hero"
            fullWidth
            {confirm}
            loading={busy}
            onPress={() => onSend(proposed, {})}
          />
        {/if}
        {#if locationState !== "fresh" && onRefreshLocation !== undefined}
          <Button label={{ key: "ask.panel.refresh" }} size="hero" fullWidth onPress={onRefreshLocation} />
        {:else if proposal?.borderline === true && onRefreshLocation !== undefined}
          <Button label={{ key: "ask.panel.refresh" }} variant="secondary" onPress={onRefreshLocation} />
        {/if}
      </div>

      {#if locationState !== "fresh"}
        <div class="assert" role="group" aria-label={resolve({ key: "ask.panel.assertGroup" })}>
          <Text msg={{ key: "ask.panel.assertHint" }} role="callout" tone="secondary" as="p" />
          <div class="choices">
            {#each options as option, index (index)}
              <Button
                label={{ key: "ask.panel.assert", params: { answer: resolve(answerMsg(option)) } }}
                variant="secondary"
                loading={busy}
                onPress={() => onSend(option, { asserted: true })}
              />
            {/each}
          </div>
        </div>
      {/if}

      {#if showTrickster && trickster !== undefined}
        <TricksterOverride
          usesLeft={trickster.usesLeft}
          total={trickster.total}
          options={others}
          expanded={tricksterOpen}
          onOverride={(answer) => onSend(answer, { tricksterOverride: true })}
        />
      {/if}

      {#if (hand.veto && onVeto !== undefined) || (hand.randomize && onRandomize !== undefined) || onWhatCounts !== undefined}
        <div class="tertiary">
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
    {/if}
  {/if}
</section>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    padding: var(--wp-space-400);
    border: var(--wp-sys-border-frame-card) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-shape-badge-outer-radius);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .computing {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .proposal {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    padding: var(--wp-space-300) var(--wp-space-400);
    border: var(--wp-sys-border-frame-card) solid var(--wp-sys-provenance-computed-frame);
    border-radius: var(--wp-shape-banner-radius);
    background: var(--wp-sys-surface-sunken);
  }

  .proposal[data-stale] {
    border-style: dashed;
    border-color: var(--wp-sys-provenance-asserted-frame);
  }

  .explanation {
    max-inline-size: 28rem;
  }

  .actions,
  .assert,
  .tertiary {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .choices,
  .tertiary {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .assert {
    padding-block-start: var(--wp-space-200);
    border-block-start: var(--wp-border-frame-chip) dashed var(--wp-sys-border-default);
  }
</style>
