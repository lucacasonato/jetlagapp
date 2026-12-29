<!--
  The audit log (03 §5.13, 01 §8.3): every event this viewer may see, oldest
  first, with who did it and when. An event a correction took out of the game
  stays here, marked, with the correction that replaced it: nothing is edited
  silently. An event the viewer only got as a notice (the other side's
  hidden facts) says so and shows no contents. Corrections and disputes can
  be filtered. Views only (V2-17).
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Tag from "../display/Tag.svelte";
  import EmptyState from "../feedback/EmptyState.svelte";
  import Text from "../foundations/Text.svelte";
  import SegmentedControl from "../inputs/SegmentedControl.svelte";
  import type { AuditEntryView } from "./corrections.ts";

  interface Props {
    entries: readonly AuditEntryView[];
    /** The filter on show. */
    filter?: "all" | "corrections";
  }

  let { entries, filter = $bindable("all") }: Props = $props();

  const messages = getMessagesContext();

  const shown = $derived(
    filter === "all" ? entries : entries.filter((e) => e.group === "correction"),
  );
</script>

<div class="log" data-testid="audit-log" data-filter={filter}>
  <SegmentedControl
    label={{ key: "game.audit.filter.label" }}
    options={[
      { value: "all", label: { key: "game.audit.filter.all" } },
      { value: "corrections", label: { key: "game.audit.filter.corrections" } },
    ]}
    value={filter}
    onChange={(value) => (filter = value === "corrections" ? "corrections" : "all")}
  />

  {#if shown.length === 0}
    <EmptyState icon="game.flag" title={{ key: "game.audit.empty" }} />
  {:else}
    <ol class="entries" aria-label={messages.resolve({ key: "game.audit.label" })}>
      {#each shown as entry (entry.id)}
        <li
          class="entry"
          data-testid="audit-entry"
          data-type={entry.type}
          data-group={entry.group}
          data-superseded={entry.supersededBy !== undefined || undefined}
        >
          <div class="body">
            <div class="line">
              <span class="dot" aria-hidden="true"></span>
              <Text msg={entry.label} role="bodyStrong" />
              {#if entry.supersededBy !== undefined}
                <Tag label={{ key: "game.audit.superseded" }} tone="warning" />
              {/if}
              {#if entry.group === "testing"}
                <Tag label={{ key: "game.audit.testing" }} tone="info" />
              {/if}
              {#if entry.redacted}
                <Tag label={{ key: "game.audit.notice" }} tone="neutral" />
              {/if}
            </div>
            {#if entry.detail !== undefined}
              <Text msg={entry.detail} role="callout" tone="secondary" />
            {/if}
            {#if entry.supersededBy !== undefined}
              <Text
                msg={{ key: "game.audit.supersededBy", params: { correction: entry.supersededBy } }}
                role="footnote"
                tone="secondary"
              />
            {/if}
            <Text
              msg={entry.actor === undefined
                ? { key: "game.audit.at", params: { at: entry.at } }
                : { key: "game.audit.atBy", params: { at: entry.at, by: messages.resolve(entry.actor) } }}
              role="footnote"
              tone="secondary"
            />
          </div>
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .log {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  .entries {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    padding-block: var(--wp-space-200);
    border-block-end: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }

  .dot {
    inline-size: var(--wp-space-200);
    block-size: var(--wp-space-200);
    flex: none;
    border-radius: 50%;
    background: var(--wp-sys-border-strong);
  }

  .entry[data-group="correction"] .dot {
    background: var(--wp-sys-text-primary);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }

  .body > :global(:not(.line)) {
    padding-inline-start: var(--wp-space-400);
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .entry[data-superseded] .line > :global(:nth-child(2)) {
    text-decoration: line-through;
    text-decoration-thickness: var(--wp-border-frame-chip);
  }
</style>
