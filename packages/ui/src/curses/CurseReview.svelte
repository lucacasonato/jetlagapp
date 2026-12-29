<!--
  The hider's verdict on a claim to clear a curse (03 §2.9.7): the evidence the
  seekers sent, who sent it, and two actions, "Looks good" and "Dispute". The
  claim stands by itself when its timer runs out (01 §3.2), so the timer is
  shown. A dispute does not block the curse again by itself: it starts the
  wait before the next try, and people decide (D5). Views only (V2-17).
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Banner from "../feedback/Banner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import Countdown from "../time/Countdown.svelte";
  import type { EvidenceView } from "./curses.ts";
  import type { HandlingStatus } from "./handling.ts";
  import type { CurseTimer } from "./curses.ts";

  interface Props {
    /** Who sent the claim. */
    by: TextContent;
    at: Temporal.Instant;
    /** The files and notes, as pictures a viewer can see. */
    evidence: readonly EvidenceView[];
    /** The claim stands by itself when this runs out. */
    autoConfirm?: CurseTimer | undefined;
    status?: HandlingStatus;
    onConfirm: () => void;
    onDispute: () => void;
  }

  const {
    by,
    at,
    evidence,
    autoConfirm,
    status = { pending: [], refused: undefined },
    onConfirm,
    onDispute,
  }: Props = $props();

  const messages = getMessagesContext();
  const sending = $derived(
    status.pending.includes("ConfirmCurseClear") ||
      status.pending.includes("DisputeCurseClear"),
  );
</script>

<section class="review" aria-label={messages.resolve({ key: "game.curse.review.title" })} data-testid="curse-review">
  <Text msg={{ key: "game.curse.review.title" }} role="headline" as="h3" />
  <Text msg={{ key: "game.curse.review.by", params: { by: messages.resolve(by), at } }} role="callout" tone="secondary" />

  {#if evidence.length === 0}
    <Text msg={{ key: "game.curse.review.noEvidence" }} role="body" tone="secondary" />
  {:else}
    <ul class="pictures">
      {#each evidence as item (item.id)}
        <li class="picture">
          {#if item.src !== undefined && item.kind !== "text" && item.kind !== "number"}
            <img class="image" src={item.src} alt={messages.resolve(item.alt)} />
          {:else}
            <span class="note"><Icon name={item.kind === "video" ? "evidence.video" : "evidence.note"} size="md" label={item.alt} /></span>
          {/if}
          {#if item.caption !== undefined}
            <Text msg={item.caption} role="caption" tone="secondary" />
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if autoConfirm !== undefined}
    <Countdown
      kind="generic"
      label={autoConfirm.label}
      deadline={autoConfirm.deadline}
      startedAt={autoConfirm.startedAt}
      remainingAtPause={autoConfirm.remainingAtPause}
      pausedAt={autoConfirm.pausedAt}
      pausedReason={autoConfirm.pausedReason}
      size="s"
      showLabel
      showBasis={false}
    />
  {/if}

  {#if status.refused !== undefined}
    <Banner tone="danger" title={{ key: "game.curse.refused.title" }} body={status.refused} />
  {/if}

  <div class="actions">
    <Button label={{ key: "game.curse.review.confirm" }} size="lg" fullWidth disabled={sending} onPress={onConfirm} />
    <Button label={{ key: "game.curse.review.dispute" }} variant="secondary" size="lg" fullWidth disabled={sending} onPress={onDispute} />
  </div>
  {#if sending}
    <Text msg={{ key: "game.curse.notDelivered" }} role="callout" tone="secondary" />
  {/if}
</section>

<style>
  .review {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .pictures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .picture {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .image {
    inline-size: 100%;
    aspect-ratio: 4 / 3;
    object-fit: cover;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .note {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 4 / 3;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
