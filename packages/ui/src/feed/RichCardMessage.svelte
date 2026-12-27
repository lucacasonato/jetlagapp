<!--
  The shell for a card announced in the feed (04 §5.6, 03 §6.3): a question,
  a curse, a powerup, a time trap, a penalty, a roll or a score. The shell
  owns the frame, the kind label, the one accessible summary and the way to
  the detail page. The card itself (QuestionCard, CurseCard, and so on, P4
  and P5) is given as `children`; until it exists the title and detail
  fill in.

  The group has one name, the summary, so a screen reader can skip the card
  or open it. The header is the press target for the detail page, and a card
  that is still in the outbox shows `DeliveryStatus` as a block.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatInstant } from "../format/formatters.ts";
  import type { TextContent } from "../msg.ts";
  import DeliveryStatus from "./DeliveryStatus.svelte";
  import type { DeliveryInfo, RichCardKind } from "./feed.ts";
  import { CARD_ICONS, CARD_KIND_KEYS } from "./system.ts";

  interface Props {
    kind: RichCardKind;
    at: Temporal.Instant;
    title: TextContent;
    /** The whole card in one sentence, for assistive technology. */
    summary: TextContent;
    detail?: TextContent | undefined;
    delivery?: DeliveryInfo | undefined;
    /** The children are a card of their own: no frame, header or label. */
    bare?: boolean | undefined;
    /** The card's own view. */
    children?: Snippet | undefined;
    onOpen?: (() => void) | undefined;
    onRetry?: (() => void) | undefined;
    onFailureDetails?: (() => void) | undefined;
    now?: Temporal.Instant | undefined;
  }

  const { kind, at, title, summary, detail, delivery, bare = false, children, onOpen, onRetry, onFailureDetails, now }: Props = $props();

  const messages = getMessagesContext();
  const time = $derived(formatInstant(messages.formatContext, at, { timeStyle: "short" }));
</script>

{#if bare && children !== undefined}
  <section class="bare" data-kind={kind}>{@render children()}</section>
{:else}
<section class="card" data-kind={kind} aria-label={messages.resolve(summary)}>
  {#snippet head()}
    <span class="head">
      <span class="glyph"><Icon name={CARD_ICONS[kind]} size="md" /></span>
      <span class="titles">
        <Text msg={{ key: CARD_KIND_KEYS[kind] }} role="label" tone="secondary" />
        <Text msg={title} role="bodyStrong" />
        {#if detail !== undefined && children === undefined}
          <Text msg={detail} role="footnote" tone="secondary" />
        {/if}
      </span>
      <time datetime={at.toString()} title={time}><Text msg={{ key: "feed.message.time", params: { at } }} role="caption" tone="secondary" numeric /></time>
      {#if onOpen !== undefined}<Icon name="ui.chevronRight" size="sm" />{/if}
    </span>
  {/snippet}
  {#if onOpen !== undefined}
    <Pressable onPress={onOpen} radius="md">
      {@render head()}
    </Pressable>
  {:else}
    {@render head()}
  {/if}
  {#if children !== undefined}
    <div class="payload">{@render children()}</div>
  {/if}
  {#if delivery !== undefined}
    <div class="delivery">
      <DeliveryStatus
        state={delivery.state}
        queuedAt={delivery.queuedAt}
        deadline={delivery.deadline}
        deliveredAt={delivery.deliveredAt}
        attempts={delivery.attempts}
        nextRetryAt={delivery.nextRetryAt}
        problem={delivery.problem}
        variant="block"
        {onRetry}
        onDetails={onFailureDetails}
        {now}
      />
    </div>
  {/if}
</section>
{/if}

<style>
  .bare {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 36rem;
    margin-inline: auto;
  }

  .card {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 36rem;
    margin-inline: auto;
    overflow: hidden;
    border-radius: var(--wp-radius-card);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
  }

  .head {
    display: flex;
    gap: var(--wp-space-300);
    align-items: center;
    box-sizing: border-box;
    inline-size: 100%;
    padding: var(--wp-space-300);
    text-align: start;
  }

  .glyph {
    display: inline-flex;
    flex: none;
    padding: var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
  }

  .titles {
    display: grid;
    flex: 1;
    min-inline-size: 0;
  }

  .card :global(.pressable) {
    display: block;
    inline-size: 100%;
  }

  .payload,
  .delivery {
    padding: 0 var(--wp-space-300) var(--wp-space-300);
  }
</style>
