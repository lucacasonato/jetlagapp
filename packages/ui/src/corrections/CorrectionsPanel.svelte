<!--
  The corrections of a game (03 §5.13, G19, G33): the requests that wait for a
  decision first, then the disputes, then everything that was closed. What
  the viewer's own asks did on the way (sending, refused) shows above them.
  The audit log is one row away. The button that starts a request lives in
  the screen's pinned bar, not here. Views only (V2-17).
-->
<script lang="ts">
  import List from "../containers/List.svelte";
  import ListItem from "../containers/ListItem.svelte";
  import Banner from "../feedback/Banner.svelte";
  import EmptyState from "../feedback/EmptyState.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Stack from "../foundations/Stack.svelte";
  import CorrectionCard from "./CorrectionCard.svelte";
  import type { CorrectionsView } from "./corrections.ts";
  import DisputeCard from "./DisputeCard.svelte";

  interface Props {
    view: CorrectionsView;
    onApprove: (id: string) => void;
    onReject: (id: string) => void;
    onOverride?: ((id: string) => void) | undefined;
    onProposeFor: (disputeId: string) => void;
    onWithdrawDispute: (id: string) => void;
    /** Drops an ask the server turned down. */
    onDismiss: (id: string) => void;
    onOpenAudit: () => void;
  }

  const {
    view,
    onApprove,
    onReject,
    onOverride,
    onProposeFor,
    onWithdrawDispute,
    onDismiss,
    onOpenAudit,
  }: Props = $props();

  const open = $derived(view.requests.filter((r) => r.status === "proposed"));
  const closed = $derived(view.requests.filter((r) => r.status !== "proposed"));
  const openDisputes = $derived(view.disputes.filter((d) => d.status === "open"));
  const doneDisputes = $derived(view.disputes.filter((d) => d.status !== "open"));
  const empty = $derived(
    view.requests.length === 0 && view.disputes.length === 0 && view.pending.length === 0,
  );
</script>

<div class="panel" data-testid="corrections" data-waiting={view.waiting}>
  <Stack gap="400" padding="400">
    {#each view.pending as item (item.id)}
      {#if item.refused !== undefined}
        <div data-testid="correction-refused">
          <Banner
            tone="danger"
            title={{ key: "game.corrections.refused.title" }}
            body={item.refused}
            dismissible
            onDismiss={() => onDismiss(item.id)}
          />
        </div>
      {:else if item.waiting}
        <div data-testid="correction-sending">
          <Banner
            tone="info"
            title={{ key: item.kind === "proposal" ? "game.corrections.sending.proposal" : "game.corrections.sending.dispute" }}
            body={{ key: "game.corrections.notDelivered" }}
          />
        </div>
      {/if}
    {/each}

    {#if empty}
      <EmptyState icon="game.flag" title={{ key: "game.corrections.empty.title" }} body={{ key: "game.corrections.empty.body" }} />
    {/if}

    {#if open.length > 0}
      <section class="group" data-testid="corrections-open" aria-labelledby="corrections-open-title">
        <Heading msg={{ key: "game.corrections.section.open" }} level={2} id="corrections-open-title" />
        {#each open as request (request.id)}
          <CorrectionCard {request} {onApprove} {onReject} {onOverride} />
        {/each}
      </section>
    {/if}

    {#if openDisputes.length > 0}
      <section class="group" data-testid="disputes-open" aria-labelledby="disputes-open-title">
        <Heading msg={{ key: "game.corrections.section.disputes" }} level={2} id="disputes-open-title" />
        {#each openDisputes as dispute (dispute.id)}
          <DisputeCard {dispute} onPropose={onProposeFor} onWithdraw={onWithdrawDispute} />
        {/each}
      </section>
    {/if}

    {#if closed.length > 0 || doneDisputes.length > 0}
      <section class="group" data-testid="corrections-closed" aria-labelledby="corrections-closed-title">
        <Heading msg={{ key: "game.corrections.section.closed" }} level={2} id="corrections-closed-title" />
        {#each closed as request (request.id)}
          <CorrectionCard {request} {onApprove} {onReject} />
        {/each}
        {#each doneDisputes as dispute (dispute.id)}
          <DisputeCard {dispute} onPropose={onProposeFor} onWithdraw={onWithdrawDispute} />
        {/each}
      </section>
    {/if}

    <div data-testid="audit-link">
      <List label={{ key: "game.corrections.audit.row" }}>
        <ListItem
          title={{ key: "game.corrections.audit.row" }}
          subtitle={{ key: "game.corrections.audit.rowHint" }}
          chevron
          onPress={onOpenAudit}
        />
      </List>
    </div>
  </Stack>
</div>

<style>
  .panel {
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }
</style>
