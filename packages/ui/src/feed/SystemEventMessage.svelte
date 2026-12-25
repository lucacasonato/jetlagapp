<!--
  A system line in the feed (04 §5.6): the run started, the hiding period
  ended, the end game began, paused and resumed, found, card counts, players
  joining. The caller passes only what the viewer may see (seekers get public
  information only).

  Variants:
  - `default`: one quiet centred line with the time.
  - `reconciled`: an offline action was changed or refused when the device
    synced (04 §5.9.12). It is a warning, worded by the sync result, and never
    silent.
  - `catchUp`: one collapsible summary at the reconnect point: how long the
    viewer was away and counts of what happened, each with a jump link.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Disclosure from "../containers/Disclosure.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { CatchUpCount, SystemEventKind } from "./feed.ts";
  import type { Msg, MsgRef } from "../msg.ts";
  import { CATCH_UP_KEYS, SYSTEM_EVENT_ICONS, SYSTEM_EVENT_KEYS } from "./system.ts";

  interface Props {
    event: SystemEventKind;
    at: Temporal.Instant;
    /** Parameters of the event text, such as the player's name. */
    params?: Readonly<Record<string, unknown>> | undefined;
    variant?: "default" | "reconciled" | "catchUp" | undefined;
    /** `reconciled`: what changed, worded by the sync result. */
    detail?: Msg | MsgRef | undefined;
    /** `catchUp`: how long the viewer was away. */
    away?: Temporal.Duration | undefined;
    counts?: readonly CatchUpCount[] | undefined;
    onJump?: ((targetId: string) => void) | undefined;
  }

  const { event, at, params, variant = "default", detail, away, counts = [], onJump }: Props = $props();

  const messages = getMessagesContext();

  const text = $derived({ key: SYSTEM_EVENT_KEYS[event], params: params ?? {} });
  const phrases = $derived(
    counts.filter((c) => c.count > 0).map((c) => ({
      ...c,
      text: { key: CATCH_UP_KEYS[c.kind], params: { count: c.count } },
    })),
  );
  const summary = $derived(
    new Intl.ListFormat(messages.locale, { style: "short", type: "conjunction" }).format(
      phrases.map((p) => messages.resolve(p.text)),
    ),
  );
  const awayFor = $derived(away ?? Temporal.Duration.from({ seconds: 0 }));
  let expanded = $state(false);
</script>

{#if variant === "catchUp"}
  <div class="catchup">
    <Disclosure
      bind:expanded
      level={4}
      title={phrases.length > 0
        ? { key: "feed.catchUp.title", params: { away: awayFor, summary } }
        : { key: "feed.catchUp.titleEmpty", params: { away: awayFor } }}
    >
      <div class="body">
        {#if phrases.length > 0}
          <ul class="jumps">
            {#each phrases as phrase (phrase.kind)}
              <li>
                <span class="phrase"><Text msg={phrase.text} role="body" /></span>
                {#if phrase.targetId !== undefined && onJump !== undefined}
                  <Button
                    label={{ key: "feed.catchUp.jump" }}
                    variant="ghost"
                    onPress={() => onJump(phrase.targetId!)}
                  />
                {/if}
              </li>
            {/each}
          </ul>
        {:else}
          <Text msg={{ key: "feed.catchUp.nothing" }} role="callout" tone="secondary" />
        {/if}
      </div>
    </Disclosure>
  </div>
{:else}
  <div class="system" data-variant={variant}>
    <Icon name={variant === "reconciled" ? "sync.syncing" : SYSTEM_EVENT_ICONS[event]} size="sm" />
    <div class="text">
      {#if variant === "reconciled"}
        <Text msg={{ key: "feed.system.reconciled" }} role="label" tone="inherit" />
        <Text msg={detail ?? text} role="footnote" tone="inherit" />
      {:else}
        <Text msg={text} role="footnote" tone="inherit" />
      {/if}
    </div>
    <time datetime={at.toString()}><Text msg={{ key: "feed.message.time", params: { at } }} role="caption" tone="inherit" numeric /></time>
  </div>
{/if}

<style>
  .system {
    display: flex;
    gap: var(--wp-space-200);
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: fit-content;
    max-inline-size: 100%;
    margin-inline: auto;
    padding: var(--wp-space-100) var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
    text-align: center;
  }

  .system[data-variant="reconciled"] {
    justify-content: flex-start;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
    text-align: start;
  }

  .text {
    display: grid;
    min-inline-size: 0;
  }

  .system time {
    flex: none;
    white-space: nowrap;
  }

  .system[data-variant="reconciled"] {
    align-items: flex-start;
  }

  /* A quiet card in the feed, not an alert: it summarises, it does not warn. */
  .catchup {
    box-sizing: border-box;
    padding-inline: var(--wp-space-400);
    border: 1px solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .body {
    display: grid;
    gap: var(--wp-space-200);
    padding-block-end: var(--wp-space-300);
  }

  .jumps {
    display: grid;
    gap: var(--wp-space-050);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .jumps li {
    display: flex;
    gap: var(--wp-space-200);
    align-items: center;
    justify-content: space-between;
  }
</style>
