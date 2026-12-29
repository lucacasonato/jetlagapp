<!--
  One dispute (03 §5.13, 01 §8.5): what is disputed, who opened it and how it
  stands. An open dispute does not change anything by itself: people decide
  (D5). The way out is a correction request that settles it, or withdrawing
  the dispute (only the one who opened it). Views only (V2-17).
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Tag from "../display/Tag.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Text from "../foundations/Text.svelte";
  import type { MsgRef } from "../msg.ts";
  import type { DisputeState, DisputeView } from "./corrections.ts";

  interface Props {
    dispute: DisputeView;
    onPropose: (id: string) => void;
    onWithdraw: (id: string) => void;
  }

  const { dispute, onPropose, onWithdraw }: Props = $props();

  const messages = getMessagesContext();

  const STATUS: Record<DisputeState, { label: MsgRef; tone: "info" | "success" | "danger" | "neutral" }> = {
    open: { label: { key: "game.corrections.dispute.open" }, tone: "info" },
    upheld: { label: { key: "game.corrections.dispute.upheld" }, tone: "neutral" },
    overturned: { label: { key: "game.corrections.dispute.overturned" }, tone: "success" },
    withdrawn: { label: { key: "game.corrections.dispute.withdrawn" }, tone: "neutral" },
  };

  const status = $derived(STATUS[dispute.status]);
</script>

<article
  class="dispute"
  data-testid="dispute"
  data-status={dispute.status}
  data-dispute={dispute.id}
  aria-label={messages.resolve(dispute.subject) + ". " + messages.resolve(status.label)}
>
  <header class="head">
    <Text msg={dispute.subject} role="headline" as="h3" />
    <Tag label={status.label} tone={status.tone} />
  </header>

  <Text
    msg={dispute.by === undefined
      ? { key: "game.corrections.at", params: { at: dispute.at } }
      : { key: "game.corrections.dispute.by", params: { by: messages.resolve(dispute.by), at: dispute.at } }}
    role="footnote"
    tone="secondary"
  />

  {#if dispute.paused}
    <Text msg={{ key: "game.corrections.dispute.paused" }} role="callout" tone="secondary" />
  {/if}

  {#if dispute.refused !== undefined}
    <Banner tone="danger" title={{ key: "game.corrections.refused.title" }} body={dispute.refused} />
  {/if}

  {#if dispute.status === "open"}
    <div class="actions">
      {#if dispute.canPropose}
        <Button
          label={{ key: "game.corrections.dispute.propose" }}
          size="lg"
          fullWidth
          disabled={dispute.sending}
          onPress={() => onPropose(dispute.id)}
        />
      {/if}
      {#if dispute.canWithdraw}
        <Button
          label={{ key: "game.corrections.dispute.withdraw" }}
          variant="ghost"
          size="md"
          disabled={dispute.sending}
          onPress={() => onWithdraw(dispute.id)}
        />
      {/if}
      {#if dispute.sending}
        <Text msg={{ key: "game.corrections.notDelivered" }} role="callout" tone="secondary" />
      {/if}
    </div>
  {/if}
</article>

<style>
  .dispute {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
    padding: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
  }

  .head {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding-block-start: var(--wp-space-100);
  }
</style>
