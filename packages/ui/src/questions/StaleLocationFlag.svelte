<!--
  The flag on an answer that was asserted because the hider's location was
  stale or missing (04 §5.6; V2-1, V2-5). Both sides see it. Seekers only learn
  that the location was unavailable (`reason="unavailable"`); the hider sees
  whether it was stale or missing and how old the last fix was. It is a
  dashed frame, an icon and words.
-->
<script lang="ts">
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { AssertedReason } from "./questions.ts";

  interface Props {
    reason: AssertedReason;
    /** The age of the last usable fix. Hider's side only. */
    age?: Temporal.Duration | undefined;
  }

  const { reason, age }: Props = $props();

  const text = $derived(
    reason === "stale" && age !== undefined
      ? { key: "ask.stale.staleAge", params: { age } }
      : reason === "stale"
      ? { key: "ask.stale.stale" }
      : reason === "missing"
      ? { key: "ask.stale.missing" }
      : { key: "ask.stale.unavailable" },
  );
</script>

<span class="flag" data-reason={reason}>
  <Icon name="ui.locationPin" size="sm" />
  <Text msg={text} role="label" tone="inherit" />
</span>

<style>
  .flag {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-200);
    border: var(--wp-border-frame-chip) dashed var(--wp-sys-provenance-asserted-frame);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }
</style>
