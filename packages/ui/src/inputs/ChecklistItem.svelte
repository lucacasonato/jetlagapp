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
  next step ("Fix", "Submit photo"). The tickable line is a Checkbox of the look
  (a round check on iOS) and the whole line is its target, with the line's
  state layer. On iOS every line is a cell of an inset grouped list; lines
  next to each other join into one group.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { controlRef } from "../context/control-messages.ts";
  import { useLook } from "../context/look.ts";
  import ButtonFace from "../actions/ButtonFace.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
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
  class="item wp-checklist-item"
  role="group"
  aria-disabled={disabled || undefined}
  data-look={look.value}
  data-status={status}
  data-computed={computed !== undefined || undefined}
  data-toggle={toggleable || undefined}
  data-disabled={disabled || undefined}
>
  {#if toggleable}
    <StateLayer look={look.value} inert={disabled} ios="highlight" />
  {/if}
  <div class="main">
    {#if toggleable}
      <Checkbox
        {label}
        {disabled}
        rowFeedback
        checked={checkedNow}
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
    <div class="indented computed">
      {#if computed.value !== undefined}<Text msg={computed.value} role="footnote" />{/if}
      <Text msg={controlRef("computed", { version: computed.mapVersion })} role="caption" tone="secondary" />
    </div>
  {/if}
  {#if needsEvidence}
    <div class="indented"><Text msg={controlRef("needsEvidence")} role="footnote" tone="warning" /></div>
  {/if}
  {#if evidence !== undefined}
    <div class="indented">{@render evidence()}</div>
  {/if}
  {#if action !== undefined}
    <div class="indented action">
      <ButtonFace label={action.label} variant="secondary" {disabled} onPress={action.onPress} />
    </div>
  {/if}
</div>

<style>
  .item {
    position: relative;
    display: grid;
    gap: var(--wp-space-100);
    padding-block: var(--wp-space-200);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-sm);
    min-inline-size: 0;
  }

  /* The provenance edge: solid when computed from the map, dashed when a
     player asserted it. Only computed lines show it. */
  .item[data-computed]::before {
    content: "";
    position: absolute;
    inset-block: var(--wp-space-200);
    inset-inline-start: 0;
    border-inline-start: var(--wp-space-050) solid var(--wp-sys-provenance-computed-frame);
    pointer-events: none;
  }

  /* A tickable line is one target: the checkbox's label reaches over the
     whole line, so a press anywhere ticks it and the line's state layer
     shows it (a highlight on iOS, the ripple on Android, hover on the web). */
  .item[data-toggle] {
    cursor: pointer;
  }

  .item[data-toggle] .main :global(.row)::after {
    content: "";
    position: absolute;
    inset: 0;
  }

  /* The box itself stays on top of the stretched label. */
  .item[data-toggle] .main :global(.control) {
    z-index: 1;
  }

  .item[data-toggle][data-disabled] {
    cursor: not-allowed;
  }

  /* Buttons under a tickable line stay above its target. */
  .item[data-toggle] .indented {
    position: relative;
  }

  /* iOS: each line is a cell of an inset grouped list. Lines next to each
     other join into one group, with hairlines inset to the text. */
  .item[data-look="ios"] {
    min-block-size: 44px;
    padding-block: var(--wp-space-300);
    padding-inline: var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  /* The checkbox row is 48 px already: a tickable cell adds little around it. */
  .item[data-toggle][data-look] {
    padding-block: var(--wp-space-100);
  }

  :global(.wp-checklist-item[data-look="ios"]:has(+ .wp-checklist-item[data-look="ios"])) {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }

  :global(.wp-checklist-item[data-look="ios"] + .wp-checklist-item[data-look="ios"]) {
    border-start-start-radius: 0;
    border-start-end-radius: 0;
  }

  :global(.wp-checklist-item[data-look="ios"] + .wp-checklist-item[data-look="ios"])::after {
    content: "";
    position: absolute;
    inset-block-start: 0;
    inset-inline: calc(var(--wp-space-400) + 24px + var(--wp-space-300)) 0;
    block-size: var(--wp-border-outline);
    background: color-mix(in srgb, var(--wp-sys-border-default) 30%, transparent);
  }

  .main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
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
    grid-template-columns: minmax(0, 1fr);
    min-inline-size: 0;
    overflow-wrap: break-word;
  }

  /* Everything under the title lines up with the title: the 24 px mark and
     the gap after it. */
  .indented {
    padding-inline-start: calc(24px + var(--wp-space-300));
    min-inline-size: 0;
  }

  .computed {
    display: grid;
  }

  .action {
    display: flex;
  }

  .item[data-disabled] .text :global(.text) {
    color: var(--wp-sys-text-disabled);
  }

  .item[data-disabled] .mark,
  .item[data-disabled] .required {
    opacity: 0.45;
  }
</style>
