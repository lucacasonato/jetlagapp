<!--
  One line of a checklist: a curse's clear conditions, a cast check, a photo
  requirement, a readiness or diagnostics row (04 §5.2).

  `status` is one of unchecked, checked (set by the user), pass, fail
  (assessed) or unknown ("can't check"). It is always written out as well as
  drawn: "Passed", "Failed", "Can't check". With `onToggle` an unchecked or
  checked line is a checkbox the user ticks. `computed` marks a result the
  server worked out from the map (V2-1) and says which map version: the line
  gets a solid edge and the text "Computed · map v12". `evidence` takes the
  photo, video or text that backs the line. `action` is a button for the
  next step ("Fix", "Submit photo"). iOS and web look like a checkmark row,
  Android like a Material checkbox row.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { controlRef } from "../context/control-messages.ts";
  import { useLook } from "../context/look.ts";
  import ButtonFace from "../actions/ButtonFace.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import Checkbox from "./Checkbox.svelte";
  import ControlGlyph from "./ControlGlyph.svelte";
  import type { GlyphName } from "./glyphs.ts";
  import type { ChecklistStatus } from "./types.ts";

  interface Props {
    label: TextContent;
    status?: ChecklistStatus;
    computed?: { readonly value?: TextContent | undefined; readonly mapVersion: string } | undefined;
    evidence?: Snippet | undefined;
    needsEvidence?: boolean;
    action?: { readonly label: TextContent; readonly onPress: () => void } | undefined;
    required?: boolean;
    disabled?: boolean;
    /** Makes an unchecked or checked line something the user can tick. */
    onToggle?: ((checked: boolean) => void) | undefined;
  }

  const {
    label,
    status = "unchecked",
    computed,
    evidence,
    needsEvidence = false,
    action,
    required = false,
    disabled = false,
    onToggle,
  }: Props = $props();

  const look = useLook();
  const toggleable = $derived(
    onToggle !== undefined && (status === "unchecked" || status === "checked"),
  );
  const glyph = $derived<GlyphName | undefined>(
    status === "checked" || status === "pass"
      ? "check"
      : status === "fail"
      ? "close"
      : status === "unknown"
      ? "question"
      : undefined,
  );
  const tone = $derived(
    status === "pass" ? "success" : status === "fail" ? "danger" : "secondary",
  );
  const checkedNow = $derived(status === "checked");
</script>

<div
  class="item"
  role="group"
  aria-disabled={disabled || undefined}
  data-look={look.value}
  data-status={status}
  data-computed={computed !== undefined || undefined}
  data-disabled={disabled || undefined}
>
  <div class="main">
    {#if toggleable}
      <Checkbox
        {label}
        {disabled}
        checked={checkedNow}
        inList
        onChange={(checked) => onToggle?.(checked)}
      />
    {:else}
      <span class="mark" aria-hidden="true">
        {#if glyph !== undefined}<ControlGlyph name={glyph} />{/if}
      </span>
      <span class="text">
        <Text msg={label} />
        <Text msg={controlRef(status)} role="footnote" {tone} />
      </span>
    {/if}
    {#if required}
      <span class="required"><Text msg={controlRef("required")} role="caption" tone="secondary" /></span>
    {/if}
  </div>
  {#if computed !== undefined}
    <div class="computed">
      {#if computed.value !== undefined}<Text msg={computed.value} role="footnote" />{/if}
      <Text msg={controlRef("computed", { version: computed.mapVersion })} role="caption" tone="secondary" />
    </div>
  {/if}
  {#if needsEvidence}
    <Text msg={controlRef("needsEvidence")} role="footnote" tone="warning" />
  {/if}
  {#if evidence !== undefined}
    <div class="evidence">{@render evidence()}</div>
  {/if}
  {#if action !== undefined}
    <div class="action">
      <ButtonFace label={action.label} variant="secondary" {disabled} onPress={action.onPress} />
    </div>
  {/if}
</div>

<style>
  .item {
    display: grid;
    gap: var(--wp-space-100);
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-300);
    border-inline-start: var(--wp-space-050) dashed var(--wp-sys-provenance-asserted-frame);
    min-inline-size: 0;
  }

  /* Computed from the map: a solid edge, asserted by a player: dashed. */
  .item[data-computed] {
    border-inline-start-style: solid;
    border-inline-start-color: var(--wp-sys-provenance-computed-frame);
  }

  .item:not([data-computed]) {
    border-inline-start-color: transparent;
  }

  .main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .main > :global(.row) {
    flex: 1;
  }

  .mark {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 24px;
    block-size: 24px;
    border: 2px solid currentColor;
    border-radius: 50%;
    --wp-glyph-size: 14px;
  }

  .item[data-status="pass"] .mark {
    background: var(--wp-sys-status-success-fg);
    border-color: var(--wp-sys-status-success-fg);
    color: var(--wp-sys-surface-raised);
  }

  .item[data-status="fail"] .mark {
    background: var(--wp-sys-status-danger-fg);
    border-color: var(--wp-sys-status-danger-fg);
    color: var(--wp-sys-surface-raised);
  }

  .item[data-status="checked"] .mark {
    background: var(--wp-accent-solid);
    border-color: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  .item[data-status="unknown"] .mark,
  .item[data-status="unchecked"] .mark {
    color: var(--wp-sys-text-secondary);
  }

  .item:has(.mark) .main {
    justify-content: flex-start;
  }

  .item:has(.mark) .main .required {
    margin-inline-start: auto;
  }

  .text {
    display: grid;
    min-inline-size: 0;
  }

  .computed {
    display: grid;
    padding-inline-start: calc(24px + var(--wp-space-300));
  }

  .evidence {
    padding-inline-start: calc(24px + var(--wp-space-300));
  }

  .action {
    display: flex;
    padding-inline-start: calc(24px + var(--wp-space-300));
  }

  .item[data-disabled] .text :global(.text) {
    color: var(--wp-sys-text-disabled);
  }
</style>
