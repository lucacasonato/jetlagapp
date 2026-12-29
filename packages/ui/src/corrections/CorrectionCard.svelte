<!--
  One correction request (03 §5.13): what it changes, why, who asked, how far
  the approvals are, and what the viewer can do. A request open to the viewer
  has Approve and Reject (the proposer's Reject says Withdraw). The host's
  override opens five minutes after the request and is a hold, because it
  decides for the other side (`HoldToConfirm`). A request the host applied
  carries a "Host override" tag. Nothing is edited silently: the closed
  request stays in the list. Views only (V2-17).
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import HoldToConfirm from "../actions/HoldToConfirm.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Tag from "../display/Tag.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Text from "../foundations/Text.svelte";
  import type { MsgRef } from "../msg.ts";
  import type { ApprovalLine, RequestStatus, RequestView } from "./corrections.ts";

  interface Props {
    request: RequestView;
    onApprove: (id: string) => void;
    onReject: (id: string) => void;
    onOverride?: ((id: string) => void) | undefined;
  }

  const { request, onApprove, onReject, onOverride }: Props = $props();

  const messages = getMessagesContext();

  const STATUS: Record<RequestStatus, { label: MsgRef; tone: "info" | "success" | "danger" | "neutral" }> = {
    proposed: { label: { key: "game.corrections.status.proposed" }, tone: "info" },
    applied: { label: { key: "game.corrections.status.applied" }, tone: "success" },
    rejected: { label: { key: "game.corrections.status.rejected" }, tone: "danger" },
    expired: { label: { key: "game.corrections.status.expired" }, tone: "neutral" },
  };

  const status = $derived(STATUS[request.status]);
  const open = $derived(request.status === "proposed");
  const hostOverrode = $derived(request.status === "applied" && request.via === "host");

  const SIDE: Record<ApprovalLine["side"], string> = {
    hider: "game.corrections.approvals.hider",
    seekers: "game.corrections.approvals.seekers",
    host: "game.corrections.approvals.host",
  };

  const reading = $derived(
    messages.resolve(request.title) + ". " + messages.resolve(status.label),
  );
</script>

<article
  class="request"
  data-testid="correction"
  data-status={request.status}
  data-correction={request.id}
  aria-label={reading}
>
  <header class="head">
    <Text msg={request.title} role="headline" as="h3" />
    <span class="tags">
      <Tag label={status.label} tone={status.tone} />
      {#if hostOverrode}
        <Tag label={{ key: "game.corrections.hostOverride" }} tone="warning" icon="game.host" />
      {/if}
    </span>
  </header>

  {#if request.changes.length > 0}
    <ul class="changes">
      {#each request.changes as change, index (index)}
        <li><Text msg={change} role="body" /></li>
      {/each}
    </ul>
  {/if}

  {#if request.reason !== undefined}
    <Text
      msg={{ key: "game.corrections.reason", params: { reason: messages.resolve(request.reason) } }}
      role="callout"
      tone="secondary"
    />
  {/if}

  <Text
    msg={request.by === undefined
      ? { key: "game.corrections.at", params: { at: request.at } }
      : { key: "game.corrections.by", params: { by: messages.resolve(request.by), at: request.at } }}
    role="footnote"
    tone="secondary"
  />

  {#if request.dispute !== undefined}
    <Text msg={{ key: "game.corrections.settles" }} role="footnote" tone="secondary" />
  {/if}

  {#if open && request.lines.length > 0}
    <ul class="lines" aria-label={messages.resolve({ key: "game.corrections.approvals.label" })}>
      {#each request.lines as line (line.side)}
        <li data-side={line.side} data-done={line.have >= line.need || undefined}>
          <Tag
            label={{ key: SIDE[line.side], params: { have: line.have, need: line.need } }}
            tone={line.have >= line.need ? "success" : "neutral"}
            icon={line.have >= line.need ? "ui.check" : undefined}
          />
        </li>
      {/each}
    </ul>
  {/if}

  {#if request.refused !== undefined}
    <Banner tone="danger" title={{ key: "game.corrections.refused.title" }} body={request.refused} />
  {/if}

  {#if open}
    <div class="actions">
      {#if request.canApprove}
        <Button
          label={{ key: "game.corrections.approve" }}
          size="lg"
          fullWidth
          disabled={request.sending}
          onPress={() => onApprove(request.id)}
        />
      {/if}
      {#if request.canReject}
        <Button
          label={{ key: request.mine ? "game.corrections.withdraw" : "game.corrections.reject" }}
          variant="secondary"
          size="lg"
          fullWidth
          disabled={request.sending}
          onPress={() => onReject(request.id)}
        />
      {/if}
      {#if request.approved && !request.canApprove && !request.sending}
        <Text msg={{ key: "game.corrections.youApproved" }} role="callout" tone="secondary" />
      {/if}
      {#if request.sending}
        <Text msg={{ key: "game.corrections.notDelivered" }} role="callout" tone="secondary" />
      {/if}
      {#if request.override !== undefined && onOverride !== undefined}
        {#if request.override.open}
          <div class="override" data-testid="correction-override">
            <HoldToConfirm
              label={{ key: "game.corrections.override" }}
              variant="destructive"
              size="lg"
              fullWidth
              hint={{ key: "game.corrections.override.hint" }}
              onConfirm={() => onOverride(request.id)}
            />
          </div>
        {:else}
          <Text
            msg={{ key: "game.corrections.override.later", params: { at: request.override.at } }}
            role="footnote"
            tone="secondary"
          />
        {/if}
      {/if}
    </div>
  {/if}
</article>

<style>
  .request {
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

  .request[data-status="applied"] {
    border-color: var(--wp-sys-border-strong);
  }

  .head {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .changes,
  .lines {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .changes li {
    padding-inline-start: var(--wp-space-200);
    border-inline-start: var(--wp-border-frame-card) solid var(--wp-sys-border-strong);
  }

  .lines {
    flex-direction: row;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding-block-start: var(--wp-space-100);
  }
</style>
