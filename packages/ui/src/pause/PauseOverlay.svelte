<!--
  The pause overlay (03 §8.4, G28): everyone sees it the moment the game is
  paused. It says who paused and why, shows the clocks that stopped, and shows
  what the resume still needs: the player who paused plus one member of each
  side, each marked done or waiting, with a Nudge for the ones missing.

  Anyone can request a resume, and the one who requested can withdraw it
  ("Keep paused"). The host can resume at once. That opens a plain statement of
  what is skipped and a hold to confirm. When the server has the approvals it
  sends `resumesAt` and the overlay counts the ten seconds down.

  It is a full-screen takeover, so chat stays one action away (`onOpenChat`).
  No location is broadcast while it shows, and the component says so.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import HoldToConfirm from "../actions/HoldToConfirm.svelte";
  import Banner from "../feedback/Banner.svelte";
  import FullScreenTakeover from "../flow/FullScreenTakeover.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { UserText } from "../msg.ts";
  import Countdown from "../time/Countdown.svelte";
  import FrozenClocks from "./FrozenClocks.svelte";
  import { type FrozenClock, type GamePauseReason, PAUSE_REASON_KEYS, type ResumeRequirement } from "./pause.ts";

  interface Props {
    open?: boolean;
    reason: GamePauseReason;
    note?: UserText | undefined;
    pausedBy: UserText;
    pausedAt: Temporal.Instant;
    clocks?: readonly FrozenClock[];
    requirements: readonly ResumeRequirement[];
    /** The viewer asked to resume. */
    resumeRequested?: boolean;
    /** The server has the approvals: the game resumes then. */
    resumesAt?: Temporal.Instant | undefined;
    host?: boolean;
    onRequestResume?: (() => void) | undefined;
    onWithdraw?: (() => void) | undefined;
    onForceResume?: (() => void) | undefined;
    onOpenChat?: (() => void) | undefined;
  }

  let {
    open = $bindable(true),
    reason,
    note,
    pausedBy,
    pausedAt,
    clocks = [],
    requirements,
    resumeRequested = false,
    resumesAt,
    host = false,
    onRequestResume,
    onWithdraw,
    onForceResume,
    onOpenChat,
  }: Props = $props();

  const messages = getMessagesContext();
  let confirming = $state(false);
  const missing = $derived(requirements.filter((requirement) => !requirement.done));
  const counting = $derived(resumesAt !== undefined);
  const ids = $props.id();
</script>

<FullScreenTakeover
  bind:open
  kind="pause"
  title={{ key: "game.pause.title" }}
  body={{ key: "game.pause.by", params: { name: messages.resolve(pausedBy), reason: messages.resolve({ key: PAUSE_REASON_KEYS[reason] }), at: pausedAt } }}
>
  <div class="content" data-resuming={counting || undefined}>
    {#if note !== undefined}
      <Text msg={note} role="callout" tone="secondary" />
    {/if}

    {#if resumesAt !== undefined}
      <Countdown kind="generic" label={{ key: "game.pause.resumingIn" }} deadline={resumesAt} size="xl" overdueBehaviour="stop" />
    {:else}
      <section class="needs" aria-labelledby={`${ids}-needs`}>
        <Text msg={{ key: "game.pause.needs" }} role="headline" as="h2" id={`${ids}-needs`} />
        <ul class="list">
          {#each requirements as requirement (requirement.id)}
            <li class="line" data-done={requirement.done || undefined}>
              <span class="mark"><Icon name={requirement.done ? "ui.success" : "time.hourglass"} size="md" /></span>
              <span class="what">
                <Text msg={requirement.label} role="body" />
                {#if requirement.detail !== undefined}
                  <Text msg={requirement.detail} role="footnote" tone="secondary" />
                {/if}
                {#if !requirement.done && requirement.onNudge !== undefined}
                  <Text msg={{ key: "game.pause.waiting" }} role="footnote" tone="secondary" />
                {/if}
              </span>
              <span class="end">
                {#if !requirement.done && requirement.onNudge !== undefined}
                  <Button label={{ key: "game.pause.nudge" }} variant="secondary" onPress={requirement.onNudge} />
                {:else}
                  <Text msg={{ key: requirement.done ? "game.pause.done" : "game.pause.waiting" }} role="label" tone={requirement.done ? "success" : "secondary"} />
                {/if}
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <section class="frozen">
      <Text msg={{ key: "game.pause.frozen" }} role="headline" as="h2" />
      <FrozenClocks {clocks} reason="game" {pausedAt} />
      <Text msg={{ key: "game.pause.noLocations" }} role="caption" tone="secondary" />
    </section>

    {#if !counting}
      <div class="actions">
        {#if resumeRequested}
          <Banner tone="info" title={{ key: "game.pause.requested" }} />
          {#if onWithdraw !== undefined}
            <Button label={{ key: "game.pause.withdraw" }} variant="secondary" size="lg" fullWidth onPress={onWithdraw} />
          {/if}
        {:else if onRequestResume !== undefined}
          <Button label={{ key: "game.pause.request" }} size="lg" fullWidth onPress={onRequestResume} />
        {/if}

        {#if host && onForceResume !== undefined}
          {#if !confirming}
            <Button label={{ key: "game.pause.forceOpen" }} variant="secondary" size="lg" fullWidth onPress={() => (confirming = true)} />
          {:else}
            <Banner
              tone="warning"
              title={{ key: "game.pause.force.title" }}
              body={{ key: missing.length > 0 ? "game.pause.force.bodyMissing" : "game.pause.force.body", params: { count: missing.length } }}
            />
            <HoldToConfirm
              label={{ key: "game.pause.force.confirm" }}
              size="lg"
              fullWidth
              onConfirm={() => {
                confirming = false;
                onForceResume();
              }}
              onCancel={() => (confirming = false)}
            />
            <Button label={{ key: "game.pause.force.cancel" }} variant="tertiary" onPress={() => (confirming = false)} />
          {/if}
        {/if}

        {#if onOpenChat !== undefined}
          <Button label={{ key: "game.pause.chat" }} variant="tertiary" size="lg" fullWidth onPress={onOpenChat} />
        {/if}
      </div>
    {/if}
  </div>
</FullScreenTakeover>

<style>
  .content {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
    inline-size: 100%;
    text-align: start;
  }

  .needs,
  .frozen {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  /* One grouped list: a row per team or player, the status at the end. */
  .list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    overflow: hidden;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    list-style: none;
  }

  .line {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--wp-space-300);
    min-block-size: var(--wp-size-target-min);
    padding: var(--wp-space-300) var(--wp-space-400);
  }

  .line + .line {
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .mark {
    display: inline-flex;
    color: var(--wp-sys-text-secondary);
  }

  .line[data-done] .mark {
    color: var(--wp-sys-status-success-fg);
  }

  .what {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .end {
    display: inline-flex;
    justify-content: flex-end;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
