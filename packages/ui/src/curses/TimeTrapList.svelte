<!--
  The Time Traps of the run (01 §3.6, 03 §5.8): each placed trap with its
  station and what it is worth now. The server notices a pass by itself when
  it has the seekers' tracks; either side can also say that the seekers
  passed through, and that claim is a hold, because it ends the trap and adds
  its value to the hider's time. A trap that was triggered stays in the list
  with the value it was frozen at. Views only (V2-17).
-->
<script lang="ts">
  import HoldToConfirm from "../actions/HoldToConfirm.svelte";
  import type { ViewerRole } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Banner from "../feedback/Banner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";
  import type { TimeTrapView, TrapStatus } from "./traps.ts";

  interface Props {
    traps: readonly TimeTrapView[];
    viewer: ViewerRole;
    status?: TrapStatus;
    onTrigger: (trapId: string) => void;
  }

  const { traps, viewer, status = { pending: [] }, onTrigger }: Props = $props();

  const messages = getMessagesContext();
  const claimKey = $derived(
    viewer === "hider" ? "game.trap.claim.hider" : "game.trap.claim.seeker",
  );
</script>

<section class="traps" aria-label={messages.resolve({ key: "game.trap.list" })} data-testid="time-traps" data-count={traps.length}>
  <ul class="list">
    {#each traps as trap (trap.id)}
      <li class="trap" data-testid="time-trap" data-state={trap.triggered ? "triggered" : "live"}>
        <div class="head">
          <Icon name="card.timeBonus" size="md" />
          <div class="text">
            <Text msg={userText(trap.station)} role="bodyStrong" />
            <Text
              msg={trap.triggered
              ? { key: "game.trap.triggered" }
              : { key: "game.trap.grows", params: { step: trap.step, interval: trap.interval } }}
              role="footnote"
              tone="secondary"
            />
          </div>
          <span data-testid="time-trap-value">
            <Text msg={{ key: "game.trap.value", params: { value: trap.value } }} role="bodyStrong" numeric />
          </span>
        </div>
        {#if !trap.triggered && viewer !== "spectator"}
          <HoldToConfirm
            label={{ key: claimKey }}
            variant="secondary"
            fullWidth
            disabled={status.pending.includes(trap.id)}
            hint={{ key: "game.trap.claim.hint" }}
            onConfirm={() => onTrigger(trap.id)}
          />
        {/if}
      </li>
    {/each}
  </ul>
  {#if status.refused !== undefined}
    <Banner tone="danger" title={{ key: "game.trap.refused" }} body={status.refused} />
  {/if}
</section>

<style>
  .traps {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .trap {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding: var(--wp-space-300) var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  .trap[data-state="triggered"] {
    background: var(--wp-sys-surface-sunken);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-inline-size: 0;
  }
</style>
