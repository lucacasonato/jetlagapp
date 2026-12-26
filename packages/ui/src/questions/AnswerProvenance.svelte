<!--
  One line of provenance under an answer (04 §5.6, §5.9.13): "Computed from map
  version 12", "Asserted by the hider" or "Answered by the hider" for a photo.
  Computed has a solid frame, asserted a dashed one.

  Trickster (01 §4.8, R12): every answer in a Trickster window shows the same
  warning marker, "Trickster active, may be false", in place of the computed or
  human badge, whether or not the hider lied. Nothing here can tell the two
  apart. `tricksterUsed` is for the hider's own side: it adds "Trickster used"
  to the one answer that was overridden. Never pass it to a seeker's view.

  `basis` is the hider's fix (hider side only): "location 14:02:10, 8 s old,
  within 12 m".
-->
<script lang="ts">
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { FixView, PublicProvenanceView } from "./questions.ts";

  interface Props {
    provenance: PublicProvenanceView;
    mapVersion?: string | undefined;
    /** The answer sits in the window of an active Trickster curse. */
    tricksterWindow?: boolean;
    /** Hider's side only: this answer was the override. */
    tricksterUsed?: boolean;
    /** Hider's side only: the fix the computation used, and when it ran. */
    basis?: { readonly fix: FixView; readonly computedAt: Temporal.Instant } | undefined;
  }

  const { provenance, mapVersion, tricksterWindow = false, tricksterUsed = false, basis }: Props = $props();

  const main = $derived.by(() => {
    if (provenance.kind === "asserted") return { key: "ask.provenance.asserted" };
    if (tricksterWindow) return undefined;
    if (provenance.kind === "human") return { key: "ask.provenance.human" };
    if (basis !== undefined && mapVersion !== undefined) {
      return {
        key: "ask.provenance.computedFix",
        params: {
          version: mapVersion,
          at: basis.fix.at,
          age: basis.computedAt.since(basis.fix.at),
          accuracy: { metres: basis.fix.accuracyM },
        },
      };
    }
    return mapVersion === undefined
      ? { key: "ask.provenance.computedPlain" }
      : { key: "ask.provenance.computed", params: { version: mapVersion } };
  });
  const marker = $derived({ key: "ask.provenance.trickster" });
  const used = $derived({ key: "ask.provenance.tricksterUsed" });
</script>

<span class="line" data-kind={provenance.kind} data-trickster={tricksterWindow || undefined}>
  {#if main !== undefined}
    <span class="badge" data-kind={provenance.kind}>
      <Icon name={provenance.kind === "human" ? "permission.camera" : provenance.kind === "asserted" ? "ui.info" : "ui.check"} size="sm" />
      <Text msg={main} role="label" tone="inherit" />
    </span>
  {/if}
  {#if tricksterWindow}
    <span class="badge trickster">
      <Icon name="card.curse" size="sm" />
      <Text msg={marker} role="label" tone="inherit" />
    </span>
  {/if}
  {#if tricksterUsed}
    <span class="badge used">
      <Icon name="ui.eyeOff" size="sm" />
      <Text msg={used} role="label" tone="inherit" />
    </span>
  {/if}
</span>

<style>
  .line {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-200);
  }

  .badge {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-200);
    /* A 1 px edge: solid when computed, dashed when asserted. The line style
       carries the meaning; a heavier frame only adds noise inside a card. */
    border: var(--wp-border-outline) solid var(--wp-sys-provenance-computed-frame);
    border-radius: var(--wp-radius-sm);
    color: var(--wp-sys-text-primary);
  }

  .badge[data-kind="asserted"] {
    border-style: dashed;
    border-color: var(--wp-sys-provenance-asserted-frame);
  }

  .trickster {
    border-color: var(--wp-sys-status-warning-fg);
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .used {
    border-style: dotted;
    background: var(--wp-sys-surface-sunken);
  }
</style>
